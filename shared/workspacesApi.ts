import type {
  ValidationResult,
  Workspace,
  WorkspaceResource,
  WorkspaceResourceInput
} from './types';

export const WORKSPACE_IPC_CHANNELS = {
  list: 'taskdock:workspaces:list',
  create: 'taskdock:workspaces:create',
  rename: 'taskdock:workspaces:rename',
  delete: 'taskdock:workspaces:delete',
  addResource: 'taskdock:workspaces:addResource',
  updateResource: 'taskdock:workspaces:updateResource',
  removeResource: 'taskdock:workspaces:removeResource',
  pickFolder: 'taskdock:dialog:pickFolder',
  pickFile: 'taskdock:dialog:pickFile',
  pickDesktopApp: 'taskdock:dialog:pickDesktopApp'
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
  pickFolder: () => Promise<string | null>;
  pickFile: () => Promise<string | null>;
  pickDesktopApp: () => Promise<string | null>;
}
