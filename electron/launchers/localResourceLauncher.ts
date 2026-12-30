import fs from 'node:fs';
import path from 'node:path';
import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type {
  AntigravityFolderResource,
  DesktopAppResource,
  LocalFileResource,
  PlainFolderResource
} from '../../shared/types';
import {
  locateAntigravityIde,
  type AntigravityInstallation
} from './antigravityLocator';
import {
  buildCleanChildEnv,
  createDefaultProcessRunner,
  type ProcessRunner
} from './processSpawn';

export type LocalLaunchableResource =
  | PlainFolderResource
  | AntigravityFolderResource
  | LocalFileResource
  | DesktopAppResource;

export interface LocalLauncherDeps {
  runner?: ProcessRunner;
  statPath?: (targetPath: string) => fs.Stats | null;
  locateAntigravity?: () => AntigravityInstallation | null;
  baseEnv?: NodeJS.ProcessEnv;
}

function defaultStatPath(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function getDisplayName(resource: LocalLaunchableResource): string {
  if (resource.label && resource.label.trim().length > 0) {
    return resource.label.trim();
  }
  const base = path.win32.basename(resource.path.trim());
  return base.length > 0 ? base : resource.path;
}

function formatErrorReason(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return String(err);
}

export async function launchPlainFolder(
  resource: PlainFolderResource,
  deps: LocalLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  const runner = deps.runner ?? createDefaultProcessRunner();
  const statPath = deps.statPath ?? defaultStatPath;
  const target = resource.path.trim();
  const displayName = getDisplayName(resource);

  const stats = statPath(target);
  if (!stats) {
    return {
      resourceId: resource.id,
      resourceType: 'plain_folder',
      displayName,
      target,
      status: 'error',
      message: `Folder not found: "${target}".`
    };
  }

  if (!stats.isDirectory()) {
    return {
      resourceId: resource.id,
      resourceType: 'plain_folder',
      displayName,
      target,
      status: 'error',
      message: `Configured folder path is not a directory: "${target}".`
    };
  }

  try {
    await runner.spawnDetached({
      command: 'explorer.exe',
      args: [target],
      env: buildCleanChildEnv(deps.baseEnv)
    });
    return {
      resourceId: resource.id,
      resourceType: 'plain_folder',
      displayName,
      target,
      status: 'success',
      message: `Opened folder "${displayName}" in Windows File Explorer.`
    };
  } catch (err) {
    return {
      resourceId: resource.id,
      resourceType: 'plain_folder',
      displayName,
      target,
      status: 'error',
      message: `Failed to open folder "${displayName}" in File Explorer: ${formatErrorReason(err)}`
    };
  }
}

export async function launchLocalFile(
  resource: LocalFileResource,
  deps: LocalLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  const runner = deps.runner ?? createDefaultProcessRunner();
  const statPath = deps.statPath ?? defaultStatPath;
  const target = resource.path.trim();
  const displayName = getDisplayName(resource);

  const stats = statPath(target);
  if (!stats) {
    return {
      resourceId: resource.id,
      resourceType: 'local_file',
      displayName,
      target,
      status: 'error',
      message: `File not found: "${target}".`
    };
  }

  if (!stats.isFile()) {
    return {
      resourceId: resource.id,
      resourceType: 'local_file',
      displayName,
      target,
      status: 'error',
      message: `Configured local file path is not a file: "${target}".`
    };
  }

  try {
    await runner.openWithShell(target);
    return {
      resourceId: resource.id,
      resourceType: 'local_file',
      displayName,
      target,
      status: 'success',
      message: `Opened file "${displayName}" with its default Windows application.`
    };
  } catch (err) {
    return {
      resourceId: resource.id,
      resourceType: 'local_file',
      displayName,
      target,
      status: 'error',
      message: `Failed to open file "${displayName}": ${formatErrorReason(err)}`
    };
  }
}

export async function launchDesktopApp(
  resource: DesktopAppResource,
  deps: LocalLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  const runner = deps.runner ?? createDefaultProcessRunner();
  const statPath = deps.statPath ?? defaultStatPath;
  const target = resource.path.trim();
  const displayName = getDisplayName(resource);

  if (!/\.(exe|lnk)$/i.test(target)) {
    return {
      resourceId: resource.id,
      resourceType: 'desktop_app',
      displayName,
      target,
      status: 'error',
      message: `Unsupported desktop app target "${target}". Only existing .exe and .lnk paths are supported.`
    };
  }

  const stats = statPath(target);
  if (!stats) {
    return {
      resourceId: resource.id,
      resourceType: 'desktop_app',
      displayName,
      target,
      status: 'error',
      message: `Desktop application or shortcut not found: "${target}".`
    };
  }

  if (!stats.isFile()) {
    return {
      resourceId: resource.id,
      resourceType: 'desktop_app',
      displayName,
      target,
      status: 'error',
      message: `Configured desktop app path is not a file: "${target}".`
    };
  }

  try {
    if (/\.lnk$/i.test(target)) {
      await runner.openWithShell(target);
    } else {
      await runner.spawnDetached({
        command: target,
        args: [],
        cwd: path.dirname(target),
        env: buildCleanChildEnv(deps.baseEnv)
      });
    }

    return {
      resourceId: resource.id,
      resourceType: 'desktop_app',
      displayName,
      target,
      status: 'success',
      message: `Launched desktop app "${displayName}".`
    };
  } catch (err) {
    return {
      resourceId: resource.id,
      resourceType: 'desktop_app',
      displayName,
      target,
      status: 'error',
      message: `Failed to launch desktop app "${displayName}": ${formatErrorReason(err)}`
    };
  }
}

export async function launchAntigravityFolder(
  resource: AntigravityFolderResource,
  deps: LocalLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  const runner = deps.runner ?? createDefaultProcessRunner();
  const statPath = deps.statPath ?? defaultStatPath;
  const locate = deps.locateAntigravity ?? (() => locateAntigravityIde({ env: deps.baseEnv }));
  const target = resource.path.trim();
  const displayName = getDisplayName(resource);

  const stats = statPath(target);
  if (!stats) {
    return {
      resourceId: resource.id,
      resourceType: 'antigravity_folder',
      displayName,
      target,
      status: 'error',
      message: `Antigravity project folder not found: "${target}".`
    };
  }

  if (!stats.isDirectory()) {
    return {
      resourceId: resource.id,
      resourceType: 'antigravity_folder',
      displayName,
      target,
      status: 'error',
      message: `Configured Antigravity project path is not a directory: "${target}".`
    };
  }

  const installation = locate();
  if (!installation) {
    return {
      resourceId: resource.id,
      resourceType: 'antigravity_folder',
      displayName,
      target,
      status: 'error',
      message:
        'Antigravity IDE installation was not found on this PC. Verify Antigravity IDE is installed before launching this project folder.'
    };
  }

  try {
    if (installation.mode === 'cli_js') {
      // Matches Antigravity IDE's verified bin/antigravity-ide.cmd invocation directly
      // without cmd.exe quoting pitfalls, opening a new window while leaving existing windows untouched.
      await runner.spawnDetached({
        command: installation.exePath,
        args: [installation.cliJsPath, '--new-window', target],
        windowsHide: true,
        env: buildCleanChildEnv(deps.baseEnv, {
          ELECTRON_RUN_AS_NODE: '1',
          VSCODE_DEV: ''
        })
      });
    } else {
      await runner.spawnDetached({
        command: 'cmd.exe',
        args: ['/c', installation.cmdPath, '--new-window', target],
        windowsHide: true,
        env: buildCleanChildEnv(deps.baseEnv)
      });
    }

    return {
      resourceId: resource.id,
      resourceType: 'antigravity_folder',
      displayName,
      target,
      status: 'success',
      message: `Opened "${displayName}" in a new Antigravity IDE window.`
    };
  } catch (err) {
    return {
      resourceId: resource.id,
      resourceType: 'antigravity_folder',
      displayName,
      target,
      status: 'error',
      message: `Failed to open "${displayName}" in Antigravity IDE: ${formatErrorReason(err)}`
    };
  }
}

export async function launchLocalResource(
  resource: LocalLaunchableResource,
  deps: LocalLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  switch (resource.type) {
    case 'plain_folder':
      return launchPlainFolder(resource, deps);
    case 'antigravity_folder':
      return launchAntigravityFolder(resource, deps);
    case 'local_file':
      return launchLocalFile(resource, deps);
    case 'desktop_app':
      return launchDesktopApp(resource, deps);
  }
}
