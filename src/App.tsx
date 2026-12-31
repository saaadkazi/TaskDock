import { useCallback, useEffect, useState } from 'react';
import type { AccountsApi } from '../shared/accountsApi';
import type { CompanionApi } from '../shared/companionApi';
import type { LaunchApi, ShortcutLaunchEvent } from '../shared/launchApi';
import type { WorkspacesApi } from '../shared/workspacesApi';
import taskDockLogo from './assets/taskdock-logo.svg';
import { WorkspacesView } from './views/WorkspacesView';
import { AccountsView } from './views/AccountsView';

export type ShellView = 'workspaces' | 'accounts';

export interface AppProps {
  accountsApi?: AccountsApi;
  workspacesApi?: WorkspacesApi;
  launchApi?: LaunchApi;
  companionApi?: CompanionApi;
}

export function App({ accountsApi, workspacesApi, launchApi, companionApi }: AppProps = {}) {
  const [activeView, setActiveView] = useState<ShellView>('workspaces');
  const [lastSelectedWorkspaceId, setLastSelectedWorkspaceId] = useState<string | null>(null);
  const [incomingShortcutEvent, setIncomingShortcutEvent] = useState<ShortcutLaunchEvent | null>(
    null
  );

  const resolvedLaunchApi = launchApi ?? window.taskDock?.launch;

  const handleShortcutLaunchEvent = useCallback((event: ShortcutLaunchEvent) => {
    setActiveView('workspaces');
    setLastSelectedWorkspaceId(event.workspaceId);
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

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary Navigation">
        <div>
          <div className="brand">
            <img
              src={taskDockLogo}
              alt=""
              aria-hidden="true"
              className="brand-mark-logo"
              width={32}
              height={32}
            />
            <div className="brand-text">
              <span className="brand-title">TaskDock</span>
              <span className="brand-subtitle">Local Workspace Launcher</span>
            </div>
          </div>

          <nav className="nav-list" aria-label="Workflow sections">
            <button
              type="button"
              className="nav-item"
              aria-current={activeView === 'workspaces' ? 'page' : undefined}
              onClick={() => setActiveView('workspaces')}
            >
              Workspaces
            </button>
            <button
              type="button"
              className="nav-item"
              aria-current={activeView === 'accounts' ? 'page' : undefined}
              onClick={() => setActiveView('accounts')}
            >
              Account Setup
            </button>
          </nav>
        </div>

        <footer className="sidebar-footer">Local Windows 11 Desktop App</footer>
      </aside>

      <main className="main-content">
        {activeView === 'workspaces' ? (
          <WorkspacesView
            workspacesApi={workspacesApi}
            accountsApi={accountsApi}
            launchApi={launchApi}
            companionApi={companionApi}
            initialSelectedWorkspaceId={lastSelectedWorkspaceId}
            onSelectedWorkspaceChange={setLastSelectedWorkspaceId}
            incomingShortcutEvent={incomingShortcutEvent}
            onShortcutEventConsumed={clearIncomingShortcutEvent}
            onNavigateToAccounts={() => setActiveView('accounts')}
          />
        ) : (
          <AccountsView accountsApi={accountsApi} />
        )}
      </main>
    </div>
  );
}
