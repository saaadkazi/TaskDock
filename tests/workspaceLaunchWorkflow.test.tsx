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
import { WorkspacesView } from '../src/views/WorkspacesView';

const tempDirs: string[] = [];

function createUiFixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase11-ui-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const store = new ConfigStore(configPath);

  const plainFolder = path.join(rootDir, 'Folders', 'Study Docs');
  const agyFolder = path.join(rootDir, 'Projects', 'App Repo');
  const localFile = path.join(rootDir, 'Files', 'notes.txt');
  const masterDocx = path.join(rootDir, 'Templates', 'LabMaster.docx');
  const outputFolder = path.join(rootDir, 'Generated');

  fs.mkdirSync(plainFolder, { recursive: true });
  fs.mkdirSync(agyFolder, { recursive: true });
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.mkdirSync(path.dirname(masterDocx), { recursive: true });
  fs.mkdirSync(outputFolder, { recursive: true });

  fs.writeFileSync(localFile, 'hello', 'utf-8');
  fs.writeFileSync(masterDocx, Buffer.from('PK\x03\x04lab-master'));

  const noopPickers: WorkspaceDialogPickers = {
    pickFolder: async () => null,
    pickFile: async () => null,
    pickDesktopApp: async () => null,
    pickDocxFile: async () => null
  };

  const fakeAgy: Extract<AntigravityInstallation, { mode: 'cli_js' }> = {
    mode: 'cli_js',
    installDir: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE',
    exePath: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
    cliJsPath:
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js'
  };

  return {
    store,
    noopPickers,
    fakeAgy,
    fakeChromeExe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    fakeWordExe: 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
    paths: {
      plainFolder,
      agyFolder,
      localFile,
      masterDocx,
      outputFolder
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

describe('Phase 11 Workspace Launch UI Integration', () => {
  it('supports Open All as default action, shows itemized successes and exact incremented Word filenames, and supports Open Selected with optional Word template selection', async () => {
    const user = userEvent.setup();
    const { store, noopPickers, fakeAgy, fakeChromeExe, fakeWordExe, paths } = createUiFixture();

    const spawned: SpawnRequest[] = [];
    const shellOpened: string[] = [];
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (opts) => {
        spawned.push(opts);
      }),
      openWithShell: vi.fn(async (target) => {
        shellOpened.push(target);
      })
    };

    const acc = store.addAccount({ label: 'alpha@gmail.com', chromeProfileDirectory: 'Default' });
    if (!acc.ok) throw new Error(acc.error);
    const ws = store.createWorkspace('Lab Workspace');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: paths.plainFolder,
      label: 'Study Folder'
    });
    store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: paths.agyFolder,
      label: 'App Repo'
    });
    store.addResource(ws.value.id, {
      type: 'local_file',
      path: paths.localFile,
      label: 'Notes File'
    });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com/guide',
      accountId: acc.value.id,
      label: 'Guide Link'
    });
    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'custom',
      customOutputName: 'LabReport'
    });

    const launchApi = createLaunchHandlers(store, {
      localDeps: { runner, locateAntigravity: () => fakeAgy },
      chromeDeps: {
        runner,
        locateChrome: () => fakeChromeExe,
        profileDirectoryExists: () => true,
        interProfileDelayMs: 0
      },
      wordDeps: { runner, locateWord: () => fakeWordExe }
    });

    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        accountsApi={createAccountHandlers(store)}
        launchApi={launchApi}
      />
    );

    expect(await screen.findByRole('heading', { level: 2, name: 'Lab Workspace' })).toBeInTheDocument();

    // Open All is the primary button; Open Selected starts disabled until items are checked
    const openAllBtn = screen.getByRole('button', { name: 'Open All' });
    expect(openAllBtn).toHaveClass('btn-primary');
    expect(openAllBtn).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Open Selected' })).toBeDisabled();

    // 1. Click Open All -> creates LabReport.docx and launches all 5 items
    await user.click(openAllBtn);
    const resultsPanel = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(resultsPanel).getByText('5 opened')).toBeInTheDocument();
    expect(within(resultsPanel).getByText(/Created Word document: LabReport\.docx/)).toBeInTheDocument();
    expect(
      within(resultsPanel).getAllByText(path.join(paths.outputFolder, 'LabReport.docx')).length
    ).toBeGreaterThanOrEqual(1);

    // 2. Open Selected with ONLY Guide Link checked (Word template NOT checked) -> no new .docx file
    await user.click(screen.getByRole('tab', { name: /Browser Links/i }));
    await user.click(screen.getByLabelText('Select Guide Link for Open Selected'));
    const openSelectedOne = screen.getByRole('button', { name: 'Open Selected (1)' });
    expect(openSelectedOne).toBeEnabled();
    await user.click(openSelectedOne);

    const selectedPanel1 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(selectedPanel1).getByText('1 opened')).toBeInTheDocument();
    expect(within(selectedPanel1).queryByText(/Created Word document/)).toBeNull();
    expect(fs.readdirSync(paths.outputFolder)).toEqual(['LabReport.docx']);

    // 3. Switch to Word Template tab — previous selection persists (1 of 5 selected); check Word template too -> creates LabReport (2).docx
    await user.click(screen.getByRole('tab', { name: /Word Template/i }));
    expect(screen.getByRole('button', { name: 'Open Selected (1)' })).toBeEnabled();
    expect(screen.getByText('1 of 5 selected')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Select Word template for Open Selected'));
    expect(screen.getByText('2 of 5 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Selected (2)' }));

    const selectedPanel2 = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(selectedPanel2).getByText('2 opened')).toBeInTheDocument();
    expect(
      within(selectedPanel2).getByText(/Created Word document: LabReport \(2\)\.docx/)
    ).toBeInTheDocument();
    expect(fs.readdirSync(paths.outputFolder).sort()).toEqual([
      'LabReport (2).docx',
      'LabReport.docx'
    ]);
    expect(shellOpened).toEqual([paths.localFile]);

    // 4. Switch back to Local Items tab -> selection across Browser Links + Word Template persists
    await user.click(screen.getByRole('tab', { name: /Local Items/i }));
    expect(screen.getByRole('button', { name: 'Open Selected (2)' })).toBeEnabled();
    await user.click(screen.getByLabelText('Select Study Folder for Open Selected'));
    expect(screen.getByRole('button', { name: 'Open Selected (3)' })).toBeEnabled();
    expect(screen.getByText('3 of 5 selected')).toBeInTheDocument();
  });

  it('displays partial-failure results cleanly and highlights saved Word file path when Word fails to open', async () => {
    const user = userEvent.setup();
    const { store, noopPickers, fakeChromeExe, fakeWordExe, paths } = createUiFixture();

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (opts) => {
        if (opts.command === fakeWordExe) {
          throw new Error('Word executable returned error');
        }
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    const badAcc = store.addAccount({ label: 'lost@gmail.com', chromeProfileDirectory: 'Profile 77' });
    if (!badAcc.ok) throw new Error(badAcc.error);
    const ws = store.createWorkspace('Resilience Test');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: path.join(paths.outputFolder, 'NoSuchDir'),
      label: 'Broken Folder'
    });
    store.addResource(ws.value.id, {
      type: 'local_file',
      path: paths.localFile,
      label: 'Good File'
    });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.org/broken-profile',
      accountId: badAcc.value.id,
      label: 'Unmapped Profile Link'
    });
    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'custom',
      customOutputName: 'SavedReport'
    });

    const launchApi = createLaunchHandlers(store, {
      localDeps: { runner },
      chromeDeps: {
        runner,
        locateChrome: () => fakeChromeExe,
        profileDirectoryExists: () => false
      },
      wordDeps: { runner, locateWord: () => fakeWordExe }
    });

    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        accountsApi={createAccountHandlers(store)}
        launchApi={launchApi}
      />
    );

    await user.click(await screen.findByRole('button', { name: 'Open All' }));

    const resultsPanel = await screen.findByRole('alert', { name: 'Launch Results' });
    expect(within(resultsPanel).getByText('1 opened')).toBeInTheDocument();
    expect(within(resultsPanel).getByText('3 failed')).toBeInTheDocument();

    // Prominent Word saved-but-failed-to-open callout with exact filename & path
    expect(
      within(resultsPanel).getByText(
        /Word document was saved as .SavedReport\.docx., but Microsoft Word failed to open it/i
      )
    ).toBeInTheDocument();
    expect(
      within(resultsPanel).getAllByText(path.join(paths.outputFolder, 'SavedReport.docx')).length
    ).toBeGreaterThanOrEqual(1);

    // Clear itemized errors for missing folder and missing Chrome profile (no Default fallback)
    expect(within(resultsPanel).getByText(/Folder not found/i)).toBeInTheDocument();
    expect(within(resultsPanel).getByText(/not fall back to Default/i)).toBeInTheDocument();
    expect(within(resultsPanel).getByText(/Opened file "Good File"/i)).toBeInTheDocument();

    // Generated file truly remains saved on disk
    expect(fs.existsSync(path.join(paths.outputFolder, 'SavedReport.docx'))).toBe(true);
  });
});
