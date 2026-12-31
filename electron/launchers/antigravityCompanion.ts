import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CompanionExtensionStatus } from '../../shared/companionApi';
import type { ValidationResult } from '../../shared/types';
import { resolveTaskDockDataDir } from '../storage/configPath';
import {
  locateAntigravityIde,
  type AntigravityInstallation
} from './antigravityLocator';
import { buildCleanChildEnv } from './processSpawn';

export const COMPANION_EXTENSION_ID = 'taskdock.taskdock-antigravity-companion' as const;
export const COMPANION_EXTENSION_VERSION = '1.0.0' as const;
export const COMPANION_VSIX_FILENAME = 'taskdock-antigravity-companion.vsix' as const;

export interface CompanionCliExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface AntigravityCompanionDeps {
  locateAntigravity?: () => AntigravityInstallation | null;
  resolveVsixPath?: () => string | null;
  getExtensionsRootDir?: () => string;
  execAntigravityCli?: (
    installation: AntigravityInstallation,
    args: string[]
  ) => Promise<CompanionCliExecResult>;
  baseEnv?: NodeJS.ProcessEnv;
}

export function resolveTerminalRequestsDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveTaskDockDataDir(env), 'terminal-requests');
}

export function resolveAntigravityExtensionsDir(homedir: string = os.homedir()): string {
  return path.join(homedir, '.antigravity-ide', 'extensions');
}

export function resolveBundledCompanionVsixPath(options: {
  resourcesPath?: string;
  appPath?: string;
  fileExists?: (p: string) => boolean;
} = {}): string | null {
  const fileExists = options.fileExists ?? fs.existsSync;
  const candidates: string[] = [];

  if (options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, COMPANION_VSIX_FILENAME));
  }
  if (options.appPath) {
    candidates.push(path.join(options.appPath, 'build', COMPANION_VSIX_FILENAME));
  }
  candidates.push(path.join(__dirname, '..', '..', 'build', COMPANION_VSIX_FILENAME));
  candidates.push(path.join(__dirname, '..', '..', '..', 'build', COMPANION_VSIX_FILENAME));

  for (const candidate of candidates) {
    if (fileExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

function defaultExecAntigravityCli(
  installation: AntigravityInstallation,
  args: string[],
  baseEnv?: NodeJS.ProcessEnv
): Promise<CompanionCliExecResult> {
  return new Promise((resolve) => {
    const command = installation.mode === 'cli_js' ? installation.exePath : 'cmd.exe';
    const fullArgs =
      installation.mode === 'cli_js'
        ? [installation.cliJsPath, ...args]
        : ['/c', installation.cmdPath, ...args];
    const env =
      installation.mode === 'cli_js'
        ? buildCleanChildEnv(baseEnv, {
            ELECTRON_RUN_AS_NODE: '1',
            VSCODE_DEV: ''
          })
        : buildCleanChildEnv(baseEnv);

    execFile(
      command,
      fullArgs,
      {
        env,
        windowsHide: true,
        timeout: 30000
      },
      (err, stdout, stderr) => {
        const rawCode = (err as { code?: unknown } | null)?.code;
        const exitCode = typeof rawCode === 'number' ? rawCode : err ? 1 : 0;
        resolve({
          exitCode,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '')
        });
      }
    );
  });
}

/**
 * Checks whether the TaskDock companion extension is currently registered in Antigravity IDE's
 * extensions.json (fast, non-blocking, zero credentials read).
 */
export function isCompanionExtensionRegisteredOnDisk(extensionsRootDir: string): boolean {
  const registryPath = path.join(extensionsRootDir, 'extensions.json');
  if (fs.existsSync(registryPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf-8')) as Array<{
        identifier?: { id?: string };
      }>;
      if (Array.isArray(parsed)) {
        return parsed.some(
          (entry) =>
            entry?.identifier?.id?.toLowerCase() === COMPANION_EXTENSION_ID.toLowerCase()
        );
      }
    } catch {
      // Fall through to directory check
    }
  }

  if (!fs.existsSync(extensionsRootDir)) {
    return false;
  }

  try {
    return fs
      .readdirSync(extensionsRootDir, { withFileTypes: true })
      .some(
        (entry) =>
          entry.isDirectory() &&
          entry.name.toLowerCase().startsWith(`${COMPANION_EXTENSION_ID.toLowerCase()}-`)
      );
  } catch {
    return false;
  }
}

