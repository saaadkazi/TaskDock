import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AntigravityInstallation } from '../electron/launchers/antigravityLocator';
import type { ProcessRunner, SpawnRequest } from '../electron/launchers/processSpawn';
import { launchWorkspace } from '../electron/launchers/workspaceOrchestrator';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';

const tempDirs: string[] = [];

function createFixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase11-orch-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const store = new ConfigStore(configPath);

  const plainFolder = path.join(rootDir, 'Folders', 'Course Notes');
  const agyFolder = path.join(rootDir, 'Projects', 'Repo With Spaces');
  const localFile = path.join(rootDir, 'Files', 'outline.pdf');
  const exePath = path.join(rootDir, 'Apps', 'Tool.exe');
  const lnkPath = path.join(rootDir, 'Apps', 'Editor.lnk');
  const masterDocx = path.join(rootDir, 'Templates', 'MasterSheet.docx');
  const outputFolder = path.join(rootDir, 'Output');

  fs.mkdirSync(plainFolder, { recursive: true });
  fs.mkdirSync(agyFolder, { recursive: true });
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  fs.mkdirSync(path.dirname(exePath), { recursive: true });
  fs.mkdirSync(path.dirname(masterDocx), { recursive: true });
  fs.mkdirSync(outputFolder, { recursive: true });

  fs.writeFileSync(localFile, 'sample pdf content', 'utf-8');
  fs.writeFileSync(exePath, 'stub exe', 'utf-8');
  fs.writeFileSync(lnkPath, 'stub lnk', 'utf-8');
  fs.writeFileSync(masterDocx, Buffer.from('PK\x03\x04master-docx-bytes'));

  const fakeAgy: Extract<AntigravityInstallation, { mode: 'cli_js' }> = {
    mode: 'cli_js',
    installDir: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE',
    exePath: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
    cliJsPath:
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js'
  };

  return {
    rootDir,
    store,
    paths: {
      plainFolder,
      agyFolder,
      localFile,
      exePath,
      lnkPath,
      masterDocx,
      outputFolder
    },
    fakeAgy,
    fakeChromeExe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    fakeWordExe: 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE'
  };
}

