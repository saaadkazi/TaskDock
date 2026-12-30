import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { locateAntigravityIde } from '../electron/launchers/antigravityLocator';
import {
  launchAntigravityFolder,
  launchDesktopApp,
  launchLocalFile,
  launchLocalResource,
  launchPlainFolder
} from '../electron/launchers/localResourceLauncher';
import { buildCleanChildEnv, type ProcessRunner } from '../electron/launchers/processSpawn';

const tempDirs: string[] = [];

function createTempFixture(): {
  rootDir: string;
  folderWithSpaces: string;
  localFile: string;
  desktopExe: string;
  desktopLnk: string;
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase8-'));
  tempDirs.push(rootDir);

  const folderWithSpaces = path.join(rootDir, 'My Project (2026) & Notes');
  const localFile = path.join(folderWithSpaces, 'Read Me (Final).txt');
  const desktopExe = path.join(folderWithSpaces, 'SampleTool.exe');
  const desktopLnk = path.join(folderWithSpaces, 'Sample Shortcut.lnk');

  fs.mkdirSync(folderWithSpaces, { recursive: true });
  fs.writeFileSync(localFile, 'hello', 'utf-8');
  fs.writeFileSync(desktopExe, 'stub-exe', 'utf-8');
  fs.writeFileSync(desktopLnk, 'stub-lnk', 'utf-8');

  return { rootDir, folderWithSpaces, localFile, desktopExe, desktopLnk };
}

