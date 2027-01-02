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

const DEFAULT_WORKER_READY_TIMEOUT_MS = 12_000;
const DEFAULT_LIST_TIMEOUT_MS = 10_000;
const DEFAULT_SPEAK_TIMEOUT_MS = 30_000;

export interface SpeechWorkerRequest {
  id: number;
  mode: 'list' | 'speak' | 'shutdown';
  text?: string;
  voiceId?: string;
  speakingRate?: number;
  volume?: number;
}

export interface SpeechWorkerMessage {
  id?: number;
  type?: 'ready';
  ok?: boolean;
  provider?: VoiceProvider;
  playbackCompleted?: boolean;
  fallbackUsed?: boolean;
  primaryError?: string;
  voices?: unknown;
  voiceAvailable?: boolean;
  error?: string;
}

export interface SpeechWorkerHandle {
  sendLine: (line: string) => void;
  closeInput: () => void;
  kill: () => void;
  onLine: (listener: (line: string) => void) => void;
  onStderr: (listener: (chunk: string) => void) => void;
  onExit: (listener: (exitCode: number | null, err?: Error) => void) => void;
}

export type SpeechWorkerRunner = (script: string, payloadVoiceId: string) => SpeechWorkerHandle;

export interface LocalVoiceServiceDeps {
  runWorker?: SpeechWorkerRunner;
  readyTimeoutMs?: number;
  listTimeoutMs?: number;
  speakTimeoutMs?: number;
}

/**
 * Long-lived, hidden local PowerShell speech worker strictly for Windows OneCore synthesis.
 * - Initialized ONCE per TaskDock process (or after crash/cancel/timeout recovery).
 * - Preloads System.Runtime.WindowsRuntime, WinRT SpeechSynthesizer, generic AsTask helper,
 *   AllVoices list, and exact Microsoft David (en-US, Male — OneCore) voice token ONCE.
 * - Accepts bounded single-line UTF-8 JSON commands over private anonymous stdin/stdout pipes.
 * - Zero shell interpolation, zero network sockets, zero temp files, zero visible terminals.
 * - Exits cleanly when stdin closes (including if parent TaskDock terminates unexpectedly).
 * - Matches strictly by exact WinRT token ID (never display name, never SAPI 5 fallback).
 */
