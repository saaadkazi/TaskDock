import { ipcMain } from 'electron';
import type {
  UserVoiceSettings,
  ValidationResult,
  WorkspaceVoiceSettings
} from '../../shared/types';
import {
  DAVID_ONECORE_VOICE_ID,
  isAllowedTaskDockVoice,
  type LocalVoiceInfo,
  type VoiceSpeakResult,
  type VoiceSynthesisOptions
} from '../../shared/voice';
import { VOICE_IPC_CHANNELS, type VoiceApi } from '../../shared/voiceApi';
import type { ConfigStore } from '../storage/configStore';
import { createLocalVoiceService, type LocalVoiceService } from '../voice/localVoiceService';

function formatError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'An unexpected local voice error occurred.';
}

export function createVoiceHandlers(
  store: ConfigStore,
  voiceService: LocalVoiceService = createLocalVoiceService()
): VoiceApi {
  return {
    getSettings: async (): Promise<ValidationResult<UserVoiceSettings | undefined>> => {
      try {
        return { ok: true, value: store.load().voiceSettings };
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    saveSettings: async (
      settings: UserVoiceSettings | null
    ): Promise<ValidationResult<UserVoiceSettings | undefined>> => {
      try {
        return store.setVoiceSettings(settings);
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    listVoices: async (): Promise<ValidationResult<LocalVoiceInfo[]>> => {
      try {
        const discovered = await voiceService.listVoices();
        const voices = discovered.filter(isAllowedTaskDockVoice);

        // Migrate any existing saved voice selection to Microsoft David (OneCore) ONLY
        // when David OneCore is verified available. Never overwrite when unavailable.
        if (voices.length > 0) {
          const currentSettings = store.load().voiceSettings;
          if (currentSettings && currentSettings.voiceId !== DAVID_ONECORE_VOICE_ID) {
            store.setVoiceSettings({
              ...currentSettings,
              voiceId: DAVID_ONECORE_VOICE_ID
            });
          }
        }

        return { ok: true, value: voices };
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    preview: async (
      text: string,
      options?: VoiceSynthesisOptions
    ): Promise<ValidationResult<VoiceSpeakResult>> => {
      try {
        const result = await voiceService.speak(text, options);
        if (!result.ok && !result.cancelled) {
          return { ok: false, error: result.error || 'Unable to preview voice.' };
        }
        return { ok: true, value: result };
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    cancel: async (): Promise<void> => {
      try {
        voiceService.cancel();
      } catch {
        // Best-effort cancellation
      }
    },

    setWorkspaceVoice: async (
      workspaceId: string,
      voice: WorkspaceVoiceSettings | null
    ): Promise<ValidationResult<WorkspaceVoiceSettings | undefined>> => {
      try {
        return store.setWorkspaceVoice(workspaceId, voice);
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    }
  };
}

export function registerVoiceIpcHandlers(
  store: ConfigStore,
  voiceService: LocalVoiceService = createLocalVoiceService()
): void {
  const handlers = createVoiceHandlers(store, voiceService);

  ipcMain.handle(VOICE_IPC_CHANNELS.getSettings, () => handlers.getSettings());
  ipcMain.handle(
    VOICE_IPC_CHANNELS.saveSettings,
    (_event, settings: UserVoiceSettings | null) => handlers.saveSettings(settings)
  );
  ipcMain.handle(VOICE_IPC_CHANNELS.listVoices, () => handlers.listVoices());
  ipcMain.handle(
    VOICE_IPC_CHANNELS.preview,
    (_event, text: string, options?: VoiceSynthesisOptions) => handlers.preview(text, options)
  );
  ipcMain.handle(VOICE_IPC_CHANNELS.cancel, () => handlers.cancel());
  ipcMain.handle(
    VOICE_IPC_CHANNELS.setWorkspaceVoice,
    (_event, workspaceId: string, voice: WorkspaceVoiceSettings | null) =>
      handlers.setWorkspaceVoice(workspaceId, voice)
  );
}
