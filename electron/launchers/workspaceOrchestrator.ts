 import type {
  CreatedWordDocumentInfo,
  WorkspaceLaunchRequest,
  WorkspaceLaunchSummary
} from '../../shared/launchApi';
import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type {
  AntigravityCommandResource,
  AntigravityFolderResource,
  BrowserLinkResource,
  ValidationResult,
  WorkspaceResource
} from '../../shared/types';
import {
  isAntigravityCommand,
  isAntigravityFolder,
  isBrowserLink
} from '../../shared/validation';
import { ConfigPersistenceError, type ConfigStore } from '../storage/configStore';
import {
  awaitAntigravityCommandGroupAck,
  dispatchAntigravityCommandGroup,
  type AntigravityCommandLauncherDeps,
  type DispatchedAntigravityCommandGroup
} from './antigravityCommandLauncher';
import { type LaunchVoiceCoordinator } from '../voice/launchVoiceCoordinator';
import { launchBrowserLinks, type ChromeLauncherDeps } from './chromeLauncher';
import {
  launchAntigravityFolder,
  launchLocalResource,
  type LocalLaunchableResource,
  type LocalLauncherDeps
} from './localResourceLauncher';
import {
  launchWordTemplate,
  WORD_TEMPLATE_RESOURCE_ID,
  type WordTemplateLauncherDeps
} from './wordTemplateLauncher';

export interface NonTerminalCompleteInfo {
  workspaceId: string;
  workspaceName: string;
  nonTerminalFailedCount: number;
}

export interface WorkspaceOrchestratorDeps {
  localDeps?: LocalLauncherDeps;
  chromeDeps?: ChromeLauncherDeps;
  wordDeps?: WordTemplateLauncherDeps;
  antigravityCommandDeps?: AntigravityCommandLauncherDeps;
  voiceCoordinator?: LaunchVoiceCoordinator;
  onNonTerminalComplete?: (info: NonTerminalCompleteInfo) => void;
}

function formatErrorReason(err: unknown): string {
  if (err instanceof ConfigPersistenceError) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return String(err);
}

function isLocalLaunchable(resource: WorkspaceResource): resource is LocalLaunchableResource {
  return (
    resource.type === 'plain_folder' ||
    resource.type === 'antigravity_folder' ||
    resource.type === 'local_file' ||
    resource.type === 'desktop_app'
  );
}

/**
 * Orchestrates workspace launching for both `Open All` (default) and `Open Selected`.
 * - Integrates local resource launching (Phase 8), Chrome profile link launching (Phase 9),
 *   optional Word template generation/opening (Phase 10), and Antigravity integrated-terminal
 *   commands via the explicit first-party companion extension (Phase 15).
 * - Confirmed Phase 15 Open Selected dependency rule: if `Open Selected` includes an
 *   Antigravity terminal command without selecting its associated Antigravity project folder,
 *   TaskDock automatically opens that project folder in a new Antigravity IDE window as a
 *   required dependency and reports that dependency clearly in Launch Results.
 * - Non-aborting: if any item fails, all remaining valid selected items still launch.
 * - Never creates a Word document when unconfigured or unselected, never falls back silently
 *   to Chrome's Default profile, never falls back to external PowerShell/CMD/Windows Terminal,
 *   and never deletes or modifies user files/project folders.
 */
