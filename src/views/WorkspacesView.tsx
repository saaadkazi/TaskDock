import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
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
  UserVoiceSettings,
  WordTemplateConfig,
  Workspace,
  WorkspaceResourceInput
} from '../../shared/types';
import type { LocalVoiceInfo } from '../../shared/voice';
import type { VoiceApi } from '../../shared/voiceApi';
import {
  isAntigravityCommand,
  isAntigravityFolder,
  isBrowserLink,
  validateResourceInput,
  validateWorkspaceName
} from '../../shared/validation';
import { AntigravityCommandsSection } from '../components/AntigravityCommandsSection';
import { BrowserLinksSection } from '../components/BrowserLinksSection';
import {
  IconCheckSquare,
  IconCodeFolder,
  IconDesktopApp,
  IconEdit,
  IconFile,
  IconFolder,
  IconGlobe,
  IconLayers,
  IconPlay,
  IconPlus,
  IconShortcut,
  IconTerminal,
  IconTrash,
  IconVolume,
  IconWordDoc
} from '../components/Icons';
import { LaunchResultsPanel } from '../components/LaunchResultsPanel';
import { ModalDialog } from '../components/ModalDialog';
import { WordTemplateSection } from '../components/WordTemplateSection';
import { WorkspaceVoiceSection } from '../components/WorkspaceVoiceSection';

type LocalResource =
  | PlainFolderResource
  | AntigravityFolderResource
  | LocalFileResource
  | DesktopAppResource;

type LocalResourceType = LocalResource['type'];

export type WorkspaceSectionTab = 'local' | 'commands' | 'links' | 'word' | 'voice';

export interface ExternalCompanionControl {
  status: CompanionExtensionStatus | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
  onInstall?: () => Promise<void>;
  onUninstall?: () => Promise<void>;
  onDismissFeedback: () => void;
}

