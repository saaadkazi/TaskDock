import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import {
  createLocalVoiceService,
  LOCAL_SPEECH_BRIDGE_SCRIPT,
  type SpeechWorkerHandle,
  type SpeechWorkerRequest
} from '../electron/voice/localVoiceService';
import { CONFIG_SCHEMA_VERSION } from '../shared/types';
import {
  validateConfig,
  validateUserVoiceSettings,
  validateWorkspaceVoiceSettings
} from '../shared/validation';
import {
  DAVID_ONECORE_DISPLAY_LABEL,
  DAVID_ONECORE_PROVIDER,
  DAVID_ONECORE_UNAVAILABLE_MESSAGE,
  DAVID_ONECORE_VOICE_ID,
  DEFAULT_VOICE_FAILURE_LINE,
  DEFAULT_VOICE_OPENING_LINE,
  DEFAULT_VOICE_PAUSE_MS,
  DEFAULT_VOICE_READY_LINE,
  isAllowedTaskDockVoice,
  isWorkspaceVoiceEnabled,
  mapRateToOneCoreSpeakingRate,
  resolveWorkspaceVoiceLines,
  substituteVoiceTokens
} from '../shared/voice';

const tempDirs: string[] = [];

function createTempConfigPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-voice-a-'));
  tempDirs.push(dir);
  return path.join(dir, 'TaskDock', CONFIG_FILE_NAME);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Voice Announcements Subphase A — Defaults, Tokens, Config & Hidden Speech Bridge', () => {
  it('defines the exact approved default sentence templates and pause duration', () => {
    expect(DEFAULT_VOICE_OPENING_LINE).toBe(
      'Hey, {name}. Your {workspaceName} workspace is opening. Getting your tools ready.'
    );
    expect(DEFAULT_VOICE_READY_LINE).toBe(
      'Your {workspaceName} workspace is open. Your tools have launched—you can get to work.'
    );
    expect(DEFAULT_VOICE_FAILURE_LINE).toBe(
      'Your {workspaceName} workspace opened with some issues. Check TaskDock for details.'
    );
    expect(DEFAULT_VOICE_PAUSE_MS).toBe(1_500);
  });

  it('substitutes {name} and {workspaceName} safely in a single pass without double-substitution or awkward empty-name phrasing', () => {
    expect(
      substituteVoiceTokens(DEFAULT_VOICE_OPENING_LINE, {
        name: 'Alex',
        workspaceName: 'Backend Lab'
      })
    ).toBe('Hey, Alex. Your Backend Lab workspace is opening. Getting your tools ready.');

    // Workspace literally containing {name} must NOT get double-substituted
    expect(
      substituteVoiceTokens('Opening {workspaceName} for {name} ({workspaceName}).', {
        name: 'Alex',
        workspaceName: 'Demo {name} $env:PATH'
      })
    ).toBe('Opening Demo {name} $env:PATH for Alex (Demo {name} $env:PATH).');

    // Empty preferred name collapses "Hey, ." cleanly to "Hey."
    expect(
      substituteVoiceTokens(DEFAULT_VOICE_OPENING_LINE, {
        name: '',
        workspaceName: 'Research'
      })
    ).toBe('Hey. Your Research workspace is opening. Getting your tools ready.');

    // Custom lines preserve quotes, $, and backticks cleanly
    const resolved = resolveWorkspaceVoiceLines(
      'Client "A" `v2` $100',
      { preferredName: 'Jordan' },
      { enabled: true, openingLine: 'Ready {name}: {workspaceName}' }
    );
    expect(resolved.openingLine).toBe('Ready Jordan: Client "A" `v2` $100');
    expect(resolved.readyLine).toBe(
      'Your Client "A" `v2` $100 workspace is open. Your tools have launched—you can get to work.'
    );
    expect(resolved.failureLine).toBe(
      'Your Client "A" `v2` $100 workspace opened with some issues. Check TaskDock for details.'
    );
  });

  it('keeps schemaVersion 1 backward-compatible, validates voice fields, rejects credential keys, and defaults new workspaces ON only after preferredName is set', () => {
    const configPath = createTempConfigPath();
    fs.mkdirSync(path.dirname(configPath), { recursive: true });

    // Legacy v1 config with zero voice fields must load unchanged
    const legacyRaw = {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      accounts: [],
      workspaces: [
        {
          id: 'ws-legacy',
          name: 'Legacy Workspace',
          resources: [],
          wordTemplate: null
        }
      ]
    };
    fs.writeFileSync(configPath, JSON.stringify(legacyRaw), 'utf-8');

    const store = new ConfigStore(configPath);
    const loadedLegacy = store.load();
    expect(loadedLegacy.schemaVersion).toBe(1);
    expect(loadedLegacy.voiceSettings).toBeUndefined();
    expect(loadedLegacy.workspaces[0].voice).toBeUndefined();
    expect(isWorkspaceVoiceEnabled(loadedLegacy.workspaces[0].voice)).toBe(false);

    // Creating a workspace BEFORE preferredName is set leaves voice unset (off)
    const beforeName = store.createWorkspace('Before Name');
    expect(beforeName.ok).toBe(true);
    if (!beforeName.ok) return;
    expect(beforeName.value.voice).toBeUndefined();

    // Validation checks
    expect(validateUserVoiceSettings({ rate: 25 }).ok).toBe(false);
    expect(validateUserVoiceSettings({ volume: -5 }).ok).toBe(false);
    expect(
      validateUserVoiceSettings({ preferredName: 'A', password: 'nope' } as never).ok
    ).toBe(false);
    expect(
      validateWorkspaceVoiceSettings({ enabled: 'yes' } as never).ok
    ).toBe(false);
    expect(
      validateConfig({
        ...legacyRaw,
        voiceSettings: { preferredName: 'Alex', rate: 1, volume: 90 }
      }).ok
    ).toBe(true);

    // Persist user preferred name & selected voice (zero hard-coded names or author voice list)
    const savedUserVoice = store.setVoiceSettings({
      preferredName: '  Taylor  ',
      voiceId: 'onecore:test-voice-id',
      rate: 1,
      volume: 85
    });
    expect(savedUserVoice).toEqual({
      ok: true,
      value: {
        preferredName: 'Taylor',
        voiceId: 'onecore:test-voice-id',
        rate: 1,
        volume: 85
      }
    });

    // Newly created workspace AFTER preferredName is set defaults voice ON
    const afterName = store.createWorkspace('After Name');
    expect(afterName.ok).toBe(true);
    if (!afterName.ok) return;
    expect(afterName.value.voice).toEqual({ enabled: true });
    expect(isWorkspaceVoiceEnabled(afterName.value.voice)).toBe(true);

    // Existing workspace can be turned off and customized, and survives rename + shortcut metadata update
    expect(
      store.setWorkspaceVoice(afterName.value.id, {
        enabled: false,
        openingLine: 'Custom hello {name}'
      }).ok
    ).toBe(true);
    expect(store.renameWorkspace(afterName.value.id, 'After Name Renamed').ok).toBe(true);
    expect(
      store.setWorkspaceDesktopShortcutPath(afterName.value.id, 'C:\\Desktop\\After.lnk').ok
    ).toBe(true);

    const restarted = new ConfigStore(configPath);
    const reloadedWs = restarted.getWorkspace(afterName.value.id);
    expect(reloadedWs?.voice).toEqual({
      enabled: false,
      openingLine: 'Custom hello {name}'
    });
    expect(restarted.load().voiceSettings?.preferredName).toBe('Taylor');
    expect(mapRateToOneCoreSpeakingRate(0)).toBe(1);
  });

  it('reuses a single warm local worker, preserves exact David OneCore + NDJSON safety, handles cancel/crash/timeout/dispose cleanly, and enforces truthful playbackCompleted', async () => {
    interface MockWorker {
      handle: SpeechWorkerHandle;
      sent: SpeechWorkerRequest[];
      kill: ReturnType<typeof vi.fn>;
      closeInput: ReturnType<typeof vi.fn>;
      emitLine: (obj: Record<string, unknown>) => void;
      emitExit: (code: number | null, err?: Error) => void;
    }

    const workers: MockWorker[] = [];
    let autoRespondSpeak = true;
    let hangNextSpeak = false;
    let customSpeakResponse: Record<string, unknown> | null = null;
    let activeWorkersList: Array<Record<string, unknown>> = [
      // Same display name, WRONG provider (SAPI 5) -> MUST be filtered out!
      {
        id: 'sapi5:Microsoft David',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'sapi5'
      },
      // Same display name & provider, WRONG voice ID -> MUST be filtered out!
      {
        id: 'onecore:wrong-david-token',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'onecore'
      },
      // Exact provider + wrong provider label -> MUST be filtered out!
      {
        id: DAVID_ONECORE_VOICE_ID,
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'sapi5'
      },
      // Exact provider + exact ID -> ONLY allowed voice!
      {
        id: DAVID_ONECORE_VOICE_ID,
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'onecore',
        isDefault: true
      },
      // Another OneCore voice -> MUST be filtered out!
      {
        id: 'onecore:HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\\Tokens\\MSTTS_V110_enUS_ZiraM',
        name: 'Microsoft Zira',
        displayName: 'Microsoft Zira',
        language: 'en-US',
        gender: 'Female',
        provider: 'onecore'
      }
    ];

    const service = createLocalVoiceService({
      speakTimeoutMs: 120,
      readyTimeoutMs: 500,
      runWorker: (script) => {
        expect(script).toBe(LOCAL_SPEECH_BRIDGE_SCRIPT);
        let lineCb: ((line: string) => void) | null = null;
        let exitCb: ((code: number | null, err?: Error) => void) | null = null;
        const sent: SpeechWorkerRequest[] = [];
        const kill = vi.fn(() => {
          exitCb?.(-1);
        });
        const closeInput = vi.fn();

        const emitLine = (obj: Record<string, unknown>) => {
          lineCb?.(JSON.stringify(obj));
        };
        const emitExit = (code: number | null, err?: Error) => {
          exitCb?.(code, err);
        };

        const handle: SpeechWorkerHandle = {
          sendLine: (line: string) => {
            const req = JSON.parse(line) as SpeechWorkerRequest;
            sent.push(req);
            if (req.mode === 'list') {
              queueMicrotask(() =>
                emitLine({ id: req.id, ok: true, voices: activeWorkersList })
              );
              return;
            }
            if (req.mode === 'shutdown') {
              queueMicrotask(() => emitLine({ id: req.id, ok: true }));
              return;
            }
            if (req.mode === 'speak') {
              if (hangNextSpeak) {
                return;
              }
              if (autoRespondSpeak) {
                const payload = customSpeakResponse ?? {
                  ok: true,
                  provider: 'onecore',
                  playbackCompleted: true
                };
                queueMicrotask(() => emitLine({ id: req.id, ...payload }));
              }
            }
          },
          closeInput,
          kill,
          onLine: (cb) => {
            lineCb = cb;
          },
          onStderr: () => undefined,
          onExit: (cb) => {
            exitCb = cb;
          }
        };

        const mockWorker: MockWorker = { handle, sent, kill, closeInput, emitLine, emitExit };
        workers.push(mockWorker);
        queueMicrotask(() =>
          emitLine({
            id: 0,
            type: 'ready',
            ok: true,
            voiceAvailable: true,
            voices: activeWorkersList
          })
        );
        return handle;
      }
    });

    // Script safety & Windows CreateProcessW encoded command-line budget
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain("-eq 'IAsyncOperation`1'");
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('-eq "IAsyncOperation`1"');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain('$v.Id -eq $script:targetRawId');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('$_.DisplayName -eq');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('Get-Sapi5Voices');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('Speak-Sapi5');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain('$ProgressPreference = "SilentlyContinue"');
    const encodedLen = Buffer.from(LOCAL_SPEECH_BRIDGE_SCRIPT, 'utf16le').toString('base64').length;
    expect(encodedLen).toBeLessThan(28_000);

    // 1. Warmup spawns worker ONCE; listVoices + two speak calls reuse the EXACT SAME worker!
    await service.warmup();
    expect(workers).toHaveLength(1);

    const voices = await service.listVoices();
    expect(voices).toHaveLength(1);
    expect(voices[0].id).toBe(DAVID_ONECORE_VOICE_ID);
    expect(voices[0].provider).toBe(DAVID_ONECORE_PROVIDER);
    expect(isAllowedTaskDockVoice(voices[0])).toBe(true);
    expect(isAllowedTaskDockVoice({ id: DAVID_ONECORE_VOICE_ID, provider: 'sapi5' })).toBe(false);
    expect(isAllowedTaskDockVoice({ id: 'onecore:Microsoft David', provider: 'onecore' })).toBe(
      false
    );
    expect(workers).toHaveLength(1);

    // Special characters (quotes, $, backticks, semicolons, newlines) stay strictly in NDJSON stdin
    const trickyText = 'Hey "Alex" `$(whoami)`; Remove-Item C:\\nope\nLine 2';
    const speakRes = await service.speak(trickyText, {
      voiceId: 'sapi5:Microsoft Zira Desktop',
      rate: 2,
      volume: 75
    });
    expect(speakRes).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(workers).toHaveLength(1); // REUSED!
    const speakReq1 = workers[0].sent.find((r) => r.mode === 'speak');
    expect(speakReq1?.text).toBe(trickyText);
    expect(speakReq1?.voiceId).toBe(DAVID_ONECORE_VOICE_ID);

    // Second utterance (e.g. ready line) also reuses the SAME warm worker!
    const speakRes2 = await service.speak('Workspace is open.');
    expect(speakRes2).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(workers).toHaveLength(1);

    // Calling cancel() when idle keeps the warm worker alive (zero unnecessary respawn)
    service.cancel();
    expect(workers[0].kill).not.toHaveBeenCalled();

    // 2. Truthful error & completion checks on the same warm worker
    customSpeakResponse = {
      ok: false,
      playbackCompleted: false,
      error: 'onecore: Requested OneCore voice was not found.'
    };
    const missingRes = await service.speak('Hello');
    expect(missingRes).toEqual({
      ok: false,
      playbackCompleted: false,
      error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
    });
    expect(missingRes.error).toContain(DAVID_ONECORE_DISPLAY_LABEL);

    customSpeakResponse = { ok: true, provider: 'sapi5', playbackCompleted: true };
    expect(await service.speak('Hello')).toEqual({
      ok: false,
      playbackCompleted: false,
      error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
    });

    customSpeakResponse = { ok: true, provider: 'onecore' };
    const unconfirmedRes = await service.speak('Hello');
    expect(unconfirmedRes.ok).toBe(false);
    expect(unconfirmedRes.playbackCompleted).toBe(false);
    expect(unconfirmedRes.error).toMatch(/playback.*not confirmed/i);
    customSpeakResponse = null;

    // 3. Cancellation while actively speaking kills busy worker immediately; next call recovers on a fresh worker
    autoRespondSpeak = false;
    const cancelledPromise = service.speak('Long opening sentence...');
    await new Promise((r) => setTimeout(r, 15));
    expect(service.isSpeaking()).toBe(true);
    service.cancel();
    expect(workers[0].kill).toHaveBeenCalledTimes(1);
    expect(service.isSpeaking()).toBe(false);
    expect(await cancelledPromise).toEqual({ ok: false, cancelled: true });

    autoRespondSpeak = true;
    const recoveredAfterCancel = await service.speak('Fresh utterance after cancel');
    expect(recoveredAfterCancel).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(workers).toHaveLength(2);

    // 4. Worker crash mid-request returns truthful failure and transparently recovers on next request
    autoRespondSpeak = false;
    const crashPromise = service.speak('Crash test');
    await new Promise((r) => setTimeout(r, 15));
    workers[1].emitExit(1, new Error('Simulated worker crash'));
    const crashRes = await crashPromise;
    expect(crashRes.ok).toBe(false);
    expect(crashRes.playbackCompleted).toBe(false);
    expect(crashRes.error).toMatch(/Simulated worker crash/);

    autoRespondSpeak = true;
    const recoveredAfterCrash = await service.speak('Recovered after crash');
    expect(recoveredAfterCrash).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(workers).toHaveLength(3);

    // 5. Timeout kills hung worker, reports truthful timeout error, and recovers cleanly
    hangNextSpeak = true;
    const timeoutRes = await service.speak('Hung utterance');
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.playbackCompleted).toBe(false);
    expect(timeoutRes.error).toMatch(/timed out/i);
    expect(workers[2].kill).toHaveBeenCalledTimes(1);

    hangNextSpeak = false;
    activeWorkersList = [activeWorkersList[3]];
    const recoveredAfterTimeout = await service.speak('Recovered after timeout');
    expect(recoveredAfterTimeout).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(workers).toHaveLength(4);

    // 6. Shutdown cleanup: dispose() cancels active speech, closes input, kills worker, and blocks respawns
    autoRespondSpeak = false;
    const quitPromise = service.speak('Interrupted by quit');
    await new Promise((r) => setTimeout(r, 15));
    service.dispose();
    expect(workers[3].closeInput).toHaveBeenCalledTimes(1);
    expect(workers[3].kill).toHaveBeenCalledTimes(1);
    expect(await quitPromise).toEqual({ ok: false, cancelled: true });
    await service.warmup();
    expect(workers).toHaveLength(4); // No respawn after dispose!
    expect(await service.speak('After dispose')).toEqual({ ok: false, cancelled: true });
    expect(await service.speak('   ')).toEqual({ ok: true });
  });

  it('discovers only exact Microsoft David (en-US, Male — OneCore) on a single reusable PowerShell worker without playing audio, and disposes cleanly', async () => {
    if (process.platform !== 'win32') {
      return;
    }
    const service = createLocalVoiceService({ readyTimeoutMs: 12_000, listTimeoutMs: 10_000 });
    try {
      await service.warmup();
      const firstPass = await service.listVoices();
      const secondPass = await service.listVoices();
      expect(secondPass).toEqual(firstPass);
      expect(firstPass.length).toBeLessThanOrEqual(1);
      for (const v of firstPass) {
        expect(v.id).toBe(DAVID_ONECORE_VOICE_ID);
        expect(v.provider).toBe('onecore');
        expect(v.name).toBe('Microsoft David');
        expect(v.language).toBe('en-US');
        expect(v.gender).toBe('Male');
      }
    } finally {
      service.dispose();
    }
  }, 20_000);
});