export function buildLocalSpeechWorkerScript(targetVoiceId: string = DAVID_ONECORE_VOICE_ID): string {
  const rawTargetId = targetVoiceId.startsWith('onecore:')
    ? targetVoiceId.slice(8)
    : targetVoiceId;
  // Pass exact static token ID via single-quoted PowerShell literal (escape any single quote)
  const psRawTargetId = `'${rawTargetId.replace(/'/g, "''")}'`;

  return [
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    `$script:targetRawId = ${psRawTargetId}`,
    '$script:synth = $null',
    '$script:asTask = $null',
    '$script:davidVoice = $null',
    '$script:voices = @()',
    '$script:initError = $null',
    'function Write-JsonLine($obj) {',
    '  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $obj -Compress -Depth 5))',
    '  [Console]::Out.Flush()',
    '}',
    'try {',
    '  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
    '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]',
    '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
    "    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
    '  })[0]',
    '  if ($null -eq $asTaskGeneric) { throw "Could not resolve WinRT IAsyncOperation<T> AsTask helper." }',
    '  $script:asTask = $asTaskGeneric.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
    '  $defaultVoice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::DefaultVoice',
    '  $allVoices = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices',
    '  $list = @()',
    '  foreach ($v in $allVoices) {',
    '    if ($v.Id -eq $script:targetRawId) {',
    '      $script:davidVoice = $v',
    '    }',
    '    $list += [pscustomobject]@{',
    '      id = "onecore:" + $v.Id',
    '      name = [string]$v.DisplayName',
    '      displayName = [string]$v.DisplayName',
    '      language = [string]$v.Language',
    '      gender = [string]$v.Gender',
    '      provider = "onecore"',
    '      isDefault = ($null -ne $defaultVoice -and $v.Id -eq $defaultVoice.Id)',
    '    }',
    '  }',
    '  $script:voices = @($list)',
    '  $script:synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
    '  if ($null -ne $script:davidVoice) {',
    '    $script:synth.Voice = $script:davidVoice',
    '  }',
    '} catch {',
    '  $script:initError = $_.Exception.Message',
    '}',
    'Write-JsonLine @{',
    '  id = 0',
    '  type = "ready"',
    '  ok = ($null -eq $script:initError)',
    '  voiceAvailable = ($null -ne $script:davidVoice)',
    '  voices = @($script:voices)',
    '  error = $script:initError',
    '}',
    'try {',
    '  while ($null -ne ($line = [Console]::In.ReadLine())) {',
    '    if ([string]::IsNullOrWhiteSpace($line)) { continue }',
    '    $reqId = 0',
    '    try {',
    '      $req = $line | ConvertFrom-Json',
    '      $reqId = [int]$req.id',
    '      $mode = [string]$req.mode',
    '      if ($mode -eq "shutdown") {',
    '        Write-JsonLine @{ id = $reqId; ok = $true }',
    '        break',
    '      }',
    '      if ($mode -eq "list") {',
    '        Write-JsonLine @{ id = $reqId; ok = ($null -eq $script:initError); voices = @($script:voices); error = $script:initError }',
    '        continue',
    '      }',
    '      if ($mode -eq "speak") {',
    '        $text = [string]$req.text',
    '        if ([string]::IsNullOrWhiteSpace($text)) {',
    '          Write-JsonLine @{ id = $reqId; ok = $true; provider = "onecore"; playbackCompleted = $false }',
    '          continue',
    '        }',
    '        if ($null -ne $script:initError) {',
    '          throw $script:initError',
    '        }',
    '        $reqVoiceId = [string]$req.voiceId',
    '        if (-not $reqVoiceId -or -not $reqVoiceId.StartsWith("onecore:")) {',
    '          throw "Requested OneCore voice ID is missing or invalid."',
    '        }',
    '        $reqRawId = $reqVoiceId.Substring(8)',
    '        if ($null -eq $script:davidVoice -or $reqRawId -ne $script:davidVoice.Id) {',
    '          throw "Requested OneCore voice was not found."',
    '        }',
    '        if ($null -ne $req.speakingRate) { $script:synth.Options.SpeakingRate = [double]$req.speakingRate }',
    '        if ($null -ne $req.volume) { $script:synth.Options.AudioVolume = [Math]::Max(0.0, [Math]::Min(1.0, ([double]$req.volume / 100.0))) }',
    '        $op = $script:synth.SynthesizeTextToStreamAsync($text)',
    '        $netTask = $script:asTask.Invoke($null, @($op))',
    '        $netTask.Wait(-1) | Out-Null',
    '        $stream = $netTask.Result',
    '        $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)',
    '        $ms = New-Object System.IO.MemoryStream',
    '        try {',
    '          $reader.CopyTo($ms)',
    '          if ($ms.Length -le 0) { throw "OneCore synthesis returned an empty audio stream." }',
    '          $ms.Position = 0',
    '          $player = New-Object System.Media.SoundPlayer($ms)',
    '          try { $player.PlaySync() } finally { $player.Dispose() }',
    '        } finally {',
    '          $ms.Dispose()',
    '          $reader.Dispose()',
    '          $stream.Dispose()',
    '        }',
    '        Write-JsonLine @{ id = $reqId; ok = $true; provider = "onecore"; playbackCompleted = $true; fallbackUsed = $false }',
    '        continue',
    '      }',
    '      Write-JsonLine @{ id = $reqId; ok = $false; playbackCompleted = $false; error = ("Unsupported speech worker mode: " + $mode) }',
    '    } catch {',
    '      $errMsg = "onecore: " + $_.Exception.Message',
    '      Write-JsonLine @{ id = $reqId; ok = $false; playbackCompleted = $false; error = $errMsg }',
    '    }',
    '  }',
    '} finally {',
    '  if ($null -ne $script:synth) {',
    '    try { $script:synth.Dispose() } catch { }',
    '  }',
    '}'
  ].join('\n');
}

