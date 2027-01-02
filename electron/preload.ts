import { contextBridge, ipcRenderer } from 'electron';
import type { ACCOUNT_IPC_CHANNELS, AccountsApi } from '../shared/accountsApi';
import type { COMPANION_IPC_CHANNELS, CompanionApi } from '../shared/companionApi';
import type { VOICE_IPC_CHANNELS, VoiceApi } from '../shared/voiceApi';
import type { VoiceSynthesisOptions } from '../shared/voice';
import type {
  LAUNCH_IPC_CHANNELS,
  LaunchApi,
  ShortcutLaunchEvent,
  WorkspaceLaunchRequest
} from '../shared/launchApi';
import type { WORKSPACE_IPC_CHANNELS, WorkspacesApi } from '../shared/workspacesApi';
import type {
  AccountProfileInput,
  UserVoiceSettings,
  WordTemplateConfig,
  WorkspaceResourceInput,
  WorkspaceVoiceSettings
} from '../shared/types';

export interface TaskDockRuntimeInfo {
  appName: string;
  platform: NodeJS.Platform;
  versions: {
    electron: string;
    node: string;
  };
}

// Keep channel literals inline so sandboxed preload requires only "electron" at runtime,
// while TypeScript enforces exact agreement with shared IPC channel definitions at compile time.
const ACCOUNT_CHANNELS: typeof ACCOUNT_IPC_CHANNELS = {
  list: 'taskdock:accounts:list',
  add: 'taskdock:accounts:add',
  update: 'taskdock:accounts:update',
  delete: 'taskdock:accounts:delete',
  testProfile: 'taskdock:accounts:testProfile'
};

const WORKSPACE_CHANNELS: typeof WORKSPACE_IPC_CHANNELS = {
  list: 'taskdock:workspaces:list',
  create: 'taskdock:workspaces:create',
  rename: 'taskdock:workspaces:rename',
  delete: 'taskdock:workspaces:delete',
  addResource: 'taskdock:workspaces:addResource',
  updateResource: 'taskdock:workspaces:updateResource',
  removeResource: 'taskdock:workspaces:removeResource',
  setWordTemplate: 'taskdock:workspaces:setWordTemplate',
  getDesktopShortcutStatus: 'taskdock:workspaces:getDesktopShortcutStatus',
  createDesktopShortcut: 'taskdock:workspaces:createDesktopShortcut',
  updateDesktopShortcut: 'taskdock:workspaces:updateDesktopShortcut',
  removeDesktopShortcut: 'taskdock:workspaces:removeDesktopShortcut',
  pickFolder: 'taskdock:dialog:pickFolder',
  pickFile: 'taskdock:dialog:pickFile',
  pickDesktopApp: 'taskdock:dialog:pickDesktopApp',
  pickDocxFile: 'taskdock:dialog:pickDocxFile'
};

const LAUNCH_CHANNELS: typeof LAUNCH_IPC_CHANNELS = {
  launchWorkspace: 'taskdock:launch:workspace',
  consumePendingShortcutLaunch: 'taskdock:launch:consumePendingShortcut',
  shortcutLaunchEvent: 'taskdock:launch:shortcutEvent'
};

const COMPANION_CHANNELS: typeof COMPANION_IPC_CHANNELS = {
  getStatus: 'taskdock:companion:getStatus',
  install: 'taskdock:companion:install',
  uninstall: 'taskdock:companion:uninstall'
};

const VOICE_CHANNELS: typeof VOICE_IPC_CHANNELS = {
  getSettings: 'taskdock:voice:getSettings',
  saveSettings: 'taskdock:voice:saveSettings',
  listVoices: 'taskdock:voice:listVoices',
  preview: 'taskdock:voice:preview',
  cancel: 'taskdock:voice:cancel',
  setWorkspaceVoice: 'taskdock:voice:setWorkspaceVoice'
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
  list: () => ipcRenderer.invoke(ACCOUNT_CHANNELS.list),
  add: (input: AccountProfileInput) => ipcRenderer.invoke(ACCOUNT_CHANNELS.add, input),
  update: (accountId: string, input: AccountProfileInput) =>
    ipcRenderer.invoke(ACCOUNT_CHANNELS.update, accountId, input),
  delete: (accountId: string) => ipcRenderer.invoke(ACCOUNT_CHANNELS.delete, accountId),
  testProfile: (chromeProfileDirectory: string) =>
    ipcRenderer.invoke(ACCOUNT_CHANNELS.testProfile, chromeProfileDirectory)
};

