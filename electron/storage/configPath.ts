import os from 'node:os';
import path from 'node:path';

export const TASKDOCK_DIR_NAME = 'TaskDock';
export const CONFIG_FILE_NAME = 'config.json';

/**
 * Resolves the approved Windows per-user local configuration directory:
 * %LOCALAPPDATA%\TaskDock
 */
export function resolveTaskDockDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const localAppData = env.LOCALAPPDATA?.trim();
  if (localAppData && localAppData.length > 0) {
    return path.join(localAppData, TASKDOCK_DIR_NAME);
  }
  return path.join(os.homedir(), 'AppData', 'Local', TASKDOCK_DIR_NAME);
}

/**
 * Resolves the approved configuration file path:
 * %LOCALAPPDATA%\TaskDock\config.json
 */
export function resolveDefaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveTaskDockDataDir(env), CONFIG_FILE_NAME);
}
