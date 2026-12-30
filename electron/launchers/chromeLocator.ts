import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateChromeProfileDirectory } from '../../shared/validation';

export interface ChromeLocatorOptions {
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  fileExists?: (filePath: string) => boolean;
  statPath?: (targetPath: string) => fs.Stats | null;
  queryRegistryChromePath?: () => string | null;
}

function defaultStatPath(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function defaultQueryRegistryChromePath(): string | null {
  if (process.platform !== 'win32') {
    return null;
  }

  try {
    const script = [
      "$keys = @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe');",
      'foreach ($k in $keys) { if (Test-Path $k) { $v = (Get-ItemProperty $k)."(default)"; if ($v) { Write-Output $v; break } } }'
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
    ).trim();

    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the current Windows user's Google Chrome User Data directory:
 * %LOCALAPPDATA%\Google\Chrome\User Data
 */
export function resolveChromeUserDataDir(
  env: NodeJS.ProcessEnv = process.env,
  homedir: string = os.homedir()
): string {
  const localAppData = env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
  return path.join(localAppData, 'Google', 'Chrome', 'User Data');
}

/**
 * Dynamically locates an existing local chrome.exe installation without hard-coding
 * machine-specific paths or installing Chrome.
 */
export function locateChromeExecutable(options: ChromeLocatorOptions = {}): string | null {
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const fileExists = options.fileExists ?? fs.existsSync;
  const queryRegistry = options.queryRegistryChromePath ?? defaultQueryRegistryChromePath;

  const candidatePaths: string[] = [];

  const programFiles = env.ProgramFiles?.trim();
  if (programFiles) {
    candidatePaths.push(path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }

  const programFilesX86 = env['ProgramFiles(x86)']?.trim();
  if (programFilesX86) {
    candidatePaths.push(
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe')
    );
  }

  const localAppData = env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
  candidatePaths.push(path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));

  for (const candidate of candidatePaths) {
    if (fileExists(candidate)) {
      return candidate;
    }
  }

  const regPath = queryRegistry();
  if (regPath && fileExists(regPath)) {
    return regPath;
  }

  return null;
}

/**
 * Verifies that a user-configured Chrome profile directory exists under
 * %LOCALAPPDATA%\Google\Chrome\User Data\<profileDirectory>.
 * Strictly checks directory existence only — never lists profiles or reads any profile files/credentials.
 */
export function chromeProfileDirectoryExists(
  profileDirectory: string,
  options: ChromeLocatorOptions = {}
): boolean {
  const validated = validateChromeProfileDirectory(profileDirectory);
  if (!validated.ok) {
    return false;
  }

  const userDataDir = resolveChromeUserDataDir(options.env, options.homedir);
  const fullProfilePath = path.join(userDataDir, validated.value);
  const statPath = options.statPath ?? defaultStatPath;
  const stats = statPath(fullProfilePath);

  return Boolean(stats && stats.isDirectory());
}
