import { contextBridge, ipcRenderer } from 'electron';
import type { ACCOUNT_IPC_CHANNELS, AccountsApi } from '../shared/accountsApi';
import type { AccountProfileInput } from '../shared/types';

export interface TaskDockRuntimeInfo {
  appName: string;
  platform: NodeJS.Platform;
  versions: {
    electron: string;
    node: string;
  };
}

// Keep channel literals inline so sandboxed preload requires only "electron" at runtime,
// while TypeScript enforces exact agreement with shared/accountsApi.ts at compile time.
const CHANNELS: typeof ACCOUNT_IPC_CHANNELS = {
  list: 'taskdock:accounts:list',
  add: 'taskdock:accounts:add',
  update: 'taskdock:accounts:update',
  delete: 'taskdock:accounts:delete'
};

const runtimeInfo: TaskDockRuntimeInfo = {
  appName: 'TaskDock',
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node
  }
};

const accountsApi: AccountsApi = {
  list: () => ipcRenderer.invoke(CHANNELS.list),
  add: (input: AccountProfileInput) => ipcRenderer.invoke(CHANNELS.add, input),
  update: (accountId: string, input: AccountProfileInput) =>
    ipcRenderer.invoke(CHANNELS.update, accountId, input),
  delete: (accountId: string) => ipcRenderer.invoke(CHANNELS.delete, accountId)
};

contextBridge.exposeInMainWorld('taskDock', {
  getRuntimeInfo: (): TaskDockRuntimeInfo => runtimeInfo,
  accounts: accountsApi
});
