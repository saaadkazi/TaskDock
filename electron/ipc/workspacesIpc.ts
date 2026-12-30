import { dialog, ipcMain, type BrowserWindow } from 'electron';
import {
  WORKSPACE_IPC_CHANNELS,
  type WorkspacesApi
} from '../../shared/workspacesApi';
import type {
  ValidationResult,
  WordTemplateConfig,
  Workspace,
  WorkspaceResource,
  WorkspaceResourceInput
} from '../../shared/types';
import { ConfigPersistenceError, type ConfigStore } from '../storage/configStore';

export interface WorkspaceDialogPickers {
  pickFolder: () => Promise<string | null>;
  pickFile: () => Promise<string | null>;
  pickDesktopApp: () => Promise<string | null>;
  pickDocxFile?: () => Promise<string | null>;
}

function formatPersistenceError(err: unknown): string {
  if (err instanceof ConfigPersistenceError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected local storage error occurred.';
}

function createElectronDialogPickers(getWindow: () => BrowserWindow | null): WorkspaceDialogPickers {
  return {
    pickFolder: async (): Promise<string | null> => {
      const parent = getWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Select Folder',
        properties: ['openDirectory']
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    },

    pickFile: async (): Promise<string | null> => {
      const parent = getWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Select Local File',
        properties: ['openFile']
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    },

    pickDesktopApp: async (): Promise<string | null> => {
      const parent = getWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Select Existing Desktop App (.exe or .lnk)',
        properties: ['openFile'],
        filters: [
          {
            name: 'Windows Applications & Shortcuts (*.exe, *.lnk)',
            extensions: ['exe', 'lnk']
          }
        ]
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    },

    pickDocxFile: async (): Promise<string | null> => {
      const parent = getWindow();
      const options: Electron.OpenDialogOptions = {
        title: 'Select Master Word Template (.docx)',
        properties: ['openFile'],
        filters: [
          {
            name: 'Word Document (*.docx)',
            extensions: ['docx']
          }
        ]
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    }
  };
}

export function createWorkspaceHandlers(
  store: ConfigStore,
  dialogs: WorkspaceDialogPickers
): WorkspacesApi {
  return {
    list: async (): Promise<ValidationResult<Workspace[]>> => {
      try {
        return { ok: true, value: store.listWorkspaces() };
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    create: async (name: string): Promise<ValidationResult<Workspace>> => {
      try {
        return store.createWorkspace(name);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    rename: async (workspaceId: string, name: string): Promise<ValidationResult<Workspace>> => {
      try {
        return store.renameWorkspace(workspaceId, name);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    delete: async (workspaceId: string): Promise<ValidationResult<void>> => {
      try {
        return store.deleteWorkspace(workspaceId);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    addResource: async (
      workspaceId: string,
      input: WorkspaceResourceInput
    ): Promise<ValidationResult<WorkspaceResource>> => {
      try {
        return store.addResource(workspaceId, input);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    updateResource: async (
      workspaceId: string,
      resourceId: string,
      input: WorkspaceResourceInput
    ): Promise<ValidationResult<WorkspaceResource>> => {
      try {
        return store.updateResource(workspaceId, resourceId, input);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    removeResource: async (
      workspaceId: string,
      resourceId: string
    ): Promise<ValidationResult<void>> => {
      try {
        return store.removeResource(workspaceId, resourceId);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    setWordTemplate: async (
      workspaceId: string,
      template: WordTemplateConfig | null
    ): Promise<ValidationResult<WordTemplateConfig | null>> => {
      try {
        return store.setWordTemplate(workspaceId, template);
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    pickFolder: () => dialogs.pickFolder(),
    pickFile: () => dialogs.pickFile(),
    pickDesktopApp: () => dialogs.pickDesktopApp(),
    pickDocxFile: () => (dialogs.pickDocxFile ? dialogs.pickDocxFile() : Promise.resolve(null))
  };
}

export function registerWorkspaceIpcHandlers(
  store: ConfigStore,
  getWindow: () => BrowserWindow | null
): void {
  const handlers = createWorkspaceHandlers(store, createElectronDialogPickers(getWindow));

  ipcMain.handle(WORKSPACE_IPC_CHANNELS.list, () => handlers.list());
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.create, (_event, name: string) => handlers.create(name));
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.rename, (_event, workspaceId: string, name: string) =>
    handlers.rename(workspaceId, name)
  );
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.delete, (_event, workspaceId: string) =>
    handlers.delete(workspaceId)
  );
  ipcMain.handle(
    WORKSPACE_IPC_CHANNELS.addResource,
    (_event, workspaceId: string, input: WorkspaceResourceInput) =>
      handlers.addResource(workspaceId, input)
  );
  ipcMain.handle(
    WORKSPACE_IPC_CHANNELS.updateResource,
    (_event, workspaceId: string, resourceId: string, input: WorkspaceResourceInput) =>
      handlers.updateResource(workspaceId, resourceId, input)
  );
  ipcMain.handle(
    WORKSPACE_IPC_CHANNELS.removeResource,
    (_event, workspaceId: string, resourceId: string) =>
      handlers.removeResource(workspaceId, resourceId)
  );
  ipcMain.handle(
    WORKSPACE_IPC_CHANNELS.setWordTemplate,
    (_event, workspaceId: string, template: WordTemplateConfig | null) =>
      handlers.setWordTemplate(workspaceId, template)
  );
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.pickFolder, () => handlers.pickFolder());
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.pickFile, () => handlers.pickFile());
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.pickDesktopApp, () => handlers.pickDesktopApp());
  ipcMain.handle(WORKSPACE_IPC_CHANNELS.pickDocxFile, () => handlers.pickDocxFile());
}