export const LOCAL_SPEECH_BRIDGE_SCRIPT = buildLocalSpeechWorkerScript(DAVID_ONECORE_VOICE_ID);

export function createDefaultSpeechWorkerRunner(): SpeechWorkerRunner {
  return (script: string): SpeechWorkerHandle => {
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

    let lineBuffer = '';
    const lineListeners: Array<(line: string) => void> = [];
    const stderrListeners: Array<(chunk: string) => void> = [];
    const exitListeners: Array<(exitCode: number | null, err?: Error) => void> = [];
    let exited = false;
    let killed = false;

    const notifyExit = (exitCode: number | null, err?: Error) => {
      if (exited) return;
      exited = true;
      for (const listener of exitListeners) {
        try {
          listener(exitCode, err);
        } catch {
          // Best-effort exit notification
        }
      }
    };

    child.stdout?.on('data', (chunk: Buffer | string) => {
      lineBuffer += chunk.toString('utf8');
      let newlineIdx = lineBuffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = lineBuffer.slice(0, newlineIdx).replace(/\r$/, '').trim();
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        if (line.length > 0) {
          for (const listener of lineListeners) {
            listener(line);
          }
        }
        newlineIdx = lineBuffer.indexOf('\n');
      }
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString('utf8');
      for (const listener of stderrListeners) {
        listener(text);
      }
    });

    child.once('error', (err) => {
      notifyExit(null, err);
    });

    child.once('close', (code) => {
      const tail = lineBuffer.trim();
      lineBuffer = '';
      if (tail.length > 0) {
        for (const listener of lineListeners) {
          listener(tail);
        }
      }
      notifyExit(typeof code === 'number' ? code : killed ? -1 : null);
    });

    return {
      sendLine: (line: string) => {
        if (exited || child.stdin?.destroyed || !child.stdin?.writable) {
          throw new Error('Speech worker stdin pipe is closed.');
        }
        child.stdin.write(`${line}\n`, 'utf8');
      },
      closeInput: () => {
        try {
          if (child.stdin && !child.stdin.destroyed) {
            child.stdin.end();
          }
        } catch {
          // Best-effort pipe close
        }
      },
      kill: () => {
        if (killed) return;
        killed = true;
        try {
          if (child.stdin && !child.stdin.destroyed) {
            child.stdin.destroy();
          }
        } catch {
          // Best-effort pipe close
        }
        try {
          if (!child.killed) {
            child.kill('SIGTERM');
          }
        } catch {
          // Best-effort cleanup of TaskDock's own speech worker only
        }
      },
      onLine: (listener) => {
        lineListeners.push(listener);
      },
      onStderr: (listener) => {
        stderrListeners.push(listener);
      },
      onExit: (listener) => {
        exitListeners.push(listener);
      }
    };
  };
}

function parseVoiceList(rawVoices: unknown): LocalVoiceInfo[] {
  if (!rawVoices) {
    return [];
  }
  const items = Array.isArray(rawVoices) ? rawVoices : [rawVoices];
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
  warmup: () => Promise<void>;
  listVoices: () => Promise<LocalVoiceInfo[]>;
  speak: (text: string, options?: VoiceSynthesisOptions) => Promise<VoiceSpeakResult>;
  cancel: () => void;
  dispose: () => void;
  isSpeaking: () => boolean;
}

interface PendingWorkerRequest {
  id: number;
  mode: 'list' | 'speak';
  timer: ReturnType<typeof setTimeout>;
  resolve: (msg: SpeechWorkerMessage) => void;
  settled: boolean;
}

