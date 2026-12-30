import { useState } from 'react';
import type { AccountsApi } from '../shared/accountsApi';
import type { LaunchApi } from '../shared/launchApi';
import type { WorkspacesApi } from '../shared/workspacesApi';
import taskDockLogo from './assets/taskdock-logo.svg';
import { WorkspacesView } from './views/WorkspacesView';
import { AccountsView } from './views/AccountsView';

export type ShellView = 'workspaces' | 'accounts';

export interface AppProps {
  accountsApi?: AccountsApi;
  workspacesApi?: WorkspacesApi;
  launchApi?: LaunchApi;
}

export function App({ accountsApi, workspacesApi, launchApi }: AppProps = {}) {
  const [activeView, setActiveView] = useState<ShellView>('workspaces');
  const [lastSelectedWorkspaceId, setLastSelectedWorkspaceId] = useState<string | null>(null);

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
            initialSelectedWorkspaceId={lastSelectedWorkspaceId}
            onSelectedWorkspaceChange={setLastSelectedWorkspaceId}
            onNavigateToAccounts={() => setActiveView('accounts')}
          />
        ) : (
          <AccountsView accountsApi={accountsApi} />
        )}
      </main>
    </div>
  );
}
