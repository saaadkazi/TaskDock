import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { testChromeProfile } from '../electron/launchers/chromeLauncher';
import type { ProcessRunner, SpawnRequest } from '../electron/launchers/processSpawn';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { AccountsView } from '../src/views/AccountsView';

const tempDirs: string[] = [];

function createTempStore() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-p14-chrome-'));
  tempDirs.push(rootDir);
  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  return new ConfigStore(configPath);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 14 — Test Chrome Profile (Unit + Account Setup UI)', () => {
  it('opens a new detached about:blank Chrome window for an existing profile and refuses missing or invalid profiles without falling back to Default', async () => {
    const spawned: SpawnRequest[] = [];
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
      }),
      openWithShell: vi.fn(async () => undefined)
    };
    const fakeChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

    const okRes = await testChromeProfile('Profile 1', {
      runner,
      locateChrome: () => fakeChrome,
      profileDirectoryExists: (dir) => dir === 'Profile 1'
    });

    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.profileDirectory).toBe('Profile 1');
      expect(okRes.value.message).toMatch(/blank Chrome window/i);
    }
    expect(spawned).toHaveLength(1);
    expect(spawned[0].command).toBe(fakeChrome);
    expect(spawned[0].args).toEqual(['--profile-directory=Profile 1', '--new-window', 'about:blank']);

    // Missing profile directory -> clear error, zero Chrome spawns, no Default fallback
    const missingRes = await testChromeProfile('Profile 99', {
      runner,
      locateChrome: () => fakeChrome,
      profileDirectoryExists: () => false
    });
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.error).toMatch(/not found/i);
      expect(missingRes.error).toMatch(/fall back to Default/i);
    }
    expect(spawned).toHaveLength(1);

    // Path traversal / invalid profile syntax rejected cleanly
    const invalidRes = await testChromeProfile('..\\Default', {
      runner,
      locateChrome: () => fakeChrome,
      profileDirectoryExists: () => true
    });
    expect(invalidRes.ok).toBe(false);
    expect(spawned).toHaveLength(1);
  });

  it('exposes Test Profile both inside the Add/Edit Account form (before saving) and on saved account rows', async () => {
    const user = userEvent.setup();
    const store = createTempStore();
    const spawned: SpawnRequest[] = [];
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
      }),
      openWithShell: vi.fn(async () => undefined)
    };
    const fakeChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

    const accountsApi = createAccountHandlers(store, {
      runner,
      locateChrome: () => fakeChrome,
      profileDirectoryExists: (dir) => dir === 'Default' || dir === 'Profile 2'
    });

    const { container } = render(<AccountsView accountsApi={accountsApi} />);
    expect(await screen.findByText('No accounts configured')).toBeInTheDocument();

    // 1. Open Add Account form -> test an invalid profile before saving
    await user.click(screen.getByRole('button', { name: 'Add Account' }));
    await user.type(screen.getByLabelText('Gmail address or account label'), 'work.acc@gmail.com');
    await user.type(screen.getByLabelText('Chrome profile directory'), 'Profile 99');
    await user.click(screen.getByRole('button', { name: 'Test Profile' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/not found/i);
    expect(spawned).toHaveLength(0);

    // 2. Fix profile to existing Profile 2 -> test BEFORE saving -> succeeds cleanly without closing form
    const profileInput = screen.getByLabelText('Chrome profile directory');
    await user.clear(profileInput);
    await user.type(profileInput, 'Profile 2');
    await user.click(screen.getByRole('button', { name: 'Test Profile' }));

    expect(await screen.findByText(/Opened a new blank Chrome window for profile "Profile 2"/i)).toBeInTheDocument();
    expect(spawned).toHaveLength(1);
    expect(spawned[0].args).toEqual(['--profile-directory=Profile 2', '--new-window', 'about:blank']);

    // Save the account
    await user.click(screen.getByRole('button', { name: 'Save Account' }));
    const list = await screen.findByRole('list');
    expect(within(list).getByText('work.acc@gmail.com')).toBeInTheDocument();

    // 3. Click Test Profile directly on the saved account row
    await user.click(within(list).getByRole('button', { name: 'Test Profile' }));
    expect(
      await screen.findByText(/work\.acc@gmail\.com: Opened a new blank Chrome window for profile "Profile 2"/i)
    ).toBeInTheDocument();
    expect(spawned).toHaveLength(2);
    expect(spawned[1].args).toEqual(['--profile-directory=Profile 2', '--new-window', 'about:blank']);

    // Zero password inputs or automatic discovery UI
    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /discover|scan|detect/i })).toBeNull();
  });
});
