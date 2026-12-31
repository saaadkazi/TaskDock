import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { AccountsView } from '../src/views/AccountsView';
import { WorkspacesView } from '../src/views/WorkspacesView';

const tempDirs: string[] = [];

const noopPickers: WorkspaceDialogPickers = {
  pickFolder: async () => null,
  pickFile: async () => null,
  pickDesktopApp: async () => null
};

function createIsolatedEnv(): { configPath: string; store: ConfigStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase6-'));
  tempDirs.push(dir);
  const configPath = path.join(dir, 'TaskDock', CONFIG_FILE_NAME);
  return { configPath, store: new ConfigStore(configPath) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 6 Unified Browser-Link Configuration & Account Assignment', () => {
  it('explains that Account Setup is required before adding browser links when no accounts exist', async () => {
    const user = userEvent.setup();
    const { store } = createIsolatedEnv();
    const ws = store.createWorkspace('Research Workspace');
    if (!ws.ok) throw new Error(ws.error);

    const onNavigateToAccounts = vi.fn();
    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        accountsApi={createAccountHandlers(store)}
        onNavigateToAccounts={onNavigateToAccounts}
      />
    );

    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    expect(await screen.findByText('Account setup required first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Browser Link' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Go to Account Setup' }));
    expect(onNavigateToAccounts).toHaveBeenCalledTimes(1);
  });

  it('requires an assigned account/profile for every browser link, saves any pasted URL uniformly, and persists across restarts', async () => {
    const user = userEvent.setup();
    const { configPath, store } = createIsolatedEnv();

    const acc = store.addAccount({
      label: 'student.acc@gmail.com',
      chromeProfileDirectory: 'Profile 1'
    });
    const ws = store.createWorkspace('Coursework');
    if (!acc.ok || !ws.ok) throw new Error('Setup failed');

    const { unmount, container } = render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        accountsApi={createAccountHandlers(store)}
      />
    );

    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    await user.click(await screen.findByRole('button', { name: 'Add Browser Link' }));

    // No separate website/app selector, no password inputs, no direct <a> bypass links
    expect(container.querySelectorAll('select')).toHaveLength(1);
    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Open All' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Open Selected' })).toBeDisabled();

    // Attempt to save a public link without selecting an account -> rejected clearly
    await user.type(screen.getByLabelText('Browser URL'), 'https://docs.python.org/3/');
    await user.click(screen.getByRole('button', { name: 'Save Link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/account|profile/i);
    expect(store.getWorkspace(ws.value.id)?.resources).toHaveLength(0);

    // Assign account/profile and save public documentation link
    await user.selectOptions(
      screen.getByLabelText('Assigned account / Chrome profile'),
      acc.value.id
    );
    await user.type(screen.getByLabelText('Display label (optional)'), 'Python Docs');
    await user.click(screen.getByRole('button', { name: 'Save Link' }));

    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    const linksList = await screen.findByRole('list', { name: 'Workspace browser links' });
    expect(within(linksList).getByText('Python Docs')).toBeInTheDocument();
    expect(within(linksList).getByText('https://docs.python.org/3/')).toBeInTheDocument();
    expect(within(linksList).getByText('student.acc@gmail.com (Profile 1)')).toBeInTheDocument();

    // Also add a second URL (e.g., a specific conversation URL) using the exact same uniform form
    await user.click(screen.getByRole('button', { name: 'Add Browser Link' }));
    await user.type(screen.getByLabelText('Browser URL'), 'https://chatgpt.com/c/example-thread');
    await user.selectOptions(
      screen.getByLabelText('Assigned account / Chrome profile'),
      acc.value.id
    );
    await user.click(screen.getByRole('button', { name: 'Save Link' }));

    expect(
      await within(linksList).findByText('https://chatgpt.com/c/example-thread')
    ).toBeInTheDocument();

    // Simulate app restart with fresh ConfigStore
    unmount();
    const restartedStore = new ConfigStore(configPath);
    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(restartedStore, noopPickers)}
        accountsApi={createAccountHandlers(restartedStore)}
      />
    );

    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    const persistedLinks = await screen.findByRole('list', { name: 'Workspace browser links' });
    expect(within(persistedLinks).getAllByRole('listitem')).toHaveLength(2);
    expect(within(persistedLinks).getByText('Python Docs')).toBeInTheDocument();
    expect(
      within(persistedLinks).getByText('https://chatgpt.com/c/example-thread')
    ).toBeInTheDocument();
  });

  it('allows reassigning a browser link from Account A to Account B, unblocking Account A deletion, and supports removing links', async () => {
    const user = userEvent.setup();
    const { configPath, store } = createIsolatedEnv();

    const accA = store.addAccount({ label: 'Account A', chromeProfileDirectory: 'Default' });
    const accB = store.addAccount({ label: 'Account B', chromeProfileDirectory: 'Profile 2' });
    const ws = store.createWorkspace('Client Project');
    if (!accA.ok || !accB.ok || !ws.ok) throw new Error('Setup failed');

    const added = store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com/dashboard',
      accountId: accA.value.id,
      label: 'Client Portal'
    });
    if (!added.ok) throw new Error(added.error);

    // Confirm Account A deletion is blocked while referenced
    const accountsRender1 = render(<AccountsView accountsApi={createAccountHandlers(store)} />);
    const accARow1 = (await screen.findAllByRole('listitem')).find((li) =>
      li.textContent?.includes('Account A')
    );
    await user.click(within(accARow1!).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot delete/i);
    accountsRender1.unmount();

    // Reassign link from Account A to Account B in WorkspacesView
    const wsRender = render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        accountsApi={createAccountHandlers(store)}
      />
    );
    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    const linksList = await screen.findByRole('list', { name: 'Workspace browser links' });
    await user.click(within(linksList).getByRole('button', { name: 'Edit' }));
    await user.selectOptions(
      screen.getByLabelText('Assigned account / Chrome profile'),
      accB.value.id
    );
    await user.click(screen.getByRole('button', { name: 'Save Link Changes' }));

    expect(await within(linksList).findByText('Account B (Profile 2)')).toBeInTheDocument();
    wsRender.unmount();

    // Account A can now be deleted cleanly in Account Setup
    const restartedStore = new ConfigStore(configPath);
    const accountsRender2 = render(
      <AccountsView accountsApi={createAccountHandlers(restartedStore)} />
    );
    const accARow2 = (await screen.findAllByRole('listitem')).find((li) =>
      li.textContent?.includes('Account A')
    );
    await user.click(within(accARow2!).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Removed account "Account A".')).toBeInTheDocument();
    accountsRender2.unmount();

    // Remove the browser link from the workspace
    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(restartedStore, noopPickers)}
        accountsApi={createAccountHandlers(restartedStore)}
      />
    );
    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    const linksList2 = await screen.findByRole('list', { name: 'Workspace browser links' });
    await user.click(within(linksList2).getByRole('button', { name: 'Remove' }));
    expect(
      await screen.findByText('No browser links added to this workspace yet.')
    ).toBeInTheDocument();
    expect(restartedStore.getWorkspace(ws.value.id)?.resources).toHaveLength(0);
  });
});
