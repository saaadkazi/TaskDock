import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { WorkspacesView } from '../src/views/WorkspacesView';

const tempDirs: string[] = [];

function createIsolatedEnv(): {
  rootDir: string;
  configPath: string;
  store: ConfigStore;
  diskTargets: {
    plainFolder: string;
    antigravityFolder: string;
    localFile: string;
    desktopExe: string;
    desktopLnk: string;
  };
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase5-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const plainFolder = path.join(rootDir, 'UserData', 'Notes Folder');
  const antigravityFolder = path.join(rootDir, 'UserData', 'Project Repo');
  const localFile = path.join(rootDir, 'UserData', 'guide.pdf');
  const desktopExe = path.join(rootDir, 'UserData', 'Tool.exe');
  const desktopLnk = path.join(rootDir, 'UserData', 'Shortcut.lnk');

  fs.mkdirSync(plainFolder, { recursive: true });
  fs.mkdirSync(antigravityFolder, { recursive: true });
  fs.writeFileSync(localFile, 'sample file', 'utf-8');
  fs.writeFileSync(desktopExe, 'stub exe', 'utf-8');
  fs.writeFileSync(desktopLnk, 'stub lnk', 'utf-8');

  return {
    rootDir,
    configPath,
    store: new ConfigStore(configPath),
    diskTargets: {
      plainFolder,
      antigravityFolder,
      localFile,
      desktopExe,
      desktopLnk
    }
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 5 Workspace & Local Resource Management Workflow', () => {
  it('creates, renames, manages all four local resource types via pickers, distinguishes plain vs Antigravity folders, and persists across restarts', async () => {
    const user = userEvent.setup();
    const { configPath, store, diskTargets } = createIsolatedEnv();

    const pickFolder = vi
      .fn<WorkspaceDialogPickers['pickFolder']>()
      .mockResolvedValueOnce(diskTargets.plainFolder)
      .mockResolvedValueOnce(diskTargets.antigravityFolder);
    const pickFile = vi
      .fn<WorkspaceDialogPickers['pickFile']>()
      .mockResolvedValueOnce(diskTargets.localFile);
    const pickDesktopApp = vi
      .fn<WorkspaceDialogPickers['pickDesktopApp']>()
      .mockResolvedValueOnce(diskTargets.desktopExe);

    const api = createWorkspaceHandlers(store, { pickFolder, pickFile, pickDesktopApp });
    const { unmount } = render(<WorkspacesView workspacesApi={api} />);

    // Empty clean start
    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument();

    // Create a custom workspace
    await user.click(screen.getByRole('button', { name: 'New Workspace' }));
    await user.type(screen.getByLabelText('Workspace name'), 'Subject One');
    await user.click(screen.getByRole('button', { name: 'Create Workspace' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Subject One' })).toBeInTheDocument();

    // Rename workspace
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const renameInput = screen.getByLabelText('Workspace name');
    await user.clear(renameInput);
    await user.type(renameInput, 'Subject One Renamed');
    await user.click(screen.getByRole('button', { name: 'Save Name' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Subject One Renamed' })
    ).toBeInTheDocument();

    // 1. Add Plain Local Folder via folder picker
    await user.click(screen.getByRole('button', { name: 'Add Folder (File Explorer)' }));
    await user.click(screen.getByRole('button', { name: 'Browse Folder...' }));
    await user.type(screen.getByLabelText('Display label (optional)'), 'Class Notes');
    await user.click(screen.getByRole('button', { name: 'Save Item' }));

    // 2. Add Antigravity Project Folder via folder picker
    await user.click(screen.getByRole('button', { name: 'Add Antigravity Folder' }));
    await user.click(screen.getByRole('button', { name: 'Browse Folder...' }));
    await user.type(screen.getByLabelText('Display label (optional)'), 'Codebase');
    await user.click(screen.getByRole('button', { name: 'Save Item' }));

    // 3. Add Local File via file picker
    await user.click(screen.getByRole('button', { name: 'Add Local File' }));
    await user.click(screen.getByRole('button', { name: 'Browse File...' }));
    await user.click(screen.getByRole('button', { name: 'Save Item' }));

    // 4. Add Desktop App (.exe) via app picker
    await user.click(screen.getByRole('button', { name: 'Add Desktop App (.exe / .lnk)' }));
    await user.click(screen.getByRole('button', { name: 'Browse App...' }));
    await user.click(screen.getByRole('button', { name: 'Save Item' }));

    const itemsList = await screen.findByRole('list', { name: 'Workspace local items' });
    expect(within(itemsList).getByText('File Explorer Folder')).toBeInTheDocument();
    expect(within(itemsList).getByText('Antigravity IDE Project')).toBeInTheDocument();
    expect(within(itemsList).getByText('Local File')).toBeInTheDocument();
    expect(within(itemsList).getByText('Desktop App (.exe / .lnk)')).toBeInTheDocument();
    expect(within(itemsList).getAllByTitle('Opens in Windows File Explorer').length).toBeGreaterThanOrEqual(1);
    expect(
      within(itemsList).getAllByTitle('Opens in Antigravity IDE (new window)').length
    ).toBeGreaterThanOrEqual(1);

    // Edit desktop app to a .lnk shortcut and add a label
    const appRow = within(itemsList)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes(diskTargets.desktopExe));
    expect(appRow).toBeDefined();
    await user.click(within(appRow!).getByRole('button', { name: 'Edit' }));
    const pathField = screen.getByLabelText('Application or shortcut path (.exe / .lnk)');
    await user.clear(pathField);
    await user.type(pathField, diskTargets.desktopLnk);
    await user.type(screen.getByLabelText('Display label (optional)'), 'My Shortcut');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText('My Shortcut')).toBeInTheDocument();

    // Simulate app restart with fresh ConfigStore & fresh component mount
    unmount();
    const restartedApi = createWorkspaceHandlers(new ConfigStore(configPath), {
      pickFolder,
      pickFile,
      pickDesktopApp
    });
    render(<WorkspacesView workspacesApi={restartedApi} />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Subject One Renamed' })
    ).toBeInTheDocument();
    const persistedList = screen.getByRole('list', { name: 'Workspace local items' });
    expect(within(persistedList).getAllByRole('listitem')).toHaveLength(4);
    expect(within(persistedList).getByText('Class Notes')).toBeInTheDocument();
    expect(within(persistedList).getByText('Codebase')).toBeInTheDocument();
    expect(within(persistedList).getByText('My Shortcut')).toBeInTheDocument();
  });

  it('never deletes actual folders, files, shortcuts, or apps on disk when removing items or deleting a workspace', async () => {
    const user = userEvent.setup();
    const { store, diskTargets } = createIsolatedEnv();

    const ws = store.createWorkspace('Cleanup Check');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, { type: 'plain_folder', path: diskTargets.plainFolder });
    store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: diskTargets.antigravityFolder
    });
    store.addResource(ws.value.id, { type: 'local_file', path: diskTargets.localFile });
    store.addResource(ws.value.id, { type: 'desktop_app', path: diskTargets.desktopLnk });

    const noopPickers: WorkspaceDialogPickers = {
      pickFolder: async () => null,
      pickFile: async () => null,
      pickDesktopApp: async () => null
    };
    const api = createWorkspaceHandlers(store, noopPickers);
    render(<WorkspacesView workspacesApi={api} />);

    const itemsList = await screen.findByRole('list', { name: 'Workspace local items' });
    expect(within(itemsList).getAllByRole('listitem')).toHaveLength(4);

    // Remove one item from TaskDock
    const firstItem = within(itemsList).getAllByRole('listitem')[0];
    await user.click(within(firstItem).getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText(/not deleted/i)).toBeInTheDocument();
    expect(fs.existsSync(diskTargets.plainFolder)).toBe(true);

    // Delete the entire workspace from TaskDock with confirmation
    await user.click(screen.getByRole('button', { name: 'Delete Workspace' }));
    const confirmAlert = await screen.findByRole('alert');
    expect(confirmAlert.textContent).toMatch(/will not be deleted/i);
    await user.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument();
    expect(store.listWorkspaces()).toHaveLength(0);

    // Every single real folder, file, exe, and lnk on disk MUST still exist
    expect(fs.existsSync(diskTargets.plainFolder)).toBe(true);
    expect(fs.existsSync(diskTargets.antigravityFolder)).toBe(true);
    expect(fs.existsSync(diskTargets.localFile)).toBe(true);
    expect(fs.existsSync(diskTargets.desktopExe)).toBe(true);
    expect(fs.existsSync(diskTargets.desktopLnk)).toBe(true);
  });

  it('rejects non-.exe/.lnk desktop app paths and disables launch buttons on an empty workspace', async () => {
    const user = userEvent.setup();
    const { store } = createIsolatedEnv();
    const ws = store.createWorkspace('Validation Check');
    if (!ws.ok) throw new Error(ws.error);

    const noopPickers: WorkspaceDialogPickers = {
      pickFolder: async () => null,
      pickFile: async () => null,
      pickDesktopApp: async () => null
    };
    const api = createWorkspaceHandlers(store, noopPickers);
    render(<WorkspacesView workspacesApi={api} />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Validation Check' })
    ).toBeInTheDocument();

    // Phase 11 launch buttons are present and disabled when the workspace has 0 items
    expect(screen.getByRole('button', { name: 'Open All' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Open Selected' })).toBeDisabled();

    // Attempt to save unsupported desktop app extension (.bat)
    await user.click(screen.getByRole('button', { name: 'Add Desktop App (.exe / .lnk)' }));
    await user.type(
      screen.getByLabelText('Application or shortcut path (.exe / .lnk)'),
      'C:\\Scripts\\run.bat'
    );
    await user.click(screen.getByRole('button', { name: 'Save Item' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/\.exe or \.lnk/i);
    expect(store.getWorkspace(ws.value.id)?.resources).toHaveLength(0);
  });
});
