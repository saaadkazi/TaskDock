import { spawn } from 'node:child_process';
import {
  DAVID_ONECORE_PROVIDER,
  DAVID_ONECORE_UNAVAILABLE_MESSAGE,
  DAVID_ONECORE_VOICE_ID,
  DEFAULT_VOICE_RATE,
  DEFAULT_VOICE_VOLUME,
  isAllowedTaskDockVoice,
  mapRateToOneCoreSpeakingRate,
  type LocalVoiceInfo,
  type VoiceProvider,
  type VoiceSpeakResult,
  type VoiceSynthesisOptions
} from '../../shared/voice';
import { buildCleanChildEnv } from '../launchers/processSpawn';

const DEFAULT_LIST_TIMEOUT_MS = 10_000;
const DEFAULT_SPEAK_TIMEOUT_MS = 30_000;

export interface SpeechBridgeRequest {
  mode: 'list' | 'speak';
  text?: string;
  voiceId?: string;
  providerOrder?: VoiceProvider[];
  rate?: number;
  speakingRate?: number;
  volume?: number;
}

export interface SpeechBridgeHandle {
  result: Promise<{ exitCode: number; stdout: string; stderr: string }>;
  cancel: () => void;
}

export type SpeechBridgeRunner = (
  script: string,
  payloadJson: string,
  timeoutMs: number
) => SpeechBridgeHandle;

export interface LocalVoiceServiceDeps {
  runBridge?: SpeechBridgeRunner;
  listTimeoutMs?: number;
  speakTimeoutMs?: number;
}

/**
 * Static, hidden local PowerShell script strictly for Windows OneCore speech synthesis.
 * - ALL dynamic user inputs arrive as UTF-8 JSON on stdin (zero shell interpolation).
 * - Never opens a visible terminal, never executes workspace commands, never acts as a terminal fallback.
 * - Matches voices strictly by exact WinRT token ID (never display name).
 * - Never falls back to SAPI 5 or another voice when the requested voice is unavailable.
 */
export const LOCAL_SPEECH_BRIDGE_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$ProgressPreference = "SilentlyContinue"',
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$rawInput = [Console]::In.ReadToEnd()',
  'if ([string]::IsNullOrWhiteSpace($rawInput)) { throw "Empty speech bridge request." }',
  '$req = $rawInput | ConvertFrom-Json',
  'function Get-OneCoreVoices {',
  '  $list = @()',
  '  try {',
  '    Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '    $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]',
  '    $defaultVoice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::DefaultVoice',
  '    foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {',
  '      $list += [pscustomobject]@{',
  '        id = "onecore:" + $v.Id',
  '        name = [string]$v.DisplayName',
  '        displayName = [string]$v.DisplayName',
  '        language = [string]$v.Language',
  '        gender = [string]$v.Gender',
  '        provider = "onecore"',
  '        isDefault = ($null -ne $defaultVoice -and $v.Id -eq $defaultVoice.Id)',
  '      }',
  '    }',
  '  } catch { }',
  '  return $list',
  '}',
  'function Speak-OneCore($text, $voiceId, $speakingRate, $volume) {',
  '  if (-not $voiceId -or -not $voiceId.StartsWith("onecore:")) {',
  '    throw "Requested OneCore voice ID is missing or invalid."',
  '  }',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  '  })[0]',
  '  if ($null -eq $asTaskGeneric) { throw "Could not resolve WinRT IAsyncOperation<T> AsTask helper." }',
  '  $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
  '  try {',
  '    $rawId = $voiceId.Substring(8)',
  '    $match = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $rawId } | Select-Object -First 1',
  '    if ($null -eq $match) { throw "Requested OneCore voice was not found." }',
  '    $synth.Voice = $match',
  '    if ($null -ne $speakingRate) { $synth.Options.SpeakingRate = [double]$speakingRate }',
  '    if ($null -ne $volume) { $synth.Options.AudioVolume = [Math]::Max(0.0, [Math]::Min(1.0, ([double]$volume / 100.0))) }',
  '    $op = $synth.SynthesizeTextToStreamAsync([string]$text)',
  '    $asTask = $asTaskGeneric.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
  '    $netTask = $asTask.Invoke($null, @($op))',
  '    $netTask.Wait(-1) | Out-Null',
  '    $stream = $netTask.Result',
  '    $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)',
  '    $ms = New-Object System.IO.MemoryStream',
  '    try {',
  '      $reader.CopyTo($ms)',
  '      if ($ms.Length -le 0) { throw "OneCore synthesis returned an empty audio stream." }',
  '      $ms.Position = 0',
  '      $player = New-Object System.Media.SoundPlayer($ms)',
  '      try { $player.PlaySync() } finally { $player.Dispose() }',
  '    } finally {',
  '      $ms.Dispose()',
  '      $reader.Dispose()',
  '      $stream.Dispose()',
  '    }',
  '  } finally {',
  '    $synth.Dispose()',
  '  }',
  '}',
  'if ($req.mode -eq "list") {',
  '  $all = @(Get-OneCoreVoices)',
  '  [Console]::Out.Write((ConvertTo-Json -InputObject @($all) -Compress -Depth 4))',
  '  exit 0',
  '}',
  'if ($req.mode -eq "speak") {',
  '  $text = [string]$req.text',
  '  if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }',
  '  try {',
  '    Speak-OneCore $text $req.voiceId $req.speakingRate $req.volume',
  '    $out = @{ ok = $true; provider = "onecore"; playbackCompleted = $true; fallbackUsed = $false }',
  '    [Console]::Out.Write((ConvertTo-Json $out -Compress))',
  '    exit 0',
  '  } catch {',
  '    $errMsg = "onecore: " + $_.Exception.Message',
  '    [Console]::Out.Write((ConvertTo-Json @{ ok = $false; playbackCompleted = $false; error = $errMsg } -Compress))',
  '    exit 1',
  '  }',
  '}',
  'throw ("Unsupported speech bridge mode: " + [string]$req.mode)'
].join('\n');

