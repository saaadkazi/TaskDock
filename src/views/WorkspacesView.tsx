import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AccountSummary, AccountsApi } from '../../shared/accountsApi';
import type { CompanionApi, CompanionExtensionStatus } from '../../shared/companionApi';
import type {
  LaunchApi,
  ShortcutLaunchEvent,
  WorkspaceLaunchSummary
} from '../../shared/launchApi';
import type { DesktopShortcutStatus, WorkspacesApi } from '../../shared/workspacesApi';
import type {
  AntigravityCommandResource,
  AntigravityFolderResource,
  BrowserLinkResource,
  DesktopAppResource,
  LocalFileResource,
  PlainFolderResource,
  WordTemplateConfig,
  Workspace,
  WorkspaceResourceInput
} from '../../shared/types';
import {
  isAntigravityCommand,
  isAntigravityFolder,
  isBrowserLink,
  validateResourceInput,
  validateWorkspaceName
} from '../../shared/validation';
import { AntigravityCommandsSection } from '../components/AntigravityCommandsSection';
import { BrowserLinksSection } from '../components/BrowserLinksSection';
import { LaunchResultsPanel } from '../components/LaunchResultsPanel';
import { WordTemplateSection } from '../components/WordTemplateSection';

type LocalResource =
  | PlainFolderResource
  | AntigravityFolderResource
  | LocalFileResource
  | DesktopAppResource;

type LocalResourceType = LocalResource['type'];

interface WorkspacesViewProps {
  workspacesApi?: WorkspacesApi;
  accountsApi?: AccountsApi;
  launchApi?: LaunchApi;
  companionApi?: CompanionApi;
  initialSelectedWorkspaceId?: string | null;
  onSelectedWorkspaceChange?: (workspaceId: string | null) => void;
  incomingShortcutEvent?: ShortcutLaunchEvent | null;
  onShortcutEventConsumed?: () => void;
  onNavigateToAccounts?: () => void;
}

interface ResourceMeta {
  title: string;
  badge: string;
  targetDescription: string;
  pathLabel: string;
  pathPlaceholder: string;
  browseLabel: string;
  isAntigravity?: boolean;
}

const RESOURCE_META: Record<LocalResourceType, ResourceMeta> = {
  plain_folder: {
    title: 'Plain Local Folder',
    badge: 'File Explorer Folder',
    targetDescription: 'Opens in Windows File Explorer',
    pathLabel: 'Folder path',
    pathPlaceholder: 'Select or enter a local folder path',
    browseLabel: 'Browse Folder...'
  },
  antigravity_folder: {
    title: 'Antigravity Project Folder',
    badge: 'Antigravity IDE Project',
    targetDescription: 'Opens in Antigravity IDE (new window)',
    pathLabel: 'Antigravity project folder path',
    pathPlaceholder: 'Select or enter a local project folder for Antigravity IDE',
    browseLabel: 'Browse Folder...',
    isAntigravity: true
  },
  local_file: {
    title: 'Local File',
    badge: 'Local File',
    targetDescription: 'Opens with its default Windows application',
    pathLabel: 'File path',
    pathPlaceholder: 'Select or enter a local file path',
    browseLabel: 'Browse File...'
  },
  desktop_app: {
    title: 'Existing Desktop App',
    badge: 'Desktop App (.exe / .lnk)',
    targetDescription: 'Launches an existing Windows .exe or .lnk shortcut',
    pathLabel: 'Application or shortcut path (.exe / .lnk)',
    pathPlaceholder: 'Select or enter an existing .exe or .lnk path',
    browseLabel: 'Browse App...'
  }
};

function isLocalResource(resource: Workspace['resources'][number]): resource is LocalResource {
  return (
    resource.type === 'plain_folder' ||
    resource.type === 'antigravity_folder' ||
    resource.type === 'local_file' ||
    resource.type === 'desktop_app'
  );
}

