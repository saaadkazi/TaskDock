import type {
  CreatedWordDocumentInfo,
  WorkspaceLaunchRequest,
  WorkspaceLaunchSummary
} from '../../shared/launchApi';
import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type {
  BrowserLinkResource,
  ValidationResult,
  WorkspaceResource
} from '../../shared/types';
import { isBrowserLink } from '../../shared/validation';
import { ConfigPersistenceError, type ConfigStore } from '../storage/configStore';
import { launchBrowserLinks, type ChromeLauncherDeps } from './chromeLauncher';
import {
  launchLocalResource,
  type LocalLaunchableResource,
  type LocalLauncherDeps
} from './localResourceLauncher';
import {
  launchWordTemplate,
  WORD_TEMPLATE_RESOURCE_ID,
  type WordTemplateLauncherDeps
} from './wordTemplateLauncher';

export interface WorkspaceOrchestratorDeps {
  localDeps?: LocalLauncherDeps;
  chromeDeps?: ChromeLauncherDeps;
  wordDeps?: WordTemplateLauncherDeps;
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
 *   and optional Word template generation/opening (Phase 10).
 * - Non-aborting: if any item fails, all remaining valid selected items still launch.
 * - Never creates a Word document when no template is configured or when the template
 *   is not selected in `Open Selected` mode.
 * - Never falls back silently to Chrome's Default profile or deletes/modifies user files.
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

  const selectedResources: WorkspaceResource[] =
    request.mode === 'all'
      ? [...workspace.resources]
      : workspace.resources.filter((res) => new Set(request.selectedResourceIds).has(res.id));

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
  const localResources: LocalLaunchableResource[] = [];
  const browserLinks: BrowserLinkResource[] = [];

  for (const resource of selectedResources) {
    if (isBrowserLink(resource)) {
      browserLinks.push(resource);
    } else if (isLocalLaunchable(resource)) {
      localResources.push(resource);
    }
  }

  // 1. Launch local resources independently (one failure must never stop others)
  for (const resource of localResources) {
    try {
      const result = await launchLocalResource(resource, deps.localDeps);
      resultById.set(resource.id, result);
    } catch (err) {
      resultById.set(resource.id, {
        resourceId: resource.id,
        resourceType: resource.type,
        displayName: resource.label?.trim() || resource.path,
        target: resource.path,
        status: 'error',
        message: `Unexpected error launching "${resource.label?.trim() || resource.path}": ${formatErrorReason(err)}`
      });
    }
  }

  // 2. Launch selected Chrome browser links grouped by configured profile (no silent Default fallback)
  if (browserLinks.length > 0) {
    try {
      const linkResults = await launchBrowserLinks(browserLinks, config.accounts, deps.chromeDeps);
      for (const result of linkResults) {
        resultById.set(result.resourceId, result);
      }
    } catch (err) {
      const reason = formatErrorReason(err);
      for (const link of browserLinks) {
        resultById.set(link.id, {
          resourceId: link.id,
          resourceType: 'browser_link',
          displayName: link.label?.trim() || link.url,
          target: link.url,
          status: 'error',
          message: `Unexpected error launching "${link.label?.trim() || link.url}": ${reason}`
        });
      }
    }
  }

  const orderedResults: ResourceLaunchResult[] = [];
  for (const resource of selectedResources) {
    const res = resultById.get(resource.id);
    if (res) {
      orderedResults.push(res);
    }
  }

  // 3. Optional Word template: only run when configured and included in this launch
  let createdWordDocument: CreatedWordDocumentInfo | undefined;
  if (shouldLaunchWordTemplate && workspace.wordTemplate) {
    let wordResult: ResourceLaunchResult | null = null;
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
      orderedResults.push(wordResult);
      if (wordResult.createdFileName && wordResult.createdFilePath) {
        createdWordDocument = {
          fileName: wordResult.createdFileName,
          filePath: wordResult.createdFilePath,
          openedInWord: wordResult.status === 'success'
        };
      }
    }
  }

  const succeededCount = orderedResults.filter((item) => item.status === 'success').length;
  const failedCount = orderedResults.length - succeededCount;

  return {
    ok: true,
    value: {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      mode: request.mode,
      results: orderedResults,
      succeededCount,
      failedCount,
      ...(createdWordDocument ? { createdWordDocument } : {})
    }
  };
}