export function createDefaultSpeechBridgeRunner(): SpeechBridgeRunner {
  return (script: string, payloadJson: string, timeoutMs: number): SpeechBridgeHandle => {
    const encodedScript = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encodedScript
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: buildCleanChildEnv()
      }
    );

    let stdout = '';
    let stderr = '';
    let settled = false;
    let killed = false;

    const killChild = () => {
      if (killed) return;
      killed = true;
      try {
        if (!child.killed) {
          child.kill('SIGTERM');
        }
      } catch {
        // Best-effort cleanup of TaskDock's own speech helper process only
      }
    };

    const timer = setTimeout(() => {
      killChild();
    }, timeoutMs);

    const result = new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve) => {
      const finish = (exitCode: number) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ exitCode, stdout, stderr });
      };

      child.stdout?.on('data', (chunk: Buffer | string) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderr += chunk.toString('utf8');
      });
      child.once('error', (err) => {
        stderr += err.message;
        finish(1);
      });
      child.once('close', (code) => {
        finish(typeof code === 'number' ? code : killed ? -1 : 1);
      });

      try {
        child.stdin?.end(payloadJson, 'utf8');
      } catch (err) {
        stderr += err instanceof Error ? err.message : String(err);
        killChild();
        finish(1);
      }
    });

    return {
      result,
      cancel: killChild
    };
  };
}

function resolveProviderOrder(): VoiceProvider[] {
  // TaskDock uses only Microsoft David (en-US, Male — OneCore); never fall back to another provider.
  return [DAVID_ONECORE_PROVIDER];
}

function parseVoiceList(rawStdout: string): LocalVoiceInfo[] {
  const trimmed = rawStdout.trim();
  if (!trimmed) {
    return [];
  }
  const parsed: unknown = JSON.parse(trimmed);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const seenIds = new Set<string>();
  const voices: LocalVoiceInfo[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const provider: VoiceProvider | null =
      obj.provider === 'onecore' || obj.provider === 'sapi5' ? obj.provider : null;
    if (!id || !name || !provider || seenIds.has(id)) continue;
    // Strictly keep only Microsoft David (en-US, Male — OneCore) by exact provider + ID.
    if (!isAllowedTaskDockVoice({ id, provider })) continue;
    seenIds.add(id);
    voices.push({
      id,
      name,
      displayName:
        typeof obj.displayName === 'string' && obj.displayName.trim().length > 0
          ? obj.displayName.trim()
          : name,
      language: typeof obj.language === 'string' ? obj.language.trim() : '',
      gender: typeof obj.gender === 'string' ? obj.gender.trim() : '',
      provider,
      ...(obj.isDefault === true ? { isDefault: true } : {})
    });
  }

  return voices;
}

export interface LocalVoiceService {
  listVoices: () => Promise<LocalVoiceInfo[]>;
  speak: (text: string, options?: VoiceSynthesisOptions) => Promise<VoiceSpeakResult>;
  cancel: () => void;
  isSpeaking: () => boolean;
}

/**
 * Injectable, non-blocking local Windows speech service with cancellation and silent error isolation.
 * - Never throws/rejects into callers (workspace launching is never blocked or failed by speech issues).
 * - Cancels any prior in-flight speech worker before starting a new utterance.
 */
