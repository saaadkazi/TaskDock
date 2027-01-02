import type { UserVoiceSettings, WorkspaceVoiceSettings } from './types';

export const DEFAULT_VOICE_OPENING_LINE =
  'Hey, {name}. Your {workspaceName} workspace is opening. Getting your tools ready.';

export const DEFAULT_VOICE_READY_LINE =
  'Your {workspaceName} workspace is open. Your tools have launched—you can get to work.';

export const DEFAULT_VOICE_FAILURE_LINE =
  'Your {workspaceName} workspace opened with some issues. Check TaskDock for details.';

export const DEFAULT_VOICE_PAUSE_MS = 1_500;
export const DEFAULT_VOICE_RATE = 0;
export const DEFAULT_VOICE_VOLUME = 100;
export const MAX_VOICE_NAME_LENGTH = 120;
export const MAX_VOICE_LINE_LENGTH = 400;

export type VoiceProvider = 'onecore' | 'sapi5';

export const DAVID_ONECORE_PROVIDER: VoiceProvider = 'onecore';
export const DAVID_ONECORE_VOICE_ID =
  'onecore:HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\\Tokens\\MSTTS_V110_enUS_DavidM';
export const DAVID_ONECORE_DISPLAY_LABEL = 'Microsoft David (en-US, Male — OneCore)';
export const DAVID_ONECORE_UNAVAILABLE_MESSAGE =
  'Microsoft David (en-US, Male — OneCore) is not available on this PC. TaskDock will not fall back to another voice. Workspace launches will continue normally without speech.';

export interface LocalVoiceInfo {
  /** Provider-qualified ID, e.g. "onecore:<token-id>". */
  id: string;
  /** Raw voice name reported by Windows. */
  name: string;
  /** Human-readable display label. */
  displayName: string;
  /** BCP-47 locale tag, e.g. "en-US" or "en-IN". */
  language: string;
  /** Reported voice gender (e.g. "Male", "Female", "Neutral"). */
  gender: string;
  /** Local Windows synthesis provider. */
  provider: VoiceProvider;
  /** Whether Windows reports this voice as its default for that provider. */
  isDefault?: boolean;
}

/**
 * Identifies the single supported TaskDock voice strictly by provider + exact voice ID.
 * Never matches by display name alone.
 */
export function isAllowedTaskDockVoice(voice: Pick<LocalVoiceInfo, 'id' | 'provider'>): boolean {
  return voice.provider === DAVID_ONECORE_PROVIDER && voice.id === DAVID_ONECORE_VOICE_ID;
}

export function isDavidOneCoreVoiceId(voiceId?: string | null): boolean {
  return (voiceId ?? '').trim() === DAVID_ONECORE_VOICE_ID;
}

export interface VoiceSynthesisOptions {
  voiceId?: string;
  rate?: number;
  volume?: number;
}

export interface VoiceSpeakResult {
  ok: boolean;
  provider?: VoiceProvider;
  /** True only when the local speech bridge confirmed audio playback finished on the output device. */
  playbackCompleted?: boolean;
  /** True when automatic provider selection fell back from OneCore to SAPI 5. */
  fallbackUsed?: boolean;
  /** Error from the primary provider when a fallback succeeded. */
  primaryError?: string;
  cancelled?: boolean;
  error?: string;
}

export interface VoiceTokenValues {
  name?: string;
  workspaceName: string;
}

/**
 * Safely substitutes `{name}` and `{workspaceName}` tokens in a single pass.
 * - Prevents double substitution when a workspace name literally contains `{name}` (or vice versa).
 * - Cleans up awkward empty-name phrasing (e.g., `"Hey, ."` -> `"Hey."`) without hard-coding any user name.
 */
export function substituteVoiceTokens(template: string, values: VoiceTokenValues): string {
  const safeName = (values.name ?? '').trim();
  const safeWorkspaceName = values.workspaceName.trim();

  const replaced = template.replace(/\{(name|workspaceName)\}/g, (_match, token: string) => {
    if (token === 'name') {
      return safeName;
    }
    return safeWorkspaceName;
  });

  if (safeName.length === 0) {
    return replaced
      .replace(/\b(Hey|Hi|Hello),\s*\./gi, '$1.')
      .replace(/,\s*\./g, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  return replaced.replace(/\s{2,}/g, ' ').trim();
}

export interface ResolvedWorkspaceVoiceLines {
  openingLine: string;
  readyLine: string;
  failureLine: string;
}

/**
 * Resolves a launch-time snapshot of all three voice lines for a workspace.
 * Blank or omitted custom lines fall back to the exact approved default templates.
 */
export function resolveWorkspaceVoiceLines(
  workspaceName: string,
  userSettings?: UserVoiceSettings | null,
  workspaceVoice?: WorkspaceVoiceSettings | null
): ResolvedWorkspaceVoiceLines {
  const tokens: VoiceTokenValues = {
    name: userSettings?.preferredName ?? '',
    workspaceName
  };

  const openingTemplate = workspaceVoice?.openingLine?.trim() || DEFAULT_VOICE_OPENING_LINE;
  const readyTemplate = workspaceVoice?.readyLine?.trim() || DEFAULT_VOICE_READY_LINE;
  const failureTemplate = workspaceVoice?.failureLine?.trim() || DEFAULT_VOICE_FAILURE_LINE;

  return {
    openingLine: substituteVoiceTokens(openingTemplate, tokens),
    readyLine: substituteVoiceTokens(readyTemplate, tokens),
    failureLine: substituteVoiceTokens(failureTemplate, tokens)
  };
}

/**
 * Determines whether voice announcements are effectively enabled for a workspace.
 * Explicit per-workspace settings always win; when omitted, defaults off until enabled.
 */
export function isWorkspaceVoiceEnabled(
  workspaceVoice?: WorkspaceVoiceSettings | null
): boolean {
  return workspaceVoice?.enabled === true;
}

/**
 * Maps TaskDock's normalized speech rate (-10..10, default 0) to WinRT SpeakingRate (0.5..2.0).
 */
export function mapRateToOneCoreSpeakingRate(rate: number = DEFAULT_VOICE_RATE): number {
  const clamped = Math.max(-10, Math.min(10, Math.round(rate)));
  const scaled = Math.pow(1.07177346, clamped);
  return Math.max(0.5, Math.min(2.0, Number(scaled.toFixed(3))));
}