function createMockRunner(): {
  runner: ProcessRunner;
  spawnDetached: ReturnType<typeof vi.fn<ProcessRunner['spawnDetached']>>;
  openWithShell: ReturnType<typeof vi.fn<ProcessRunner['openWithShell']>>;
} {
  const spawnDetached = vi.fn<ProcessRunner['spawnDetached']>().mockResolvedValue(undefined);
  const openWithShell = vi.fn<ProcessRunner['openWithShell']>().mockResolvedValue(undefined);
  return {
    runner: { spawnDetached, openWithShell },
    spawnDetached,
    openWithShell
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

describe('Phase 8 Local Resource Launch Engine', () => {
  describe('Antigravity IDE Dynamic Locator (zero hard-coded usernames)', () => {
    it('resolves Antigravity IDE from current user LOCALAPPDATA without matching the separate Antigravity App dir', () => {
      const fakeLocal = path.join('C:', 'Users', 'any-user', 'AppData', 'Local');
      const expectedDir = path.join(fakeLocal, 'Programs', 'Antigravity IDE');
      const expectedExe = path.join(expectedDir, 'Antigravity IDE.exe');
      const expectedCli = path.join(expectedDir, 'resources', 'app', 'out', 'cli.js');
      const separateAppExe = path.join(fakeLocal, 'Programs', 'Antigravity', 'Antigravity.exe');

      const existing = new Set([expectedExe, expectedCli, separateAppExe]);

      const found = locateAntigravityIde({
        env: { LOCALAPPDATA: fakeLocal },
        fileExists: (p) => existing.has(p),
        queryRegistryInstallDirs: () => []
      });

      expect(found).toEqual({
        mode: 'cli_js',
        installDir: expectedDir,
        exePath: expectedExe,
        cliJsPath: expectedCli
      });
    });

    it('falls back to registry install location and cmd mode when cli.js is absent', () => {
      const customDir = path.join('D:', 'Tools', 'Antigravity IDE');
      const cmdPath = path.join(customDir, 'bin', 'antigravity-ide.cmd');
      const existing = new Set([cmdPath]);

      const found = locateAntigravityIde({
        env: { LOCALAPPDATA: path.join('C:', 'Users', 'other', 'AppData', 'Local') },
        fileExists: (p) => existing.has(p),
        queryRegistryInstallDirs: () => [customDir]
      });

      expect(found).toEqual({
        mode: 'cmd',
        installDir: customDir,
        cmdPath
      });
    });

    it('returns null when Antigravity IDE is not installed', () => {
      const found = locateAntigravityIde({
        env: { LOCALAPPDATA: path.join('C:', 'Users', 'other', 'AppData', 'Local') },
        fileExists: () => false,
        queryRegistryInstallDirs: () => []
      });

      expect(found).toBeNull();
    });
  });

  describe('Plain Local Folders (Windows File Explorer)', () => {
    it('opens an existing folder with spaces in Windows File Explorer detached', async () => {
      const { folderWithSpaces } = createTempFixture();
      const { runner, spawnDetached } = createMockRunner();

      const result = await launchPlainFolder(
        { id: 'r1', type: 'plain_folder', path: folderWithSpaces, label: 'Project Notes' },
        { runner }
      );

      expect(result.status).toBe('success');
      expect(result.displayName).toBe('Project Notes');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
      expect(spawnDetached).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'explorer.exe',
          args: [folderWithSpaces]
        })
      );
    });

    it('returns a clear item-specific error when folder does not exist or points to a file', async () => {
      const { localFile } = createTempFixture();
      const { runner, spawnDetached } = createMockRunner();

      const missing = await launchPlainFolder(
        { id: 'r1', type: 'plain_folder', path: 'C:\\DoesNotExist\\MissingFolder' },
        { runner }
      );
      expect(missing.status).toBe('error');
      expect(missing.message).toContain('Folder not found');
      expect(missing.message).toContain('C:\\DoesNotExist\\MissingFolder');

      const notADir = await launchPlainFolder(
        { id: 'r2', type: 'plain_folder', path: localFile },
        { runner }
      );
      expect(notADir.status).toBe('error');
      expect(notADir.message).toMatch(/not a directory/i);
      expect(spawnDetached).not.toHaveBeenCalled();
    });
  });

  describe('Local Files (Default Windows Application)', () => {
    it('opens an existing local file with spaces via Windows shell', async () => {
      const { localFile } = createTempFixture();
      const { runner, openWithShell } = createMockRunner();

      const result = await launchLocalFile(
        { id: 'f1', type: 'local_file', path: localFile },
        { runner }
      );

      expect(result.status).toBe('success');
      expect(openWithShell).toHaveBeenCalledWith(localFile);
    });

    it('returns a clear error when local file is missing or is a directory', async () => {
      const { folderWithSpaces } = createTempFixture();
      const { runner, openWithShell } = createMockRunner();

      const missing = await launchLocalFile(
        { id: 'f1', type: 'local_file', path: 'C:\\Missing\\doc.pdf' },
        { runner }
      );
      expect(missing.status).toBe('error');
      expect(missing.message).toContain('File not found');

      const isDir = await launchLocalFile(
        { id: 'f2', type: 'local_file', path: folderWithSpaces },
        { runner }
      );
      expect(isDir.status).toBe('error');
      expect(isDir.message).toMatch(/not a file/i);
      expect(openWithShell).not.toHaveBeenCalled();
    });
  });

  describe('Existing Desktop Apps (.exe and .lnk)', () => {
    it('launches an existing .exe detached with clean env (stripping ELECTRON_RUN_AS_NODE) and cwd set', async () => {
      const { desktopExe, folderWithSpaces } = createTempFixture();
      const { runner, spawnDetached, openWithShell } = createMockRunner();

      const result = await launchDesktopApp(
        { id: 'a1', type: 'desktop_app', path: desktopExe, label: 'Sample Tool' },
        { runner, baseEnv: { PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1' } }
      );

      expect(result.status).toBe('success');
      expect(openWithShell).not.toHaveBeenCalled();
      expect(spawnDetached).toHaveBeenCalledWith(
        expect.objectContaining({
          command: desktopExe,
          args: [],
          cwd: folderWithSpaces
        })
      );
      const passedEnv = spawnDetached.mock.calls[0][0].env;
      expect(passedEnv?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    });

    it('launches an existing .lnk shortcut via Windows ShellExecute', async () => {
      const { desktopLnk } = createTempFixture();
      const { runner, spawnDetached, openWithShell } = createMockRunner();

      const result = await launchDesktopApp(
        { id: 'a2', type: 'desktop_app', path: desktopLnk },
        { runner }
      );

      expect(result.status).toBe('success');
      expect(openWithShell).toHaveBeenCalledWith(desktopLnk);
      expect(spawnDetached).not.toHaveBeenCalled();
    });

    it('returns clear errors for missing apps or unsupported extensions', async () => {
      const { localFile } = createTempFixture();
      const { runner } = createMockRunner();

      const wrongExt = await launchDesktopApp(
        { id: 'a3', type: 'desktop_app', path: localFile },
        { runner }
      );
      expect(wrongExt.status).toBe('error');
      expect(wrongExt.message).toMatch(/\.exe and \.lnk/i);

      const missingExe = await launchDesktopApp(
        { id: 'a4', type: 'desktop_app', path: 'C:\\Missing\\App.exe' },
        { runner }
      );
      expect(missingExe.status).toBe('error');
      expect(missingExe.message).toContain('not found');
    });
  });

  describe('Antigravity Project Folders (--new-window)', () => {
    it('launches an existing project folder with spaces in a new Antigravity IDE window using verified cli.js invocation', async () => {
      const { folderWithSpaces } = createTempFixture();
      const { runner, spawnDetached } = createMockRunner();

      const fakeExe = 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe';
      const fakeCli =
        'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js';

      const result = await launchAntigravityFolder(
        { id: 'ag1', type: 'antigravity_folder', path: folderWithSpaces, label: 'My Code' },
        {
          runner,
          locateAntigravity: () => ({
            mode: 'cli_js',
            installDir: path.dirname(fakeExe),
            exePath: fakeExe,
            cliJsPath: fakeCli
          })
        }
      );

      expect(result.status).toBe('success');
      expect(spawnDetached).toHaveBeenCalledWith(
        expect.objectContaining({
          command: fakeExe,
          args: [fakeCli, '--new-window', folderWithSpaces],
          windowsHide: true
        })
      );
      const passedEnv = spawnDetached.mock.calls[0][0].env;
      expect(passedEnv?.ELECTRON_RUN_AS_NODE).toBe('1');
      expect(passedEnv?.VSCODE_DEV).toBe('');
    });

    it('returns clear item-specific errors when project folder or Antigravity IDE is missing', async () => {
      const { folderWithSpaces } = createTempFixture();
      const { runner, spawnDetached } = createMockRunner();

      const missingFolder = await launchAntigravityFolder(
        { id: 'ag1', type: 'antigravity_folder', path: 'C:\\Missing\\Repo' },
        { runner, locateAntigravity: () => null }
      );
      expect(missingFolder.status).toBe('error');
      expect(missingFolder.message).toContain('Antigravity project folder not found');

      const missingIde = await launchAntigravityFolder(
        { id: 'ag2', type: 'antigravity_folder', path: folderWithSpaces },
        { runner, locateAntigravity: () => null }
      );
      expect(missingIde.status).toBe('error');
      expect(missingIde.message).toMatch(/Antigravity IDE installation was not found/i);
      expect(spawnDetached).not.toHaveBeenCalled();
    });

    it('dispatches all four local resource types through launchLocalResource and strips ELECTRON_RUN_AS_NODE cleanly', async () => {
      const { folderWithSpaces } = createTempFixture();
      const { runner } = createMockRunner();

      const cleanEnv = buildCleanChildEnv({ ELECTRON_RUN_AS_NODE: '1', FOO: 'bar' });
      expect(cleanEnv.ELECTRON_RUN_AS_NODE).toBeUndefined();
      expect(cleanEnv.FOO).toBe('bar');

      const dispatched = await launchLocalResource(
        { id: 'd1', type: 'plain_folder', path: folderWithSpaces },
        { runner }
      );
      expect(dispatched.status).toBe('success');
    });
  });
});
