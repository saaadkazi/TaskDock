import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONFIG_FILE_NAME,
  resolveDefaultConfigPath,
  resolveTaskDockDataDir
} from '../electron/storage/configPath';
import { ConfigPersistenceError, ConfigStore } from '../electron/storage/configStore';
import { CONFIG_SCHEMA_VERSION } from '../shared/types';

const tempDirs: string[] = [];

function createTempConfigPath(): { dir: string; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase3-'));
  tempDirs.push(dir);
  return {
    dir,
    filePath: path.join(dir, 'TaskDock', CONFIG_FILE_NAME)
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

describe('Phase 3 Local Configuration Path & Atomic Persistence', () => {
  it('resolves the approved per-Windows-user config location %LOCALAPPDATA%\\TaskDock\\config.json', () => {
    const fakeLocalAppData = path.join('C:', 'Users', 'tester', 'AppData', 'Local');
    expect(resolveTaskDockDataDir({ LOCALAPPDATA: fakeLocalAppData })).toBe(
      path.join(fakeLocalAppData, 'TaskDock')
    );
    expect(resolveDefaultConfigPath({ LOCALAPPDATA: fakeLocalAppData })).toBe(
      path.join(fakeLocalAppData, 'TaskDock', 'config.json')
    );
  });

  it('starts completely empty on first run with zero hard-coded workspaces, accounts, or URLs', () => {
    const { filePath } = createTempConfigPath();
    const store = new ConfigStore(filePath);

    const config = store.load();
    expect(config).toEqual({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      accounts: [],
      workspaces: []
    });
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('persists accounts, workspaces, all resource types, and optional Word template atomically across restarts', () => {
    const { filePath } = createTempConfigPath();
    const store = new ConfigStore(filePath);

    const acc1 = store.addAccount({
      label: 'Personal Gmail Label',
      chromeProfileDirectory: 'Default'
    });
    expect(acc1.ok).toBe(true);
    if (!acc1.ok) throw new Error(acc1.error);

    const ws1 = store.createWorkspace('Subject A');
    expect(ws1.ok).toBe(true);
    if (!ws1.ok) throw new Error(ws1.error);

    expect(
      store.addResource(ws1.value.id, {
        type: 'plain_folder',
        path: 'C:\\Work\\Subject A\\Notes'
      }).ok
    ).toBe(true);
    expect(
      store.addResource(ws1.value.id, {
        type: 'antigravity_folder',
        path: 'C:\\Work\\Subject A\\Code Repo'
      }).ok
    ).toBe(true);
    expect(
      store.addResource(ws1.value.id, {
        type: 'local_file',
        path: 'C:\\Work\\Subject A\\syllabus.pdf'
      }).ok
    ).toBe(true);
    expect(
      store.addResource(ws1.value.id, {
        type: 'browser_link',
        url: 'https://example.com/resource',
        accountId: acc1.value.id,
        label: 'Reference Portal'
      }).ok
    ).toBe(true);
    expect(
      store.addResource(ws1.value.id, {
        type: 'desktop_app',
        path: 'C:\\Tools\\Utility.exe'
      }).ok
    ).toBe(true);

    const templateResult = store.setWordTemplate(ws1.value.id, {
      masterPath: 'C:\\Templates\\Master.docx',
      destinationFolder: 'C:\\Work\\Subject A\\Outputs',
      namingMode: 'custom',
      customOutputName: 'Practical Sheet'
    });
    expect(templateResult).toEqual({
      ok: true,
      value: {
        masterPath: 'C:\\Templates\\Master.docx',
        destinationFolder: 'C:\\Work\\Subject A\\Outputs',
        namingMode: 'custom',
        customOutputName: 'Practical Sheet.docx'
      }
    });

    // Confirm atomic write left no stray temp files in %LOCALAPPDATA%\TaskDock
    const filesInDir = fs.readdirSync(path.dirname(filePath));
    expect(filesInDir).toEqual(['config.json']);

    // Inspect raw file on disk: valid schemaVersion and zero password/credential fields
    const rawDiskText = fs.readFileSync(filePath, 'utf-8');
    expect(rawDiskText).not.toMatch(/password|passwd|oauth|accessToken|refreshToken/i);
    const parsedRaw = JSON.parse(rawDiskText) as Record<string, unknown>;
    expect(parsedRaw.schemaVersion).toBe(CONFIG_SCHEMA_VERSION);

    // Simulate app restart with a fresh ConfigStore pointing at the same file
    const restartedStore = new ConfigStore(filePath);
    const loaded = restartedStore.load();
    expect(loaded.accounts).toHaveLength(1);
    expect(loaded.workspaces).toHaveLength(1);
    expect(loaded.workspaces[0].resources).toHaveLength(5);
    expect(loaded.workspaces[0].wordTemplate?.customOutputName).toBe('Practical Sheet.docx');
  });

  it('enforces account deletion protection until browser links are reassigned', () => {
    const { filePath } = createTempConfigPath();
    const store = new ConfigStore(filePath);

    const accA = store.addAccount({ label: 'Account A', chromeProfileDirectory: 'Default' });
    const accB = store.addAccount({ label: 'Account B', chromeProfileDirectory: 'Profile 1' });
    const ws = store.createWorkspace('Workspace Alpha');
    if (!accA.ok || !accB.ok || !ws.ok) throw new Error('Setup failed');

    const link = store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.org',
      accountId: accA.value.id
    });
    if (!link.ok) throw new Error(link.error);

    // Deletion blocked while referenced
    const blockedDelete = store.deleteAccount(accA.value.id);
    expect(blockedDelete.ok).toBe(false);
    if (!blockedDelete.ok) {
      expect(blockedDelete.references).toHaveLength(1);
      expect(blockedDelete.references[0].workspaceName).toBe('Workspace Alpha');
    }
    expect(store.listAccounts()).toHaveLength(2);

    // Reassign link from Account A to Account B
    const reassigned = store.updateResource(ws.value.id, link.value.id, {
      type: 'browser_link',
      url: 'https://example.org',
      accountId: accB.value.id
    });
    expect(reassigned.ok).toBe(true);

    // Now Account A deletion succeeds
    const allowedDelete = store.deleteAccount(accA.value.id);
    expect(allowedDelete).toEqual({ ok: true });
    expect(store.listAccounts().map((a) => a.id)).toEqual([accB.value.id]);
  });

  it('rejects invalid operations without corrupting previously persisted configuration', () => {
    const { filePath } = createTempConfigPath();
    const store = new ConfigStore(filePath);

    const ws = store.createWorkspace('Safe Workspace');
    if (!ws.ok) throw new Error(ws.error);

    // Attempt to save browser link without an account
    const invalidLink = store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com',
      accountId: ''
    });
    expect(invalidLink.ok).toBe(false);

    // Attempt to save custom Word output name with invalid Windows characters
    const invalidWord = store.setWordTemplate(ws.value.id, {
      masterPath: 'C:\\Templates\\Master.docx',
      destinationFolder: 'C:\\Out',
      namingMode: 'custom',
      customOutputName: 'Bad:Name?'
    });
    expect(invalidWord.ok).toBe(false);

    // Stored config remains intact and clean
    const loaded = store.getWorkspace(ws.value.id);
    expect(loaded?.resources).toEqual([]);
    expect(loaded?.wordTemplate).toBeNull();
  });

  it('throws a clear ConfigPersistenceError if config.json on disk is corrupted instead of wiping it', () => {
    const { filePath } = createTempConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '{ not valid json', 'utf-8');

    const store = new ConfigStore(filePath);
    expect(() => store.load()).toThrowError(ConfigPersistenceError);
    // Original file is not overwritten/wiped
    expect(fs.readFileSync(filePath, 'utf-8')).toBe('{ not valid json');
  });
});
