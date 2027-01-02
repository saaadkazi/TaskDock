import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountsApi } from '../shared/accountsApi';
import type { CompanionApi, CompanionExtensionStatus } from '../shared/companionApi';
import type { LaunchApi, ShortcutLaunchEvent } from '../shared/launchApi';
import type { UserVoiceSettings, Workspace } from '../shared/types';
import { isAllowedTaskDockVoice, type LocalVoiceInfo } from '../shared/voice';
import type { VoiceApi } from '../shared/voiceApi';
import type { WorkspacesApi } from '../shared/workspacesApi';
import taskDockLogo from './assets/taskdock-logo.svg';
import { IconPlus, IconPuzzle, IconUser, IconVolume } from './components/Icons';
import { VoiceSettingsDialog } from './components/VoiceSettingsDialog';
import { AccountsView } from './views/AccountsView';
import { WorkspacesView, type ExternalCompanionControl } from './views/WorkspacesView';

export type ShellView = 'workspaces' | 'accounts';

export interface AppProps {
  accountsApi?: AccountsApi;
  workspacesApi?: WorkspacesApi;
  launchApi?: LaunchApi;
  companionApi?: CompanionApi;
  voiceApi?: VoiceApi;
}

export function App({
  accountsApi,
  workspacesApi,
  launchApi,
  companionApi,
  voiceApi
}: AppProps = {}) {
  const [activeView, setActiveView] = useState<ShellView>('workspaces');
  const [sidebarWorkspaces, setSidebarWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [accountCount, setAccountCount] = useState<number>(0);
  const [pendingCreateWorkspace, setPendingCreateWorkspace] = useState<boolean>(false);
  const [incomingShortcutEvent, setIncomingShortcutEvent] = useState<ShortcutLaunchEvent | null>(
    null
  );

  // Global Antigravity Companion status (shared between sidebar & Antigravity Commands tab)
  const [companionStatus, setCompanionStatus] = useState<CompanionExtensionStatus | null>(null);
  const [companionBusy, setCompanionBusy] = useState<boolean>(false);
  const [companionNotice, setCompanionNotice] = useState<string | null>(null);
  const [companionError, setCompanionError] = useState<string | null>(null);

  // Global Voice Settings & dynamically discovered local Windows voices
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState<boolean>(false);
  const [userVoiceSettings, setUserVoiceSettings] = useState<UserVoiceSettings | undefined>(
    undefined
  );
  const [availableVoices, setAvailableVoices] = useState<LocalVoiceInfo[]>([]);
  const [voicesLoaded, setVoicesLoaded] = useState<boolean>(false);

  const resolvedWorkspacesApi = workspacesApi ?? window.taskDock?.workspaces;
  const resolvedAccountsApi = accountsApi ?? window.taskDock?.accounts;
  const resolvedLaunchApi = launchApi ?? window.taskDock?.launch;
  const resolvedCompanionApi = companionApi ?? window.taskDock?.companion;
  const resolvedVoiceApi = voiceApi ?? window.taskDock?.voice;

  const refreshSidebarWorkspaces = useCallback(async () => {
    if (!resolvedWorkspacesApi) return;
    const res = await resolvedWorkspacesApi.list();
    if (res.ok) {
      setSidebarWorkspaces(res.value);
      setSelectedWorkspaceId((current) => {
        if (current && res.value.some((ws) => ws.id === current)) {
          return current;
        }
        return res.value[0]?.id ?? null;
      });
    }
  }, [resolvedWorkspacesApi]);

  const refreshSidebarAccounts = useCallback(async () => {
    if (!resolvedAccountsApi) return;
    const res = await resolvedAccountsApi.list();
    if (res.ok) {
      setAccountCount(res.value.length);
    }
  }, [resolvedAccountsApi]);

  const refreshCompanionStatus = useCallback(async () => {
    if (!resolvedCompanionApi) return;
    const res = await resolvedCompanionApi.getStatus();
    if (res.ok) {
      setCompanionStatus(res.value);
    }
  }, [resolvedCompanionApi]);

  const refreshVoiceSettings = useCallback(async () => {
    if (!resolvedVoiceApi) return;
    const res = await resolvedVoiceApi.getSettings();
    if (res.ok) {
      setUserVoiceSettings(res.value);
    }
  }, [resolvedVoiceApi]);

  const refreshAvailableVoices = useCallback(async () => {
    if (!resolvedVoiceApi) {
      setVoicesLoaded(true);
      return;
    }
    const res = await resolvedVoiceApi.listVoices();
    if (res.ok) {
      const filtered = res.value.filter(isAllowedTaskDockVoice);
      setAvailableVoices(filtered);
      if (filtered.length > 0) {
        await refreshVoiceSettings();
      }
    } else {
      setAvailableVoices([]);
    }
    setVoicesLoaded(true);
  }, [resolvedVoiceApi, refreshVoiceSettings]);

  useEffect(() => {
    void refreshSidebarWorkspaces();
    void refreshSidebarAccounts();
    void refreshCompanionStatus();
    void refreshVoiceSettings();
    void refreshAvailableVoices();
  }, [
    refreshSidebarWorkspaces,
    refreshSidebarAccounts,
    refreshCompanionStatus,
    refreshVoiceSettings,
    refreshAvailableVoices
  ]);

  const handleInstallCompanion = useCallback(async () => {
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
  }, [resolvedCompanionApi]);

  const handleUninstallCompanion = useCallback(async () => {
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
  }, [resolvedCompanionApi]);

  const lastHandledShortcutEventIdRef = useRef<string | null>(null);

  const handleShortcutLaunchEvent = useCallback((event: ShortcutLaunchEvent) => {
    if (lastHandledShortcutEventIdRef.current === event.eventId) {
      return;
    }
    lastHandledShortcutEventIdRef.current = event.eventId;
    setActiveView('workspaces');
    setSelectedWorkspaceId(event.workspaceId);
    setIncomingShortcutEvent(event);
  }, []);

  useEffect(() => {
    if (!resolvedLaunchApi) return;

    let cancelled = false;
    if (resolvedLaunchApi.consumePendingShortcutLaunch) {
      void resolvedLaunchApi.consumePendingShortcutLaunch().then((pending) => {
        if (!cancelled && pending) {
          handleShortcutLaunchEvent(pending);
        }
      });
    }

    const unsubscribe = resolvedLaunchApi.onShortcutLaunchEvent
      ? resolvedLaunchApi.onShortcutLaunchEvent((event) => {
          if (!cancelled) {
            handleShortcutLaunchEvent(event);
          }
        })
      : undefined;

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [resolvedLaunchApi, handleShortcutLaunchEvent]);

  const clearIncomingShortcutEvent = useCallback(() => {
    setIncomingShortcutEvent(null);
  }, []);

  const handleSidebarNewWorkspace = () => {
    setActiveView('workspaces');
    setPendingCreateWorkspace(true);
  };

  const handleCreateWorkspaceConsumed = useCallback(() => {
    setPendingCreateWorkspace(false);
  }, []);

  const handleSelectWorkspaceFromSidebar = (workspaceId: string) => {
    setSelectedWorkspaceId(workspaceId);
    setActiveView('workspaces');
  };

  const handleSwitchToWorkspaces = () => {
    setActiveView('workspaces');
    void refreshSidebarWorkspaces();
  };

  const handleWorkspacesChanged = useCallback((updated: Workspace[]) => {
    setSidebarWorkspaces(updated);
  }, []);

  const externalCompanion: ExternalCompanionControl = {
    status: companionStatus,
    busy: companionBusy,
    notice: companionNotice,
    error: companionError,
    onInstall: resolvedCompanionApi ? handleInstallCompanion : undefined,
    onUninstall: resolvedCompanionApi ? handleUninstallCompanion : undefined,
    onDismissFeedback: () => {
      setCompanionError(null);
      setCompanionNotice(null);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary Navigation">
        {/* Branding + Primary New Workspace Action */}
        <div className="sidebar-top">
          <div className="brand">
            <img
              src={taskDockLogo}
              alt=""
              aria-hidden="true"
              className="brand-mark-logo"
              width={30}
              height={30}
            />
            <div className="brand-text">
              <span className="brand-title">TaskDock</span>
              <span className="brand-subtitle">Local Workspace Launcher</span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm sidebar-new-btn"
            onClick={handleSidebarNewWorkspace}
          >
            <IconPlus size={14} />
            <span>New Workspace</span>
          </button>
        </div>

        {/* Scrollable Saved Workspaces List */}
        <div className="sidebar-workspaces">
          <div className="sidebar-section-header">
            <button
              type="button"
              className="sidebar-section-nav"
              aria-current={activeView === 'workspaces' ? 'page' : undefined}
              onClick={handleSwitchToWorkspaces}
            >
              Workspaces
            </button>
            <span className="sidebar-count-pill" aria-hidden="true">
              {sidebarWorkspaces.length}
            </span>
          </div>

          {sidebarWorkspaces.length === 0 ? (
            <div className="sidebar-workspace-empty">No saved workspaces</div>
          ) : (
            <ul className="workspace-selector-list" aria-label="Saved Workspaces">
              {sidebarWorkspaces.map((ws) => {
                const totalCount = ws.resources.length + (ws.wordTemplate ? 1 : 0);
                const isSelected = activeView === 'workspaces' && ws.id === selectedWorkspaceId;
                return (
                  <li key={ws.id}>
                    <button
                      type="button"
                      className="workspace-selector-item"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => handleSelectWorkspaceFromSidebar(ws.id)}
                      title={ws.name}
                    >
                      <span className="workspace-selector-name">{ws.name}</span>
                      <span className="workspace-selector-count">{totalCount}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Bottom Utility Area: Account Setup + Compact Global Antigravity Companion */}
        <div className="sidebar-bottom">
          <button
            type="button"
            className="nav-item"
            aria-current={activeView === 'accounts' ? 'page' : undefined}
            onClick={() => setActiveView('accounts')}
          >
            <span className="nav-item-label">
              <IconUser size={15} />
              <span>Account Setup</span>
            </span>
            <span className="sidebar-count-pill" aria-hidden="true">
              {accountCount}
            </span>
          </button>

          <button
            type="button"
            className="nav-item"
            onClick={() => setVoiceSettingsOpen(true)}
          >
            <span className="nav-item-label">
              <IconVolume size={15} />
              <span>Voice Settings</span>
            </span>
          </button>

          {companionStatus && (
            <div className="sidebar-companion" aria-label="Antigravity Companion status">
              <div className="sidebar-companion-row">
                <span className="sidebar-companion-title">
                  <IconPuzzle size={13} />
                  <span>Antigravity Companion</span>
                </span>
                <span
                  className={
                    companionStatus.installed
                      ? 'status-dot status-dot-ok'
                      : 'status-dot status-dot-notice'
                  }
                  title={
                    companionStatus.installed
                      ? 'Companion installed'
                      : companionStatus.antigravityInstalled
                        ? 'Companion not installed'
                        : 'Antigravity IDE not detected'
                  }
                  aria-hidden="true"
                />
              </div>

              <div className="sidebar-companion-meta">
                {companionStatus.installed
                  ? 'Ready for IDE terminal commands'
                  : companionStatus.antigravityInstalled
                    ? 'Not installed'
                    : 'Antigravity IDE not found'}
              </div>

              {companionStatus.antigravityInstalled && resolvedCompanionApi && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm sidebar-companion-btn"
                  onClick={() =>
                    void (companionStatus.installed
                      ? handleUninstallCompanion()
                      : handleInstallCompanion())
                  }
                  disabled={companionBusy}
                >
                  {companionBusy
                    ? 'Updating...'
                    : companionStatus.installed
                      ? 'Uninstall Companion'
                      : 'Install Companion'}
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      <main className="app-main">
        {activeView === 'workspaces' ? (
          <WorkspacesView
            workspacesApi={workspacesApi}
            accountsApi={accountsApi}
            launchApi={launchApi}
            companionApi={companionApi}
            voiceApi={resolvedVoiceApi}
            userVoiceSettings={userVoiceSettings}
            availableVoices={availableVoices}
            voicesLoaded={voicesLoaded}
            onOpenVoiceSettings={() => setVoiceSettingsOpen(true)}
            managedByShell
            externalSelectedWorkspaceId={selectedWorkspaceId}
            initialSelectedWorkspaceId={selectedWorkspaceId}
            onSelectedWorkspaceChange={setSelectedWorkspaceId}
            onWorkspacesChanged={handleWorkspacesChanged}
            pendingCreateWorkspace={pendingCreateWorkspace}
            onCreateWorkspaceConsumed={handleCreateWorkspaceConsumed}
            externalCompanion={externalCompanion}
            incomingShortcutEvent={incomingShortcutEvent}
            onShortcutEventConsumed={clearIncomingShortcutEvent}
            onNavigateToAccounts={() => setActiveView('accounts')}
          />
        ) : (
          <AccountsView
            accountsApi={accountsApi}
            onAccountsChanged={() => void refreshSidebarAccounts()}
          />
        )}
      </main>

      <VoiceSettingsDialog
        open={voiceSettingsOpen}
        voiceApi={resolvedVoiceApi}
        initialSettings={userVoiceSettings}
        availableVoices={availableVoices}
        voicesLoaded={voicesLoaded}
        onRefreshVoices={refreshAvailableVoices}
        onSaved={(saved) => setUserVoiceSettings(saved)}
        onClose={() => setVoiceSettingsOpen(false)}
      />
    </div>
  );
}