export function WorkspacesView({
  workspacesApi,
  accountsApi,
  launchApi,
  companionApi,
  initialSelectedWorkspaceId = null,
  onSelectedWorkspaceChange,
  incomingShortcutEvent = null,
  onShortcutEventConsumed,
  onNavigateToAccounts
}: WorkspacesViewProps) {
  const api = workspacesApi ?? window.taskDock?.workspaces;
  const resolvedAccountsApi = accountsApi ?? window.taskDock?.accounts;
  const resolvedLaunchApi = launchApi ?? window.taskDock?.launch;
  const resolvedCompanionApi = companionApi ?? window.taskDock?.companion;

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState<boolean>(!resolvedAccountsApi);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(
    initialSelectedWorkspaceId
  );
  const [loading, setLoading] = useState<boolean>(Boolean(api));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Create workspace form
  const [isCreateOpen, setIsCreateOpen] = useState<boolean>(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState<string>('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [submittingWorkspace, setSubmittingWorkspace] = useState<boolean>(false);

  // Rename & delete selected workspace
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [renameInput, setRenameInput] = useState<string>('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmingDeleteWorkspace, setConfirmingDeleteWorkspace] = useState<boolean>(false);

  // Local resource add / edit form
  const [resourceFormType, setResourceFormType] = useState<LocalResourceType | null>(null);
  const [editingResourceId, setEditingResourceId] = useState<string | null>(null);
  const [resourcePathInput, setResourcePathInput] = useState<string>('');
  const [resourceLabelInput, setResourceLabelInput] = useState<string>('');
  const [resourceFormError, setResourceFormError] = useState<string | null>(null);
  const [submittingResource, setSubmittingResource] = useState<boolean>(false);

  // Launch orchestration & Open Selected state
  const [selectedResourceIds, setSelectedResourceIds] = useState<Set<string>>(() => new Set());
  const [wordTemplateSelected, setWordTemplateSelected] = useState<boolean>(false);
  const [launchingMode, setLaunchingMode] = useState<'all' | 'selected' | null>(null);
  const [launchSummary, setLaunchSummary] = useState<WorkspaceLaunchSummary | null>(null);

  // Phase 14: Optional workspace-specific Desktop shortcut state
  const [shortcutStatus, setShortcutStatus] = useState<DesktopShortcutStatus | null>(null);
  const [shortcutBusy, setShortcutBusy] = useState<boolean>(false);
  const [renameShortcutPrompt, setRenameShortcutPrompt] = useState<{
    workspaceId: string;
    workspaceName: string;
    currentFileName: string;
    expectedFileName: string;
  } | null>(null);
  const [deleteShortcutChecked, setDeleteShortcutChecked] = useState<boolean>(false);

  // Phase 15: Antigravity companion extension status (explicit & reversible)
  const [companionStatus, setCompanionStatus] = useState<CompanionExtensionStatus | null>(null);
  const [companionBusy, setCompanionBusy] = useState<boolean>(false);
  const [companionNotice, setCompanionNotice] = useState<string | null>(null);
  const [companionError, setCompanionError] = useState<string | null>(null);

  const loadWorkspaces = useCallback(
    async (preferredId?: string | null) => {
      if (!api) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      const result = await api.list();
      if (result.ok) {
        setWorkspaces(result.value);
        setSelectedWorkspaceId((current) => {
          const targetId = preferredId !== undefined ? preferredId : current;
          if (targetId && result.value.some((ws) => ws.id === targetId)) {
            return targetId;
          }
          return result.value[0]?.id ?? null;
        });
      } else {
        setLoadError(result.error);
      }
      setLoading(false);
    },
    [api]
  );

  const loadAccounts = useCallback(async () => {
    if (!resolvedAccountsApi) {
      setAccountsLoaded(true);
      return;
    }
    const result = await resolvedAccountsApi.list();
    if (result.ok) {
      setAccounts(result.value);
    }
    setAccountsLoaded(true);
  }, [resolvedAccountsApi]);

  const loadCompanionStatus = useCallback(async () => {
    if (!resolvedCompanionApi) {
      return;
    }
    const res = await resolvedCompanionApi.getStatus();
    if (res.ok) {
      setCompanionStatus(res.value);
    }
  }, [resolvedCompanionApi]);

  useEffect(() => {
    void loadWorkspaces();
    void loadAccounts();
    void loadCompanionStatus();
  }, [loadWorkspaces, loadAccounts, loadCompanionStatus]);

  useEffect(() => {
    onSelectedWorkspaceChange?.(selectedWorkspaceId);
  }, [selectedWorkspaceId, onSelectedWorkspaceChange]);

  const refreshShortcutStatus = useCallback(
    async (workspaceId: string | null) => {
      if (!workspaceId || !api?.getDesktopShortcutStatus) {
        setShortcutStatus(null);
        return;
      }
      const res = await api.getDesktopShortcutStatus(workspaceId);
      if (res.ok) {
        setShortcutStatus(res.value);
      } else {
        setShortcutStatus(null);
      }
    },
    [api]
  );

  useEffect(() => {
    void refreshShortcutStatus(selectedWorkspaceId);
  }, [selectedWorkspaceId, refreshShortcutStatus]);

  useEffect(() => {
    if (!incomingShortcutEvent) return;
    setActionError(null);
    setStatusMessage(null);
    void loadWorkspaces(incomingShortcutEvent.workspaceId).then(() => {
      if (incomingShortcutEvent.result.ok) {
        setLaunchSummary(incomingShortcutEvent.result.value);
      } else {
        setLaunchSummary(null);
        setActionError(incomingShortcutEvent.result.error);
      }
      onShortcutEventConsumed?.();
    });
  }, [incomingShortcutEvent, loadWorkspaces, onShortcutEventConsumed]);

  const selectedWorkspace =
    workspaces.find((ws) => ws.id === selectedWorkspaceId) ?? null;

  const localResources: LocalResource[] = selectedWorkspace
    ? selectedWorkspace.resources.filter(isLocalResource)
    : [];

  const browserLinks: BrowserLinkResource[] = selectedWorkspace
    ? selectedWorkspace.resources.filter(isBrowserLink)
    : [];

  const antigravityFolders: AntigravityFolderResource[] = selectedWorkspace
    ? selectedWorkspace.resources.filter(isAntigravityFolder)
    : [];

  const antigravityCommands: AntigravityCommandResource[] = selectedWorkspace
    ? selectedWorkspace.resources.filter(isAntigravityCommand)
    : [];

  const totalLaunchableCount = selectedWorkspace
    ? selectedWorkspace.resources.length + (selectedWorkspace.wordTemplate ? 1 : 0)
    : 0;

  const activeSelectedResourceIds = selectedWorkspace
    ? selectedWorkspace.resources
        .map((res) => res.id)
        .filter((id) => selectedResourceIds.has(id))
    : [];

  const isWordTemplateSelected = Boolean(selectedWorkspace?.wordTemplate && wordTemplateSelected);
  const selectedItemCount = activeSelectedResourceIds.length + (isWordTemplateSelected ? 1 : 0);

  const clearLaunchState = () => {
    setSelectedResourceIds(new Set());
    setWordTemplateSelected(false);
    setLaunchSummary(null);
  };

  const toggleResourceSelection = (resourceId: string) => {
    setSelectedResourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(resourceId)) {
        next.delete(resourceId);
      } else {
        next.add(resourceId);
      }
      return next;
    });
  };

  const handleSelectAllItems = () => {
    if (!selectedWorkspace) return;
    setSelectedResourceIds(new Set(selectedWorkspace.resources.map((res) => res.id)));
    setWordTemplateSelected(Boolean(selectedWorkspace.wordTemplate));
  };

  const handleClearSelection = () => {
    setSelectedResourceIds(new Set());
    setWordTemplateSelected(false);
  };

  const handleOpenAll = async () => {
    if (!selectedWorkspace) return;
    setActionError(null);
    setStatusMessage(null);

    if (!resolvedLaunchApi) {
      setActionError('Workspace launching is unavailable in this environment.');
      return;
    }

    setLaunchingMode('all');
    try {
      const result = await resolvedLaunchApi.launchWorkspace({
        workspaceId: selectedWorkspace.id,
        mode: 'all'
      });

      if (!result.ok) {
        setActionError(result.error);
        return;
      }

      setLaunchSummary(result.value);
    } catch (err) {
      setActionError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'An unexpected error occurred while launching this workspace.'
      );
    } finally {
      setLaunchingMode(null);
    }
  };

  const handleOpenSelected = async () => {
    if (!selectedWorkspace) return;
    setActionError(null);
    setStatusMessage(null);

    if (!resolvedLaunchApi) {
      setActionError('Workspace launching is unavailable in this environment.');
      return;
    }

    setLaunchingMode('selected');
    try {
      const result = await resolvedLaunchApi.launchWorkspace({
        workspaceId: selectedWorkspace.id,
        mode: 'selected',
        selectedResourceIds: activeSelectedResourceIds,
        includeWordTemplate: isWordTemplateSelected
      });

      if (!result.ok) {
        setActionError(result.error);
        return;
      }

      setLaunchSummary(result.value);
    } catch (err) {
      setActionError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'An unexpected error occurred while launching selected items.'
      );
    } finally {
      setLaunchingMode(null);
    }
  };

  const resetEditorSubforms = () => {
    setIsRenaming(false);
    setRenameInput('');
    setRenameError(null);
    setConfirmingDeleteWorkspace(false);
    setDeleteShortcutChecked(false);
    setRenameShortcutPrompt(null);
    setResourceFormType(null);
    setEditingResourceId(null);
    setResourcePathInput('');
    setResourceLabelInput('');
    setResourceFormError(null);
    setActionError(null);
  };

  const selectWorkspace = (workspaceId: string) => {
    setSelectedWorkspaceId(workspaceId);
    setStatusMessage(null);
    resetEditorSubforms();
    clearLaunchState();
  };

  const openCreateForm = () => {
    setIsCreateOpen(true);
    setNewWorkspaceName('');
    setCreateError(null);
    setStatusMessage(null);
    setActionError(null);
  };

  const closeCreateForm = () => {
    setIsCreateOpen(false);
    setNewWorkspaceName('');
    setCreateError(null);
  };

  const handleCreateWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreateError(null);
    setStatusMessage(null);

    const validated = validateWorkspaceName(newWorkspaceName);
    if (!validated.ok) {
      setCreateError(validated.error);
      return;
    }

    if (!api) {
      setCreateError('Local desktop storage is unavailable in this environment.');
      return;
    }

    setSubmittingWorkspace(true);
    const result = await api.create(validated.value);
    setSubmittingWorkspace(false);

    if (!result.ok) {
      setCreateError(result.error);
      return;
    }

    closeCreateForm();
    resetEditorSubforms();
    clearLaunchState();
    setStatusMessage(`Created workspace "${result.value.name}".`);
    await loadWorkspaces(result.value.id);
  };

  const openRenameForm = () => {
    if (!selectedWorkspace) return;
    setIsRenaming(true);
    setRenameInput(selectedWorkspace.name);
    setRenameError(null);
    setConfirmingDeleteWorkspace(false);
    setStatusMessage(null);
  };

  const handleRenameWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedWorkspace) return;
    setRenameError(null);
    setStatusMessage(null);

    const validated = validateWorkspaceName(renameInput);
    if (!validated.ok) {
      setRenameError(validated.error);
      return;
    }

    if (!api) {
      setRenameError('Local desktop storage is unavailable in this environment.');
      return;
    }

    setSubmittingWorkspace(true);
    const result = await api.rename(selectedWorkspace.id, validated.value);
    setSubmittingWorkspace(false);

    if (!result.ok) {
      setRenameError(result.error);
      return;
    }

    setIsRenaming(false);
    setStatusMessage(`Renamed workspace to "${result.value.name}".`);
    await loadWorkspaces(result.value.id);

    // Never silently modify an existing Desktop shortcut; offer explicit confirmation if one exists
    if (api.getDesktopShortcutStatus) {
      const scRes = await api.getDesktopShortcutStatus(result.value.id);
      if (scRes.ok) {
        setShortcutStatus(scRes.value);
        if (scRes.value.existsOnDisk && scRes.value.needsRenameUpdate && scRes.value.currentFileName) {
          setRenameShortcutPrompt({
            workspaceId: result.value.id,
            workspaceName: result.value.name,
            currentFileName: scRes.value.currentFileName,
            expectedFileName: scRes.value.expectedFileName
          });
        }
      }
    }
  };

  const handleCreateDesktopShortcut = async () => {
    if (!selectedWorkspace || !api?.createDesktopShortcut) {
      setActionError('Desktop shortcut creation is unavailable in this environment.');
      return;
    }
    setActionError(null);
    setStatusMessage(null);
    setRenameShortcutPrompt(null);
    setShortcutBusy(true);
    try {
      const result = await api.createDesktopShortcut(selectedWorkspace.id);
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setStatusMessage(
        `Created Desktop shortcut "${result.value.fileName}" at ${result.value.shortcutPath}.`
      );
      await loadWorkspaces(selectedWorkspace.id);
      await refreshShortcutStatus(selectedWorkspace.id);
    } finally {
      setShortcutBusy(false);
    }
  };

  const handleConfirmUpdateRenamedShortcut = async () => {
    if (!renameShortcutPrompt || !api?.updateDesktopShortcut) return;
    setActionError(null);
    setStatusMessage(null);
    setShortcutBusy(true);
    try {
      const result = await api.updateDesktopShortcut(renameShortcutPrompt.workspaceId);
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      const updatedWsId = renameShortcutPrompt.workspaceId;
      setRenameShortcutPrompt(null);
      setStatusMessage(
        `Updated Desktop shortcut to "${result.value.fileName}" at ${result.value.shortcutPath}.`
      );
      await loadWorkspaces(updatedWsId);
      await refreshShortcutStatus(updatedWsId);
    } finally {
      setShortcutBusy(false);
    }
  };

  const openDeleteWorkspacePrompt = async () => {
    if (!selectedWorkspace) return;
    setDeleteShortcutChecked(false);
    setRenameShortcutPrompt(null);
    await refreshShortcutStatus(selectedWorkspace.id);
    setConfirmingDeleteWorkspace(true);
  };

  const handleDeleteWorkspace = async () => {
    if (!selectedWorkspace || !api) return;
    setActionError(null);
    setStatusMessage(null);

    const deletedName = selectedWorkspace.name;
    const shortcutPathToRemove =
      deleteShortcutChecked && shortcutStatus?.existsOnDisk ? shortcutStatus.shortcutPath : null;
    const removedShortcutName = shortcutStatus?.currentFileName ?? null;

    setSubmittingWorkspace(true);
    const result = await api.delete(selectedWorkspace.id);
    if (!result.ok) {
      setSubmittingWorkspace(false);
      setActionError(result.error);
      return;
    }

    let shortcutRemovalNote = '';
    if (shortcutPathToRemove && api.removeDesktopShortcut) {
      const removeRes = await api.removeDesktopShortcut(shortcutPathToRemove, null);
      if (removeRes.ok) {
        shortcutRemovalNote = ` Also removed the TaskDock Desktop shortcut "${removedShortcutName ?? shortcutPathToRemove}".`;
      } else {
        setActionError(removeRes.error);
      }
    }

    setSubmittingWorkspace(false);
    resetEditorSubforms();
    clearLaunchState();
    setStatusMessage(
      `Deleted workspace "${deletedName}" from TaskDock. Local files and folders on disk were not modified.${shortcutRemovalNote}`
    );
    await loadWorkspaces(null);
  };

  const openAddResourceForm = (type: LocalResourceType) => {
    setResourceFormType(type);
    setEditingResourceId(null);
    setResourcePathInput('');
    setResourceLabelInput('');
    setResourceFormError(null);
    setConfirmingDeleteWorkspace(false);
    setStatusMessage(null);
  };

  const openEditResourceForm = (resource: LocalResource) => {
    setResourceFormType(resource.type);
    setEditingResourceId(resource.id);
    setResourcePathInput(resource.path);
    setResourceLabelInput(resource.label ?? '');
    setResourceFormError(null);
    setConfirmingDeleteWorkspace(false);
    setStatusMessage(null);
  };

  const closeResourceForm = () => {
    setResourceFormType(null);
    setEditingResourceId(null);
    setResourcePathInput('');
    setResourceLabelInput('');
    setResourceFormError(null);
  };

  const handleBrowsePath = async () => {
    if (!api || !resourceFormType) return;
    setResourceFormError(null);

    let selectedPath: string | null = null;
    if (resourceFormType === 'plain_folder' || resourceFormType === 'antigravity_folder') {
      selectedPath = await api.pickFolder();
    } else if (resourceFormType === 'local_file') {
      selectedPath = await api.pickFile();
    } else if (resourceFormType === 'desktop_app') {
      selectedPath = await api.pickDesktopApp();
    }

    if (selectedPath) {
      setResourcePathInput(selectedPath);
    }
  };

  const handleSaveResource = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedWorkspace || !resourceFormType) return;
    setResourceFormError(null);
    setStatusMessage(null);

    const candidate = {
      type: resourceFormType,
      path: resourcePathInput,
      label: resourceLabelInput.trim() ? resourceLabelInput : undefined
    };

    const validated = validateResourceInput(candidate, []);
    if (!validated.ok) {
      setResourceFormError(validated.error);
      return;
    }

    if (!api) {
      setResourceFormError('Local desktop storage is unavailable in this environment.');
      return;
    }

    setSubmittingResource(true);
    const result = editingResourceId
      ? await api.updateResource(selectedWorkspace.id, editingResourceId, validated.value)
      : await api.addResource(selectedWorkspace.id, validated.value);
    setSubmittingResource(false);

    if (!result.ok) {
      setResourceFormError(result.error);
      return;
    }

    const meta = RESOURCE_META[resourceFormType];
    const actionWord = editingResourceId ? 'Updated' : 'Added';
    closeResourceForm();
    setStatusMessage(`${actionWord} ${meta.title.toLowerCase()} in "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
  };

  const handleRemoveResource = async (resource: LocalResource) => {
    if (!selectedWorkspace || !api) return;
    setActionError(null);
    setStatusMessage(null);

    const result = await api.removeResource(selectedWorkspace.id, resource.id);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }

    if (editingResourceId === resource.id) {
      closeResourceForm();
    }
    setSelectedResourceIds((prev) => {
      const next = new Set(prev);
      next.delete(resource.id);
      return next;
    });
    setStatusMessage(
      `Removed "${resource.label ?? resource.path}" from "${selectedWorkspace.name}". The local item on disk was not deleted.`
    );
    await loadWorkspaces(selectedWorkspace.id);
  };

  const handleAddBrowserLink = async (
    input: WorkspaceResourceInput
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!selectedWorkspace || !api) {
      return { ok: false, error: 'Local desktop storage is unavailable in this environment.' };
    }
    setStatusMessage(null);
    const result = await api.addResource(selectedWorkspace.id, input);
    if (!result.ok) {
      return result;
    }
    setStatusMessage(`Added browser link to "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
    await loadAccounts();
    return { ok: true };
  };

  const handleUpdateBrowserLink = async (
    resourceId: string,
    input: WorkspaceResourceInput
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!selectedWorkspace || !api) {
      return { ok: false, error: 'Local desktop storage is unavailable in this environment.' };
    }
    setStatusMessage(null);
    const result = await api.updateResource(selectedWorkspace.id, resourceId, input);
    if (!result.ok) {
      return result;
    }
    setStatusMessage(`Updated browser link in "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
    await loadAccounts();
    return { ok: true };
  };

  const handleRemoveBrowserLink = async (resource: BrowserLinkResource) => {
    if (!selectedWorkspace || !api) return;
    setActionError(null);
    setStatusMessage(null);

    const result = await api.removeResource(selectedWorkspace.id, resource.id);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    setSelectedResourceIds((prev) => {
      const next = new Set(prev);
      next.delete(resource.id);
      return next;
    });
    setStatusMessage(
      `Removed browser link "${resource.label ?? resource.url}" from "${selectedWorkspace.name}".`
    );
    await loadWorkspaces(selectedWorkspace.id);
    await loadAccounts();
  };

  const handleInstallCompanion = async () => {
    if (!resolvedCompanionApi) return;
    setCompanionError(null);
    setCompanionNotice(null);
    setCompanionBusy(true);
    try {
      const res = await resolvedCompanionApi.install();
      if (!res.ok) {
        setCompanionError(res.error);
        return;
      }
      setCompanionStatus(res.value);
      setCompanionNotice(
        'Installed TaskDock Companion extension in Antigravity IDE. New Antigravity windows will activate it automatically (reload any already-open window if needed).'
      );
    } finally {
      setCompanionBusy(false);
    }
  };

  const handleUninstallCompanion = async () => {
    if (!resolvedCompanionApi) return;
    setCompanionError(null);
    setCompanionNotice(null);
    setCompanionBusy(true);
    try {
      const res = await resolvedCompanionApi.uninstall();
      if (!res.ok) {
        setCompanionError(res.error);
        return;
      }
      setCompanionStatus(res.value);
      setCompanionNotice('Uninstalled TaskDock Companion extension from Antigravity IDE.');
    } finally {
      setCompanionBusy(false);
    }
  };

  const handleAddAntigravityCommand = async (
    input: WorkspaceResourceInput
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!selectedWorkspace || !api) {
      return { ok: false, error: 'Local desktop storage is unavailable in this environment.' };
    }
    setStatusMessage(null);
    const result = await api.addResource(selectedWorkspace.id, input);
    if (!result.ok) {
      return result;
    }
    setStatusMessage(`Added Antigravity terminal command to "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
    return { ok: true };
  };

  const handleUpdateAntigravityCommand = async (
    resourceId: string,
    input: WorkspaceResourceInput
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!selectedWorkspace || !api) {
      return { ok: false, error: 'Local desktop storage is unavailable in this environment.' };
    }
    setStatusMessage(null);
    const result = await api.updateResource(selectedWorkspace.id, resourceId, input);
    if (!result.ok) {
      return result;
    }
    setStatusMessage(`Updated Antigravity terminal command in "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
    return { ok: true };
  };

  const handleRemoveAntigravityCommand = async (command: AntigravityCommandResource) => {
    if (!selectedWorkspace || !api) return;
    setActionError(null);
    setStatusMessage(null);
    const result = await api.removeResource(selectedWorkspace.id, command.id);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    setSelectedResourceIds((prev) => {
      const next = new Set(prev);
      next.delete(command.id);
      return next;
    });
    setStatusMessage(
      `Removed Antigravity terminal command "${command.label}" from "${selectedWorkspace.name}".`
    );
    await loadWorkspaces(selectedWorkspace.id);
  };

  const handleSaveWordTemplate = async (
    template: WordTemplateConfig
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!selectedWorkspace || !api) {
      return { ok: false, error: 'Local desktop storage is unavailable in this environment.' };
    }
    setStatusMessage(null);
    const result = await api.setWordTemplate(selectedWorkspace.id, template);
    if (!result.ok) {
      return result;
    }
    setStatusMessage(`Saved Word template settings for "${selectedWorkspace.name}".`);
    await loadWorkspaces(selectedWorkspace.id);
    return { ok: true };
  };

  const handleRemoveWordTemplate = async () => {
    if (!selectedWorkspace || !api) return;
    setActionError(null);
    setStatusMessage(null);

    const result = await api.setWordTemplate(selectedWorkspace.id, null);
    if (!result.ok) {
      setActionError(result.error);
      return;
    }
    setWordTemplateSelected(false);
    setStatusMessage(
      `Removed Word template setting from "${selectedWorkspace.name}". The master .docx file and destination folder on disk were not deleted.`
    );
    await loadWorkspaces(selectedWorkspace.id);
  };

  return (
    <section aria-labelledby="workspaces-heading" className="main-content">
      <header className="view-header view-header-row">
        <div>
          <h1 id="workspaces-heading" className="view-title">
            Workspaces
          </h1>
          <p className="view-description">
            Create and organize workspaces with your local folders, Antigravity project folders,
            local files, desktop apps, assigned browser links, and optional Word template.
          </p>
        </div>

        {!isCreateOpen && (
          <button type="button" className="btn btn-primary" onClick={openCreateForm}>
            New Workspace
          </button>
        )}
      </header>

      <div className="view-body view-body-wide">
        {loadError && (
          <div className="notice-banner" role="alert">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">Unable to load workspaces</strong>
              <p className="notice-banner-text">{loadError}</p>
            </div>
          </div>
        )}

        {actionError && (
          <div className="notice-banner" role="alert">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">Action could not be completed</strong>
              <p className="notice-banner-text">{actionError}</p>
            </div>
            <button
              type="button"
              className="btn-link"
              onClick={() => setActionError(null)}
              aria-label="Dismiss notice"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusMessage && (
          <div className="success-banner" role="status">
            <span>{statusMessage}</span>
            <button
              type="button"
              className="btn-link"
              onClick={() => setStatusMessage(null)}
              aria-label="Dismiss confirmation"
            >
              Dismiss
            </button>
          </div>
        )}

        {isCreateOpen && (
          <form className="panel-card form-card" onSubmit={handleCreateWorkspace} noValidate>
            <h2 className="panel-card-title">Create Workspace</h2>

            {createError && (
              <div className="notice-banner notice-banner-compact" role="alert">
                <p className="notice-banner-text">{createError}</p>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="new-workspace-name" className="form-label">
                Workspace name
              </label>
              <input
                id="new-workspace-name"
                name="workspaceName"
                type="text"
                className="form-input"
                value={newWorkspaceName}
                onChange={(e) => setNewWorkspaceName(e.target.value)}
                placeholder="Enter a name for this workspace"
                autoComplete="off"
                required
              />
            </div>

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={submittingWorkspace}>
                {submittingWorkspace ? 'Creating...' : 'Create Workspace'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeCreateForm}
                disabled={submittingWorkspace}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="empty-state-card" role="status">
            <p className="empty-state-text">Loading saved workspaces...</p>
          </div>
        ) : workspaces.length === 0 ? (
          <div className="empty-state-card" role="status">
            <span className="empty-state-badge">0 workspaces</span>
            <h2 className="empty-state-title">No workspaces yet</h2>
            <p className="empty-state-text">
              TaskDock starts completely clean with no built-in workspaces. Create your first
              workspace to organize your local folders, Antigravity project folders, local files,
              and desktop applications.
            </p>
          </div>
        ) : (
          <div className="workspace-grid">
            <aside className="workspace-list-panel" aria-label="Saved Workspaces">
              <div className="list-section-header">
                <h2 className="list-section-title">Saved Workspaces</h2>
                <span className="empty-state-badge">{workspaces.length}</span>
              </div>

              <ul className="workspace-selector-list">
                {workspaces.map((ws) => {
                  const totalCount = ws.resources.length + (ws.wordTemplate ? 1 : 0);
                  const isSelected = ws.id === selectedWorkspace?.id;
                  return (
                    <li key={ws.id}>
                      <button
                        type="button"
                        className="workspace-selector-item"
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => selectWorkspace(ws.id)}
                      >
                        <span className="workspace-selector-name">{ws.name}</span>
                        <span className="workspace-selector-count">
                          {totalCount} {totalCount === 1 ? 'item' : 'items'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {selectedWorkspace && (
              <div className="workspace-editor-panel">
                <div className="panel-card workspace-editor-header">
                  {isRenaming ? (
                    <form className="form-card" onSubmit={handleRenameWorkspace} noValidate>
                      <h2 className="panel-card-title">Rename Workspace</h2>
                      {renameError && (
                        <div className="notice-banner notice-banner-compact" role="alert">
                          <p className="notice-banner-text">{renameError}</p>
                        </div>
                      )}
                      <div className="form-field">
                        <label htmlFor="rename-workspace-input" className="form-label">
                          Workspace name
                        </label>
                        <input
                          id="rename-workspace-input"
                          type="text"
                          className="form-input"
                          value={renameInput}
                          onChange={(e) => setRenameInput(e.target.value)}
                          autoComplete="off"
                          required
                        />
                      </div>
                      <div className="form-actions">
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={submittingWorkspace}
                        >
                          Save Name
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            setIsRenaming(false);
                            setRenameError(null);
                          }}
                          disabled={submittingWorkspace}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="workspace-editor-title-row">
                      <div>
                        <h2 className="workspace-editor-name">{selectedWorkspace.name}</h2>
                        <p className="workspace-editor-subtitle">
                          Removing a workspace or resource from TaskDock never deletes files or
                          folders on disk.
                        </p>
                      </div>
                      <div className="account-row-actions">
                        {api?.createDesktopShortcut && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleCreateDesktopShortcut()}
                            disabled={shortcutBusy || submittingWorkspace}
                          >
                            {shortcutBusy ? 'Creating Shortcut...' : 'Create Desktop Shortcut'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={openRenameForm}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => void openDeleteWorkspacePrompt()}
                        >
                          Delete Workspace
                        </button>
                      </div>
                    </div>
                  )}

                  {renameShortcutPrompt && renameShortcutPrompt.workspaceId === selectedWorkspace.id && (
                    <div className="notice-banner workspace-confirm-delete" role="alert">
                      <div className="notice-banner-content">
                        <strong className="notice-banner-title">
                          Update Desktop shortcut for &ldquo;{renameShortcutPrompt.workspaceName}
                          &rdquo;?
                        </strong>
                        <p className="notice-banner-text">
                          TaskDock previously created &ldquo;{renameShortcutPrompt.currentFileName}
                          &rdquo; on your Desktop. Your existing shortcut still works as-is, or you
                          can update only that shortcut to &ldquo;
                          {renameShortcutPrompt.expectedFileName}&rdquo;.
                        </p>
                        <div className="form-actions">
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => void handleConfirmUpdateRenamedShortcut()}
                            disabled={shortcutBusy}
                          >
                            {shortcutBusy ? 'Updating...' : 'Update Desktop Shortcut'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setRenameShortcutPrompt(null)}
                            disabled={shortcutBusy}
                          >
                            Keep Existing Shortcut
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {confirmingDeleteWorkspace && (
                    <div className="notice-banner workspace-confirm-delete" role="alert">
                      <div className="notice-banner-content">
                        <strong className="notice-banner-title">
                          Delete workspace &ldquo;{selectedWorkspace.name}&rdquo;?
                        </strong>
                        <p className="notice-banner-text">
                          This only removes the saved workspace entry from TaskDock. Your actual
                          folders, files, shortcuts, and applications on disk will not be deleted.
                        </p>
                        {shortcutStatus?.existsOnDisk && shortcutStatus.currentFileName && (
                          <label className="checkbox-confirm-option">
                            <input
                              type="checkbox"
                              checked={deleteShortcutChecked}
                              onChange={(e) => setDeleteShortcutChecked(e.target.checked)}
                            />
                            <span>
                              Also remove the Desktop shortcut TaskDock created (&ldquo;
                              {shortcutStatus.currentFileName}&rdquo;)
                            </span>
                          </label>
                        )}
                        <div className="form-actions">
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => void handleDeleteWorkspace()}
                            disabled={submittingWorkspace}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => {
                              setConfirmingDeleteWorkspace(false);
                              setDeleteShortcutChecked(false);
                            }}
                            disabled={submittingWorkspace}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="workspace-launch-bar" aria-label="Workspace launch controls">
                    <div className="workspace-launch-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleOpenAll()}
                        disabled={totalLaunchableCount === 0 || launchingMode !== null}
                      >
                        {launchingMode === 'all' ? 'Opening All...' : 'Open All'}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void handleOpenSelected()}
                        disabled={selectedItemCount === 0 || launchingMode !== null}
                      >
                        {launchingMode === 'selected'
                          ? 'Opening Selected...'
                          : selectedItemCount > 0
                            ? `Open Selected (${selectedItemCount})`
                            : 'Open Selected'}
                      </button>
                    </div>

                    {totalLaunchableCount > 0 && (
                      <div className="workspace-selection-helpers">
                        <span className="form-hint">
                          {selectedItemCount} of {totalLaunchableCount} selected
                        </span>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={handleSelectAllItems}
                          disabled={selectedItemCount === totalLaunchableCount}
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={handleClearSelection}
                          disabled={selectedItemCount === 0}
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {launchSummary && launchSummary.workspaceId === selectedWorkspace.id && (
                  <LaunchResultsPanel
                    summary={launchSummary}
                    onDismiss={() => setLaunchSummary(null)}
                  />
                )}

                <div className="panel-card">
                  <div className="resource-toolbar">
                    <div>
                      <h3 className="list-section-title">Local Folders, Files &amp; Desktop Apps</h3>
                      <p className="form-hint">
                        Add folders for File Explorer, project folders for Antigravity IDE, local
                        files, or existing .exe / .lnk desktop apps.
                      </p>
                    </div>
                  </div>

                  <div className="resource-add-buttons">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => openAddResourceForm('plain_folder')}
                    >
                      Add Folder (File Explorer)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => openAddResourceForm('antigravity_folder')}
                    >
                      Add Antigravity Folder
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => openAddResourceForm('local_file')}
                    >
                      Add Local File
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => openAddResourceForm('desktop_app')}
                    >
                      Add Desktop App (.exe / .lnk)
                    </button>
                  </div>

                  {resourceFormType && (
                    <form
                      className="subform-card form-card"
                      onSubmit={handleSaveResource}
                      noValidate
                    >
                      <div className="subform-header">
                        <h4 className="panel-card-title">
                          {editingResourceId ? 'Edit' : 'Add'}{' '}
                          {RESOURCE_META[resourceFormType].title}
                        </h4>
                        <span
                          className={
                            RESOURCE_META[resourceFormType].isAntigravity
                              ? 'meta-pill meta-pill-accent'
                              : 'meta-pill'
                          }
                        >
                          {RESOURCE_META[resourceFormType].targetDescription}
                        </span>
                      </div>

                      {resourceFormError && (
                        <div className="notice-banner notice-banner-compact" role="alert">
                          <p className="notice-banner-text">{resourceFormError}</p>
                        </div>
                      )}

                      <div className="form-field">
                        <label htmlFor="resource-path-input" className="form-label">
                          {RESOURCE_META[resourceFormType].pathLabel}
                        </label>
                        <div className="input-with-button">
                          <input
                            id="resource-path-input"
                            name="resourcePath"
                            type="text"
                            className="form-input"
                            value={resourcePathInput}
                            onChange={(e) => setResourcePathInput(e.target.value)}
                            placeholder={RESOURCE_META[resourceFormType].pathPlaceholder}
                            autoComplete="off"
                            required
                          />
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleBrowsePath()}
                          >
                            {RESOURCE_META[resourceFormType].browseLabel}
                          </button>
                        </div>
                      </div>

                      <div className="form-field">
                        <label htmlFor="resource-label-input" className="form-label">
                          Display label (optional)
                        </label>
                        <input
                          id="resource-label-input"
                          name="resourceLabel"
                          type="text"
                          className="form-input"
                          value={resourceLabelInput}
                          onChange={(e) => setResourceLabelInput(e.target.value)}
                          placeholder="Optional friendly label for this item"
                          autoComplete="off"
                        />
                      </div>

                      <div className="form-actions">
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={submittingResource}
                        >
                          {submittingResource
                            ? 'Saving...'
                            : editingResourceId
                              ? 'Save Changes'
                              : 'Save Item'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={closeResourceForm}
                          disabled={submittingResource}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {localResources.length === 0 ? (
                    <div className="inline-empty-box" role="status">
                      No local folders, files, or desktop apps added to this workspace yet.
                    </div>
                  ) : (
                    <ul className="account-list resource-list" aria-label="Workspace local items">
                      {localResources.map((resource) => {
                        const meta = RESOURCE_META[resource.type];
                        const isChecked = selectedResourceIds.has(resource.id);
                        return (
                          <li
                            key={resource.id}
                            className={
                              isChecked ? 'resource-row resource-row-selected' : 'resource-row'
                            }
                          >
                            <div className="resource-row-leading">
                              <input
                                type="checkbox"
                                className="resource-select-checkbox"
                                checked={isChecked}
                                onChange={() => toggleResourceSelection(resource.id)}
                                aria-label={`Select ${resource.label ?? resource.path} for Open Selected`}
                              />
                              <div className="account-row-main">
                                <div className="resource-row-header">
                                  <span
                                    className={
                                      meta.isAntigravity ? 'meta-pill meta-pill-accent' : 'meta-pill'
                                    }
                                  >
                                    {meta.badge}
                                  </span>
                                  <span className="resource-target-note">
                                    {meta.targetDescription}
                                  </span>
                                </div>
                                {resource.label && (
                                  <div className="account-row-label">{resource.label}</div>
                                )}
                                <div className="resource-path-text">{resource.path}</div>
                              </div>
                            </div>

                            <div className="account-row-actions">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => openEditResourceForm(resource)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => void handleRemoveResource(resource)}
                              >
                                Remove
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <AntigravityCommandsSection
                  key={`commands-${selectedWorkspace.id}`}
                  workspaceName={selectedWorkspace.name}
                  antigravityFolders={antigravityFolders}
                  commands={antigravityCommands}
                  companionStatus={companionStatus}
                  companionBusy={companionBusy}
                  companionNotice={companionNotice}
                  companionError={companionError}
                  onInstallCompanion={resolvedCompanionApi ? handleInstallCompanion : undefined}
                  onUninstallCompanion={resolvedCompanionApi ? handleUninstallCompanion : undefined}
                  onDismissCompanionFeedback={() => {
                    setCompanionError(null);
                    setCompanionNotice(null);
                  }}
                  onAddCommand={handleAddAntigravityCommand}
                  onUpdateCommand={handleUpdateAntigravityCommand}
                  onRemoveCommand={handleRemoveAntigravityCommand}
                  onPickFolder={() => (api ? api.pickFolder() : Promise.resolve(null))}
                  selectedIds={selectedResourceIds}
                  onToggleSelect={toggleResourceSelection}
                />

                <BrowserLinksSection
                  key={`links-${selectedWorkspace.id}`}
                  workspaceName={selectedWorkspace.name}
                  links={browserLinks}
                  accounts={accounts}
                  accountsLoaded={accountsLoaded}
                  onAddLink={handleAddBrowserLink}
                  onUpdateLink={handleUpdateBrowserLink}
                  onRemoveLink={handleRemoveBrowserLink}
                  onNavigateToAccounts={onNavigateToAccounts}
                  selectedIds={selectedResourceIds}
                  onToggleSelect={toggleResourceSelection}
                />

                <WordTemplateSection
                  key={`template-${selectedWorkspace.id}`}
                  wordTemplate={selectedWorkspace.wordTemplate}
                  onSaveTemplate={handleSaveWordTemplate}
                  onRemoveTemplate={handleRemoveWordTemplate}
                  onPickDocxFile={() => (api ? api.pickDocxFile() : Promise.resolve(null))}
                  onPickFolder={() => (api ? api.pickFolder() : Promise.resolve(null))}
                  isSelected={isWordTemplateSelected}
                  onToggleSelect={() => setWordTemplateSelected((prev) => !prev)}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
