import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type AntigravityInstallation =
  | {
      mode: 'cli_js';
      installDir: string;
      exePath: string;
      cliJsPath: string;
    }
  | {
      mode: 'cmd';
      installDir: string;
      cmdPath: string;
    };

export interface AntigravityLocatorOptions {
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  fileExists?: (filePath: string) => boolean;
  queryRegistryInstallDirs?: () => string[];
}

function defaultQueryRegistryInstallDirs(): string[] {
  if (process.platform !== 'win32') {
    return [];
  }

  try {
    const script = [
      "$paths = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*');",
      "$items = Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Antigravity IDE' -and $_.InstallLocation };",
      '$items | ForEach-Object { $_.InstallLocation }'
    ].join(' ');

    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        encoding: 'utf-8',
        timeout: 4000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      }
    );

    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

function inspectCandidateInstallDir(
  installDir: string,
  fileExists: (filePath: string) => boolean
): AntigravityInstallation | null {
  const exePath = path.join(installDir, 'Antigravity IDE.exe');
  const cliJsPath = path.join(installDir, 'resources', 'app', 'out', 'cli.js');
  if (fileExists(exePath) && fileExists(cliJsPath)) {
    return {
      mode: 'cli_js',
      installDir,
      exePath,
      cliJsPath
    };
  }

  const cmdPath = path.join(installDir, 'bin', 'antigravity-ide.cmd');
  if (fileExists(cmdPath)) {
    return {
      mode: 'cmd',
      installDir,
      cmdPath
    };
  }

  return null;
}

/**
 * Dynamically locates the already-installed Antigravity IDE for the current Windows user.
 * Specifically targets "Antigravity IDE" (distinct from the separate Antigravity App folder)
 * without hard-coding usernames or machine-specific absolute paths.
 */
export function locateAntigravityIde(
  options: AntigravityLocatorOptions = {}
): AntigravityInstallation | null {
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const fileExists = options.fileExists ?? fs.existsSync;
  const queryRegistry = options.queryRegistryInstallDirs ?? defaultQueryRegistryInstallDirs;

  const candidateDirs: string[] = [];

  const localAppData = env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
  candidateDirs.push(path.join(localAppData, 'Programs', 'Antigravity IDE'));

  const programFiles = env.ProgramFiles?.trim();
  if (programFiles) {
    candidateDirs.push(path.join(programFiles, 'Antigravity IDE'));
  }

  // Check standard user/system directories first (fast, no subprocess)
  for (const dir of candidateDirs) {
    const found = inspectCandidateInstallDir(dir, fileExists);
    if (found) {
      return found;
    }
  }

  // Fallback to Windows Uninstall registry lookup for custom install locations
  const registryDirs = queryRegistry();
  for (const dir of registryDirs) {
    const found = inspectCandidateInstallDir(dir, fileExists);
    if (found) {
      return found;
    }
  }

  return null;
}
