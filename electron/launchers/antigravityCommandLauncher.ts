import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type {
  AntigravityCommandResource,
  AntigravityFolderResource
} from '../../shared/types';
import {
  getCompanionExtensionStatus,
  resolveTerminalRequestsDir,
  type AntigravityCompanionDeps
} from './antigravityCompanion';

export const DEFAULT_REQUEST_TTL_MS = 120_000;
export const DEFAULT_ACK_TIMEOUT_MS = 45_000;
export const DEFAULT_POLL_INTERVAL_MS = 150;

export interface CompanionTerminalRequestPayload {
  requestId: string;
  targetProjectFolder: string;
  commands: Array<{
    id: string;
    name: string;
    cwd: string;
    command: string;
  }>;
  createdAt: number;
  expiresAt: number;
}

export interface CompanionTerminalAckPayload {
  requestId: string;
  status: 'ok' | 'partial_error' | 'awaiting_workspace_trust' | 'error';
  isTrusted?: boolean;
  message?: string;
  error?: string;
  commandResults?: Array<{
    id: string;
    name: string;
    cwd: string;
    status: 'ok' | 'error';
    error?: string;
  }>;
}

export interface AntigravityCommandLauncherDeps {
  companionDeps?: AntigravityCompanionDeps;
  getRequestsDir?: () => string;
  statPath?: (targetPath: string) => fs.Stats | null;
  ackTimeoutMs?: number;
  requestTtlMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  baseEnv?: NodeJS.ProcessEnv;
}

function defaultStatPath(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeWinPath(targetPath: string): string {
  return path.resolve(targetPath).replace(/[\\/]+$/, '').toLowerCase();
}

function writeJsonAtomic(filePath: string, payload: unknown): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
  return filePath;
}

function writeRequestAtomic(
  requestsDir: string,
  payload: CompanionTerminalRequestPayload
): string {
  const finalPath = path.join(requestsDir, `request-${payload.requestId}.json`);
  return writeJsonAtomic(finalPath, payload);
}

function writeCancelMarkerAtomic(requestsDir: string, requestId: string, reason: string): void {
  const cancelPath = path.join(requestsDir, `cancel-${requestId}.json`);
  writeJsonAtomic(cancelPath, {
    requestId,
    reason,
    cancelledAt: Date.now()
  });
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

function readAckIfPresent(ackPath: string): CompanionTerminalAckPayload | null {
  return readJsonSafe<CompanionTerminalAckPayload>(ackPath);
}

function tryRemoveFile(filePath: string): 'removed' | 'not_found' | 'failed' {
  try {
    fs.unlinkSync(filePath);
    return 'removed';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return 'not_found';
    }
    return 'failed';
  }
}

function cleanupFileBestEffort(filePath: string): void {
  tryRemoveFile(filePath);
}

function hasActiveClaimForRequestId(requestsDir: string, requestId: string): boolean {
  if (!fs.existsSync(requestsDir)) {
    return false;
  }
  const suffix = `request-${requestId}.json`.toLowerCase();
  try {
    return fs
      .readdirSync(requestsDir)
      .some((file) => file.toLowerCase().startsWith('claimed-') && file.toLowerCase().endsWith(suffix));
  } catch {
    return false;
  }
}

/**
 * Deduplicates any earlier pending handoff files for the same project folder:
 * - Expired request/claimed files are removed safely so they can never execute later.
 * - An active (non-expired) claimed request blocks queuing a duplicate launch.
 * - Unclaimed pending requests are explicitly cancelled and removed before queuing the new one.
 */
