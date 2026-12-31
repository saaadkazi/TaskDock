import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ValidationResult, Workspace } from '../../shared/types';
import type {
  DesktopShortcutInfo,
  DesktopShortcutStatus
} from '../../shared/workspacesApi';
import type { ConfigStore } from '../storage/configStore';

export const WORKSPACE_LAUNCH_ARG_PREFIX = '--launch-workspace=' as const;
const SHORTCUT_SUFFIX = ' - TaskDock.lnk' as const;
// eslint-disable-next-line no-control-regex
const INVALID_WINDOWS_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;
const RESERVED_WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export interface ShortcutLinkOptions {
  target: string;
  args: string;
  cwd: string;
  description: string;
  icon: string;
  iconIndex: number;
}

export interface WorkspaceShortcutDeps {
  getDesktopDir?: () => string;
  resolveExecutablePath?: () => ValidationResult<string>;
  writeShortcutLink?: (shortcutPath: string, options: ShortcutLinkOptions) => boolean;
  fileExists?: (filePath: string) => boolean;
  deleteFile?: (filePath: string) => void;
}

/**
 * Produces a valid Windows .lnk filename using the confirmed naming format:
 * `<Workspace Name> - TaskDock.lnk`, sanitizing invalid Windows filename characters
 * only for the Desktop filename without altering the workspace's saved name.
 */
export function buildWorkspaceShortcutFileName(workspaceName: string): string {
  const cleaned = workspaceName
    .trim()
    .replace(INVALID_WINDOWS_FILENAME_CHARS, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();

  const safeBase =
    cleaned.length === 0 || RESERVED_WINDOWS_DEVICE_NAMES.test(cleaned)
      ? 'Workspace'
      : cleaned;

  return `${safeBase}${SHORTCUT_SUFFIX}`;
}

export function buildWorkspaceLaunchArg(workspaceId: string): string {
  return `${WORKSPACE_LAUNCH_ARG_PREFIX}${workspaceId}`;
}

/**
 * Extracts `<workspaceId>` from CLI argv / Electron second-instance commandLine.
 */
export function parseWorkspaceLaunchArg(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const trimmed = arg.trim();
    if (trimmed.startsWith(WORKSPACE_LAUNCH_ARG_PREFIX)) {
      const id = trimmed.slice(WORKSPACE_LAUNCH_ARG_PREFIX.length).trim();
      if (id.length > 0) {
        return id;
      }
    }
  }
  return null;
}

/**
 * Strict containment check ensuring TaskDock only inspects, updates, or removes
 * `.lnk` shortcuts located directly inside the current user's Desktop folder.
 */
export function isShortcutInsideDesktop(shortcutPath: string, desktopDir: string): boolean {
  const resolvedShortcut = path.resolve(shortcutPath);
  const resolvedDesktop = path.resolve(desktopDir);
  const parentDir = path.dirname(resolvedShortcut);
  return (
    parentDir.toLowerCase() === resolvedDesktop.toLowerCase() &&
    /\.lnk$/i.test(resolvedShortcut)
  );
}

export function resolveInstalledTaskDockExe(options: {
  isPackaged?: boolean;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  fileExists?: (filePath: string) => boolean;
} = {}): ValidationResult<string> {
  const fileExists = options.fileExists ?? fs.existsSync;
  if (options.isPackaged && options.execPath && fileExists(options.execPath)) {
    return { ok: true, value: options.execPath };
  }

  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const localAppData = env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
  const installedExe = path.join(localAppData, 'Programs', 'TaskDock', 'TaskDock.exe');

  if (fileExists(installedExe)) {
    return { ok: true, value: installedExe };
  }

  return {
    ok: false,
    error:
      'Installed TaskDock executable was not found. Install TaskDock via the Windows installer before creating workspace Desktop shortcuts.'
  };
}

function getDefaultDesktopDir(): string {
  return path.join(os.homedir(), 'Desktop');
}

export function getWorkspaceDesktopShortcutStatus(
  workspace: Workspace,
  deps: WorkspaceShortcutDeps = {}
): DesktopShortcutStatus {
  const desktopDir = (deps.getDesktopDir ?? getDefaultDesktopDir)();
  const fileExists = deps.fileExists ?? fs.existsSync;
  const expectedFileName = buildWorkspaceShortcutFileName(workspace.name);
  const tracked = workspace.desktopShortcutPath?.trim() || null;

  if (!tracked || !isShortcutInsideDesktop(tracked, desktopDir)) {
    return {
      hasTrackedShortcut: false,
      existsOnDisk: false,
      shortcutPath: null,
      currentFileName: null,
      expectedFileName,
      needsRenameUpdate: false
    };
  }

  const existsOnDisk = fileExists(tracked);
  const currentFileName = path.basename(tracked);
  const needsRenameUpdate =
    existsOnDisk && currentFileName.toLowerCase() !== expectedFileName.toLowerCase();

  return {
    hasTrackedShortcut: true,
    existsOnDisk,
    shortcutPath: tracked,
    currentFileName,
    expectedFileName,
    needsRenameUpdate
  };
}

