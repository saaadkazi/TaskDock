import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildChromeLaunchArgs,
  launchBrowserLink,
  launchBrowserLinks
} from '../electron/launchers/chromeLauncher';
import {
  chromeProfileDirectoryExists,
  locateChromeExecutable,
  resolveChromeUserDataDir
} from '../electron/launchers/chromeLocator';
import type { ProcessRunner } from '../electron/launchers/processSpawn';
import type { AccountProfile, BrowserLinkResource } from '../shared/types';

const tempDirs: string[] = [];

function createTempChromeUserData(): { localAppData: string; userDataDir: string } {
  const localAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase9-'));
  tempDirs.push(localAppData);

  const userDataDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive: true });
  fs.mkdirSync(path.join(userDataDir, 'Profile 1'), { recursive: true });
  fs.mkdirSync(path.join(userDataDir, 'Profile 2'), { recursive: true });
  // Create a plain file (not a directory) to verify non-directory names are rejected
  fs.writeFileSync(path.join(userDataDir, 'NotADir'), 'file', 'utf-8');

  return { localAppData, userDataDir };
}

function createMockRunner(): {
  runner: ProcessRunner;
  spawnDetached: ReturnType<typeof vi.fn<ProcessRunner['spawnDetached']>>;
} {
  const spawnDetached = vi.fn<ProcessRunner['spawnDetached']>().mockResolvedValue(undefined);
  const openWithShell = vi.fn<ProcessRunner['openWithShell']>().mockResolvedValue(undefined);
  return {
    runner: { spawnDetached, openWithShell },
    spawnDetached
  };
}

