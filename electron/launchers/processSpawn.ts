import { spawn } from 'node:child_process';

export interface SpawnRequest {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  windowsHide?: boolean;
}

export interface ProcessRunner {
  spawnDetached: (request: SpawnRequest) => Promise<void>;
  openWithShell: (targetPath: string) => Promise<void>;
}

/**
 * Returns a clean child-process environment without ELECTRON_RUN_AS_NODE so
 * launched Electron-based desktop apps never inherit Node-only mode from TaskDock.
 */
export function buildCleanChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  overrides?: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  if (overrides) {
    Object.assign(env, overrides);
  }
  return env;
}

export function spawnDetachedProcess(request: SpawnRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(request.command, request.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: request.windowsHide ?? false,
      cwd: request.cwd,
      env: request.env ?? buildCleanChildEnv()
    });

    let settled = false;

    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve();
      }
    });
  });
}

/**
 * Opens a local file or .lnk shortcut via Windows ShellExecute (detached from TaskDock).
 * Passes targetPath through an environment variable so spaces, parentheses, quotes, and
 * special characters never undergo shell parsing, and awaits PowerShell's Start-Process
 * handoff so ShellExecute errors are reported accurately while the launched app runs detached.
 */
export function openPathWithWindowsShell(targetPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        'Start-Process -FilePath $env:TASKDOCK_LAUNCH_TARGET -ErrorAction Stop'
      ],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        env: buildCleanChildEnv(process.env, {
          TASKDOCK_LAUNCH_TARGET: targetPath
        })
      }
    );

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.once('error', (err) => reject(err));
    child.once('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        const detail = stderr.trim();
        reject(
          new Error(
            detail.length > 0
              ? detail
              : `Windows shell failed to open "${targetPath}" (exit code ${String(code)}).`
          )
        );
      }
    });
  });
}

export function createDefaultProcessRunner(
  electronOpenPath?: (targetPath: string) => Promise<string>
): ProcessRunner {
  return {
    spawnDetached: spawnDetachedProcess,
    openWithShell: electronOpenPath
      ? async (targetPath: string): Promise<void> => {
          const errorMessage = await electronOpenPath(targetPath);
          if (errorMessage && errorMessage.trim().length > 0) {
            throw new Error(errorMessage);
          }
        }
      : openPathWithWindowsShell
  };
}
