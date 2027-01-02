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
  DEFAULT_VOICE_FAILURE_LINE,
  DEFAULT_VOICE_OPENING_LINE,
  DEFAULT_VOICE_PAUSE_MS,
  DEFAULT_VOICE_READY_LINE,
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

  it('passes dynamic text safely via stdin JSON (no shell interpolation), supports OneCore->SAPI 5 fallback, cancellation, and silent error isolation', async () => {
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
                {
                  id: 'onecore:test-1',
                  name: 'Test OneCore Voice',
                  displayName: 'Test OneCore Voice',
                  language: 'en-US',
                  gender: 'Female',
                  provider: 'onecore',
                  isDefault: true
                },
                {
                  id: 'sapi5:Test SAPI Voice',
                  name: 'Test SAPI Voice',
                  displayName: 'Test SAPI Voice',
                  language: 'en-US',
                  gender: 'Male',
                  provider: 'sapi5'
                }
              ]),
              stderr: ''
            })
          };
        }

        // First speak call reports SAPI 5 fallback succeeded
        return {
          cancel,
          result: Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, provider: 'sapi5' }),
            stderr: ''
          })
        };
      }
    });

    const voices = await service.listVoices();
    expect(voices).toHaveLength(2);
    expect(voices[0].provider).toBe('onecore');
    expect(voices[1].provider).toBe('sapi5');

    // Special characters (quotes, $, backticks, semicolons, newlines) stay strictly in stdin JSON
    const trickyText = 'Hey "Alex" `$(whoami)`; Remove-Item C:\\nope\nLine 2';
    const speakRes = await service.speak(trickyText, {
      voiceId: 'onecore:test-1',
      rate: 2,
      volume: 75
    });
    expect(speakRes).toEqual({ ok: true, provider: 'sapi5' });
    expect(capturedCalls[1].script).toBe(LOCAL_SPEECH_BRIDGE_SCRIPT);
    expect(capturedCalls[1].script).not.toContain('Remove-Item');
    expect(capturedCalls[1].payload.text).toBe(trickyText);
    expect(capturedCalls[1].payload.providerOrder).toEqual(['onecore', 'sapi5']);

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

  it('dynamically discovers locally installed Windows voices via the hidden PowerShell bridge without playing audio', async () => {
    if (process.platform !== 'win32') {
      return;
    }
    const service = createLocalVoiceService({ listTimeoutMs: 10_000 });
    const voices = await service.listVoices();
    expect(voices.length).toBeGreaterThan(0);
    expect(voices.some((v) => v.provider === 'onecore' || v.provider === 'sapi5')).toBe(true);
    for (const v of voices) {
      expect(v.id.startsWith('onecore:') || v.id.startsWith('sapi5:')).toBe(true);
      expect(v.name.length).toBeGreaterThan(0);
    }
  }, 15_000);
});
