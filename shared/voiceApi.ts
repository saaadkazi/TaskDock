import type {
  UserVoiceSettings,
  ValidationResult,
  WorkspaceVoiceSettings
} from './types';
import type { LocalVoiceInfo, VoiceSpeakResult, VoiceSynthesisOptions } from './voice';

export const VOICE_IPC_CHANNELS = {
  getSettings: 'taskdock:voice:getSettings',
  saveSettings: 'taskdock:voice:saveSettings',
  listVoices: 'taskdock:voice:listVoices',
  preview: 'taskdock:voice:preview',
  cancel: 'taskdock:voice:cancel',
  setWorkspaceVoice: 'taskdock:voice:setWorkspaceVoice'
} as const;

export interface VoiceApi {
  getSettings: () => Promise<ValidationResult<UserVoiceSettings | undefined>>;
  saveSettings: (
    settings: UserVoiceSettings | null
  ) => Promise<ValidationResult<UserVoiceSettings | undefined>>;
  listVoices: () => Promise<ValidationResult<LocalVoiceInfo[]>>;
  preview: (
    text: string,
    options?: VoiceSynthesisOptions
  ) => Promise<ValidationResult<VoiceSpeakResult>>;
  cancel: () => Promise<void>;
  setWorkspaceVoice: (
    workspaceId: string,
    voice: WorkspaceVoiceSettings | null
  ) => Promise<ValidationResult<WorkspaceVoiceSettings | undefined>>;
}
