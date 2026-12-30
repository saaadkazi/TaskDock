import { useState } from 'react';
import { WorkspacesView } from './views/WorkspacesView';
import { AccountsView } from './views/AccountsView';

export type ShellView = 'workspaces' | 'accounts';

export function App() {
  const [activeView, setActiveView] = useState<ShellView>('workspaces');

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary Navigation">
        <div>
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              TD
            </div>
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
          <WorkspacesView onNavigateToAccounts={() => setActiveView('accounts')} />
        ) : (
          <AccountsView />
        )}
      </main>
    </div>
  );
}
