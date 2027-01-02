import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { createLaunchHandlers } from '../electron/ipc/launchIpc';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import type { ProcessRunner } from '../electron/launchers/processSpawn';
import {
  buildWorkspaceLaunchArg,
  buildWorkspaceShortcutFileName,
  parseWorkspaceLaunchArg,
  removeWorkspaceDesktopShortcut,
  type ShortcutLinkOptions,
  type WorkspaceShortcutDeps
} from '../electron/shortcuts/workspaceShortcut';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import type { LaunchApi, ShortcutLaunchEvent } from '../shared/launchApi';
import { App } from '../src/App';

const tempDirs: string[] = [];

function createShortcutFixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-p14-shortcut-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const desktopDir = path.join(rootDir, 'Desktop');
  const sampleFolder = path.join(rootDir, 'Sample Folder');
  const fakeExe = path.join(rootDir, 'Installed', 'TaskDock.exe');

  fs.mkdirSync(desktopDir, { recursive: true });
  fs.mkdirSync(sampleFolder, { recursive: true });
  fs.mkdirSync(path.dirname(fakeExe), { recursive: true });
  fs.writeFileSync(fakeExe, 'fake-taskdock-exe', 'utf-8');

  const createdShortcuts = new Map<string, ShortcutLinkOptions>();
  const shortcutDeps: WorkspaceShortcutDeps = {
    getDesktopDir: () => desktopDir,
    resolveExecutablePath: () => ({ ok: true, value: fakeExe }),
    writeShortcutLink: (shortcutPath, options) => {
      fs.writeFileSync(shortcutPath, JSON.stringify(options), 'utf-8');
      createdShortcuts.set(shortcutPath, options);
      return true;
    }
  };

  const noopPickers: WorkspaceDialogPickers = {
    pickFolder: async () => null,
    pickFile: async () => null,
    pickDesktopApp: async () => null,
    pickDocxFile: async () => null
  };

  return {
    rootDir,
    configPath,
    desktopDir,
    sampleFolder,
    fakeExe,
    store: new ConfigStore(configPath),
    shortcutDeps,
    createdShortcuts,
    noopPickers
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

describe('Phase 14 — Workspace-Specific Desktop Shortcut', () => {
  it('builds sanitized "<Workspace Name> - TaskDock.lnk" filenames, parses --launch-workspace args, and blocks removing non-TaskDock files', () => {
    expect(buildWorkspaceShortcutFileName('Python Practical')).toBe(
      'Python Practical - TaskDock.lnk'
    );
    expect(buildWorkspaceShortcutFileName('Lab: 1/2?')).toBe('Lab- 1-2- - TaskDock.lnk');

    const arg = buildWorkspaceLaunchArg('ws-uuid-1234');
    expect(arg).toBe('--launch-workspace=ws-uuid-1234');
    expect(parseWorkspaceLaunchArg(['TaskDock.exe', arg])).toBe('ws-uuid-1234');
    expect(parseWorkspaceLaunchArg(['TaskDock.exe', '--other'])).toBeNull();

    const fixture = createShortcutFixture();
    const unrelatedFile = path.join(fixture.desktopDir, 'MyPersonalNotes.lnk');
    fs.writeFileSync(unrelatedFile, 'user-shortcut', 'utf-8');

    // Refuses to remove any Desktop shortcut not created by TaskDock
    const refused = removeWorkspaceDesktopShortcut(
      unrelatedFile,
      null,
      fixture.store,
      fixture.shortcutDeps
    );
    expect(refused.ok).toBe(false);
    expect(fs.existsSync(unrelatedFile)).toBe(true);
  });

  it('creates "<Workspace Name> - TaskDock.lnk", offers explicit opt-in update on rename without silent edits, and offers explicit opt-in removal on delete', async () => {
    const user = userEvent.setup();
    const fixture = createShortcutFixture();
    const ws = fixture.store.createWorkspace('Lab Alpha');
    if (!ws.ok) throw new Error(ws.error);

    const workspacesApi = createWorkspaceHandlers(
      fixture.store,
      fixture.noopPickers,
      fixture.shortcutDeps
    );

    render(
      <App
        accountsApi={createAccountHandlers(fixture.store)}
        workspacesApi={workspacesApi}
      />
    );

    expect(await screen.findByRole('heading', { level: 2, name: 'Lab Alpha' })).toBeInTheDocument();

    // 1. Create Desktop Shortcut
    await user.click(screen.getByRole('button', { name: 'Create Desktop Shortcut' }));
    const oldLnk = path.join(fixture.desktopDir, 'Lab Alpha - TaskDock.lnk');
    expect(
      await screen.findByText(/Created Desktop shortcut "Lab Alpha - TaskDock\.lnk"/i)
    ).toBeInTheDocument();
    expect(fs.existsSync(oldLnk)).toBe(true);
    expect(fixture.createdShortcuts.get(oldLnk)).toMatchObject({
      target: fixture.fakeExe,
      args: `--launch-workspace=${ws.value.id}`,
      icon: fixture.fakeExe,
      iconIndex: 0
    });

    // 2. Rename workspace -> does NOT silently rename Desktop shortcut; offers explicit confirmation
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const renameInput = screen.getByLabelText('Workspace name');
    await user.clear(renameInput);
    await user.type(renameInput, 'Lab Beta');
    await user.click(screen.getByRole('button', { name: 'Save Name' }));

    expect(
      await screen.findByText(/Update Desktop shortcut for .Lab Beta.\?/i)
    ).toBeInTheDocument();
    const newLnk = path.join(fixture.desktopDir, 'Lab Beta - TaskDock.lnk');
    // Old shortcut is still untouched until explicit user confirmation!
    expect(fs.existsSync(oldLnk)).toBe(true);
    expect(fs.existsSync(newLnk)).toBe(false);

    // Explicitly confirm updating ONLY the TaskDock-created shortcut
    await user.click(screen.getByRole('button', { name: 'Update Desktop Shortcut' }));
    expect(
      await screen.findByText(/Updated Desktop shortcut to "Lab Beta - TaskDock\.lnk"/i)
    ).toBeInTheDocument();
    expect(fs.existsSync(newLnk)).toBe(true);
    expect(fs.existsSync(oldLnk)).toBe(false);

    // 3. Delete workspace WITHOUT checking optional shortcut removal -> Desktop shortcut stays untouched!
    const ws2 = fixture.store.createWorkspace('Keep Shortcut WS');
    if (!ws2.ok) throw new Error(ws2.error);
    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    await user.click(screen.getByRole('button', { name: 'Workspaces' }));
    await user.click(await screen.findByRole('button', { name: /Keep Shortcut WS/ }));
    await user.click(screen.getByRole('button', { name: 'Create Desktop Shortcut' }));
    const keepLnk = path.join(fixture.desktopDir, 'Keep Shortcut WS - TaskDock.lnk');
    expect(await screen.findByText(/Created Desktop shortcut "Keep Shortcut WS - TaskDock\.lnk"/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete Workspace' }));
    const deleteCheckbox1 = await screen.findByRole('checkbox', {
      name: /Also remove the Desktop shortcut TaskDock created/i
    });
    expect(deleteCheckbox1).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    expect(await screen.findByText(/Deleted workspace "Keep Shortcut WS"/i)).toBeInTheDocument();
    expect(fs.existsSync(keepLnk)).toBe(true);

    // 4. Delete Lab Beta WITH explicit checkbox checked -> removes ONLY Lab Beta - TaskDock.lnk!
    await user.click(screen.getByRole('button', { name: 'Delete Workspace' }));
    const deleteCheckbox2 = await screen.findByRole('checkbox', {
      name: /Also remove the Desktop shortcut TaskDock created/i
    });
    await user.click(deleteCheckbox2);
    await user.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    expect(
      await screen.findByText(/Also removed the TaskDock Desktop shortcut "Lab Beta - TaskDock\.lnk"/i)
    ).toBeInTheDocument();
    expect(fs.existsSync(newLnk)).toBe(false);
    // The earlier unremoved shortcut and sample folder were never touched
    expect(fs.existsSync(keepLnk)).toBe(true);
    expect(fs.existsSync(fixture.sampleFolder)).toBe(true);
  });

  it('activates Open All via cold-start and warm-start shortcut events, keeps TaskDock open showing Launch Results, and handles deleted-workspace shortcuts cleanly', async () => {
    const user = userEvent.setup();
    const fixture = createShortcutFixture();
    const ws = fixture.store.createWorkspace('Shortcut Target');
    if (!ws.ok) throw new Error(ws.error);
    fixture.store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: fixture.sampleFolder,
      label: 'Sample Dir'
    });

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async () => undefined),
      openWithShell: vi.fn(async () => undefined)
    };
    const baseLaunch = createLaunchHandlers(fixture.store, { localDeps: { runner } });
    const coldResult = await baseLaunch.launchWorkspace({
      workspaceId: ws.value.id,
      mode: 'all'
    });

    let pushWarmEvent: ((event: ShortcutLaunchEvent) => void) | null = null;
    const launchApi: LaunchApi = {
      launchWorkspace: baseLaunch.launchWorkspace,
      consumePendingShortcutLaunch: vi.fn(async () => ({
        eventId: 'evt-cold-1',
        workspaceId: ws.value.id,
        result: coldResult
      })),
      onShortcutLaunchEvent: vi.fn((listener) => {
        pushWarmEvent = listener;
        return () => {
          pushWarmEvent = null;
        };
      })
    };

    render(
      <App
        accountsApi={createAccountHandlers(fixture.store)}
        workspacesApi={createWorkspaceHandlers(
          fixture.store,
          fixture.noopPickers,
          fixture.shortcutDeps
        )}
        launchApi={launchApi}
      />
    );

    // Cold-start shortcut launch opens TaskDock directly to Launch Results for Shortcut Target
    const resultsPanel = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(resultsPanel).getByText(/Launch Results — Shortcut Target/)).toBeInTheDocument();
    expect(within(resultsPanel).getByText('1 opened')).toBeInTheDocument();

    // Switch to Account Setup, then simulate warm-start (second-instance) activation of a deleted workspace shortcut
    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Account Setup' })).toBeInTheDocument();

    const deletedResult = await baseLaunch.launchWorkspace({
      workspaceId: 'deleted-ws-id',
      mode: 'all'
    });
    expect(pushWarmEvent).not.toBeNull();
    act(() => {
      pushWarmEvent?.({
        eventId: 'evt-warm-deleted',
        workspaceId: 'deleted-ws-id',
        result: deletedResult
      });
    });

    // Switches back to Workspaces and shows clear non-crashing error notice
    expect(await screen.findByRole('heading', { level: 1, name: 'Workspaces' })).toBeInTheDocument();
    expect(
      await screen.findByText(/Selected workspace was not found in local configuration/i)
    ).toBeInTheDocument();
  });

  it('starts cold-start Desktop shortcuts immediately without waiting for did-finish-load, cleans up the speech worker on quit, and deduplicates duplicate shortcut event delivery', async () => {
    const mainSource = fs.readFileSync(
      path.resolve(__dirname, '../electron/main.ts'),
      'utf-8'
    );
    const consumeIdx = mainSource.indexOf('ipcMain.handle(LAUNCH_IPC_CHANNELS.consumePendingShortcutLaunch');
    const createWinIdx = mainSource.indexOf('mainWindow = createMainWindow();');
    const coldTriggerIdx = mainSource.indexOf('void triggerWorkspaceShortcutLaunch(initialShortcutWorkspaceId);');
    expect(consumeIdx).toBeGreaterThan(-1);
    expect(createWinIdx).toBeGreaterThan(consumeIdx);
    expect(coldTriggerIdx).toBeGreaterThan(createWinIdx);
    const coldBlock = mainSource.slice(createWinIdx, coldTriggerIdx + 80);
    expect(coldBlock).not.toMatch(/\.once\(\s*['"]did-finish-load['"]/);
    expect(mainSource).toContain('localVoiceService.dispose();');
    expect(mainSource).toContain('localVoiceService.warmup()');

    // Verify duplicate eventId delivery (both consumePendingShortcutLaunch and shortcutLaunchEvent) stays safe
    const fixture = createShortcutFixture();
    const ws = fixture.store.createWorkspace('Dedup Target');
    if (!ws.ok) throw new Error(ws.error);
    fixture.store.addResource(ws.value.id, { type: 'plain_folder', path: fixture.sampleFolder });
    const mockRunner: ProcessRunner = {
      spawnDetached: vi.fn(async () => undefined),
      openWithShell: vi.fn(async () => undefined)
    };
    const baseLaunch = createLaunchHandlers(fixture.store, {
      localDeps: { runner: mockRunner }
    });
    const coldResult = await baseLaunch.launchWorkspace({
      workspaceId: ws.value.id,
      mode: 'all'
    });
    const dupEvent: ShortcutLaunchEvent = {
      eventId: 'evt-dup-1',
      workspaceId: ws.value.id,
      result: coldResult
    };
    let pushEvent: ((event: ShortcutLaunchEvent) => void) | null = null;
    const launchApi: LaunchApi = {
      launchWorkspace: baseLaunch.launchWorkspace,
      consumePendingShortcutLaunch: vi.fn(async () => dupEvent),
      onShortcutLaunchEvent: vi.fn((listener) => {
        pushEvent = listener;
        return () => {
          pushEvent = null;
        };
      })
    };

    render(
      <App
        accountsApi={createAccountHandlers(fixture.store)}
        workspacesApi={createWorkspaceHandlers(
          fixture.store,
          fixture.noopPickers,
          fixture.shortcutDeps
        )}
        launchApi={launchApi}
      />
    );
    const panel = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(panel).getByText(/Launch Results — Dedup Target/)).toBeInTheDocument();
    act(() => {
      pushEvent?.(dupEvent);
    });
    expect(screen.getAllByRole('status', { name: 'Launch Results' })).toHaveLength(1);
  });
});
