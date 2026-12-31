import { app, ipcMain } from 'electron';
import {
  COMPANION_IPC_CHANNELS,
  type CompanionApi,
  type CompanionExtensionStatus
} from '../../shared/companionApi';
import type { ValidationResult } from '../../shared/types';
import {
  getCompanionExtensionStatus,
  installCompanionExtension,
  resolveBundledCompanionVsixPath,
  uninstallCompanionExtension,
  type AntigravityCompanionDeps
} from '../launchers/antigravityCompanion';

function formatError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'An unexpected Antigravity companion extension error occurred.';
}

export function createCompanionHandlers(deps: AntigravityCompanionDeps = {}): CompanionApi {
  return {
    getStatus: async (): Promise<ValidationResult<CompanionExtensionStatus>> => {
      try {
        return { ok: true, value: await getCompanionExtensionStatus(deps) };
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    install: async (): Promise<ValidationResult<CompanionExtensionStatus>> => {
      try {
        return await installCompanionExtension(deps);
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    },

    uninstall: async (): Promise<ValidationResult<CompanionExtensionStatus>> => {
      try {
        return await uninstallCompanionExtension(deps);
      } catch (err) {
        return { ok: false, error: formatError(err) };
      }
    }
  };
}

export function registerCompanionIpcHandlers(): void {
  const handlers = createCompanionHandlers({
    resolveVsixPath: () =>
      resolveBundledCompanionVsixPath({
        resourcesPath: process.resourcesPath,
        appPath: app.getAppPath()
      })
  });

  ipcMain.handle(COMPANION_IPC_CHANNELS.getStatus, () => handlers.getStatus());
  ipcMain.handle(COMPANION_IPC_CHANNELS.install, () => handlers.install());
  ipcMain.handle(COMPANION_IPC_CHANNELS.uninstall, () => handlers.uninstall());
}