const workspacesApi: WorkspacesApi = {
  list: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.list),
  create: (name: string) => ipcRenderer.invoke(WORKSPACE_CHANNELS.create, name),
  rename: (workspaceId: string, name: string) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.rename, workspaceId, name),
  delete: (workspaceId: string) => ipcRenderer.invoke(WORKSPACE_CHANNELS.delete, workspaceId),
  addResource: (workspaceId: string, input: WorkspaceResourceInput) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.addResource, workspaceId, input),
  updateResource: (workspaceId: string, resourceId: string, input: WorkspaceResourceInput) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.updateResource, workspaceId, resourceId, input),
  removeResource: (workspaceId: string, resourceId: string) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.removeResource, workspaceId, resourceId),
  setWordTemplate: (workspaceId: string, template: WordTemplateConfig | null) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.setWordTemplate, workspaceId, template),
  getDesktopShortcutStatus: (workspaceId: string) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.getDesktopShortcutStatus, workspaceId),
  createDesktopShortcut: (workspaceId: string) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.createDesktopShortcut, workspaceId),
  updateDesktopShortcut: (workspaceId: string) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.updateDesktopShortcut, workspaceId),
  removeDesktopShortcut: (shortcutPath: string, workspaceId: string | null) =>
    ipcRenderer.invoke(WORKSPACE_CHANNELS.removeDesktopShortcut, shortcutPath, workspaceId),
  pickFolder: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.pickFolder),
  pickFile: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.pickFile),
  pickDesktopApp: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.pickDesktopApp),
  pickDocxFile: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.pickDocxFile)
};

const launchApi: LaunchApi = {
  launchWorkspace: (request: WorkspaceLaunchRequest) =>
    ipcRenderer.invoke(LAUNCH_CHANNELS.launchWorkspace, request),
  consumePendingShortcutLaunch: () =>
    ipcRenderer.invoke(LAUNCH_CHANNELS.consumePendingShortcutLaunch),
  onShortcutLaunchEvent: (listener: (event: ShortcutLaunchEvent) => void) => {
    const wrapped = (_ipcEvent: Electron.IpcRendererEvent, payload: ShortcutLaunchEvent) => {
      listener(payload);
    };
    ipcRenderer.on(LAUNCH_CHANNELS.shortcutLaunchEvent, wrapped);
    return () => {
      ipcRenderer.removeListener(LAUNCH_CHANNELS.shortcutLaunchEvent, wrapped);
    };
  }
};

const companionApi: CompanionApi = {
  getStatus: () => ipcRenderer.invoke(COMPANION_CHANNELS.getStatus),
  install: () => ipcRenderer.invoke(COMPANION_CHANNELS.install),
  uninstall: () => ipcRenderer.invoke(COMPANION_CHANNELS.uninstall)
};

const voiceApi: VoiceApi = {
  getSettings: () => ipcRenderer.invoke(VOICE_CHANNELS.getSettings),
  saveSettings: (settings: UserVoiceSettings | null) =>
    ipcRenderer.invoke(VOICE_CHANNELS.saveSettings, settings),
  listVoices: () => ipcRenderer.invoke(VOICE_CHANNELS.listVoices),
  preview: (text: string, options?: VoiceSynthesisOptions) =>
    ipcRenderer.invoke(VOICE_CHANNELS.preview, text, options),
  cancel: () => ipcRenderer.invoke(VOICE_CHANNELS.cancel),
  setWorkspaceVoice: (workspaceId: string, voice: WorkspaceVoiceSettings | null) =>
    ipcRenderer.invoke(VOICE_CHANNELS.setWorkspaceVoice, workspaceId, voice)
};

contextBridge.exposeInMainWorld('taskDock', {
  getRuntimeInfo: (): TaskDockRuntimeInfo => runtimeInfo,
  accounts: accountsApi,
  workspaces: workspacesApi,
  launch: launchApi,
  companion: companionApi,
  voice: voiceApi
});
