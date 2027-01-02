import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import {
  createLocalVoiceService,
  LOCAL_SPEECH_BRIDGE_SCRIPT,
  type SpeechBridgeRequest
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

  it('passes dynamic text safely via stdin JSON, restricts strictly to exact David OneCore provider+ID, supports cancellation, and isolates errors', async () => {
    const capturedCalls: Array<{ script: string; payload: SpeechBridgeRequest }> = [];
    const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];

    const service = createLocalVoiceService({
      runBridge: (script, payloadJson) => {
        const payload = JSON.parse(payloadJson) as SpeechBridgeRequest;
        capturedCalls.push({ script, payload });
        const cancel = vi.fn();
        cancelSpies.push(cancel);

        if (payload.mode === 'list') {
          return {
            cancel,
            result: Promise.resolve({
              exitCode: 0,
              stdout: JSON.stringify([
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
                // Exact provider + wrong ID labeled as sapi5 -> MUST be filtered out!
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
              ]),
              stderr: ''
            })
          };
        }

        // Mock bridge confirms playback completed cleanly
        return {
          cancel,
          result: Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, provider: 'onecore', playbackCompleted: true }),
            stderr: ''
          })
        };
      }
    });

    const voices = await service.listVoices();
    expect(voices).toHaveLength(1);
    expect(voices[0].id).toBe(DAVID_ONECORE_VOICE_ID);
    expect(voices[0].provider).toBe(DAVID_ONECORE_PROVIDER);
    expect(isAllowedTaskDockVoice(voices[0])).toBe(true);
    expect(isAllowedTaskDockVoice({ id: DAVID_ONECORE_VOICE_ID, provider: 'sapi5' })).toBe(false);
    expect(isAllowedTaskDockVoice({ id: 'onecore:Microsoft David', provider: 'onecore' })).toBe(
      false
    );

    // Regression checks for exact OneCore reflection quoting, strict ID match, and zero SAPI 5 fallback
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain("-eq 'IAsyncOperation`1'");
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('-eq "IAsyncOperation`1"');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain('$_.Id -eq $rawId');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('$_.DisplayName -eq $rawId');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('Get-Sapi5Voices');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).not.toContain('Speak-Sapi5');
    expect(LOCAL_SPEECH_BRIDGE_SCRIPT).toContain('$ProgressPreference = "SilentlyContinue"');

    // Special characters (quotes, $, backticks, semicolons, newlines) stay strictly in stdin JSON
    const trickyText = 'Hey "Alex" `$(whoami)`; Remove-Item C:\\nope\nLine 2';
    const speakRes = await service.speak(trickyText, {
      voiceId: 'sapi5:Microsoft Zira Desktop',
      rate: 2,
      volume: 75
    });
    expect(speakRes).toEqual({ ok: true, provider: 'onecore', playbackCompleted: true });
    expect(capturedCalls[1].script).toBe(LOCAL_SPEECH_BRIDGE_SCRIPT);
    expect(capturedCalls[1].script).not.toContain('Remove-Item');
    expect(capturedCalls[1].payload.text).toBe(trickyText);
    // Always targets exact David OneCore provider + ID (never SAPI 5 or another voice)
    expect(capturedCalls[1].payload.voiceId).toBe(DAVID_ONECORE_VOICE_ID);
    expect(capturedCalls[1].payload.providerOrder).toEqual(['onecore']);

    // Omitting voiceId still strictly targets exact David OneCore with no SAPI 5 fallback
    await service.speak('Auto voice check');
    expect(capturedCalls[2].payload.voiceId).toBe(DAVID_ONECORE_VOICE_ID);
    expect(capturedCalls[2].payload.providerOrder).toEqual(['onecore']);

    // Missing David OneCore returns clear unavailable message without fallback
    const missingDavidService = createLocalVoiceService({
      runBridge: () => ({
        cancel: vi.fn(),
        result: Promise.resolve({
          exitCode: 1,
          stdout: JSON.stringify({
            ok: false,
            playbackCompleted: false,
            error: 'onecore: Requested OneCore voice was not found.'
          }),
          stderr: ''
        })
      })
    });
    const missingRes = await missingDavidService.speak('Hello');
    expect(missingRes).toEqual({
      ok: false,
      playbackCompleted: false,
      error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
    });
    expect(missingRes.error).toContain(DAVID_ONECORE_DISPLAY_LABEL);

    // Unexpected non-OneCore provider response MUST be rejected
    const wrongProviderService = createLocalVoiceService({
      runBridge: () => ({
        cancel: vi.fn(),
        result: Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, provider: 'sapi5', playbackCompleted: true }),
          stderr: ''
        })
      })
    });
    const wrongProviderRes = await wrongProviderService.speak('Hello');
    expect(wrongProviderRes).toEqual({
      ok: false,
      playbackCompleted: false,
      error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
    });

    // Synthesis/exit-0 without playbackCompleted=true MUST NOT claim audio played!
    const unconfirmedService = createLocalVoiceService({
      runBridge: () => ({
        cancel: vi.fn(),
        result: Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, provider: 'onecore' }),
          stderr: ''
        })
      })
    });
    const unconfirmedRes = await unconfirmedService.speak('Hello');
    expect(unconfirmedRes.ok).toBe(false);
    expect(unconfirmedRes.playbackCompleted).toBe(false);
    expect(unconfirmedRes.error).toMatch(/playback.*not confirmed/i);

    const silentExitService = createLocalVoiceService({
      runBridge: () => ({
        cancel: vi.fn(),
        result: Promise.resolve({ exitCode: 0, stdout: '', stderr: '' })
      })
    });
    const silentExitRes = await silentExitService.speak('Hello');
    expect(silentExitRes.ok).toBe(false);
    expect(silentExitRes.playbackCompleted).toBe(false);

    // Active speech cancellation terminates only the active handle and marks cancelled cleanly
    let resolvePending!: (val: { exitCode: number; stdout: string; stderr: string }) => void;
    const activeCancel = vi.fn();
    const cancelableService = createLocalVoiceService({
      runBridge: () => ({
        cancel: activeCancel,
        result: new Promise((resolve) => {
          resolvePending = resolve;
        })
      })
    });

    const pendingSpeak = cancelableService.speak('Opening...');
    expect(cancelableService.isSpeaking()).toBe(true);
    cancelableService.cancel();
    expect(activeCancel).toHaveBeenCalledTimes(1);
    expect(cancelableService.isSpeaking()).toBe(false);
    resolvePending({ exitCode: -1, stdout: '', stderr: '' });
    expect(await pendingSpeak).toEqual({ ok: false, cancelled: true });

    // Throwing bridge never rejects (silent error isolation)
    const failingService = createLocalVoiceService({
      runBridge: () => {
        throw new Error('Speech engine unavailable');
      }
    });
    expect(await failingService.listVoices()).toEqual([]);
    const errRes = await failingService.speak('Hello');
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toMatch(/Speech engine unavailable/);
    expect(await failingService.speak('   ')).toEqual({ ok: true });
  });

  it('discovers only exact Microsoft David (en-US, Male — OneCore) via the hidden PowerShell bridge without playing audio', async () => {
    if (process.platform !== 'win32') {
      return;
    }
    const service = createLocalVoiceService({ listTimeoutMs: 10_000 });
    const voices = await service.listVoices();
    expect(voices.length).toBeLessThanOrEqual(1);
    for (const v of voices) {
      expect(v.id).toBe(DAVID_ONECORE_VOICE_ID);
      expect(v.provider).toBe('onecore');
      expect(v.name).toBe('Microsoft David');
      expect(v.language).toBe('en-US');
      expect(v.gender).toBe('Male');
    }
  }, 15_000);
});