export function createLocalVoiceService(deps: LocalVoiceServiceDeps = {}): LocalVoiceService {
  const runBridge = deps.runBridge ?? createDefaultSpeechBridgeRunner();
  const listTimeoutMs = deps.listTimeoutMs ?? DEFAULT_LIST_TIMEOUT_MS;
  const speakTimeoutMs = deps.speakTimeoutMs ?? DEFAULT_SPEAK_TIMEOUT_MS;

  let activeHandle: SpeechBridgeHandle | null = null;
  let activeRunId = 0;

  const cancel = (): void => {
    activeRunId += 1;
    if (activeHandle) {
      const toCancel = activeHandle;
      activeHandle = null;
      try {
        toCancel.cancel();
      } catch {
        // Best-effort cancellation
      }
    }
  };

  const listVoices = async (): Promise<LocalVoiceInfo[]> => {
    try {
      const payload: SpeechBridgeRequest = { mode: 'list' };
      const handle = runBridge(LOCAL_SPEECH_BRIDGE_SCRIPT, JSON.stringify(payload), listTimeoutMs);
      const res = await handle.result;
      if (res.exitCode !== 0 && !res.stdout.trim()) {
        return [];
      }
      return parseVoiceList(res.stdout);
    } catch {
      return [];
    }
  };

  const speak = async (
    text: string,
    options: VoiceSynthesisOptions = {}
  ): Promise<VoiceSpeakResult> => {
    const cleanedText = text.trim();
    if (cleanedText.length === 0) {
      return { ok: true };
    }

    // Cancel any previously active utterance so TaskDock never overlaps speech
    cancel();
    const runId = activeRunId;

    const rate =
      typeof options.rate === 'number' && Number.isFinite(options.rate)
        ? Math.max(-10, Math.min(10, Math.round(options.rate)))
        : DEFAULT_VOICE_RATE;
    const volume =
      typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? Math.max(0, Math.min(100, Math.round(options.volume)))
        : DEFAULT_VOICE_VOLUME;

    const payload: SpeechBridgeRequest = {
      mode: 'speak',
      text: cleanedText,
      voiceId: DAVID_ONECORE_VOICE_ID,
      providerOrder: resolveProviderOrder(),
      rate,
      speakingRate: mapRateToOneCoreSpeakingRate(rate),
      volume
    };

    try {
      const handle = runBridge(LOCAL_SPEECH_BRIDGE_SCRIPT, JSON.stringify(payload), speakTimeoutMs);
      activeHandle = handle;
      const res = await handle.result;

      if (activeRunId !== runId) {
        return { ok: false, cancelled: true };
      }
      if (activeHandle === handle) {
        activeHandle = null;
      }

      if (res.stdout.trim().length > 0) {
        try {
          const parsed = JSON.parse(res.stdout.trim()) as {
            ok?: boolean;
            provider?: VoiceProvider;
            playbackCompleted?: boolean;
            fallbackUsed?: boolean;
            primaryError?: string;
            error?: string;
          };
          if (
            parsed.ok === true &&
            parsed.playbackCompleted === true &&
            (!parsed.provider || parsed.provider === DAVID_ONECORE_PROVIDER)
          ) {
            return {
              ok: true,
              playbackCompleted: true,
              provider: DAVID_ONECORE_PROVIDER,
              ...(parsed.fallbackUsed === true ? { fallbackUsed: true } : {}),
              ...(parsed.primaryError ? { primaryError: parsed.primaryError } : {})
            };
          }
          if (parsed.ok === true && parsed.provider && parsed.provider !== DAVID_ONECORE_PROVIDER) {
            return {
              ok: false,
              playbackCompleted: false,
              error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
            };
          }
          if (parsed.ok === true) {
            return {
              ok: false,
              playbackCompleted: false,
              error:
                'Speech synthesis finished, but audio playback to the Windows output device was not confirmed.'
            };
          }
          const rawError =
            parsed.error || res.stderr.trim() || `Speech failed (exit code ${res.exitCode}).`;
          return {
            ok: false,
            playbackCompleted: false,
            error: /not found|not available/i.test(rawError)
              ? DAVID_ONECORE_UNAVAILABLE_MESSAGE
              : rawError
          };
        } catch {
          // Fall through to unconfirmed-playback error result
        }
      }

      return {
        ok: false,
        playbackCompleted: false,
        error:
          res.exitCode === 0
            ? 'Speech process exited without confirming audio playback completed.'
            : res.stderr.trim() || `Speech bridge exited with code ${res.exitCode}.`
      };
    } catch (err) {
      if (activeRunId !== runId) {
        return { ok: false, cancelled: true };
      }
      activeHandle = null;
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  };

  return {
    listVoices,
    speak,
    cancel,
    isSpeaking: () => activeHandle !== null
  };
}