function prepareFolderRequestQueue(
  requestsDir: string,
  targetProjectFolder: string,
  now: number
): { blockedByActiveClaim: boolean } {
  if (!fs.existsSync(requestsDir)) {
    return { blockedByActiveClaim: false };
  }

  const targetNorm = normalizeWinPath(targetProjectFolder);
  let entries: string[];
  try {
    entries = fs.readdirSync(requestsDir);
  } catch {
    return { blockedByActiveClaim: false };
  }

  // First check actively claimed files for this folder
  for (const file of entries) {
    if (!/^claimed-.*request-.*\.json$/i.test(file)) {
      continue;
    }
    const filePath = path.join(requestsDir, file);
    const parsed = readJsonSafe<Partial<CompanionTerminalRequestPayload>>(filePath);
    if (!parsed || typeof parsed.targetProjectFolder !== 'string') {
      continue;
    }
    if (typeof parsed.expiresAt === 'number' && now > parsed.expiresAt) {
      cleanupFileBestEffort(filePath);
      continue;
    }
    if (normalizeWinPath(parsed.targetProjectFolder) === targetNorm) {
      return { blockedByActiveClaim: true };
    }
  }

  // Next expire or cancel+remove any unclaimed pending requests for this folder
  for (const file of entries) {
    if (!/^request-.*\.json$/i.test(file)) {
      continue;
    }
    const filePath = path.join(requestsDir, file);
    const parsed = readJsonSafe<Partial<CompanionTerminalRequestPayload>>(filePath);
    if (!parsed || typeof parsed.targetProjectFolder !== 'string') {
      continue;
    }
    if (typeof parsed.expiresAt === 'number' && now > parsed.expiresAt) {
      cleanupFileBestEffort(filePath);
      continue;
    }
    if (normalizeWinPath(parsed.targetProjectFolder) !== targetNorm) {
      continue;
    }

    if (typeof parsed.requestId === 'string' && parsed.requestId.length > 0) {
      try {
        writeCancelMarkerAtomic(requestsDir, parsed.requestId, 'superseded_by_retry');
      } catch {
        // Proceed to best-effort unlink below
      }
    }

    const removal = tryRemoveFile(filePath);
    if (
      removal === 'not_found' &&
      typeof parsed.requestId === 'string' &&
      hasActiveClaimForRequestId(requestsDir, parsed.requestId)
    ) {
      return { blockedByActiveClaim: true };
    }
    if (typeof parsed.requestId === 'string' && parsed.requestId.length > 0) {
      cleanupFileBestEffort(path.join(requestsDir, `ack-${parsed.requestId}.json`));
    }
  }

  return { blockedByActiveClaim: false };
}

function buildSentMessage(cmd: AntigravityCommandResource): string {
  return `Sent "${cmd.command}" to Antigravity integrated terminal "${cmd.label}" (${cmd.workingFolder}). TaskDock confirms the command was sent, not its output, completion, or exit code.`;
}

function applyAckResults(
  ack: CompanionTerminalAckPayload,
  validCommands: readonly AntigravityCommandResource[],
  resultByCommandId: Map<string, ResourceLaunchResult>
): void {
  if (ack.status === 'error') {
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Antigravity companion extension failed to send "${cmd.label}": ${ack.error ?? 'Unknown error.'}`
      });
    }
    return;
  }

  const perCmdAck = new Map((ack.commandResults ?? []).map((entry) => [entry.id, entry]));
  for (const cmd of validCommands) {
    const entry = perCmdAck.get(cmd.id);
    if (!entry) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Antigravity companion extension acknowledged the request, but omitted a result for "${cmd.label}". Check the Antigravity integrated terminal before retrying.`
      });
    } else if (entry.status === 'error') {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Failed to start Antigravity terminal "${cmd.label}": ${entry.error ?? 'Unknown error.'}`
      });
    } else if (entry.status !== 'ok') {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Unexpected acknowledgement status "${String(entry.status)}" for "${cmd.label}". Check the Antigravity integrated terminal before retrying.`
      });
    } else {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'success',
        message: buildSentMessage(cmd)
      });
    }
  }
}

export interface PendingAntigravityCommandWait {
  requestId: string;
  requestPath: string;
  ackPath: string;
  requestsDir: string;
  projectFolder: AntigravityFolderResource;
  commands: readonly AntigravityCommandResource[];
  validCommands: AntigravityCommandResource[];
  ackTimeoutMs: number;
  pollIntervalMs: number;
  sleep: (ms: number) => Promise<void>;
}

export interface DispatchedAntigravityCommandGroup {
  folderResult: ResourceLaunchResult;
  resultByCommandId: Map<string, ResourceLaunchResult>;
  pendingWait?: PendingAntigravityCommandWait;
}

/**
 * Phase 1 (non-terminal): validates command folders, checks companion status, deduplicates
 * pending folder requests, queues request-<id>.json, and opens the Antigravity IDE window
 * WITHOUT waiting for the 45-second companion acknowledgement.
 */
