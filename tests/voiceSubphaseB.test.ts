import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPANION_EXTENSION_ID } from '../electron/launchers/antigravityCompanion';
import type { AntigravityInstallation } from '../electron/launchers/antigravityLocator';
import type { ProcessRunner, SpawnRequest } from '../electron/launchers/processSpawn';
import { launchWorkspace } from '../electron/launchers/workspaceOrchestrator';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { createLaunchVoiceCoordinator } from '../electron/voice/launchVoiceCoordinator';
import { DAVID_ONECORE_VOICE_ID, DEFAULT_VOICE_PAUSE_MS } from '../shared/voice';

const tempDirs: string[] = [];

function createFixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-voice-b-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const requestsDir = path.join(rootDir, 'LocalAppData', 'TaskDock', 'terminal-requests');
  const plainFolder = path.join(rootDir, 'Folders', 'Notes');
  const projectDir = path.join(rootDir, 'Projects', 'Studio');
  const backendDir = path.join(projectDir, 'backend');
  const masterDocx = path.join(rootDir, 'Templates', 'Master.docx');
  const destFolder = path.join(rootDir, 'Outputs');
  const fakeVsix = path.join(rootDir, 'bundled', 'taskdock-antigravity-companion.vsix');

  for (const dir of [
    requestsDir,
    plainFolder,
    backendDir,
    path.dirname(masterDocx),
    destFolder,
    path.dirname(fakeVsix)
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(masterDocx, Buffer.from('PK\x03\x04stub-docx'));
  fs.writeFileSync(fakeVsix, 'stub-vsix', 'utf-8');

  const fakeAgy: Extract<AntigravityInstallation, { mode: 'cli_js' }> = {
    mode: 'cli_js',
    installDir: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE',
    exePath: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
    cliJsPath:
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js'
  };

  return {
    rootDir,
    store: new ConfigStore(configPath),
    requestsDir,
    plainFolder,
    projectDir,
    backendDir,
    masterDocx,
    destFolder,
    fakeVsix,
    fakeAgy,
    fakeChromeExe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    fakeWordExe: 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE'
  };
}

function writeAck(requestsDir: string, mode: 'ok' | 'awaiting_workspace_trust') {
  const reqFile = fs.readdirSync(requestsDir).find((f) => /^request-.*\.json$/i.test(f));
  if (!reqFile) return;
  const reqPath = path.join(requestsDir, reqFile);
  const req = JSON.parse(fs.readFileSync(reqPath, 'utf-8')) as {
    requestId: string;
    commands: Array<{ id: string; name: string; cwd: string }>;
  };
  const ackPath = path.join(requestsDir, `ack-${req.requestId}.json`);
  if (mode === 'awaiting_workspace_trust') {
    fs.writeFileSync(
      ackPath,
      JSON.stringify({ requestId: req.requestId, status: 'awaiting_workspace_trust', isTrusted: false }),
      'utf-8'
    );
    return;
  }
  fs.unlinkSync(reqPath);
  fs.writeFileSync(
    ackPath,
    JSON.stringify({
      requestId: req.requestId,
      status: 'ok',
      isTrusted: true,
      commandResults: req.commands.map((c) => ({ ...c, status: 'ok' }))
    }),
    'utf-8'
  );
}

function createManualTimers() {
  const scheduled: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  const scheduleTimer = (fn: () => void, ms: number) => {
    const entry = { fn, ms, cancelled: false };
    scheduled.push(entry);
    return {
      cancel: () => {
        entry.cancelled = true;
      }
    };
  };
  const flushNext = () => {
    const next = scheduled.find((item) => !item.cancelled);
    if (!next) return false;
    next.cancelled = true;
    next.fn();
    return true;
  };
  return { scheduled, scheduleTimer, flushNext };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Voice Announcements Subphase B — Launch Timing, Decoupling, Snapshots & Cancellation', () => {
  it('speaks opening non-blockingly, dispatches Chrome/Word/Antigravity window BEFORE terminal ack, waits for opening end + 1500ms, and ignores terminal delay/pending', async () => {
    const fixture = createFixture();
    fixture.store.setVoiceSettings({ preferredName: 'Jordan', voiceId: 'onecore:test', rate: 0, volume: 100 });
    const acc = fixture.store.addAccount({ label: 'user@example.com', chromeProfileDirectory: 'Default' });
    const ws = fixture.store.createWorkspace('Studio Launch');
    if (!acc.ok || !ws.ok) throw new Error('Setup failed');
    expect(ws.value.voice).toEqual({ enabled: true });

    fixture.store.addResource(ws.value.id, { type: 'plain_folder', path: fixture.plainFolder, label: 'Notes' });
    const agyRes = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: fixture.projectDir,
      label: 'Studio Repo'
    });
    if (!agyRes.ok) throw new Error('Folder setup failed');
    fixture.store.addResource(ws.value.id, {
      type: 'antigravity_command',
      label: 'Backend',
      antigravityFolderId: agyRes.value.id,
      workingFolder: fixture.backendDir,
      command: 'npm run dev'
    });
    fixture.store.addResource(ws.value.id, {
      type: 'browser_link',
      url: 'https://example.com/docs',
      accountId: acc.value.id,
      label: 'Docs'
    });
    fixture.store.setWordTemplate(ws.value.id, {
      masterPath: fixture.masterDocx,
      destinationFolder: fixture.destFolder,
      namingMode: 'template_filename'
    });

    const timeline: string[] = [];
    let resolveOpening!: () => void;
    const speak = vi.fn((text: string) => {
      timeline.push(`speak:${text}`);
      if (timeline.filter((e) => e.startsWith('speak:')).length === 1) {
        return new Promise<{ ok: boolean }>((resolve) => {
          resolveOpening = () => {
            timeline.push('opening_finished');
            resolve({ ok: true });
          };
        });
      }
      return Promise.resolve({ ok: true });
    });
    const cancel = vi.fn();
    const timers = createManualTimers();
    const voiceCoordinator = createLaunchVoiceCoordinator({
      voiceService: { speak, cancel },
      scheduleTimer: timers.scheduleTimer
    });

    const spawned: SpawnRequest[] = [];
    let nonTerminalDoneBeforeAck = false;
    let ackPolls = 0;

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
        if (req.command === 'explorer.exe') timeline.push('dispatch:explorer');
        if (req.command === fixture.fakeAgy.exePath) timeline.push('dispatch:antigravity_window');
        if (req.command === fixture.fakeChromeExe) timeline.push('dispatch:chrome');
        if (req.command === fixture.fakeWordExe) timeline.push('dispatch:word');
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    const launchPromise = launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      fixture.store,
      {
        voiceCoordinator,
        onNonTerminalComplete: (info) => {
          timeline.push(`non_terminal_done:failed=${info.nonTerminalFailedCount}`);
          // Chrome, Word, and Antigravity IDE window must ALL have dispatched BEFORE terminal ack!
          nonTerminalDoneBeforeAck =
            timeline.includes('dispatch:explorer') &&
            timeline.includes('dispatch:antigravity_window') &&
            timeline.includes('dispatch:chrome') &&
            timeline.includes('dispatch:word') &&
            ackPolls === 0;
        },
        localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
        chromeDeps: {
          runner,
          locateChrome: () => fixture.fakeChromeExe,
          profileDirectoryExists: () => true,
          interProfileDelayMs: 0
        },
        wordDeps: { runner, locateWord: () => fixture.fakeWordExe },
        antigravityCommandDeps: {
          companionDeps: {
            locateAntigravity: () => fixture.fakeAgy,
            resolveVsixPath: () => fixture.fakeVsix,
            execAntigravityCli: async () => ({
              exitCode: 0,
              stdout: `${COMPANION_EXTENSION_ID}\n`,
              stderr: ''
            })
          },
          getRequestsDir: () => fixture.requestsDir,
          ackTimeoutMs: 500,
          pollIntervalMs: 10,
          sleep: async () => {
            ackPolls += 1;
            if (ackPolls === 1) {
              // Simulate Workspace Trust pending (terminal-only non-success state)
              writeAck(fixture.requestsDir, 'awaiting_workspace_trust');
            }
          }
        }
      }
    );

    const summary = await launchPromise;
    expect(summary.ok).toBe(true);
    if (summary.ok) {
      expect(summary.value.pendingCount).toBe(1); // terminal pending preserved!
      expect(summary.value.failedCount).toBe(0);
    }

    // 1. Opening started immediately while launches ran (without awaiting opening_finished!)
    expect(nonTerminalDoneBeforeAck).toBe(true);
    expect(timeline[0]).toBe(
      'speak:Hey, Jordan. Your Studio Launch workspace is opening. Getting your tools ready.'
    );
    expect(timeline).toContain('dispatch:chrome');
    expect(timeline).toContain('dispatch:word');
    expect(timeline).toContain('non_terminal_done:failed=0');

    // 2. Second line MUST NOT schedule pause or speak until opening utterance ends
    expect(timers.scheduled).toHaveLength(0);
    expect(speak).toHaveBeenCalledTimes(1);

    // 3. Opening finishes -> schedules EXACTLY 1,500 ms pause
    resolveOpening();
    await flushMicrotasks();
    expect(timers.scheduled).toHaveLength(1);
    expect(timers.scheduled[0].ms).toBe(DEFAULT_VOICE_PAUSE_MS);
    expect(speak).toHaveBeenCalledTimes(1);

    // 4. Pause completes -> speaks normal READY line even though terminal is pending Workspace Trust!
    timers.flushNext();
    await flushMicrotasks();
    expect(speak).toHaveBeenCalledTimes(2);
    expect(speak).toHaveBeenLastCalledWith(
      'Your Studio Launch workspace is open. Your tools have launched—you can get to work.',
      { voiceId: DAVID_ONECORE_VOICE_ID, rate: 0, volume: 100 }
    );
    expect(spawned.length).toBeGreaterThanOrEqual(4);
  });

  it('speaks failure line only on non-terminal launch failure, keeps snapshots immutable, cancels stale rapid relaunch, and isolates speech errors', async () => {
    const fixture = createFixture();
    fixture.store.setVoiceSettings({ preferredName: 'Taylor' });
    const ws = fixture.store.createWorkspace('Alpha Space');
    if (!ws.ok) throw new Error('Setup failed');
    // Missing plain folder -> non-terminal failure!
    fixture.store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: path.join(fixture.rootDir, 'DoesNotExist'),
      label: 'Missing Folder'
    });

    const spoken: string[] = [];
    const timers = createManualTimers();
    const coordinator = createLaunchVoiceCoordinator({
      voiceService: {
        speak: async (text) => {
          spoken.push(text);
          return { ok: true };
        },
        cancel: vi.fn()
      },
      scheduleTimer: timers.scheduleTimer
    });

    const res = await launchWorkspace({ workspaceId: ws.value.id, mode: 'all' }, fixture.store, {
      voiceCoordinator: coordinator
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.failedCount).toBe(1);
    }

    // Mutate name & workspace name AFTER launch began -> snapshot must remain untouched!
    fixture.store.setVoiceSettings({ preferredName: 'Different Person' });
    fixture.store.renameWorkspace(ws.value.id, 'Renamed Space');

    await flushMicrotasks();
    timers.flushNext();
    await flushMicrotasks();
    expect(spoken).toEqual([
      'Hey, Taylor. Your Alpha Space workspace is opening. Getting your tools ready.',
      'Your Alpha Space workspace opened with some issues. Check TaskDock for details.'
    ]);

    // Rapid relaunch cancels first launch's pending 1,500ms timer so stale line 2 never speaks
    const spokenRelaunch: string[] = [];
    const cancelSpy = vi.fn();
    const relaunchTimers = createManualTimers();
    const relaunchCoord = createLaunchVoiceCoordinator({
      voiceService: {
        speak: async (text) => {
          spokenRelaunch.push(text);
          return { ok: true };
        },
        cancel: cancelSpy
      },
      scheduleTimer: relaunchTimers.scheduleTimer
    });

    const s1 = relaunchCoord.beginWorkspaceLaunch(
      { id: 'w1', name: 'First', voice: { enabled: true } },
      { preferredName: 'Sam' }
    );
    s1.notifyNonTerminalComplete(0);
    await flushMicrotasks();
    expect(relaunchTimers.scheduled).toHaveLength(1);

    const s2 = relaunchCoord.beginWorkspaceLaunch(
      { id: 'w2', name: 'Second', voice: { enabled: true } },
      { preferredName: 'Sam' }
    );
    expect(relaunchTimers.scheduled[0].cancelled).toBe(true);
    expect(cancelSpy).toHaveBeenCalled();
    s2.notifyNonTerminalComplete(0);
    await flushMicrotasks();
    relaunchTimers.flushNext();
    await flushMicrotasks();
    expect(spokenRelaunch).toEqual([
      'Hey, Sam. Your First workspace is opening. Getting your tools ready.',
      'Hey, Sam. Your Second workspace is opening. Getting your tools ready.',
      'Your Second workspace is open. Your tools have launched—you can get to work.'
    ]);

    // Throwing speech service never fails or blocks workspace launching
    const validWs = fixture.store.createWorkspace('Resilient WS');
    if (!validWs.ok) throw new Error('Setup failed');
    fixture.store.addResource(validWs.value.id, { type: 'plain_folder', path: fixture.plainFolder });
    const mockRunner: ProcessRunner = {
      spawnDetached: vi.fn(async () => undefined),
      openWithShell: vi.fn(async () => undefined)
    };
    const throwingCoord = createLaunchVoiceCoordinator({
      voiceService: {
        speak: async () => {
          throw new Error('Audio device exploded');
        },
        cancel: () => {
          throw new Error('Cancel failed');
        }
      },
      pauseMs: 0
    });
    const resilientRes = await launchWorkspace(
      { workspaceId: validWs.value.id, mode: 'all' },
      fixture.store,
      {
        voiceCoordinator: throwingCoord,
        localDeps: { runner: mockRunner }
      }
    );
    expect(resilientRes.ok).toBe(true);
    if (resilientRes.ok) {
      expect(resilientRes.value.succeededCount).toBe(1);
      expect(resilientRes.value.failedCount).toBe(0);
    }
    await flushMicrotasks();

    // Disabled workspace voice makes zero speech calls
    fixture.store.setWorkspaceVoice(validWs.value.id, { enabled: false });
    const disabledSpeak = vi.fn(async () => ({ ok: true }));
    const disabledCoord = createLaunchVoiceCoordinator({
      voiceService: { speak: disabledSpeak, cancel: vi.fn() }
    });
    await launchWorkspace({ workspaceId: validWs.value.id, mode: 'all' }, fixture.store, {
      voiceCoordinator: disabledCoord,
      localDeps: { runner: mockRunner }
    });
    expect(disabledSpeak).not.toHaveBeenCalled();
  });
});
