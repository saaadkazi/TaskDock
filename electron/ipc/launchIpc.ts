import { ipcMain, shell } from 'electron';
import {
  LAUNCH_IPC_CHANNELS,
  type LaunchApi,
  type WorkspaceLaunchRequest,
  type WorkspaceLaunchSummary
} from '../../shared/launchApi';
import type { ValidationResult } from '../../shared/types';
import { createDefaultProcessRunner } from '../launchers/processSpawn';
import {
  launchWorkspace,
  type WorkspaceOrchestratorDeps
} from '../launchers/workspaceOrchestrator';
import type { ConfigStore } from '../storage/configStore';
import {
  createLaunchVoiceCoordinator,
  type LaunchVoiceCoordinator
} from '../voice/launchVoiceCoordinator';

export function createLaunchHandlers(
  store: ConfigStore,
  deps: WorkspaceOrchestratorDeps = {}
): LaunchApi {
  return {
    launchWorkspace: async (
      request: WorkspaceLaunchRequest
    ): Promise<ValidationResult<WorkspaceLaunchSummary>> => launchWorkspace(request, store, deps)
  };
}

export function registerLaunchIpcHandlers(
  store: ConfigStore,
  voiceCoordinator: LaunchVoiceCoordinator = createLaunchVoiceCoordinator()
): void {
  const runner = createDefaultProcessRunner((targetPath) => shell.openPath(targetPath));
  const handlers = createLaunchHandlers(store, {
    localDeps: { runner },
    chromeDeps: { runner },
    wordDeps: { runner },
    voiceCoordinator
  });

  ipcMain.handle(
    LAUNCH_IPC_CHANNELS.launchWorkspace,
    (_event, request: WorkspaceLaunchRequest) => handlers.launchWorkspace(request)
  );
}
