import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { createLaunchHandlers } from '../electron/ipc/launchIpc';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import type { AntigravityInstallation } from '../electron/launchers/antigravityLocator';
import type { ProcessRunner, SpawnRequest } from '../electron/launchers/processSpawn';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { App } from '../src/App';

const tempDirs: string[] = [];

function createE2EEnvironment() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase12-e2e-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const store = new ConfigStore(configPath);

  // Paths with spaces, parentheses, and ampersands to verify edge-case handling
  const notesFolder = path.join(rootDir, 'Folders', 'Notes (Sem 1) & Refs');
  const projectFolder = path.join(rootDir, 'Projects', 'Codebase (v2) Main');
  const extraFolder = path.join(rootDir, 'Folders', 'Client Assets (2026)');
  const localFile = path.join(rootDir, 'Files', 'Syllabus (Draft) & Plan.txt');
  const appExe = path.join(rootDir, 'Apps', 'Utility (x64).exe');
  const appLnk = path.join(rootDir, 'Apps', 'Quick Launch (1).lnk');
  const masterDocx = path.join(rootDir, 'Templates', 'Master (2026).docx');
  const destFolder = path.join(rootDir, 'Generated (Outputs)');

  for (const dir of [
    notesFolder,
    projectFolder,
    extraFolder,
    path.dirname(localFile),
    path.dirname(appExe),
    path.dirname(masterDocx),
    destFolder
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(localFile, 'syllabus content', 'utf-8');
  fs.writeFileSync(appExe, 'stub-exe', 'utf-8');
  fs.writeFileSync(appLnk, 'stub-lnk', 'utf-8');
  const masterBytes = Buffer.from('PK\x03\x04phase12-master-docx-immutable-bytes');
  fs.writeFileSync(masterDocx, masterBytes);
  // Make master template read-only to confirm generated copies become editable while master stays read-only & untouched
  fs.chmodSync(masterDocx, 0o444);

  const fakeAgy: Extract<AntigravityInstallation, { mode: 'cli_js' }> = {
    mode: 'cli_js',
    installDir: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE',
    exePath: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
    cliJsPath:
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js'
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
    store,
    masterBytes,
    noopPickers,
    fakeAgy,
    fakeChromeExe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    fakeWordExe: 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
    paths: {
      notesFolder,
      projectFolder,
      extraFolder,
      localFile,
      appExe,
      appLnk,
      masterDocx,
      destFolder
    }
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      // Restore write permission on read-only test master before temp cleanup
      const masterCandidate = path.join(dir, 'Templates', 'Master (2026).docx');
      if (fs.existsSync(masterCandidate)) {
        try {
          fs.chmodSync(masterCandidate, 0o666);
        } catch {
          // ignore
        }
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 12 End-to-End Integration & Edge-Case Hardening', () => {
  it('runs the full lifecycle across Account Setup, multiple workspaces, special-character paths, repeated Open All / Open Selected, restart persistence, and zero-password storage verification', async () => {
    const user = userEvent.setup();
    const env = createE2EEnvironment();
    const spawned: SpawnRequest[] = [];
    const shellOpened: string[] = [];

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
      }),
      openWithShell: vi.fn(async (target) => {
        shellOpened.push(target);
      })
    };

    const makeApis = (store: ConfigStore) => ({
      accountsApi: createAccountHandlers(store),
      workspacesApi: createWorkspaceHandlers(store, env.noopPickers),
      launchApi: createLaunchHandlers(store, {
        localDeps: { runner, locateAntigravity: () => env.fakeAgy },
        chromeDeps: {
          runner,
          locateChrome: () => env.fakeChromeExe,
          profileDirectoryExists: (dir) => dir === 'Default' || dir === 'Profile 1',
          interProfileDelayMs: 0
        },
        wordDeps: { runner, locateWord: () => env.fakeWordExe }
      })
    });

    const apis = makeApis(env.store);
    const { unmount } = render(<App {...apis} />);

    // 1. Fresh empty start
    expect(await screen.findByText('No workspaces yet')).toBeInTheDocument();

    // 2. Account Setup: add 2 accounts mapped to 2 Chrome profiles
    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    expect(await screen.findByText('No accounts configured')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add Account' }));
    await user.type(screen.getByLabelText('Gmail address or account label'), 'study.user@gmail.com');
    await user.type(screen.getByLabelText('Chrome profile directory'), 'Default');
    await user.click(screen.getByRole('button', { name: 'Save Account' }));
    expect(await screen.findByText('study.user@gmail.com')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add Account' }));
    await user.type(screen.getByLabelText('Gmail address or account label'), 'work.user@gmail.com');
    await user.type(screen.getByLabelText('Chrome profile directory'), 'Profile 1');
    await user.click(screen.getByRole('button', { name: 'Save Account' }));
    expect(await screen.findByText('work.user@gmail.com')).toBeInTheDocument();

    // 3. Workspaces: create Workspace A (with Word template + special-character paths + 2 Chrome profiles)
    // and Workspace B (without Word template)
    await user.click(screen.getByRole('button', { name: 'Workspaces' }));
    await user.click(screen.getByRole('button', { name: 'New Workspace' }));
    await user.type(screen.getByLabelText('Workspace name'), 'Lab Session (A)');
    await user.click(screen.getByRole('button', { name: 'Create Workspace' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Lab Session (A)' })).toBeInTheDocument();

    // Seed resources on Workspace A via store-backed UI & verify special-character paths
    const wsA = env.store.listWorkspaces().find((w) => w.name === 'Lab Session (A)')!;
    const accStudy = env.store.listAccounts().find((a) => a.label === 'study.user@gmail.com')!;
    const accWork = env.store.listAccounts().find((a) => a.label === 'work.user@gmail.com')!;

    env.store.addResource(wsA.id, {
      type: 'plain_folder',
      path: env.paths.notesFolder,
      label: 'Course Notes'
    });
    env.store.addResource(wsA.id, {
      type: 'antigravity_folder',
      path: env.paths.projectFolder,
      label: 'Main Repo'
    });
    env.store.addResource(wsA.id, {
      type: 'local_file',
      path: env.paths.localFile,
      label: 'Syllabus'
    });
    env.store.addResource(wsA.id, {
      type: 'desktop_app',
      path: env.paths.appExe,
      label: 'Utility App'
    });
    env.store.addResource(wsA.id, {
      type: 'desktop_app',
      path: env.paths.appLnk,
      label: 'Quick Shortcut'
    });
    env.store.addResource(wsA.id, {
      type: 'browser_link',
      url: 'https://docs.example.org/search?q=a+b&mode=1',
      accountId: accStudy.id,
      label: 'Docs Link'
    });
    env.store.addResource(wsA.id, {
      type: 'browser_link',
      url: 'https://portal.example.org/project/(active)',
      accountId: accWork.id,
      label: 'Portal Link'
    });
    env.store.setWordTemplate(wsA.id, {
      masterPath: env.paths.masterDocx,
      destinationFolder: env.paths.destFolder,
      namingMode: 'custom',
      customOutputName: 'Session (Lab) Report'
    });

    // Create Workspace B (no Word template)
    await user.click(screen.getByRole('button', { name: 'New Workspace' }));
    await user.type(screen.getByLabelText('Workspace name'), 'Project Workspace (No Template)');
    await user.click(screen.getByRole('button', { name: 'Create Workspace' }));
    const wsB = env.store
      .listWorkspaces()
      .find((w) => w.name === 'Project Workspace (No Template)')!;
    env.store.addResource(wsB.id, {
      type: 'plain_folder',
      path: env.paths.extraFolder,
      label: 'Client Assets'
    });

    // Switch back to Account Setup then return to Workspaces to confirm reload picks up all items
    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    await user.click(screen.getByRole('button', { name: 'Workspaces' }));

    // Select Workspace A and run Open All twice -> Session (Lab) Report.docx, then Session (Lab) Report (2).docx
    await user.click(screen.getByRole('button', { name: /Lab Session \(A\)/ }));
    await user.click(screen.getByRole('button', { name: 'Open All' }));

    const results1 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(results1).getByText('8 opened')).toBeInTheDocument();
    expect(
      within(results1).getByText(/Created Word document: Session \(Lab\) Report\.docx/)
    ).toBeInTheDocument();

    // Verify generated copy is writable while read-only master is byte-for-byte unchanged
    const firstCopyPath = path.join(env.paths.destFolder, 'Session (Lab) Report.docx');
    expect(fs.readFileSync(firstCopyPath)).toEqual(env.masterBytes);
    expect(() => fs.accessSync(firstCopyPath, fs.constants.W_OK)).not.toThrow();
    expect(fs.readFileSync(env.paths.masterDocx)).toEqual(env.masterBytes);

    // Second Open All -> creates (2) without overwriting first file
    await user.click(screen.getByRole('button', { name: 'Open All' }));
    const results2 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(
      within(results2).getByText(/Created Word document: Session \(Lab\) Report \(2\)\.docx/)
    ).toBeInTheDocument();

    // Open Selected WITHOUT Word template checked -> still only 2 generated files
    await user.click(screen.getByRole('tab', { name: /Browser Links/i }));
    await user.click(screen.getByLabelText('Select Docs Link for Open Selected'));
    await user.click(screen.getByRole('button', { name: 'Open Selected (1)' }));
    const results3 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(results3).getByText('1 opened')).toBeInTheDocument();
    expect(fs.readdirSync(env.paths.destFolder)).toHaveLength(2);

    // Open Selected WITH Word template checked -> creates (3)
    await user.click(screen.getByRole('tab', { name: /Word Template/i }));
    await user.click(screen.getByLabelText('Select Word template for Open Selected'));
    await user.click(screen.getByRole('button', { name: 'Open Selected (2)' }));
    const results4 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(
      within(results4).getByText(/Created Word document: Session \(Lab\) Report \(3\)\.docx/)
    ).toBeInTheDocument();
    expect(fs.readdirSync(env.paths.destFolder).sort()).toEqual([
      'Session (Lab) Report (2).docx',
      'Session (Lab) Report (3).docx',
      'Session (Lab) Report.docx'
    ]);

    // Switch to Workspace B (no Word template) -> Open All creates zero Word files
    await user.click(screen.getByRole('button', { name: /Project Workspace \(No Template\)/ }));
    await user.click(screen.getByRole('button', { name: 'Open All' }));
    const resultsB = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(resultsB).getByText('1 opened')).toBeInTheDocument();
    expect(within(resultsB).queryByText(/Created Word document/)).toBeNull();
    expect(fs.readdirSync(env.paths.destFolder)).toHaveLength(3);

    // Confirm special-character paths were passed verbatim without shell corruption
    expect(shellOpened).toContain(env.paths.localFile);
    expect(shellOpened).toContain(env.paths.appLnk);
    expect(spawned.some((s) => s.args.includes(env.paths.notesFolder))).toBe(true);
    expect(spawned.some((s) => s.args.includes(env.paths.projectFolder))).toBe(true);

    // 4. Simulate TaskDock restart with a brand-new ConfigStore instance
    unmount();
    const restartedStore = new ConfigStore(env.configPath);
    render(<App {...makeApis(restartedStore)} />);

    expect(await screen.findByRole('button', { name: /Lab Session \(A\)/ })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Project Workspace \(No Template\)/ })
    ).toBeInTheDocument();

    // 5. Inspect local storage file on disk -> valid JSON, zero passwords/credentials
    const rawDiskJson = fs.readFileSync(env.configPath, 'utf-8');
    const parsedDisk = JSON.parse(rawDiskJson) as Record<string, unknown>;
    expect(parsedDisk.schemaVersion).toBe(1);
    expect(rawDiskJson).not.toMatch(/password|passwd|oauth|accessToken|refreshToken|secret/i);
  });

  it('enforces account deletion protection -> link reassignment -> clean deletion, missing-resource partial failure, and IPC rejection recovery', async () => {
    const user = userEvent.setup();
    const env = createE2EEnvironment();
    const spawned: SpawnRequest[] = [];
    const shellOpened: string[] = [];

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
      }),
      openWithShell: vi.fn(async (target) => {
        shellOpened.push(target);
      })
    };

    const acc1 = env.store.addAccount({ label: 'old@gmail.com', chromeProfileDirectory: 'Default' });
    const acc2 = env.store.addAccount({ label: 'new@gmail.com', chromeProfileDirectory: 'Profile 1' });
    if (!acc1.ok || !acc2.ok) throw new Error('Account setup failed');

    const ws = env.store.createWorkspace('Recovery Workspace');
    if (!ws.ok) throw new Error(ws.error);

    env.store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: env.paths.notesFolder,
      label: 'Existing Folder'
    });
    env.store.addResource(ws.value.id, {
      type: 'local_file',
      path: env.paths.localFile,
      label: 'Will Be Missing File'
    });
    env.store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.org/protected',
      accountId: acc1.value.id,
      label: 'Assigned Link'
    });
    env.store.setWordTemplate(ws.value.id, {
      masterPath: env.paths.masterDocx,
      destinationFolder: env.paths.destFolder,
      namingMode: 'template_filename'
    });

    const launchHandlers = createLaunchHandlers(env.store, {
      localDeps: { runner, locateAntigravity: () => env.fakeAgy },
      chromeDeps: {
        runner,
        locateChrome: () => env.fakeChromeExe,
        profileDirectoryExists: (dir) => dir === 'Default' || dir === 'Profile 1',
        interProfileDelayMs: 0
      },
      wordDeps: { runner, locateWord: () => env.fakeWordExe }
    });

    let failIpcOnce = false;
    const resilientLaunchApi = {
      launchWorkspace: vi.fn(async (req) => {
        if (failIpcOnce) {
          failIpcOnce = false;
          throw new Error('Simulated IPC channel interruption');
        }
        return launchHandlers.launchWorkspace(req);
      })
    };

    render(
      <App
        accountsApi={createAccountHandlers(env.store)}
        workspacesApi={createWorkspaceHandlers(env.store, env.noopPickers)}
        launchApi={resilientLaunchApi}
      />
    );

    // 1. Account deletion blocked while referenced by Assigned Link
    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    const accountList = await screen.findByRole('list', { name: 'Saved accounts' });
    const oldAccRow = within(accountList)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('old@gmail.com'))!;
    await user.click(within(oldAccRow).getByRole('button', { name: 'Delete' }));

    const blockAlert = await screen.findByRole('alert');
    expect(blockAlert.textContent).toMatch(/Cannot delete/i);
    expect(blockAlert.textContent).toMatch(/Recovery Workspace/);
    expect(blockAlert.textContent).toMatch(/Assigned Link/);

    // 2. Reassign link to new@gmail.com in Workspaces, then delete old@gmail.com cleanly
    await user.click(screen.getByRole('button', { name: 'Workspaces' }));
    await user.click(await screen.findByRole('tab', { name: /Browser Links/i }));
    const linksList = await screen.findByRole('list', { name: 'Workspace browser links' });
    await user.click(within(linksList).getByRole('button', { name: 'Edit' }));
    await user.selectOptions(
      screen.getByLabelText('Assigned account / Chrome profile'),
      acc2.value.id
    );
    await user.click(screen.getByRole('button', { name: 'Save Link Changes' }));
    expect(await screen.findByText(/new@gmail\.com \(Profile 1\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    const refreshedAccList = await screen.findByRole('list', { name: 'Saved accounts' });
    const oldAccRowAfter = within(refreshedAccList)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('old@gmail.com'))!;
    await user.click(within(oldAccRowAfter).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/Removed account "old@gmail\.com"/)).toBeInTheDocument();

    // 3. Remove localFile & masterDocx from disk, then launch Open All -> valid folder & Chrome link still launch
    fs.unlinkSync(env.paths.localFile);
    fs.chmodSync(env.paths.masterDocx, 0o666);
    fs.unlinkSync(env.paths.masterDocx);

    await user.click(screen.getByRole('button', { name: 'Workspaces' }));
    await user.click(await screen.findByRole('button', { name: 'Open All' }));

    const partialAlert = await screen.findByRole('alert', { name: 'Launch Results' });
    expect(within(partialAlert).getByText('2 opened')).toBeInTheDocument();
    expect(within(partialAlert).getByText('2 failed')).toBeInTheDocument();
    expect(within(partialAlert).getByText(/File not found/i)).toBeInTheDocument();
    expect(within(partialAlert).getByText(/Master Word template not found/i)).toBeInTheDocument();
    expect(spawned.some((s) => s.command === 'explorer.exe' && s.args[0] === env.paths.notesFolder)).toBe(true);
    expect(
      spawned.some(
        (s) =>
          s.command === env.fakeChromeExe &&
          s.args[0] === '--profile-directory=Profile 1' &&
          s.args[1] === 'https://example.org/protected'
      )
    ).toBe(true);
    // Existing folder on disk was not modified or deleted
    expect(fs.existsSync(env.paths.notesFolder)).toBe(true);

    // 4. Unexpected IPC rejection recovers cleanly without freezing launch controls
    failIpcOnce = true;
    await user.click(screen.getByRole('button', { name: 'Open All' }));
    expect(await screen.findByText(/Simulated IPC channel interruption/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open All' })).toBeEnabled();
  });
});