export async function launchWorkspace(
  request: WorkspaceLaunchRequest,
  store: ConfigStore,
  deps: WorkspaceOrchestratorDeps = {}
): Promise<ValidationResult<WorkspaceLaunchSummary>> {
  let config;
  try {
    config = store.load();
  } catch (err) {
    return { ok: false, error: formatErrorReason(err) };
  }

  const workspace = config.workspaces.find((ws) => ws.id === request.workspaceId);
  if (!workspace) {
    return {
      ok: false,
      error: 'Selected workspace was not found in local configuration.'
    };
  }

  const selectedIdSet =
    request.mode === 'selected' ? new Set(request.selectedResourceIds) : null;

  const selectedResources: WorkspaceResource[] =
    request.mode === 'all'
      ? [...workspace.resources]
      : workspace.resources.filter((res) => selectedIdSet!.has(res.id));

  const shouldLaunchWordTemplate =
    workspace.wordTemplate !== null &&
    (request.mode === 'all' || request.includeWordTemplate);

  if (selectedResources.length === 0 && !shouldLaunchWordTemplate) {
    return {
      ok: false,
      error:
        request.mode === 'all'
          ? `Workspace "${workspace.name}" has no configured items to open.`
          : 'Select at least one item before using Open Selected.'
    };
  }

  const resultById = new Map<string, ResourceLaunchResult>();
  const antigravityFoldersById = new Map<string, AntigravityFolderResource>(
    workspace.resources.filter(isAntigravityFolder).map((folder) => [folder.id, folder])
  );

  const selectedCommands: AntigravityCommandResource[] = [];
  const commandsByFolderId = new Map<string, AntigravityCommandResource[]>();

  for (const resource of selectedResources) {
    if (isAntigravityCommand(resource)) {
      selectedCommands.push(resource);
      const list = commandsByFolderId.get(resource.antigravityFolderId) ?? [];
      list.push(resource);
      commandsByFolderId.set(resource.antigravityFolderId, list);
    }
  }

  // Track Antigravity folders automatically added as a required dependency in Open Selected mode
  const autoDependencyFolderIds: string[] = [];
  const dependencyNoteByFolderId = new Map<string, string>();
  if (request.mode === 'selected') {
    for (const [folderId, cmds] of commandsByFolderId.entries()) {
      if (!selectedIdSet!.has(folderId) && antigravityFoldersById.has(folderId)) {
        autoDependencyFolderIds.push(folderId);
        const cmdNames = cmds.map((c) => c.label).join(', ');
        dependencyNoteByFolderId.set(
          folderId,
          `Opened automatically in a new Antigravity IDE window as a required dependency for selected terminal command(s): ${cmdNames}.`
        );
      }
    }
  }

  const localResourcesWithoutCommands: LocalLaunchableResource[] = [];
  const browserLinks: BrowserLinkResource[] = [];

  for (const resource of selectedResources) {
    if (isBrowserLink(resource)) {
      browserLinks.push(resource);
    } else if (isLocalLaunchable(resource)) {
      // Antigravity folders with selected commands are launched together with their queued request
      if (resource.type === 'antigravity_folder' && commandsByFolderId.has(resource.id)) {
        continue;
      }
      localResourcesWithoutCommands.push(resource);
    }
  }

  // Start optional local opening voice announcement immediately & non-blockingly
  const voiceSession = deps.voiceCoordinator?.beginWorkspaceLaunch(
    workspace,
    config.voiceSettings
  );

  // Track non-terminal results separately so terminal pending/failures never drive voice failure line
  let nonTerminalFailedCount = 0;
  const recordNonTerminalResult = (result: ResourceLaunchResult) => {
    if (result.resourceType !== 'antigravity_command' && result.status === 'error') {
      nonTerminalFailedCount += 1;
    }
  };

  // 1. Launch standard local resources independently
  for (const resource of localResourcesWithoutCommands) {
    try {
      const result = await launchLocalResource(resource, deps.localDeps);
      resultById.set(resource.id, result);
      recordNonTerminalResult(result);
    } catch (err) {
      const failure: ResourceLaunchResult = {
        resourceId: resource.id,
        resourceType: resource.type,
        displayName: resource.label?.trim() || resource.path,
        target: resource.path,
        status: 'error',
        message: `Unexpected error launching "${resource.label?.trim() || resource.path}": ${formatErrorReason(err)}`
      };
      resultById.set(resource.id, failure);
      recordNonTerminalResult(failure);
    }
  }

  // 2. Dispatch Antigravity project folder opens + queue requests WITHOUT waiting on 45s terminal ack
  const pendingTerminalGroups: Array<{
    projectFolder: AntigravityFolderResource;
    cmds: AntigravityCommandResource[];
    depNote?: string;
    dispatched: DispatchedAntigravityCommandGroup;
  }> = [];

  for (const [folderId, cmds] of commandsByFolderId.entries()) {
    const projectFolder = antigravityFoldersById.get(folderId);
    if (!projectFolder) {
      for (const cmd of cmds) {
        resultById.set(cmd.id, {
          resourceId: cmd.id,
          resourceType: 'antigravity_command',
          displayName: cmd.label,
          target: `${cmd.workingFolder} — ${cmd.command}`,
          status: 'error',
          message: `Associated Antigravity project folder ("${folderId}") was not found in workspace "${workspace.name}".`
        });
      }
      continue;
    }

    const depNote = dependencyNoteByFolderId.get(folderId);
    try {
      const dispatched = await dispatchAntigravityCommandGroup(
        projectFolder,
        cmds,
        async () => {
          const baseResult = await launchAntigravityFolder(projectFolder, deps.localDeps);
          return depNote ? { ...baseResult, dependencyNote: depNote } : baseResult;
        },
        deps.antigravityCommandDeps
      );
      resultById.set(projectFolder.id, dispatched.folderResult);
      recordNonTerminalResult(dispatched.folderResult);
      pendingTerminalGroups.push({ projectFolder, cmds, depNote, dispatched });
    } catch (err) {
      const reason = formatErrorReason(err);
      if (!resultById.has(projectFolder.id)) {
        const failure: ResourceLaunchResult = {
          resourceId: projectFolder.id,
          resourceType: 'antigravity_folder',
          displayName: projectFolder.label?.trim() || projectFolder.path,
          target: projectFolder.path,
          status: 'error',
          message: `Unexpected error launching Antigravity folder: ${reason}`,
          ...(depNote ? { dependencyNote: depNote } : {})
        };
        resultById.set(projectFolder.id, failure);
        recordNonTerminalResult(failure);
      }
      for (const cmd of cmds) {
        resultById.set(cmd.id, {
          resourceId: cmd.id,
          resourceType: 'antigravity_command',
          displayName: cmd.label,
          target: `${cmd.workingFolder} — ${cmd.command}`,
          status: 'error',
          message: `Unexpected error running Antigravity command "${cmd.label}": ${reason}`
        });
      }
    }
  }

  // 3. Launch selected Chrome browser links grouped by configured profile (not blocked by terminal ack)
  if (browserLinks.length > 0) {
    try {
      const linkResults = await launchBrowserLinks(browserLinks, config.accounts, deps.chromeDeps);
      for (const result of linkResults) {
        resultById.set(result.resourceId, result);
        recordNonTerminalResult(result);
      }
    } catch (err) {
      const reason = formatErrorReason(err);
      for (const link of browserLinks) {
        const failure: ResourceLaunchResult = {
          resourceId: link.id,
          resourceType: 'browser_link',
          displayName: link.label?.trim() || link.url,
          target: link.url,
          status: 'error',
          message: `Unexpected error launching "${link.label?.trim() || link.url}": ${reason}`
        };
        resultById.set(link.id, failure);
        recordNonTerminalResult(failure);
      }
    }
  }

  // 4. Optional Word template: dispatch before awaiting terminal ack so Word never waits 45s
  let createdWordDocument: CreatedWordDocumentInfo | undefined;
  let wordResult: ResourceLaunchResult | null = null;
  if (shouldLaunchWordTemplate && workspace.wordTemplate) {
    try {
      wordResult = await launchWordTemplate(workspace.wordTemplate, deps.wordDeps);
    } catch (err) {
      wordResult = {
        resourceId: WORD_TEMPLATE_RESOURCE_ID,
        resourceType: 'word_template',
        displayName:
          workspace.wordTemplate.namingMode === 'custom' &&
          workspace.wordTemplate.customOutputName?.trim()
            ? workspace.wordTemplate.customOutputName.trim()
            : workspace.wordTemplate.masterPath,
        target: workspace.wordTemplate.masterPath,
        status: 'error',
        message: `Unexpected error processing Word template: ${formatErrorReason(err)}`
      };
    }

    if (wordResult) {
      recordNonTerminalResult(wordResult);
      if (wordResult.createdFileName && wordResult.createdFilePath) {
        createdWordDocument = {
          fileName: wordResult.createdFileName,
          filePath: wordResult.createdFilePath,
          openedInWord: wordResult.status === 'success'
        };
      }
    }
  }

  // All non-terminal launch actions are now dispatched -> signal Voice & callback BEFORE awaiting 45s terminal ack
  try {
    deps.onNonTerminalComplete?.({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      nonTerminalFailedCount
    });
  } catch {
    // Callback errors must never affect launching
  }
  voiceSession?.notifyNonTerminalComplete(nonTerminalFailedCount);

  // 5. Independently await Antigravity companion terminal acknowledgements (preserving safety & results)
  for (const group of pendingTerminalGroups) {
    try {
      const { folderResult, commandResults } = await awaitAntigravityCommandGroupAck(
        group.dispatched
      );
      resultById.set(group.projectFolder.id, folderResult);
      for (const cmdResult of commandResults) {
        resultById.set(cmdResult.resourceId, cmdResult);
      }
    } catch (err) {
      const reason = formatErrorReason(err);
      for (const cmd of group.cmds) {
        resultById.set(cmd.id, {
          resourceId: cmd.id,
          resourceType: 'antigravity_command',
          displayName: cmd.label,
          target: `${cmd.workingFolder} — ${cmd.command}`,
          status: 'error',
          message: `Unexpected error awaiting Antigravity command "${cmd.label}": ${reason}`
        });
      }
    }
  }

  // Preserve deterministic workspace order, including any auto-opened Antigravity dependency folders
  const includedIds = new Set<string>([
    ...selectedResources.map((r) => r.id),
    ...autoDependencyFolderIds
  ]);
  const orderedResults: ResourceLaunchResult[] = [];
  for (const resource of workspace.resources) {
    if (!includedIds.has(resource.id)) continue;
    const res = resultById.get(resource.id);
    if (res) {
      orderedResults.push(res);
    }
  }
  if (wordResult) {
    orderedResults.push(wordResult);
  }

  const succeededCount = orderedResults.filter((item) => item.status === 'success').length;
  const pendingCount = orderedResults.filter((item) => item.status === 'pending').length;
  const failedCount = orderedResults.filter((item) => item.status === 'error').length;

  return {
    ok: true,
    value: {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      mode: request.mode,
      results: orderedResults,
      succeededCount,
      pendingCount,
      failedCount,
      ...(createdWordDocument ? { createdWordDocument } : {})
    }
  };
}