interface WorkerInstance {
  handle: SpeechWorkerHandle;
  readyPromise: Promise<void>;
  readySettled: boolean;
  exited: boolean;
  stderrBuffer: string;
  pendingById: Map<number, PendingWorkerRequest>;
  resolveReady: () => void;
  rejectReady: (err: Error) => void;
  readyTimer: ReturnType<typeof setTimeout>;
}

/**
 * Reusable single-worker local Windows OneCore speech service with:
 * - Zero per-utterance PowerShell startup after warm-up (init runs once per app process).
 * - Non-blocking stdin/stdout NDJSON IPC over private OS pipes (zero UI-thread blocking).
 * - Immediate cancellation of active speech (kills busy worker, preserves idle warm worker).
 * - Automatic safe recovery on worker crash, error, or timeout (zero orphan processes).
 * - Truthful completion: reports success ONLY after playback API confirms `playbackCompleted === true`.
 */
export function createLocalVoiceService(deps: LocalVoiceServiceDeps = {}): LocalVoiceService {
  const runWorker = deps.runWorker ?? createDefaultSpeechWorkerRunner();
  const readyTimeoutMs = deps.readyTimeoutMs ?? DEFAULT_WORKER_READY_TIMEOUT_MS;
  const listTimeoutMs = deps.listTimeoutMs ?? DEFAULT_LIST_TIMEOUT_MS;
  const speakTimeoutMs = deps.speakTimeoutMs ?? DEFAULT_SPEAK_TIMEOUT_MS;

  let disposed = false;
  let nextRequestId = 1;
  let activeSpeakRunId = 0;
  let activeSpeakPendingId: number | null = null;
  let worker: WorkerInstance | null = null;
  let lastKnownVoices: LocalVoiceInfo[] | null = null;

  const settlePending = (pending: PendingWorkerRequest, msg: SpeechWorkerMessage) => {
    if (pending.settled) return;
    pending.settled = true;
    clearTimeout(pending.timer);
    pending.resolve(msg);
  };

  const destroyWorker = (
    target: WorkerInstance,
    reason: string,
    options: { cancelled?: boolean; graceful?: boolean } = {}
  ) => {
    if (worker === target) {
      worker = null;
    }
    clearTimeout(target.readyTimer);
    if (!target.readySettled) {
      target.readySettled = true;
      target.rejectReady(new Error(reason));
    }

    for (const pending of Array.from(target.pendingById.values())) {
      target.pendingById.delete(pending.id);
      if (pending.id === activeSpeakPendingId) {
        activeSpeakPendingId = null;
      }
      settlePending(
        pending,
        options.cancelled
          ? { id: pending.id, ok: false, playbackCompleted: false, error: reason }
          : { id: pending.id, ok: false, playbackCompleted: false, error: reason }
      );
    }

    if (!target.exited) {
      target.exited = true;
      if (options.graceful) {
        try {
          target.handle.sendLine(JSON.stringify({ id: nextRequestId++, mode: 'shutdown' }));
        } catch {
          // Proceed to pipe close / kill
        }
        try {
          target.handle.closeInput();
        } catch {
          // Best-effort pipe close
        }
      }
      try {
        target.handle.kill();
      } catch {
        // Best-effort termination of TaskDock's own worker
      }
    }
  };

  const ensureWorker = (): WorkerInstance => {
    if (disposed) {
      throw new Error('Local voice service has been shut down.');
    }
    if (worker && !worker.exited) {
      return worker;
    }

    const handle = runWorker(LOCAL_SPEECH_BRIDGE_SCRIPT, DAVID_ONECORE_VOICE_ID);

    let resolveReady!: () => void;
    let rejectReady!: (err: Error) => void;
    const readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Prevent unhandled rejection when warmup/cancel rejects readyPromise without an awaiter
    readyPromise.catch(() => undefined);

    const readyTimer = setTimeout(() => {
      if (instance.readySettled) return;
      destroyWorker(instance, 'Local speech worker failed to initialize in time.');
    }, readyTimeoutMs);

    const instance: WorkerInstance = {
      handle,
      readyPromise,
      readySettled: false,
      exited: false,
      stderrBuffer: '',
      pendingById: new Map(),
      resolveReady,
      rejectReady,
      readyTimer
    };

    handle.onStderr((chunk) => {
      if (instance.stderrBuffer.length < 4096) {
        instance.stderrBuffer += chunk;
      }
    });

    handle.onLine((line) => {
      let msg: SpeechWorkerMessage;
      try {
        msg = JSON.parse(line) as SpeechWorkerMessage;
      } catch {
        return;
      }

      if (msg.type === 'ready' && !instance.readySettled) {
        instance.readySettled = true;
        clearTimeout(instance.readyTimer);
        if (msg.voices !== undefined) {
          lastKnownVoices = parseVoiceList(msg.voices);
        }
        instance.resolveReady();
        return;
      }

      const id = typeof msg.id === 'number' ? msg.id : -1;
      const pending = instance.pendingById.get(id);
      if (!pending) return;
      instance.pendingById.delete(id);
      if (id === activeSpeakPendingId) {
        activeSpeakPendingId = null;
      }
      settlePending(pending, msg);
    });

    handle.onExit((exitCode, err) => {
      if (instance.exited) return;
      instance.exited = true;
      if (worker === instance) {
        worker = null;
      }
      clearTimeout(instance.readyTimer);
      const stderrDetail = instance.stderrBuffer.trim();
      const reason =
        err?.message ||
        stderrDetail ||
        `Local speech worker exited unexpectedly (code ${String(exitCode)}).`;

      if (!instance.readySettled) {
        instance.readySettled = true;
        instance.rejectReady(new Error(reason));
      }

      for (const pending of Array.from(instance.pendingById.values())) {
        instance.pendingById.delete(pending.id);
        if (pending.id === activeSpeakPendingId) {
          activeSpeakPendingId = null;
        }
        settlePending(pending, {
          id: pending.id,
          ok: false,
          playbackCompleted: false,
          error: reason
        });
      }
    });

    worker = instance;
    return instance;
  };

  const sendWorkerRequest = async (
    instance: WorkerInstance,
    payload: Omit<SpeechWorkerRequest, 'id'>,
    timeoutMs: number
  ): Promise<SpeechWorkerMessage> => {
    await instance.readyPromise;
    if (instance.exited || disposed) {
      throw new Error('Local speech worker is not running.');
    }

    const id = nextRequestId++;
    return new Promise<SpeechWorkerMessage>((resolve) => {
      const timer = setTimeout(() => {
        if (pending.settled) return;
        instance.pendingById.delete(id);
        if (id === activeSpeakPendingId) {
          activeSpeakPendingId = null;
        }
        destroyWorker(
          instance,
          `Speech worker timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s.`
        );
        settlePending(pending, {
          id,
          ok: false,
          playbackCompleted: false,
          error: `Speech worker timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s.`
        });
      }, timeoutMs);

      const pending: PendingWorkerRequest = {
        id,
        mode: payload.mode === 'list' ? 'list' : 'speak',
        timer,
        resolve,
        settled: false
      };

      instance.pendingById.set(id, pending);
      if (payload.mode === 'speak') {
        activeSpeakPendingId = id;
      }

      try {
        instance.handle.sendLine(JSON.stringify({ id, ...payload }));
      } catch (err) {
        instance.pendingById.delete(id);
        if (id === activeSpeakPendingId) {
          activeSpeakPendingId = null;
        }
        const message = err instanceof Error ? err.message : String(err);
        destroyWorker(instance, message);
        settlePending(pending, {
          id,
          ok: false,
          playbackCompleted: false,
          error: message
        });
      }
    });
  };

  const cancel = (): void => {
    activeSpeakRunId += 1;
    const current = worker;
    const hasActiveSpeak =
      activeSpeakPendingId !== null ||
      (current !== null &&
        Array.from(current.pendingById.values()).some((item) => item.mode === 'speak'));

    // Keep idle warm worker alive; only terminate if actively synthesizing/playing speech
    if (current && hasActiveSpeak) {
      activeSpeakPendingId = null;
      destroyWorker(current, 'Speech playback cancelled.', { cancelled: true });
    }
  };

  const dispose = (): void => {
    disposed = true;
    activeSpeakRunId += 1;
    activeSpeakPendingId = null;
    if (worker) {
      destroyWorker(worker, 'Local voice service shut down.', {
        cancelled: true,
        graceful: true
      });
    }
  };

  const warmup = async (): Promise<void> => {
    if (disposed) return;
    try {
      const instance = ensureWorker();
      await instance.readyPromise;
    } catch {
      // Warmup errors never throw or block TaskDock startup
    }
  };

  const listVoices = async (): Promise<LocalVoiceInfo[]> => {
    if (disposed) return [];
    // If actively speaking on the worker, return cached verified discovery without interrupting audio
    if (activeSpeakPendingId !== null && lastKnownVoices !== null) {
      return lastKnownVoices;
    }

    try {
      const instance = ensureWorker();
      const msg = await sendWorkerRequest(instance, { mode: 'list' }, listTimeoutMs);
      if (msg.voices === undefined && !msg.ok) {
        return lastKnownVoices ?? [];
      }
      const parsed = parseVoiceList(msg.voices);
      lastKnownVoices = parsed;
      return parsed;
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
    if (disposed) {
      return { ok: false, cancelled: true };
    }

    // Cancel any active speech so rapid relaunches never queue or overlap stale utterances
    cancel();
    const runId = activeSpeakRunId;

    const rate =
      typeof options.rate === 'number' && Number.isFinite(options.rate)
        ? Math.max(-10, Math.min(10, Math.round(options.rate)))
        : DEFAULT_VOICE_RATE;
    const volume =
      typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? Math.max(0, Math.min(100, Math.round(options.volume)))
        : DEFAULT_VOICE_VOLUME;

    try {
      const instance = ensureWorker();
      const msg = await sendWorkerRequest(
        instance,
        {
          mode: 'speak',
          text: cleanedText,
          voiceId: DAVID_ONECORE_VOICE_ID,
          speakingRate: mapRateToOneCoreSpeakingRate(rate),
          volume
        },
        speakTimeoutMs
      );

      if (activeSpeakRunId !== runId || disposed) {
        return { ok: false, cancelled: true };
      }

      if (
        msg.ok === true &&
        msg.playbackCompleted === true &&
        (!msg.provider || msg.provider === DAVID_ONECORE_PROVIDER)
      ) {
        return {
          ok: true,
          playbackCompleted: true,
          provider: DAVID_ONECORE_PROVIDER,
          ...(msg.fallbackUsed === true ? { fallbackUsed: true } : {}),
          ...(msg.primaryError ? { primaryError: msg.primaryError } : {})
        };
      }

      if (msg.ok === true && msg.provider && msg.provider !== DAVID_ONECORE_PROVIDER) {
        return {
          ok: false,
          playbackCompleted: false,
          error: DAVID_ONECORE_UNAVAILABLE_MESSAGE
        };
      }

      if (msg.ok === true) {
        return {
          ok: false,
          playbackCompleted: false,
          error:
            'Speech synthesis finished, but audio playback to the Windows output device was not confirmed.'
        };
      }

      const rawError = msg.error || 'Local speech playback failed.';
      return {
        ok: false,
        playbackCompleted: false,
        error: /not found|not available/i.test(rawError)
          ? DAVID_ONECORE_UNAVAILABLE_MESSAGE
          : rawError
      };
    } catch (err) {
      if (activeSpeakRunId !== runId || disposed) {
        return { ok: false, cancelled: true };
      }
      return {
        ok: false,
        playbackCompleted: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  };

  return {
    warmup,
    listVoices,
    speak,
    cancel,
    dispose,
    isSpeaking: () => activeSpeakPendingId !== null
  };
}
