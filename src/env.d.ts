/// <reference types="vite/client" />

import type { AccountsApi } from '../shared/accountsApi';
import type { CompanionApi } from '../shared/companionApi';
import type { LaunchApi } from '../shared/launchApi';
import type { VoiceApi } from '../shared/voiceApi';
import type { WorkspacesApi } from '../shared/workspacesApi';

export interface TaskDockRuntimeInfo {
  appName: string;
  platform: string;
  versions: {
    electron: string;
    node: string;
  };
}

declare global {
  interface Window {
    taskDock?: {
      getRuntimeInfo: () => TaskDockRuntimeInfo;
      accounts: AccountsApi;
      workspaces: WorkspacesApi;
      launch: LaunchApi;
      companion: CompanionApi;
      voice: VoiceApi;
    };
  }
}