export async function dispatchAntigravityCommandGroup(
  projectFolder: AntigravityFolderResource,
  commands: readonly AntigravityCommandResource[],
  openProjectWindow: () => Promise<ResourceLaunchResult>,
  deps: AntigravityCommandLauncherDeps = {}
): Promise<DispatchedAntigravityCommandGroup> {
  const statPath = deps.statPath ?? defaultStatPath;
  const requestsDir = (deps.getRequestsDir ?? (() => resolveTerminalRequestsDir(deps.baseEnv)))();
  const ackTimeoutMs = deps.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
  const requestTtlMs = deps.requestTtlMs ?? DEFAULT_REQUEST_TTL_MS;
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const sleep = deps.sleep ?? defaultSleep;

  const resultByCommandId = new Map<string, ResourceLaunchResult>();
  const validCommands: AntigravityCommandResource[] = [];

  // 1. Validate each command's working folder independently (non-aborting)
  for (const cmd of commands) {
    const cwd = cmd.workingFolder.trim();
    const stats = statPath(cwd);
    if (!stats) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cwd} — ${cmd.command}`,
        status: 'error',
        message: `Working folder not found for "${cmd.label}": "${cwd}".`
      });
      continue;
    }
    if (!stats.isDirectory()) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cwd} — ${cmd.command}`,
        status: 'error',
        message: `Configured working folder for "${cmd.label}" is not a directory: "${cwd}".`
      });
      continue;
    }
    validCommands.push(cmd);
  }

  // 2. Check companion extension availability (never silently fall back to external shells)
  if (validCommands.length === 0) {
    const folderResult = await openProjectWindow();
    return { folderResult, resultByCommandId };
  }

  const companionStatus = await getCompanionExtensionStatus({
    ...deps.companionDeps,
    baseEnv: deps.baseEnv
  });

  if (!companionStatus.antigravityInstalled) {
    const folderResult = await openProjectWindow();
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message:
          'Antigravity IDE installation was not found on this PC. TaskDock will not fall back to PowerShell, Command Prompt, or Windows Terminal.'
      });
    }
    return { folderResult, resultByCommandId };
  }

  if (!companionStatus.installed) {
    const folderResult = await openProjectWindow();
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message:
          'TaskDock Companion extension is not installed in Antigravity IDE. Click "Install Companion Extension" in the Antigravity Terminal Commands section first; TaskDock will not fall back to external terminals.'
      });
    }
    return { folderResult, resultByCommandId };
  }

  // 3. Deduplicate any earlier pending/expired requests for this folder before queueing
  const now = Date.now();
  const targetProjectFolder = projectFolder.path.trim();
  const queueState = prepareFolderRequestQueue(requestsDir, targetProjectFolder, now);
  if (queueState.blockedByActiveClaim) {
    const folderName = projectFolder.label?.trim() || targetProjectFolder;
    const folderResult: ResourceLaunchResult = {
      resourceId: projectFolder.id,
      resourceType: 'antigravity_folder',
      displayName: folderName,
      target: targetProjectFolder,
      status: 'pending',
      message: `An earlier terminal-command request for "${folderName}" is already claimed by Antigravity IDE. Check the Antigravity window before retrying.`
    };
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'pending',
        message: `An earlier request for this project folder is already claimed and being dispatched by Antigravity IDE. Check the Antigravity integrated terminal before retrying "${cmd.label}" to avoid duplicate terminals.`
      });
    }
    return { folderResult, resultByCommandId };
  }

  // 4. Queue local handoff request under %LOCALAPPDATA%\TaskDock\terminal-requests\ BEFORE opening window
  const requestId = crypto.randomUUID();
  const payload: CompanionTerminalRequestPayload = {
    requestId,
    targetProjectFolder,
    commands: validCommands.map((cmd) => ({
      id: cmd.id,
      name: cmd.label,
      cwd: cmd.workingFolder.trim(),
      command: cmd.command.trim()
    })),
    createdAt: now,
    expiresAt: now + requestTtlMs
  };

  let requestPath: string;
  try {
    requestPath = writeRequestAtomic(requestsDir, payload);
  } catch (err) {
    const folderResult = await openProjectWindow();
    const reason = err instanceof Error ? err.message : String(err);
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Failed to queue terminal command "${cmd.label}" for Antigravity IDE: ${reason}`
      });
    }
    return { folderResult, resultByCommandId };
  }

  // 5. Open the associated Antigravity IDE project folder in a new window
  const folderResult = await openProjectWindow();
  if (folderResult.status === 'error') {
    try {
      writeCancelMarkerAtomic(requestsDir, requestId, 'folder_open_failed');
    } catch {
      // Best-effort cancellation marker
    }
    cleanupFileBestEffort(requestPath);
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Could not run "${cmd.label}" because its associated Antigravity project folder failed to open: ${folderResult.message}`
      });
    }
    return { folderResult, resultByCommandId };
  }

  return {
    folderResult,
    resultByCommandId,
    pendingWait: {
      requestId,
      requestPath,
      ackPath: path.join(requestsDir, `ack-${requestId}.json`),
      requestsDir,
      projectFolder,
      commands,
      validCommands,
      ackTimeoutMs,
      pollIntervalMs,
      sleep
    }
  };
}

/**
 * Phase 2 (terminal ack only): waits for companion extension acknowledgement, handling
 * timeouts, late claims, cancellation markers, Workspace Trust pending, and omitted entries.
 */