export function createWorkspaceDesktopShortcut(
  workspaceId: string,
  store: ConfigStore,
  deps: WorkspaceShortcutDeps = {}
): ValidationResult<DesktopShortcutInfo> {
  const workspace = store.getWorkspace(workspaceId);
  if (!workspace) {
    return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
  }

  const exeResult = (deps.resolveExecutablePath ?? (() => resolveInstalledTaskDockExe()))();
  if (!exeResult.ok) {
    return exeResult;
  }

  if (!deps.writeShortcutLink) {
    return {
      ok: false,
      error: 'Windows shortcut creation is unavailable in this environment.'
    };
  }

  const desktopDir = (deps.getDesktopDir ?? getDefaultDesktopDir)();
  const fileName = buildWorkspaceShortcutFileName(workspace.name);
  const shortcutPath = path.join(desktopDir, fileName);

  const ok = deps.writeShortcutLink(shortcutPath, {
    target: exeResult.value,
    args: buildWorkspaceLaunchArg(workspace.id),
    cwd: path.dirname(exeResult.value),
    description: `Open ${workspace.name} in TaskDock`,
    icon: exeResult.value,
    iconIndex: 0
  });

  if (!ok) {
    return {
      ok: false,
      error: `Failed to create Desktop shortcut "${fileName}".`
    };
  }

  const saved = store.setWorkspaceDesktopShortcutPath(workspace.id, shortcutPath);
  if (!saved.ok) {
    return saved;
  }

  return {
    ok: true,
    value: {
      fileName,
      shortcutPath
    }
  };
}

/**
 * Updates ONLY the Desktop shortcut previously created by TaskDock for this workspace
 * (invoked only after explicit user confirmation on rename).
 */
export function updateWorkspaceDesktopShortcut(
  workspaceId: string,
  store: ConfigStore,
  deps: WorkspaceShortcutDeps = {}
): ValidationResult<DesktopShortcutInfo> {
  const workspace = store.getWorkspace(workspaceId);
  if (!workspace) {
    return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
  }

  const desktopDir = (deps.getDesktopDir ?? getDefaultDesktopDir)();
  const fileExists = deps.fileExists ?? fs.existsSync;
  const deleteFile = deps.deleteFile ?? ((p: string) => fs.unlinkSync(p));
  const previousPath = workspace.desktopShortcutPath?.trim() || null;

  const created = createWorkspaceDesktopShortcut(workspaceId, store, deps);
  if (!created.ok) {
    return created;
  }

  // Remove ONLY the previous TaskDock-created Desktop shortcut if its filename changed
  if (
    previousPath &&
    isShortcutInsideDesktop(previousPath, desktopDir) &&
    previousPath.toLowerCase() !== created.value.shortcutPath.toLowerCase() &&
    fileExists(previousPath)
  ) {
    try {
      deleteFile(previousPath);
    } catch {
      // Non-fatal: new shortcut was created and saved cleanly
    }
  }

  return created;
}

/**
 * Removes ONLY a Desktop shortcut explicitly created by TaskDock (invoked only after
 * explicit user confirmation). Never deletes unrelated files on Desktop or elsewhere.
 */
export function removeWorkspaceDesktopShortcut(
  shortcutPath: string,
  workspaceId: string | null,
  store: ConfigStore,
  deps: WorkspaceShortcutDeps = {}
): ValidationResult<void> {
  const desktopDir = (deps.getDesktopDir ?? getDefaultDesktopDir)();
  const fileExists = deps.fileExists ?? fs.existsSync;
  const deleteFile = deps.deleteFile ?? ((p: string) => fs.unlinkSync(p));
  const trimmed = shortcutPath.trim();

  if (
    !isShortcutInsideDesktop(trimmed, desktopDir) ||
    !path.basename(trimmed).toLowerCase().endsWith(SHORTCUT_SUFFIX.toLowerCase())
  ) {
    return {
      ok: false,
      error: 'Refused to remove shortcut because it is not a TaskDock-created Desktop shortcut.'
    };
  }

  if (fileExists(trimmed)) {
    try {
      deleteFile(trimmed);
    } catch (err) {
      return {
        ok: false,
        error: `Failed to remove Desktop shortcut "${path.basename(trimmed)}": ${
          err instanceof Error ? err.message : String(err)
        }`
      };
    }
  }

  if (workspaceId && store.getWorkspace(workspaceId)) {
    store.setWorkspaceDesktopShortcutPath(workspaceId, null);
  }

  return { ok: true, value: undefined };
}