function createMockRunner() {
  const spawned: SpawnRequest[] = [];
  const shellOpened: string[] = [];
  const runner: ProcessRunner = {
    spawnDetached: vi.fn(async (opts: SpawnRequest) => {
      spawned.push(opts);
    }),
    openWithShell: vi.fn(async (targetPath: string) => {
      shellOpened.push(targetPath);
    })
  };
  return { runner, spawned, shellOpened };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 11 Workspace Launch Orchestrator', () => {
  it('Open All launches mixed local resources, multi-profile Chrome links, and optional Word template while keeping master untouched', async () => {
    const fixture = createFixture();
    const { store, paths, fakeAgy, fakeChromeExe, fakeWordExe } = fixture;
    const { runner, spawned, shellOpened } = createMockRunner();

    const acc1 = store.addAccount({ label: 'student@gmail.com', chromeProfileDirectory: 'Default' });
    const acc2 = store.addAccount({ label: 'work@gmail.com', chromeProfileDirectory: 'Profile 1' });
    if (!acc1.ok || !acc2.ok) throw new Error('Account setup failed');

    const ws = store.createWorkspace('Mixed Workspace');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, { type: 'plain_folder', path: paths.plainFolder, label: 'Notes' });
    store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: paths.agyFolder,
      label: 'Codebase'
    });
    store.addResource(ws.value.id, { type: 'local_file', path: paths.localFile, label: 'Outline' });
    store.addResource(ws.value.id, { type: 'desktop_app', path: paths.exePath, label: 'Tool App' });
    store.addResource(ws.value.id, { type: 'desktop_app', path: paths.lnkPath, label: 'Editor' });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://docs.python.org/3/',
      accountId: acc1.value.id,
      label: 'Docs'
    });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.org/workspace',
      accountId: acc2.value.id,
      label: 'Portal'
    });
    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'custom',
      customOutputName: 'SessionDoc'
    });

    const res = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      store,
      {
        localDeps: { runner, locateAntigravity: () => fakeAgy },
        chromeDeps: {
          runner,
          locateChrome: () => fakeChromeExe,
          profileDirectoryExists: (dir) => dir === 'Default' || dir === 'Profile 1',
          interProfileDelayMs: 0
        },
        wordDeps: { runner, locateWord: () => fakeWordExe }
      }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.mode).toBe('all');
    expect(res.value.succeededCount).toBe(8);
    expect(res.value.failedCount).toBe(0);
    expect(res.value.results).toHaveLength(8);

    // Local file + .lnk opened via shell; Explorer, Antigravity (--new-window), .exe, 2 Chrome profiles, Word spawned detached
    expect(shellOpened).toEqual([paths.localFile, paths.lnkPath]);
    expect(spawned.some((s) => s.command === 'explorer.exe' && s.args[0] === paths.plainFolder)).toBe(
      true
    );
    expect(
      spawned.some(
        (s) =>
          s.command === fakeAgy.exePath &&
          s.args.includes('--new-window') &&
          s.args.includes(paths.agyFolder)
      )
    ).toBe(true);
    expect(
      spawned.some(
        (s) =>
          s.command === fakeChromeExe &&
          s.args[0] === '--profile-directory=Default' &&
          s.args[1] === 'https://docs.python.org/3/'
      )
    ).toBe(true);
    expect(
      spawned.some(
        (s) =>
          s.command === fakeChromeExe &&
          s.args[0] === '--profile-directory=Profile 1' &&
          s.args[1] === 'https://example.org/workspace'
      )
    ).toBe(true);

    // Fresh Word document created and opened; master untouched
    expect(res.value.createdWordDocument).toEqual({
      fileName: 'SessionDoc.docx',
      filePath: path.join(paths.outputFolder, 'SessionDoc.docx'),
      openedInWord: true
    });
    expect(fs.existsSync(path.join(paths.outputFolder, 'SessionDoc.docx'))).toBe(true);
    expect(fs.readFileSync(paths.masterDocx)).toEqual(Buffer.from('PK\x03\x04master-docx-bytes'));
  });

  it('Open All on a workspace without a Word template creates zero Word files', async () => {
    const { store, paths } = createFixture();
    const { runner } = createMockRunner();

    const ws = store.createWorkspace('No Template Workspace');
    if (!ws.ok) throw new Error(ws.error);
    store.addResource(ws.value.id, { type: 'plain_folder', path: paths.plainFolder });

    const res = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      store,
      { localDeps: { runner } }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.succeededCount).toBe(1);
    expect(res.value.failedCount).toBe(0);
    expect(res.value.createdWordDocument).toBeUndefined();
    expect(fs.readdirSync(paths.outputFolder)).toHaveLength(0);
  });

  it('Open Selected launches only selected items and skips Word generation unless Word template is selected', async () => {
    const { store, paths, fakeChromeExe, fakeWordExe } = createFixture();
    const { runner, spawned } = createMockRunner();

    const acc = store.addAccount({ label: 'user@gmail.com', chromeProfileDirectory: 'Default' });
    if (!acc.ok) throw new Error(acc.error);
    const ws = store.createWorkspace('Selective Launch');
    if (!ws.ok) throw new Error(ws.error);

    const folderRes = store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: paths.plainFolder,
      label: 'Notes'
    });
    const linkRes = store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com',
      accountId: acc.value.id,
      label: 'Reference'
    });
    if (!folderRes.ok || !linkRes.ok) throw new Error('Resource setup failed');

    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'template_filename'
    });

    // 1) Open Selected WITHOUT Word template checked -> zero .docx files created
    const firstRun = await launchWorkspace(
      {
        workspaceId: ws.value.id,
        mode: 'selected',
        selectedResourceIds: [linkRes.value.id],
        includeWordTemplate: false
      },
      store,
      {
        localDeps: { runner },
        chromeDeps: {
          runner,
          locateChrome: () => fakeChromeExe,
          profileDirectoryExists: () => true
        },
        wordDeps: { runner, locateWord: () => fakeWordExe }
      }
    );

    expect(firstRun.ok).toBe(true);
    if (!firstRun.ok) return;
    expect(firstRun.value.results).toHaveLength(1);
    expect(firstRun.value.results[0].resourceId).toBe(linkRes.value.id);
    expect(firstRun.value.createdWordDocument).toBeUndefined();
    expect(fs.readdirSync(paths.outputFolder)).toHaveLength(0);
    expect(spawned).toHaveLength(1);
    expect(spawned[0].command).toBe(fakeChromeExe);

    // 2) Open Selected WITH Word template checked -> creates fresh MasterSheet.docx
    const secondRun = await launchWorkspace(
      {
        workspaceId: ws.value.id,
        mode: 'selected',
        selectedResourceIds: [folderRes.value.id],
        includeWordTemplate: true
      },
      store,
      {
        localDeps: { runner },
        wordDeps: { runner, locateWord: () => fakeWordExe }
      }
    );

    expect(secondRun.ok).toBe(true);
    if (!secondRun.ok) return;
    expect(secondRun.value.results).toHaveLength(2);
    expect(secondRun.value.createdWordDocument).toEqual({
      fileName: 'MasterSheet.docx',
      filePath: path.join(paths.outputFolder, 'MasterSheet.docx'),
      openedInWord: true
    });
    expect(fs.readdirSync(paths.outputFolder)).toEqual(['MasterSheet.docx']);
  });

  it('continues launching valid items on partial failure and never silently falls back to Chrome Default profile', async () => {
    const { store, paths, fakeChromeExe, fakeWordExe } = createFixture();
    const { runner, spawned, shellOpened } = createMockRunner();

    const validAcc = store.addAccount({ label: 'valid@gmail.com', chromeProfileDirectory: 'Profile 2' });
    const missingAcc = store.addAccount({
      label: 'missing@gmail.com',
      chromeProfileDirectory: 'Profile 99'
    });
    if (!validAcc.ok || !missingAcc.ok) throw new Error('Account setup failed');

    const ws = store.createWorkspace('Partial Failure Check');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: path.join(paths.outputFolder, 'DoesNotExistFolder'),
      label: 'Missing Folder'
    });
    store.addResource(ws.value.id, {
      type: 'local_file',
      path: paths.localFile,
      label: 'Valid Outline'
    });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com/missing-profile',
      accountId: missingAcc.value.id,
      label: 'Missing Profile Link'
    });
    store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com/valid-profile',
      accountId: validAcc.value.id,
      label: 'Valid Profile Link'
    });
    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'custom',
      customOutputName: 'PartialOk'
    });

    const res = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      store,
      {
        localDeps: { runner },
        chromeDeps: {
          runner,
          locateChrome: () => fakeChromeExe,
          profileDirectoryExists: (dir) => dir === 'Profile 2',
          interProfileDelayMs: 0
        },
        wordDeps: { runner, locateWord: () => fakeWordExe }
      }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.succeededCount).toBe(3);
    expect(res.value.failedCount).toBe(2);

    const byName = new Map(res.value.results.map((r) => [r.displayName, r]));
    expect(byName.get('Missing Folder')?.status).toBe('error');
    expect(byName.get('Missing Folder')?.message).toMatch(/not found/i);
    expect(byName.get('Valid Outline')?.status).toBe('success');
    expect(byName.get('Missing Profile Link')?.status).toBe('error');
    expect(byName.get('Missing Profile Link')?.message).toMatch(/Profile 99/);
    expect(byName.get('Missing Profile Link')?.message).toMatch(/not fall back to Default/i);
    expect(byName.get('Valid Profile Link')?.status).toBe('success');
    expect(res.value.createdWordDocument?.fileName).toBe('PartialOk.docx');

    // Valid local file opened and Chrome NEVER received --profile-directory=Default or Profile 99
    expect(shellOpened).toEqual([paths.localFile]);
    const chromeCalls = spawned.filter((call) => call.command === fakeChromeExe);
    expect(chromeCalls).toHaveLength(1);
    expect(chromeCalls[0].args).toEqual([
      '--profile-directory=Profile 2',
      'https://example.com/valid-profile'
    ]);
  });

  it('clearly reports saved Word document location when document creation succeeds but Word fails to open it', async () => {
    const { store, paths, fakeWordExe } = createFixture();
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (opts: SpawnRequest) => {
        if (opts.command === fakeWordExe) {
          throw new Error('WINWORD launch blocked');
        }
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    const ws = store.createWorkspace('Word Open Error Check');
    if (!ws.ok) throw new Error(ws.error);

    store.addResource(ws.value.id, { type: 'plain_folder', path: paths.plainFolder });
    store.setWordTemplate(ws.value.id, {
      masterPath: paths.masterDocx,
      destinationFolder: paths.outputFolder,
      namingMode: 'custom',
      customOutputName: 'SavedAnyway'
    });

    const res = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      store,
      {
        localDeps: { runner },
        wordDeps: { runner, locateWord: () => fakeWordExe }
      }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.succeededCount).toBe(1);
    expect(res.value.failedCount).toBe(1);
    const expectedPath = path.join(paths.outputFolder, 'SavedAnyway.docx');
    expect(fs.existsSync(expectedPath)).toBe(true);
    expect(res.value.createdWordDocument).toEqual({
      fileName: 'SavedAnyway.docx',
      filePath: expectedPath,
      openedInWord: false
    });

    const wordResult = res.value.results.find((r) => r.resourceType === 'word_template');
    expect(wordResult?.status).toBe('error');
    expect(wordResult?.message).toMatch(/Created "SavedAnyway\.docx"/);
    expect(wordResult?.message).toMatch(/failed to open Microsoft Word/i);
  });

  it('returns clear errors when launching an empty workspace or an empty selection', async () => {
    const { store, paths } = createFixture();
    const ws = store.createWorkspace('Empty Check');
    if (!ws.ok) throw new Error(ws.error);

    const emptyAll = await launchWorkspace({ workspaceId: ws.value.id, mode: 'all' }, store);
    expect(emptyAll.ok).toBe(false);
    if (!emptyAll.ok) {
      expect(emptyAll.error).toMatch(/no configured items/i);
    }

    store.addResource(ws.value.id, { type: 'plain_folder', path: paths.plainFolder });
    const emptySelected = await launchWorkspace(
      {
        workspaceId: ws.value.id,
        mode: 'selected',
        selectedResourceIds: [],
        includeWordTemplate: false
      },
      store
    );
    expect(emptySelected.ok).toBe(false);
    if (!emptySelected.ok) {
      expect(emptySelected.error).toMatch(/select at least one item/i);
    }
  });
});