interface WorkspacesViewProps {
  workspacesApi?: WorkspacesApi;
  accountsApi?: AccountsApi;
  launchApi?: LaunchApi;
  companionApi?: CompanionApi;
  voiceApi?: VoiceApi;
  userVoiceSettings?: UserVoiceSettings;
  availableVoices?: LocalVoiceInfo[];
  voicesLoaded?: boolean;
  onOpenVoiceSettings?: () => void;
  managedByShell?: boolean;
  externalSelectedWorkspaceId?: string | null;
  initialSelectedWorkspaceId?: string | null;
  onSelectedWorkspaceChange?: (workspaceId: string | null) => void;
  onWorkspacesChanged?: (workspaces: Workspace[]) => void;
  pendingCreateWorkspace?: boolean;
  onCreateWorkspaceConsumed?: () => void;
  externalCompanion?: ExternalCompanionControl;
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

const TAB_ORDER: WorkspaceSectionTab[] = ['local', 'commands', 'links', 'word', 'voice'];

function isLocalResource(resource: Workspace['resources'][number]): resource is LocalResource {
  return (
    resource.type === 'plain_folder' ||
    resource.type === 'antigravity_folder' ||
    resource.type === 'local_file' ||
    resource.type === 'desktop_app'
  );
}

function getPathDisplayName(targetPath: string): string {
  const cleaned = targetPath.replace(/[\\/]+$/, '');
  const segments = cleaned.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? targetPath;
}

function renderLocalResourceIcon(type: LocalResourceType) {
  switch (type) {
    case 'plain_folder':
      return <IconFolder size={16} />;
    case 'antigravity_folder':
      return <IconCodeFolder size={16} />;
    case 'local_file':
      return <IconFile size={16} />;
    case 'desktop_app':
      return <IconDesktopApp size={16} />;
  }
}

export function WorkspacesView({
  workspacesApi,
  accountsApi,
  launchApi,
  companionApi,
  voiceApi,
  userVoiceSettings,
  availableVoices = [],
  voicesLoaded = false,
  onOpenVoiceSettings,
  managedByShell = false,
  externalSelectedWorkspaceId,
  initialSelectedWorkspaceId = null,
  onSelectedWorkspaceChange,
  onWorkspacesChanged,
  pendingCreateWorkspace = false,
  onCreateWorkspaceConsumed,
  externalCompanion,
  incomingShortcutEvent = null,
  onShortcutEventConsumed,
  onNavigateToAccounts
}: WorkspacesViewProps) {
  const api = workspacesApi ?? window.taskDock?.workspaces;
  const resolvedAccountsApi = accountsApi ?? window.taskDock?.accounts;
  const resolvedLaunchApi = launchApi ?? window.taskDock?.launch;
  const resolvedCompanionApi = companionApi ?? window.taskDock?.companion;
  const resolvedVoiceApi = voiceApi ?? window.taskDock?.voice;

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState<boolean>(!resolvedAccountsApi);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(
    externalSelectedWorkspaceId ?? initialSelectedWorkspaceId
  );
  const [activeTab, setActiveTab] = useState<WorkspaceSectionTab>('local');
  const [loading, setLoading] = useState<boolean>(Boolean(api));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Create workspace modal form
  const [isCreateOpen, setIsCreateOpen] = useState<boolean>(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState<string>('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [submittingWorkspace, setSubmittingWorkspace] = useState<boolean>(false);

  // Rename & delete selected workspace
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [renameInput, setRenameInput] = useState<string>('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmingDeleteWorkspace, setConfirmingDeleteWorkspace] = useState<boolean>(false);

  // Local resource add / edit modal form
  const [resourceFormType, setResourceFormType] = useState<LocalResourceType | null>(null);
  const [editingResourceId, setEditingResourceId] = useState<string | null>(null);
  const [resourcePathInput, setResourcePathInput] = useState<string>('');
  const [resourceLabelInput, setResourceLabelInput] = useState<string>('');
  const [resourceFormError, setResourceFormError] = useState<string | null>(null);
  const [submittingResource, setSubmittingResource] = useState<boolean>(false);

  // Launch orchestration & Open Selected state (persists across section tabs!)
  const [selectedResourceIds, setSelectedResourceIds] = useState<Set<string>>(() => new Set());
  const [wordTemplateSelected, setWordTemplateSelected] = useState<boolean>(false);
  const [launchingMode, setLaunchingMode] = useState<'all' | 'selected' | null>(null);
  const [waitingForAntigravity, setWaitingForAntigravity] = useState<boolean>(false);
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

  // Phase 15: Internal fallback companion state when mounted standalone (outside App shell)
  const [internalCompanionStatus, setInternalCompanionStatus] =
    useState<CompanionExtensionStatus | null>(null);
  const [internalCompanionBusy, setInternalCompanionBusy] = useState<boolean>(false);
  const [internalCompanionNotice, setInternalCompanionNotice] = useState<string | null>(null);
  const [internalCompanionError, setInternalCompanionError] = useState<string | null>(null);

  const prevExternalIdRef = useRef<string | null | undefined>(externalSelectedWorkspaceId);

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
        onWorkspacesChanged?.(result.value);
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
    [api, onWorkspacesChanged]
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

  const loadInternalCompanionStatus = useCallback(async () => {
    if (externalCompanion || !resolvedCompanionApi) {
      return;
    }
    const res = await resolvedCompanionApi.getStatus();
    if (res.ok) {
      setInternalCompanionStatus(res.value);
    }
  }, [externalCompanion, resolvedCompanionApi]);

  useEffect(() => {
    void loadWorkspaces();
    void loadAccounts();
    void loadInternalCompanionStatus();
  }, [loadWorkspaces, loadAccounts, loadInternalCompanionStatus]);

  useEffect(() => {
    onSelectedWorkspaceChange?.(selectedWorkspaceId);
  }, [selectedWorkspaceId, onSelectedWorkspaceChange]);

  const resetEditorSubforms = useCallback(() => {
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
  }, []);

  const clearLaunchState = useCallback(() => {
    setSelectedResourceIds(new Set());
    setWordTemplateSelected(false);
    setLaunchSummary(null);
  }, []);

  // Sync when user selects a different workspace from the unified App sidebar
  useEffect(() => {
    if (externalSelectedWorkspaceId === undefined) return;
    if (prevExternalIdRef.current !== externalSelectedWorkspaceId) {
      prevExternalIdRef.current = externalSelectedWorkspaceId;
      if (externalSelectedWorkspaceId !== selectedWorkspaceId) {
        setSelectedWorkspaceId(externalSelectedWorkspaceId);
        setStatusMessage(null);
        resetEditorSubforms();
        clearLaunchState();
      }
    }
  }, [externalSelectedWorkspaceId, selectedWorkspaceId, resetEditorSubforms, clearLaunchState]);

  // Open Create Workspace dialog when user clicks "New Workspace" in the unified App sidebar
  useEffect(() => {
    if (pendingCreateWorkspace) {
      setIsCreateOpen(true);
      setNewWorkspaceName('');
      setCreateError(null);
      setStatusMessage(null);
      setActionError(null);
      onCreateWorkspaceConsumed?.();
    }
  }, [pendingCreateWorkspace, onCreateWorkspaceConsumed]);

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

  const selectedLocalCount = localResources.filter((r) => selectedResourceIds.has(r.id)).length;
  const selectedCommandCount = antigravityCommands.filter((r) =>
    selectedResourceIds.has(r.id)
  ).length;
  const selectedLinkCount = browserLinks.filter((r) => selectedResourceIds.has(r.id)).length;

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

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: WorkspaceSectionTab) => {
    const idx = TAB_ORDER.indexOf(current);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setActiveTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setActiveTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]);
    }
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
    setWaitingForAntigravity(antigravityCommands.length > 0);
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
      setWaitingForAntigravity(false);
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

    const includesAntigravityCommand = activeSelectedResourceIds.some((id) =>
      antigravityCommands.some((cmd) => cmd.id === id)
    );
    setLaunchingMode('selected');
    setWaitingForAntigravity(includesAntigravityCommand);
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
      setWaitingForAntigravity(false);
    }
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
    setActiveTab('local');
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
        if (
          scRes.value.existsOnDisk &&
          scRes.value.needsRenameUpdate &&
          scRes.value.currentFileName
        ) {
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

  const handleInternalInstallCompanion = async () => {
    if (!resolvedCompanionApi) return;
    setInternalCompanionError(null);
    setInternalCompanionNotice(null);
    setInternalCompanionBusy(true);
    try {
      const res = await resolvedCompanionApi.install();
      if (!res.ok) {
        setInternalCompanionError(res.error);
        return;
      }
      setInternalCompanionStatus(res.value);
      setInternalCompanionNotice(
        'Installed TaskDock Companion extension in Antigravity IDE. New Antigravity windows will activate it automatically (reload any already-open window if needed).'
      );
    } finally {
      setInternalCompanionBusy(false);
    }
  };

  const handleInternalUninstallCompanion = async () => {
    if (!resolvedCompanionApi) return;
    setInternalCompanionError(null);
    setInternalCompanionNotice(null);
    setInternalCompanionBusy(true);
    try {
      const res = await resolvedCompanionApi.uninstall();
      if (!res.ok) {
        setInternalCompanionError(res.error);
        return;
      }
      setInternalCompanionStatus(res.value);
      setInternalCompanionNotice('Uninstalled TaskDock Companion extension from Antigravity IDE.');
    } finally {
      setInternalCompanionBusy(false);
    }
  };

  const effectiveCompanionStatus = externalCompanion
    ? externalCompanion.status
    : internalCompanionStatus;
  const effectiveCompanionBusy = externalCompanion
    ? externalCompanion.busy
    : internalCompanionBusy;
  const effectiveCompanionNotice = externalCompanion
    ? externalCompanion.notice
    : internalCompanionNotice;
  const effectiveCompanionError = externalCompanion
    ? externalCompanion.error
    : internalCompanionError;
  const effectiveOnInstallCompanion = externalCompanion
    ? externalCompanion.onInstall
    : resolvedCompanionApi
      ? handleInternalInstallCompanion
      : undefined;
  const effectiveOnUninstallCompanion = externalCompanion
    ? externalCompanion.onUninstall
    : resolvedCompanionApi
      ? handleInternalUninstallCompanion
      : undefined;
  const effectiveOnDismissCompanionFeedback = externalCompanion
    ? externalCompanion.onDismissFeedback
    : () => {
        setInternalCompanionError(null);
        setInternalCompanionNotice(null);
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
    <section aria-labelledby="workspaces-heading" className="view-shell">
      {loading && workspaces.length === 0 ? (
        <div className="view-scroll-body">
          <div className="view-body-inner">
            <div className="empty-state-card" role="status">
              <p className="empty-state-text">Loading saved workspaces...</p>
            </div>
          </div>
        </div>
      ) : !selectedWorkspace ? (
        <>
          <header className="view-header">
            <div className="view-header-inner">
              <div>
                <h1 id="workspaces-heading" className="view-title">
                  Workspaces
                </h1>
                <p className="view-description">
                  Organize local folders, Antigravity IDE projects and terminal commands, files,
                  desktop apps, Chrome-profile links, and optional Word templates.
                </p>
              </div>

              {!managedByShell && (
                <button type="button" className="btn btn-primary" onClick={openCreateForm}>
                  <IconPlus size={15} />
                  <span>New Workspace</span>
                </button>
              )}
            </div>
          </header>

          <div className="view-scroll-body">
            <div className="view-body-inner">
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

              <div className="empty-state-card" role="status">
                <div className="empty-state-icon">
                  <IconLayers size={22} />
                </div>
                <span className="empty-state-badge">0 workspaces</span>
                <h2 className="empty-state-title">No workspaces yet</h2>
                <p className="empty-state-text">
                  TaskDock starts completely clean with no built-in workspaces. Create your first
                  workspace to launch folders, Antigravity projects, integrated-terminal commands,
                  Chrome-profile links, desktop apps, and Word templates together.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={openCreateForm}
                  style={{ marginTop: '6px' }}
                >
                  <IconPlus size={15} />
                  <span>Create First Workspace</span>
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          {!managedByShell && (
            <div className="standalone-ws-bar" aria-label="Saved Workspaces">
              <div className="standalone-ws-pills">
                {workspaces.map((ws) => {
                  const count = ws.resources.length + (ws.wordTemplate ? 1 : 0);
                  const isCurrent = ws.id === selectedWorkspace.id;
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      className={isCurrent ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => selectWorkspace(ws.id)}
                    >
                      <span>{ws.name}</span>
                      <span style={{ opacity: 0.75 }}>({count})</span>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreateForm}>
                <IconPlus size={14} />
                <span>New Workspace</span>
              </button>
            </div>
          )}

          {/* Persistent Sticky Workspace Header + Launch Bar + Section Tabs */}
          <header className="workspace-sticky-header">
            <div className="workspace-sticky-inner">
              <h1 id="workspaces-heading" className="sr-only">
                Workspaces
              </h1>

              <div className="workspace-top-row">
                <div className="workspace-heading-block">
                  <h2 className="workspace-editor-name">{selectedWorkspace.name}</h2>
                  <span className="workspace-meta-summary">
                    {totalLaunchableCount} {totalLaunchableCount === 1 ? 'item' : 'items'}
                  </span>
                </div>

                <div className="workspace-header-actions">
                  {api?.createDesktopShortcut && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCreateDesktopShortcut()}
                      disabled={shortcutBusy || submittingWorkspace}
                    >
                      <IconShortcut size={14} />
                      <span>
                        {shortcutBusy ? 'Creating Shortcut...' : 'Create Desktop Shortcut'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={openRenameForm}
                  >
                    <IconEdit size={14} />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-caution btn-sm"
                    onClick={() => void openDeleteWorkspacePrompt()}
                  >
                    <IconTrash size={14} />
                    <span>Delete Workspace</span>
                  </button>
                </div>
              </div>

              {/* Sticky Launch Controls (stays visible across all section tabs) */}
              <div className="workspace-launch-bar" aria-label="Workspace launch controls">
                <div className="workspace-launch-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleOpenAll()}
                    disabled={totalLaunchableCount === 0 || launchingMode !== null}
                  >
                    <IconPlay size={14} />
                    <span>{launchingMode === 'all' ? 'Opening All...' : 'Open All'}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handleOpenSelected()}
                    disabled={selectedItemCount === 0 || launchingMode !== null}
                  >
                    <IconCheckSquare size={14} />
                    <span>
                      {launchingMode === 'selected'
                        ? 'Opening Selected...'
                        : selectedItemCount > 0
                          ? `Open Selected (${selectedItemCount})`
                          : 'Open Selected'}
                    </span>
                  </button>
                </div>

                {totalLaunchableCount > 0 && (
                  <div className="workspace-selection-helpers">
                    <span className="selection-counter">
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

              {/* Section Tabs */}
              <div
                className="section-tablist"
                role="tablist"
                aria-label="Workspace resource sections"
              >
                <button
                  type="button"
                  role="tab"
                  id="tab-local"
                  aria-controls="panel-local"
                  aria-selected={activeTab === 'local'}
                  className="section-tab"
                  onClick={() => setActiveTab('local')}
                  onKeyDown={(e) => handleTabKeyDown(e, 'local')}
                >
                  <IconFolder size={14} />
                  <span>Local Items</span>
                  <span className="tab-count">{localResources.length}</span>
                  {selectedLocalCount > 0 && (
                    <span
                      className="tab-selected-dot"
                      title={`${selectedLocalCount} selected in Local Items`}
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-commands"
                  aria-controls="panel-commands"
                  aria-selected={activeTab === 'commands'}
                  className="section-tab"
                  onClick={() => setActiveTab('commands')}
                  onKeyDown={(e) => handleTabKeyDown(e, 'commands')}
                >
                  <IconTerminal size={14} />
                  <span>Antigravity Commands</span>
                  <span className="tab-count">{antigravityCommands.length}</span>
                  {selectedCommandCount > 0 && (
                    <span
                      className="tab-selected-dot"
                      title={`${selectedCommandCount} selected in Antigravity Commands`}
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-links"
                  aria-controls="panel-links"
                  aria-selected={activeTab === 'links'}
                  className="section-tab"
                  onClick={() => setActiveTab('links')}
                  onKeyDown={(e) => handleTabKeyDown(e, 'links')}
                >
                  <IconGlobe size={14} />
                  <span>Browser Links</span>
                  <span className="tab-count">{browserLinks.length}</span>
                  {selectedLinkCount > 0 && (
                    <span
                      className="tab-selected-dot"
                      title={`${selectedLinkCount} selected in Browser Links`}
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-word"
                  aria-controls="panel-word"
                  aria-selected={activeTab === 'word'}
                  className="section-tab"
                  onClick={() => setActiveTab('word')}
                  onKeyDown={(e) => handleTabKeyDown(e, 'word')}
                >
                  <IconWordDoc size={14} />
                  <span>Word Template</span>
                  <span className="tab-count">{selectedWorkspace.wordTemplate ? 1 : 0}</span>
                  {isWordTemplateSelected && (
                    <span
                      className="tab-selected-dot"
                      title="Word Template selected"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-voice"
                  aria-controls="panel-voice"
                  aria-selected={activeTab === 'voice'}
                  className="section-tab"
                  onClick={() => setActiveTab('voice')}
                  onKeyDown={(e) => handleTabKeyDown(e, 'voice')}
                >
                  <IconVolume size={14} />
                  <span>Voice</span>
                  <span className="tab-count">
                    {selectedWorkspace.voice?.enabled ? 'On' : 'Off'}
                  </span>
                </button>
              </div>
            </div>
          </header>

          {/* Single Scrollable Workspace Body */}
          <div className="view-scroll-body">
            <div className="view-body-inner">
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

              {renameShortcutPrompt &&
                renameShortcutPrompt.workspaceId === selectedWorkspace.id && (
                  <div className="notice-banner" role="alert">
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
                      <div className="form-actions form-actions-start">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void handleConfirmUpdateRenamedShortcut()}
                          disabled={shortcutBusy}
                        >
                          {shortcutBusy ? 'Updating...' : 'Update Desktop Shortcut'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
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
                <div className="notice-banner" role="alert">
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
                    <div className="form-actions form-actions-start">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleDeleteWorkspace()}
                        disabled={submittingWorkspace}
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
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

              {/* Launch Progress & Results stay directly beneath the sticky Launch Controls */}
              {launchingMode !== null && waitingForAntigravity && (
                <div className="launch-waiting-banner" role="status" aria-live="polite">
                  <div className="notice-banner-content">
                    <strong className="notice-banner-title">
                      Waiting for Antigravity to start&hellip;
                    </strong>
                    <p className="notice-banner-text">
                      Waiting up to 45 seconds for the companion extension to acknowledge your
                      terminal command request. This waits for acknowledgement, not command
                      completion.
                    </p>
                  </div>
                </div>
              )}

              {launchSummary && launchSummary.workspaceId === selectedWorkspace.id && (
                <LaunchResultsPanel
                  summary={launchSummary}
                  onDismiss={() => setLaunchSummary(null)}
                />
              )}

              {/* Active Section Tab Panel */}
              {activeTab === 'local' && (
                <div role="tabpanel" id="panel-local" aria-labelledby="tab-local">
                  <div className="panel-card">
                    <div className="section-toolbar">
                      <div>
                        <h3 className="list-section-title">
                          Local Folders, Files &amp; Desktop Apps
                        </h3>
                        <p className="section-subtitle">
                          Removing items from TaskDock never deletes your actual folders, files, or
                          applications on disk.
                        </p>
                      </div>
                    </div>

                    <div className="resource-add-buttons">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openAddResourceForm('plain_folder')}
                      >
                        <IconFolder size={14} />
                        <span>Add Folder (File Explorer)</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openAddResourceForm('antigravity_folder')}
                      >
                        <IconCodeFolder size={14} />
                        <span>Add Antigravity Folder</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openAddResourceForm('local_file')}
                      >
                        <IconFile size={14} />
                        <span>Add Local File</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openAddResourceForm('desktop_app')}
                      >
                        <IconDesktopApp size={14} />
                        <span>Add Desktop App (.exe / .lnk)</span>
                      </button>
                    </div>

                    {localResources.length === 0 ? (
                      <div className="inline-empty-box" role="status">
                        No local folders, files, or desktop apps added to this workspace yet.
                      </div>
                    ) : (
                      <ul className="resource-list" aria-label="Workspace local items">
                        {localResources.map((resource) => {
                          const meta = RESOURCE_META[resource.type];
                          const isChecked = selectedResourceIds.has(resource.id);
                          const primaryName = resource.label ?? getPathDisplayName(resource.path);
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

                                <div
                                  className={
                                    meta.isAntigravity
                                      ? 'resource-type-icon resource-type-icon-accent'
                                      : 'resource-type-icon'
                                  }
                                  title={meta.targetDescription}
                                >
                                  {renderLocalResourceIcon(resource.type)}
                                </div>

                                <div className="resource-row-content">
                                  <div className="resource-row-top">
                                    <span className="resource-primary-title" title={primaryName}>
                                      {primaryName}
                                    </span>
                                    <span
                                      className={
                                        meta.isAntigravity
                                          ? 'meta-pill meta-pill-accent'
                                          : 'meta-pill'
                                      }
                                      title={meta.targetDescription}
                                    >
                                      {meta.badge}
                                    </span>
                                  </div>
                                  <div className="resource-path-line" title={resource.path}>
                                    {resource.path}
                                  </div>
                                </div>
                              </div>

                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => openEditResourceForm(resource)}
                                >
                                  <IconEdit size={13} />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-caution btn-sm"
                                  onClick={() => void handleRemoveResource(resource)}
                                >
                                  <IconTrash size={13} />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'commands' && (
                <div role="tabpanel" id="panel-commands" aria-labelledby="tab-commands">
                  <AntigravityCommandsSection
                    key={`commands-${selectedWorkspace.id}`}
                    workspaceName={selectedWorkspace.name}
                    antigravityFolders={antigravityFolders}
                    commands={antigravityCommands}
                    companionStatus={effectiveCompanionStatus}
                    companionBusy={effectiveCompanionBusy}
                    companionNotice={effectiveCompanionNotice}
                    companionError={effectiveCompanionError}
                    onInstallCompanion={effectiveOnInstallCompanion}
                    onUninstallCompanion={effectiveOnUninstallCompanion}
                    onDismissCompanionFeedback={effectiveOnDismissCompanionFeedback}
                    onAddCommand={handleAddAntigravityCommand}
                    onUpdateCommand={handleUpdateAntigravityCommand}
                    onRemoveCommand={handleRemoveAntigravityCommand}
                    onPickFolder={() => (api ? api.pickFolder() : Promise.resolve(null))}
                    selectedIds={selectedResourceIds}
                    onToggleSelect={toggleResourceSelection}
                  />
                </div>
              )}

              {activeTab === 'links' && (
                <div role="tabpanel" id="panel-links" aria-labelledby="tab-links">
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
                </div>
              )}

              {activeTab === 'word' && (
                <div role="tabpanel" id="panel-word" aria-labelledby="tab-word">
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

              {activeTab === 'voice' && (
                <div role="tabpanel" id="panel-voice" aria-labelledby="tab-voice">
                  <WorkspaceVoiceSection
                    key={`voice-${selectedWorkspace.id}`}
                    workspaceId={selectedWorkspace.id}
                    workspaceName={selectedWorkspace.name}
                    workspaceVoice={selectedWorkspace.voice}
                    userVoiceSettings={userVoiceSettings}
                    availableVoices={availableVoices}
                    voicesLoaded={voicesLoaded}
                    voiceApi={resolvedVoiceApi}
                    onSaved={() => {
                      void loadWorkspaces(selectedWorkspace.id);
                    }}
                    onOpenVoiceSettings={onOpenVoiceSettings}
                  />
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Create Workspace Dialog */}
      {isCreateOpen && (
        <ModalDialog
          title="Create Workspace"
          onClose={closeCreateForm}
          disableClose={submittingWorkspace}
        >
          <form className="form-card" onSubmit={handleCreateWorkspace} noValidate>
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
                autoFocus
                required
              />
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeCreateForm}
                disabled={submittingWorkspace}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submittingWorkspace}>
                {submittingWorkspace ? 'Creating...' : 'Create Workspace'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Rename Workspace Dialog */}
      {isRenaming && selectedWorkspace && (
        <ModalDialog
          title="Rename Workspace"
          onClose={() => {
            setIsRenaming(false);
            setRenameError(null);
          }}
          disableClose={submittingWorkspace}
        >
          <form className="form-card" onSubmit={handleRenameWorkspace} noValidate>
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
                autoFocus
                required
              />
            </div>

            <div className="form-actions">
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
              <button type="submit" className="btn btn-primary" disabled={submittingWorkspace}>
                Save Name
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Add / Edit Local Resource Dialog */}
      {resourceFormType && (
        <ModalDialog
          title={`${editingResourceId ? 'Edit' : 'Add'} ${RESOURCE_META[resourceFormType].title}`}
          badge={RESOURCE_META[resourceFormType].targetDescription}
          onClose={closeResourceForm}
          disableClose={submittingResource}
        >
          <form className="form-card" onSubmit={handleSaveResource} noValidate>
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
                  autoFocus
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
                type="button"
                className="btn btn-secondary"
                onClick={closeResourceForm}
                disabled={submittingResource}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submittingResource}>
                {submittingResource
                  ? 'Saving...'
                  : editingResourceId
                    ? 'Save Changes'
                    : 'Save Item'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </section>
  );
}