export async function getCompanionExtensionStatus(
  deps: AntigravityCompanionDeps = {}
): Promise<CompanionExtensionStatus> {
  const locate = deps.locateAntigravity ?? (() => locateAntigravityIde({ env: deps.baseEnv }));
  const installation = locate();
  const vsixPath = (deps.resolveVsixPath ?? (() => resolveBundledCompanionVsixPath()))();
  const extensionsRoot = (deps.getExtensionsRootDir ?? resolveAntigravityExtensionsDir)();

  let installed = false;
  if (installation) {
    if (deps.execAntigravityCli) {
      const listRes = await deps.execAntigravityCli(installation, ['--list-extensions']);
      installed = listRes.stdout
        .split(/\r?\n/)
        .some((line) => line.trim().toLowerCase() === COMPANION_EXTENSION_ID.toLowerCase());
    } else {
      installed = isCompanionExtensionRegisteredOnDisk(extensionsRoot);
    }
  }

  return {
    extensionId: COMPANION_EXTENSION_ID,
    version: COMPANION_EXTENSION_VERSION,
    antigravityInstalled: Boolean(installation),
    installed,
    bundledVsixAvailable: Boolean(vsixPath)
  };
}

/**
 * Explicitly installs the bundled first-party TaskDock companion .vsix into the user's
 * existing Antigravity IDE installation. Never modifies any user project folder.
 */
export async function installCompanionExtension(
  deps: AntigravityCompanionDeps = {}
): Promise<ValidationResult<CompanionExtensionStatus>> {
  const locate = deps.locateAntigravity ?? (() => locateAntigravityIde({ env: deps.baseEnv }));
  const installation = locate();
  if (!installation) {
    return {
      ok: false,
      error:
        'Antigravity IDE installation was not found on this PC. Install Antigravity IDE before adding the TaskDock companion extension.'
    };
  }

  const vsixPath = (deps.resolveVsixPath ?? (() => resolveBundledCompanionVsixPath()))();
  if (!vsixPath) {
    return {
      ok: false,
      error: 'Bundled TaskDock companion extension package (.vsix) was not found.'
    };
  }

  const execCli =
    deps.execAntigravityCli ??
    ((inst: AntigravityInstallation, args: string[]) =>
      defaultExecAntigravityCli(inst, args, deps.baseEnv));

  const res = await execCli(installation, ['--install-extension', vsixPath, '--force']);
  const combinedOutput = `${res.stdout}\n${res.stderr}`;
  if (
    res.exitCode !== 0 &&
    !/successfully installed/i.test(combinedOutput)
  ) {
    return {
      ok: false,
      error: `Failed to install TaskDock companion extension in Antigravity IDE: ${
        res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`
      }`
    };
  }

  const status = await getCompanionExtensionStatus(deps);
  return {
    ok: true,
    value: {
      ...status,
      installed: true
    }
  };
}

/**
 * Explicitly and reversibly uninstalls the first-party TaskDock companion extension
 * from Antigravity IDE and cleans up its extracted extension directory if still present.
 */
export async function uninstallCompanionExtension(
  deps: AntigravityCompanionDeps = {}
): Promise<ValidationResult<CompanionExtensionStatus>> {
  const locate = deps.locateAntigravity ?? (() => locateAntigravityIde({ env: deps.baseEnv }));
  const installation = locate();
  if (!installation) {
    return {
      ok: false,
      error: 'Antigravity IDE installation was not found on this PC.'
    };
  }

  const execCli =
    deps.execAntigravityCli ??
    ((inst: AntigravityInstallation, args: string[]) =>
      defaultExecAntigravityCli(inst, args, deps.baseEnv));

  const res = await execCli(installation, ['--uninstall-extension', COMPANION_EXTENSION_ID]);
  const combinedOutput = `${res.stdout}\n${res.stderr}`;
  if (
    res.exitCode !== 0 &&
    !/is not installed|successfully uninstalled/i.test(combinedOutput)
  ) {
    return {
      ok: false,
      error: `Failed to uninstall TaskDock companion extension from Antigravity IDE: ${
        res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`
      }`
    };
  }

  // Clean up extracted companion directory if Antigravity left it on disk after deregistration
  const extensionsRoot = (deps.getExtensionsRootDir ?? resolveAntigravityExtensionsDir)();
  if (fs.existsSync(extensionsRoot)) {
    try {
      for (const entry of fs.readdirSync(extensionsRoot, { withFileTypes: true })) {
        if (
          entry.isDirectory() &&
          entry.name.toLowerCase().startsWith(`${COMPANION_EXTENSION_ID.toLowerCase()}-`)
        ) {
          fs.rmSync(path.join(extensionsRoot, entry.name), { recursive: true, force: true });
        }
      }
    } catch {
      // Non-fatal if an active extension host holds a read handle until reload
    }
  }

  const status = await getCompanionExtensionStatus(deps);
  return {
    ok: true,
    value: {
      ...status,
      installed: false
    }
  };
}