export async function awaitAntigravityCommandGroupAck(
  dispatched: DispatchedAntigravityCommandGroup
): Promise<{
  folderResult: ResourceLaunchResult;
  commandResults: ResourceLaunchResult[];
}> {
  const { folderResult, resultByCommandId, pendingWait } = dispatched;
  if (!pendingWait) {
    return {
      folderResult,
      commandResults: Array.from(resultByCommandId.values())
    };
  }

  const {
    requestId,
    requestPath,
    ackPath,
    requestsDir,
    projectFolder,
    commands,
    validCommands,
    ackTimeoutMs,
    pollIntervalMs,
    sleep
  } = pendingWait;

  const deadline = Date.now() + ackTimeoutMs;
  let ack: CompanionTerminalAckPayload | null = null;

  while (Date.now() <= deadline) {
    ack = readAckIfPresent(ackPath);
    if (ack) {
      break;
    }
    await sleep(pollIntervalMs);
  }

  if (!ack) {
    // Write cancellation marker first so an unclaimed request cannot execute after timeout
    try {
      writeCancelMarkerAtomic(requestsDir, requestId, 'ack_timeout');
    } catch {
      // Proceed to unlink attempt below
    }

    // Check one final time in case a late acknowledgement arrived just after the deadline
    const lateAck = readAckIfPresent(ackPath);
    if (lateAck) {
      ack = lateAck;
    } else {
      const removal = tryRemoveFile(requestPath);
      const mayAlreadyBeClaimed =
        removal !== 'removed' || hasActiveClaimForRequestId(requestsDir, requestId);
      const timeoutSeconds = Math.max(1, Math.round(ackTimeoutMs / 1000));

      for (const cmd of validCommands) {
        if (mayAlreadyBeClaimed) {
          resultByCommandId.set(cmd.id, {
            resourceId: cmd.id,
            resourceType: 'antigravity_command',
            displayName: cmd.label,
            target: `${cmd.workingFolder} — ${cmd.command}`,
            status: 'pending',
            message: `Outcome unconfirmed: Antigravity IDE did not finish acknowledging "${cmd.label}" within ${timeoutSeconds}s, and the request may already be claimed or dispatched. Check the Antigravity integrated terminal before retrying to avoid duplicate terminals. TaskDock does not monitor command output, completion, or exit code.`
          });
        } else {
          resultByCommandId.set(cmd.id, {
            resourceId: cmd.id,
            resourceType: 'antigravity_command',
            displayName: cmd.label,
            target: `${cmd.workingFolder} — ${cmd.command}`,
            status: 'error',
            message: `Antigravity IDE did not acknowledge "${cmd.label}" within ${timeoutSeconds}s, so the pending request was cancelled before execution. Confirm Workspace Trust is granted (or reload Antigravity IDE after installing the companion extension) before retrying. TaskDock will not fall back to external terminals.`
          });
        }
      }
      return {
        folderResult,
        commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
      };
    }
  }

  if (ack.status === 'awaiting_workspace_trust') {
    // Keep requestPath alive (until TTL or retry) so granting Workspace Trust runs it cleanly
    cleanupFileBestEffort(ackPath);
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'pending',
        message: `Waiting for Antigravity Workspace Trust for "${projectFolder.path}". Trust that folder in Antigravity IDE to send "${cmd.label}" automatically. TaskDock never bypasses Workspace Trust, and this request stays pending until trusted, superseded, or expired.`
      });
    }
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  // Final ack received -> clean up ack file
  cleanupFileBestEffort(ackPath);
  applyAckResults(ack, validCommands, resultByCommandId);

  return {
    folderResult,
    commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
  };
}

/**
 * Runs a group of Antigravity integrated-terminal commands belonging to a single
 * Antigravity project folder using TaskDock's first-party companion extension and
 * local handoff files under %LOCALAPPDATA%\TaskDock\terminal-requests\.
 *
 * Strictly enforces approved scope boundaries:
 * - Never falls back to external PowerShell, Command Prompt, or Windows Terminal.
 * - Never writes any files into user project folders.
 * - Respects Antigravity Workspace Trust and reports pending trust without bypassing it.
 * - Prevents duplicate execution on retries and reports unconfirmed late claims truthfully.
 */
export async function launchAntigravityCommandGroup(
  projectFolder: AntigravityFolderResource,
  commands: readonly AntigravityCommandResource[],
  openProjectWindow: () => Promise<ResourceLaunchResult>,
  deps: AntigravityCommandLauncherDeps = {}
): Promise<{
  folderResult: ResourceLaunchResult;
  commandResults: ResourceLaunchResult[];
}> {
  const dispatched = await dispatchAntigravityCommandGroup(
    projectFolder,
    commands,
    openProjectWindow,
    deps
  );
  return awaitAntigravityCommandGroupAck(dispatched);
}
