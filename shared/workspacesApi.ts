import type {
  ValidationResult,
  WordTemplateConfig,
  Workspace,
  WorkspaceResource,
  WorkspaceResourceInput
} from './types';

export interface DesktopShortcutInfo {
  fileName: string;
  shortcutPath: string;
}

export interface DesktopShortcutStatus {
  hasTrackedShortcut: boolean;
  existsOnDisk: boolean;
  shortcutPath: string | null;
  currentFileName: string | null;
  expectedFileName: string;
  needsRenameUpdate: boolean;
}

export const WORKSPACE_IPC_CHANNELS = {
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
} as const;

export interface WorkspacesApi {
  list: () => Promise<ValidationResult<Workspace[]>>;
  create: (name: string) => Promise<ValidationResult<Workspace>>;
  rename: (workspaceId: string, name: string) => Promise<ValidationResult<Workspace>>;
  delete: (workspaceId: string) => Promise<ValidationResult<void>>;
  addResource: (
    workspaceId: string,
    input: WorkspaceResourceInput
  ) => Promise<ValidationResult<WorkspaceResource>>;
  updateResource: (
    workspaceId: string,
    resourceId: string,
    input: WorkspaceResourceInput
  ) => Promise<ValidationResult<WorkspaceResource>>;
  removeResource: (workspaceId: string, resourceId: string) => Promise<ValidationResult<void>>;
  setWordTemplate: (
    workspaceId: string,
    template: WordTemplateConfig | null
  ) => Promise<ValidationResult<WordTemplateConfig | null>>;
  getDesktopShortcutStatus?: (
    workspaceId: string
  ) => Promise<ValidationResult<DesktopShortcutStatus>>;
  createDesktopShortcut?: (workspaceId: string) => Promise<ValidationResult<DesktopShortcutInfo>>;
  updateDesktopShortcut?: (workspaceId: string) => Promise<ValidationResult<DesktopShortcutInfo>>;
  removeDesktopShortcut?: (
    shortcutPath: string,
    workspaceId: string | null
  ) => Promise<ValidationResult<void>>;
  pickFolder: () => Promise<string | null>;
  pickFile: () => Promise<string | null>;
  pickDesktopApp: () => Promise<string | null>;
  pickDocxFile: () => Promise<string | null>;
}
