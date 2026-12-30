import { contextBridge } from 'electron';

export interface TaskDockRuntimeInfo {
  appName: string;
  platform: NodeJS.Platform;
  versions: {
    electron: string;
    node: string;
  };
}

const runtimeInfo: TaskDockRuntimeInfo = {
  appName: 'TaskDock',
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node
  }
};

contextBridge.exposeInMainWorld('taskDock', {
  getRuntimeInfo: (): TaskDockRuntimeInfo => runtimeInfo
});
