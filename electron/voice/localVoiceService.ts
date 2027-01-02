import { spawn } from 'node:child_process';
import {
  DEFAULT_VOICE_RATE,
  DEFAULT_VOICE_VOLUME,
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
 * Static, hidden local PowerShell script strictly for Windows speech synthesis and voice discovery.
 * - ALL dynamic user inputs arrive as UTF-8 JSON on stdin (zero shell interpolation).
 * - Never opens a visible terminal, never executes workspace commands, never acts as a terminal fallback.
 * - Primary provider: Windows OneCore/WinRT (Windows.Media.SpeechSynthesis, in-memory WAV via SoundPlayer).
 * - Fallback provider: Windows SAPI 5 (System.Speech.Synthesis.SpeechSynthesizer).
 */
export const LOCAL_SPEECH_BRIDGE_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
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
  'function Get-Sapi5Voices {',
  '  $list = @()',
  '  try {',
  '    Add-Type -AssemblyName System.Speech | Out-Null',
  '    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '    $defName = $s.Voice.Name',
  '    foreach ($info in $s.GetInstalledVoices()) {',
  '      if (-not $info.Enabled) { continue }',
  '      $v = $info.VoiceInfo',
  '      $list += [pscustomobject]@{',
  '        id = "sapi5:" + $v.Name',
  '        name = [string]$v.Name',
  '        displayName = [string]$v.Name',
  '        language = [string]$v.Culture.Name',
  '        gender = [string]$v.Gender',
  '        provider = "sapi5"',
  '        isDefault = ($v.Name -eq $defName)',
  '      }',
  '    }',
  '    $s.Dispose()',
  '  } catch { }',
  '  return $list',
  '}',
  'function Speak-OneCore($text, $voiceId, $speakingRate, $volume) {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  '    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1"',
  '  })[0]',
  '  $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
  '  try {',
  '    if ($voiceId -and $voiceId.StartsWith("onecore:")) {',
  '      $rawId = $voiceId.Substring(8)',
  '      $match = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $rawId -or $_.DisplayName -eq $rawId } | Select-Object -First 1',
  '      if ($null -eq $match) { throw "Requested OneCore voice was not found." }',
  '      $synth.Voice = $match',
  '    }',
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
  'function Speak-Sapi5($text, $voiceId, $rate, $volume) {',
  '  Add-Type -AssemblyName System.Speech | Out-Null',
  '  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '  try {',
  '    if ($voiceId -and $voiceId.StartsWith("sapi5:")) {',
  '      $rawName = $voiceId.Substring(6)',
  '      $synth.SelectVoice([string]$rawName)',
  '    }',
  '    if ($null -ne $rate) { $synth.Rate = [Math]::Max(-10, [Math]::Min(10, [int]$rate)) }',
  '    if ($null -ne $volume) { $synth.Volume = [Math]::Max(0, [Math]::Min(100, [int]$volume)) }',
  '    $synth.Speak([string]$text)',
  '  } finally {',
  '    $synth.Dispose()',
  '  }',
  '}',
  'if ($req.mode -eq "list") {',
  '  $all = @()',
  '  $all += @(Get-OneCoreVoices)',
  '  $all += @(Get-Sapi5Voices)',
  '  [Console]::Out.Write((ConvertTo-Json -InputObject @($all) -Compress -Depth 4))',
  '  exit 0',
  '}',
  'if ($req.mode -eq "speak") {',
  '  $text = [string]$req.text',
  '  if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }',
  '  $order = @($req.providerOrder)',
  '  if ($order.Count -eq 0) { $order = @("onecore", "sapi5") }',
  '  $errors = @()',
  '  foreach ($provider in $order) {',
  '    try {',
  '      if ($provider -eq "onecore") {',
  '        Speak-OneCore $text $req.voiceId $req.speakingRate $req.volume',
  '        [Console]::Out.Write((ConvertTo-Json @{ ok = $true; provider = "onecore" } -Compress))',
  '        exit 0',
  '      } elseif ($provider -eq "sapi5") {',
  '        Speak-Sapi5 $text $req.voiceId $req.rate $req.volume',
  '        [Console]::Out.Write((ConvertTo-Json @{ ok = $true; provider = "sapi5" } -Compress))',
  '        exit 0',
  '      }',
  '    } catch {',
  '      $errors += ($provider + ": " + $_.Exception.Message)',
  '    }',
  '  }',
  '  [Console]::Out.Write((ConvertTo-Json @{ ok = $false; error = ($errors -join " | ") } -Compress))',
  '  exit 1',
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

function resolveProviderOrder(voiceId?: string): VoiceProvider[] {
  if (voiceId && voiceId.startsWith('sapi5:')) {
    return ['sapi5', 'onecore'];
  }
  return ['onecore', 'sapi5'];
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
      ...(options.voiceId?.trim() ? { voiceId: options.voiceId.trim() } : {}),
      providerOrder: resolveProviderOrder(options.voiceId?.trim()),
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
            error?: string;
          };
          if (parsed.ok === true) {
            return { ok: true, ...(parsed.provider ? { provider: parsed.provider } : {}) };
          }
          return {
            ok: false,
            error: parsed.error || res.stderr.trim() || `Speech failed (exit code ${res.exitCode}).`
          };
        } catch {
          // Fall through to generic exit code result
        }
      }

      if (res.exitCode === 0) {
        return { ok: true };
      }
      return {
        ok: false,
        error: res.stderr.trim() || `Speech bridge exited with code ${res.exitCode}.`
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
