/// <reference types="vite/client" />

import type { AccountsApi } from '../shared/accountsApi';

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
    };
  }
}
