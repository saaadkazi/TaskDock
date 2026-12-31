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

const DEFAULT_REQUEST_TTL_MS = 120_000;
const DEFAULT_ACK_TIMEOUT_MS = 12_000;
const DEFAULT_POLL_INTERVAL_MS = 150;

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

function writeRequestAtomic(
  requestsDir: string,
  payload: CompanionTerminalRequestPayload
): string {
  fs.mkdirSync(requestsDir, { recursive: true });
  const finalPath = path.join(requestsDir, `request-${payload.requestId}.json`);
  const tmpPath = `${finalPath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpPath, finalPath);
  return finalPath;
}

function readAckIfPresent(ackPath: string): CompanionTerminalAckPayload | null {
  if (!fs.existsSync(ackPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(ackPath, 'utf-8');
    return JSON.parse(raw) as CompanionTerminalAckPayload;
  } catch {
    return null;
  }
}

function cleanupFileBestEffort(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Runs a group of Antigravity integrated-terminal commands belonging to a single
 * Antigravity project folder using TaskDock's first-party companion extension and
 * local handoff files under %LOCALAPPDATA%\TaskDock\terminal-requests\.
 *
 * Strictly enforces approved scope boundaries:
 * - Never falls back to external PowerShell, Command Prompt, or Windows Terminal.
 * - Never writes any files into user project folders.
 * - Respects Antigravity Workspace Trust and reports pending trust clearly without bypassing it.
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
  const statPath = deps.statPath ?? defaultStatPath;
  const requestsDir = (deps.getRequestsDir ?? (() => resolveTerminalRequestsDir(deps.baseEnv)))();
  const ackTimeoutMs = deps.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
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
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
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
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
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
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  // 3. Queue local handoff request under %LOCALAPPDATA%\TaskDock\terminal-requests\ BEFORE opening window
  const requestId = crypto.randomUUID();
  const now = Date.now();
  const payload: CompanionTerminalRequestPayload = {
    requestId,
    targetProjectFolder: projectFolder.path.trim(),
    commands: validCommands.map((cmd) => ({
      id: cmd.id,
      name: cmd.label,
      cwd: cmd.workingFolder.trim(),
      command: cmd.command.trim()
    })),
    createdAt: now,
    expiresAt: now + DEFAULT_REQUEST_TTL_MS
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
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  // 4. Open the associated Antigravity IDE project folder in a new window
  const folderResult = await openProjectWindow();
  if (folderResult.status === 'error') {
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
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  // 5. Wait for companion extension acknowledgement (respecting Workspace Trust)
  const ackPath = path.join(requestsDir, `ack-${requestId}.json`);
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
    cleanupFileBestEffort(requestPath);
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Antigravity IDE did not acknowledge terminal command "${cmd.label}" within ${Math.round(ackTimeoutMs / 1000)}s. Confirm Workspace Trust is granted in Antigravity IDE (or reload Antigravity IDE after installing the companion extension); TaskDock will not fall back to external terminals.`
      });
    }
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  if (ack.status === 'awaiting_workspace_trust') {
    // Keep requestPath alive (until TTL) so granting Workspace Trust in Antigravity IDE runs it cleanly!
    cleanupFileBestEffort(ackPath);
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Antigravity Workspace Trust is pending for "${projectFolder.path}". Trust the folder in Antigravity IDE to run "${cmd.label}"; TaskDock never bypasses Workspace Trust.`
      });
    }
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  // Final ack received -> clean up ack file
  cleanupFileBestEffort(ackPath);

  if (ack.status === 'error') {
    for (const cmd of validCommands) {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Antigravity companion extension failed to run "${cmd.label}": ${ack.error ?? 'Unknown error.'}`
      });
    }
    return {
      folderResult,
      commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
    };
  }

  const perCmdAck = new Map((ack.commandResults ?? []).map((entry) => [entry.id, entry]));
  for (const cmd of validCommands) {
    const entry = perCmdAck.get(cmd.id);
    if (entry && entry.status === 'error') {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'error',
        message: `Failed to start Antigravity terminal "${cmd.label}": ${entry.error ?? 'Unknown error.'}`
      });
    } else {
      resultByCommandId.set(cmd.id, {
        resourceId: cmd.id,
        resourceType: 'antigravity_command',
        displayName: cmd.label,
        target: `${cmd.workingFolder} — ${cmd.command}`,
        status: 'success',
        message: `Started "${cmd.command}" in Antigravity integrated terminal "${cmd.label}" (${cmd.workingFolder}).`
      });
    }
  }

  return {
    folderResult,
    commandResults: commands.map((cmd) => resultByCommandId.get(cmd.id)!)
  };
}
