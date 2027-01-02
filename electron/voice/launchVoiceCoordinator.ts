import type { UserVoiceSettings, Workspace } from '../../shared/types';
import {
  DEFAULT_VOICE_PAUSE_MS,
  isWorkspaceVoiceEnabled,
  resolveWorkspaceVoiceLines,
  type VoiceSynthesisOptions
} from '../../shared/voice';
import { createLocalVoiceService, type LocalVoiceService } from './localVoiceService';

export interface LaunchVoiceSession {
  /** Signals that all non-terminal launch dispatch actions have completed. Safe to call once. */
  notifyNonTerminalComplete: (nonTerminalFailedCount: number) => void;
  /** Cancels this session's pending timer or active utterance if it is still the active session. */
  cancel: () => void;
}

export interface LaunchVoiceCoordinator {
  beginWorkspaceLaunch: (
    workspace: Pick<Workspace, 'id' | 'name' | 'voice'>,
    userVoiceSettings?: UserVoiceSettings | null
  ) => LaunchVoiceSession;
  cancelActive: () => void;
}

export interface LaunchVoiceCoordinatorDeps {
  voiceService?: Pick<LocalVoiceService, 'speak' | 'cancel'>;
  pauseMs?: number;
  scheduleTimer?: (fn: () => void, ms: number) => { cancel: () => void };
}

function defaultScheduleTimer(fn: () => void, ms: number): { cancel: () => void } {
  const timer = setTimeout(fn, ms);
  return {
    cancel: () => clearTimeout(timer)
  };
}

const NOOP_SESSION: LaunchVoiceSession = {
  notifyNonTerminalComplete: () => undefined,
  cancel: () => undefined
};

/**
 * Coordinates local non-blocking Voice Announcements for workspace launches (Subphase B):
 * - Speaks the opening line immediately without blocking resource launches.
 * - After non-terminal dispatch finishes, waits for the opening line to finish, pauses
 *   1,500 ms (default), then speaks the ready line (or failure line on non-terminal failures).
 * - Decoupled from Antigravity terminal acknowledgement, output, completion, or exit code.
 * - Snapshots name, workspace name, and resolved lines at launch start.
 * - Cancels stale utterances and pause timers on rapid relaunch.
 * - Isolates all speech errors so workspace launching is never blocked or failed.
 */
export function createLaunchVoiceCoordinator(
  deps: LaunchVoiceCoordinatorDeps = {}
): LaunchVoiceCoordinator {
  const voiceService = deps.voiceService ?? createLocalVoiceService();
  const pauseMs = deps.pauseMs ?? DEFAULT_VOICE_PAUSE_MS;
  const scheduleTimer = deps.scheduleTimer ?? defaultScheduleTimer;

  let activeToken = 0;
  let activeTimer: { cancel: () => void } | null = null;

  const cancelActive = (): void => {
    activeToken += 1;
    if (activeTimer) {
      const toCancel = activeTimer;
      activeTimer = null;
      try {
        toCancel.cancel();
      } catch {
        // Best-effort timer cleanup
      }
    }
    try {
      voiceService.cancel();
    } catch {
      // Best-effort speech cancellation
    }
  };

  const safeSpeak = async (text: string, options: VoiceSynthesisOptions): Promise<void> => {
    try {
      await voiceService.speak(text, options);
    } catch {
      // Speech errors must never fail or block workspace launches
    }
  };

  const waitPause = (token: number, ms: number): Promise<boolean> => {
    if (activeToken !== token) {
      return Promise.resolve(false);
    }
    if (ms <= 0) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const timerHandle = scheduleTimer(() => {
        if (settled) return;
        settled = true;
        if (activeTimer === wrapped) {
          activeTimer = null;
        }
        resolve(activeToken === token);
      }, ms);

      const wrapped = {
        cancel: () => {
          timerHandle.cancel();
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }
      };
      activeTimer = wrapped;
    });
  };

  const beginWorkspaceLaunch = (
    workspace: Pick<Workspace, 'id' | 'name' | 'voice'>,
    userVoiceSettings?: UserVoiceSettings | null
  ): LaunchVoiceSession => {
    // Cancel any stale pause timer / active speech from a previous launch
    cancelActive();

    if (!isWorkspaceVoiceEnabled(workspace.voice)) {
      return NOOP_SESSION;
    }

    const token = activeToken;
    // Snapshot preferred name, workspace name, and resolved lines at launch start
    const snapshotLines = resolveWorkspaceVoiceLines(
      workspace.name,
      userVoiceSettings,
      workspace.voice
    );
    const snapshotOptions: VoiceSynthesisOptions = {
      ...(userVoiceSettings?.voiceId ? { voiceId: userVoiceSettings.voiceId } : {}),
      ...(userVoiceSettings?.rate !== undefined ? { rate: userVoiceSettings.rate } : {}),
      ...(userVoiceSettings?.volume !== undefined ? { volume: userVoiceSettings.volume } : {})
    };

    // Start opening utterance immediately and non-blockingly
    const openingPromise = safeSpeak(snapshotLines.openingLine, snapshotOptions);

    let followUpStarted = false;

    return {
      notifyNonTerminalComplete: (nonTerminalFailedCount: number) => {
        if (followUpStarted || activeToken !== token) {
          return;
        }
        followUpStarted = true;
        const lineToSpeak =
          nonTerminalFailedCount > 0 ? snapshotLines.failureLine : snapshotLines.readyLine;

        // Run detached so launchWorkspace returns as soon as needed and never blocks on speech
        void (async () => {
          await openingPromise;
          if (activeToken !== token) {
            return;
          }
          const pauseCompleted = await waitPause(token, pauseMs);
          if (!pauseCompleted || activeToken !== token) {
            return;
          }
          await safeSpeak(lineToSpeak, snapshotOptions);
        })();
      },
      cancel: () => {
        if (activeToken === token) {
          cancelActive();
        }
      }
    };
  };

  return {
    beginWorkspaceLaunch,
    cancelActive
  };
}
