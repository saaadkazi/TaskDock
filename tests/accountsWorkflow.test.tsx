import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { AccountsView } from '../src/views/AccountsView';

const tempDirs: string[] = [];

function createIsolatedStore(): { filePath: string; store: ConfigStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase4-'));
  tempDirs.push(dir);
  const filePath = path.join(dir, 'TaskDock', CONFIG_FILE_NAME);
  return { filePath, store: new ConfigStore(filePath) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 4 Account Setup Workflow (UI + IPC Handlers + Local Persistence)', () => {
  it('starts empty, lets the user add an actual Gmail label mapped to a Chrome profile, edit it, and persists across restarts', async () => {
    const user = userEvent.setup();
    const { filePath, store } = createIsolatedStore();
    const api = createAccountHandlers(store);

    const { unmount } = render(<AccountsView accountsApi={api} />);

    // Clean empty first-run state
    expect(await screen.findByText('No accounts configured')).toBeInTheDocument();

    // Open Add Account form and enter an actual Gmail address + manual Chrome profile directory
    await user.click(screen.getByRole('button', { name: 'Add Account' }));
    await user.type(
      screen.getByLabelText('Gmail address or account label'),
      'user.personal@gmail.com'
    );
    await user.type(screen.getByLabelText('Chrome profile directory'), 'Default');
    await user.click(screen.getByRole('button', { name: 'Save Account' }));

    expect(await screen.findByText('user.personal@gmail.com')).toBeInTheDocument();
    const accountList = screen.getByRole('list');
    expect(within(accountList).getByText('Default')).toBeInTheDocument();
    expect(within(accountList).getByText('0 linked URLs')).toBeInTheDocument();

    // Edit the saved mapping
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const profileField = screen.getByLabelText('Chrome profile directory');
    await user.clear(profileField);
    await user.type(profileField, 'Profile 2');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText('Profile 2')).toBeInTheDocument();

    // Simulate closing and reopening TaskDock with a fresh ConfigStore + fresh UI mount
    unmount();
    const restartedApi = createAccountHandlers(new ConfigStore(filePath));
    render(<AccountsView accountsApi={restartedApi} />);

    expect(await screen.findByText('user.personal@gmail.com')).toBeInTheDocument();
    expect(screen.getByText('Profile 2')).toBeInTheDocument();

    // Confirm zero passwords stored in persisted config.json
    const diskJson = fs.readFileSync(filePath, 'utf-8');
    expect(diskJson).not.toMatch(/password|passwd|oauth|token/i);
  });

  it('deletes an unused account cleanly and blocks deletion when referenced by saved browser links', async () => {
    const user = userEvent.setup();
    const { store } = createIsolatedStore();

    // Seed two accounts and one workspace link referencing Account 1 via Phase 3 store
    const acc1 = store.addAccount({
      label: 'college.user@gmail.com',
      chromeProfileDirectory: 'Profile 1'
    });
    const acc2 = store.addAccount({
      label: 'Spare Label',
      chromeProfileDirectory: 'Profile 3'
    });
    const ws = store.createWorkspace('Lab Subject');
    if (!acc1.ok || !acc2.ok || !ws.ok) throw new Error('Test seed failed');

    const link = store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.edu/portal',
      accountId: acc1.value.id,
      label: 'Course Portal'
    });
    if (!link.ok) throw new Error(link.error);

    const api = createAccountHandlers(store);
    render(<AccountsView accountsApi={api} />);

    expect(await screen.findByText('college.user@gmail.com')).toBeInTheDocument();
    expect(screen.getByText('1 linked URL')).toBeInTheDocument();

    // Attempt to delete referenced account -> blocked with referencing workspace & link listed
    const accountItems = screen.getAllByRole('listitem');
    const referencedItem = accountItems.find((li) =>
      li.textContent?.includes('college.user@gmail.com')
    );
    expect(referencedItem).toBeDefined();

    await user.click(within(referencedItem!).getByRole('button', { name: 'Delete' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/cannot delete/i);
    expect(alert.textContent).toMatch(/Lab Subject/);
    expect(alert.textContent).toMatch(/Course Portal/);
    expect(alert.textContent).toMatch(/https:\/\/example\.edu\/portal/);
    // Account must still exist on disk
    expect(store.listAccounts()).toHaveLength(2);

    // Delete the unreferenced account -> succeeds cleanly
    const unusedItem = screen
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('Spare Label'));
    expect(unusedItem).toBeDefined();

    await user.click(within(unusedItem!).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Removed account "Spare Label".')).toBeInTheDocument();
    expect(screen.queryByText('Spare Label')).not.toBeInTheDocument();
    expect(store.listAccounts()).toHaveLength(1);
  });

  it('validates invalid input cleanly and contains no password fields, sign-in buttons, or auto-discovery', async () => {
    const user = userEvent.setup();
    const { store } = createIsolatedStore();
    const api = createAccountHandlers(store);

    const { container } = render(<AccountsView accountsApi={api} />);
    expect(await screen.findByText('No accounts configured')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add Account' }));

    // Strictly zero password inputs, zero Gmail sign-in or auto-discovery buttons
    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /sign in|discover|detect|scan/i })).toBeNull();

    // Invalid profile directory with path separator shows clear notice and does not save
    await user.type(screen.getByLabelText('Gmail address or account label'), 'Work Label');
    await user.type(screen.getByLabelText('Chrome profile directory'), '../Default');
    await user.click(screen.getByRole('button', { name: 'Save Account' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(store.listAccounts()).toHaveLength(0);
  });
});
