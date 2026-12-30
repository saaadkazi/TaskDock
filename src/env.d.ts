/// <reference types="vite/client" />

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
    };
  }
}