const sampleAccounts: AccountProfile[] = [
  { id: 'acc-1', label: 'personal@gmail.com', chromeProfileDirectory: 'Default' },
  { id: 'acc-2', label: 'college@gmail.com', chromeProfileDirectory: 'Profile 1' },
  { id: 'acc-missing', label: 'old@gmail.com', chromeProfileDirectory: 'Profile 99' }
];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 9 Google Chrome Profile Browser-Link Launcher', () => {
  describe('Dynamic Chrome & Profile Directory Resolution', () => {
    it('locates chrome.exe dynamically from Windows environment or registry without hard-coded paths', () => {
      const pf = path.join('C:', 'Program Files');
      const expectedExe = path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe');

      expect(
        locateChromeExecutable({
          env: { ProgramFiles: pf },
          fileExists: (p) => p === expectedExe,
          queryRegistryChromePath: () => null
        })
      ).toBe(expectedExe);

      const customExe = path.join('D:', 'Browsers', 'Chrome', 'chrome.exe');
      expect(
        locateChromeExecutable({
          env: { ProgramFiles: pf },
          fileExists: (p) => p === customExe,
          queryRegistryChromePath: () => customExe
        })
      ).toBe(customExe);

      expect(
        locateChromeExecutable({
          env: { ProgramFiles: pf },
          fileExists: () => false,
          queryRegistryChromePath: () => null
        })
      ).toBeNull();
    });

    it('verifies existing Chrome profile directories under %LOCALAPPDATA%\\Google\\Chrome\\User Data without reading profile contents', () => {
      const { localAppData, userDataDir } = createTempChromeUserData();
      const env = { LOCALAPPDATA: localAppData };

      expect(resolveChromeUserDataDir(env)).toBe(userDataDir);
      expect(chromeProfileDirectoryExists('Default', { env })).toBe(true);
      expect(chromeProfileDirectoryExists('Profile 1', { env })).toBe(true);
      expect(chromeProfileDirectoryExists('Profile 99', { env })).toBe(false);
      expect(chromeProfileDirectoryExists('NotADir', { env })).toBe(false);
      expect(chromeProfileDirectoryExists('../Default', { env })).toBe(false);
    });
  });

  describe('Argument Construction & Multi-Profile Grouping', () => {
    it('preserves spaces in Chrome profile names and special characters in URLs safely as separate argv items', () => {
      const args = buildChromeLaunchArgs('Profile 1', [
        'https://example.com/search?q=hello+world&filter=a%20b#section-2'
      ]);

      expect(args).toEqual([
        '--profile-directory=Profile 1',
        'https://example.com/search?q=hello+world&filter=a%20b#section-2'
      ]);
    });

    it('groups multiple URLs for the same profile into one Chrome call and launches distinct profiles separately', async () => {
      const { runner, spawnDetached } = createMockRunner();
      const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

      const links: BrowserLinkResource[] = [
        {
          id: 'l1',
          type: 'browser_link',
          url: 'https://example.com/one',
          accountId: 'acc-2',
          label: 'Portal One'
        },
        {
          id: 'l2',
          type: 'browser_link',
          url: 'https://example.org/personal',
          accountId: 'acc-1',
          label: 'Personal Ref'
        },
        {
          id: 'l3',
          type: 'browser_link',
          url: 'https://example.com/two?a=1&b=2',
          accountId: 'acc-2',
          label: 'Portal Two'
        }
      ];

      const results = await launchBrowserLinks(links, sampleAccounts, {
        runner,
        locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        profileDirectoryExists: (dir) => dir === 'Default' || dir === 'Profile 1',
        baseEnv: { PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1' },
        interProfileDelayMs: 100,
        sleep
      });

      expect(results).toHaveLength(3);
      expect(results.every((r) => r.status === 'success')).toBe(true);
      expect(results.map((r) => r.resourceId)).toEqual(['l1', 'l2', 'l3']);

      expect(spawnDetached).toHaveBeenCalledTimes(2);
      // First profile seen: Profile 1 with both l1 and l3 grouped cleanly
      expect(spawnDetached).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          command: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          args: [
            '--profile-directory=Profile 1',
            'https://example.com/one',
            'https://example.com/two?a=1&b=2'
          ]
        })
      );
      // Second profile seen: Default with l2
      expect(spawnDetached).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          command: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          args: ['--profile-directory=Default', 'https://example.org/personal']
        })
      );
      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(100);
      expect(spawnDetached.mock.calls[0][0].env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    });
  });

  describe('Missing Profile Guards & Error Isolation (No Silent Default Fallback)', () => {
    it('never invokes Chrome or falls back to Default when a profile directory does not exist, while still launching valid links', async () => {
      const { runner, spawnDetached } = createMockRunner();

      const links: BrowserLinkResource[] = [
        {
          id: 'bad-profile',
          type: 'browser_link',
          url: 'https://example.com/missing-profile',
          accountId: 'acc-missing',
          label: 'Old Account Link'
        },
        {
          id: 'good-link',
          type: 'browser_link',
          url: 'https://example.com/valid',
          accountId: 'acc-2',
          label: 'Valid Link'
        }
      ];

      const results = await launchBrowserLinks(links, sampleAccounts, {
        runner,
        locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        profileDirectoryExists: (dir) => dir === 'Profile 1',
        interProfileDelayMs: 0
      });

      expect(results[0].status).toBe('error');
      expect(results[0].message).toContain('Profile 99');
      expect(results[0].message).toMatch(/not found/i);
      expect(results[0].message).toMatch(/will not fall back to Default/i);

      expect(results[1].status).toBe('success');

      // Chrome was ONLY invoked for Profile 1 — NEVER for Profile 99 or Default
      expect(spawnDetached).toHaveBeenCalledTimes(1);
      expect(spawnDetached).toHaveBeenCalledWith(
        expect.objectContaining({
          args: ['--profile-directory=Profile 1', 'https://example.com/valid']
        })
      );
    });

    it('returns clear errors for missing accountId, unknown accountId, invalid URL, and missing Chrome without invoking Chrome', async () => {
      const { runner, spawnDetached } = createMockRunner();

      const missingAccountRes = await launchBrowserLink(
        { id: 'u1', type: 'browser_link', url: 'https://example.com', accountId: '' },
        sampleAccounts,
        {
          runner,
          locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          profileDirectoryExists: () => true
        }
      );
      expect(missingAccountRes.status).toBe('error');
      expect(missingAccountRes.message).toMatch(/no assigned TaskDock account/i);

      const unknownAccountRes = await launchBrowserLink(
        { id: 'u2', type: 'browser_link', url: 'https://example.com', accountId: 'acc-unknown' },
        sampleAccounts,
        {
          runner,
          locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          profileDirectoryExists: () => true
        }
      );
      expect(unknownAccountRes.status).toBe('error');
      expect(unknownAccountRes.message).toMatch(/was not found/i);

      const invalidUrlRes = await launchBrowserLink(
        { id: 'u3', type: 'browser_link', url: 'javascript:alert(1)', accountId: 'acc-1' },
        sampleAccounts,
        {
          runner,
          locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          profileDirectoryExists: () => true
        }
      );
      expect(invalidUrlRes.status).toBe('error');
      expect(invalidUrlRes.message).toMatch(/http:\/\/ or https:\/\//i);

      const missingChromeRes = await launchBrowserLink(
        { id: 'u4', type: 'browser_link', url: 'https://example.com', accountId: 'acc-1' },
        sampleAccounts,
        {
          runner,
          locateChrome: () => null,
          profileDirectoryExists: () => true
        }
      );
      expect(missingChromeRes.status).toBe('error');
      expect(missingChromeRes.message).toMatch(/Google Chrome installation was not found/i);

      expect(spawnDetached).not.toHaveBeenCalled();
    });

    it('isolates spawn failure in one profile group so another profile still launches', async () => {
      const spawnDetached = vi
        .fn<ProcessRunner['spawnDetached']>()
        .mockRejectedValueOnce(new Error('Simulated spawn failure'))
        .mockResolvedValueOnce(undefined);
      const runner: ProcessRunner = {
        spawnDetached,
        openWithShell: vi.fn<ProcessRunner['openWithShell']>().mockResolvedValue(undefined)
      };

      const links: BrowserLinkResource[] = [
        { id: 'f1', type: 'browser_link', url: 'https://example.com/a', accountId: 'acc-1' },
        { id: 's1', type: 'browser_link', url: 'https://example.com/b', accountId: 'acc-2' }
      ];

      const results = await launchBrowserLinks(links, sampleAccounts, {
        runner,
        locateChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        profileDirectoryExists: () => true,
        interProfileDelayMs: 0
      });

      expect(results[0].status).toBe('error');
      expect(results[0].message).toContain('Simulated spawn failure');
      expect(results[1].status).toBe('success');
      expect(spawnDetached).toHaveBeenCalledTimes(2);
    });
  });
});
