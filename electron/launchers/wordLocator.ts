import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface WordLocatorOptions {
  env?: NodeJS.ProcessEnv;
  fileExists?: (filePath: string) => boolean;
  queryRegistryWordPath?: () => string | null;
}

function defaultQueryRegistryWordPath(): string | null {
  if (process.platform !== 'win32') {
    return null;
  }

  try {
    const script = [
      "$keys = @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Winword.exe', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Winword.exe');",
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
 * Dynamically locates an existing local Microsoft Word (WINWORD.EXE) installation
 * using Windows App Paths registry and standard Program Files directories.
 * Never hard-codes machine paths and never installs Office/Word.
 */
export function locateWordExecutable(options: WordLocatorOptions = {}): string | null {
  const env = options.env ?? process.env;
  const fileExists = options.fileExists ?? fs.existsSync;
  const queryRegistry = options.queryRegistryWordPath ?? defaultQueryRegistryWordPath;

  const candidatePaths: string[] = [];
  const roots = [env.ProgramFiles?.trim(), env['ProgramFiles(x86)']?.trim()].filter(
    (value): value is string => Boolean(value && value.length > 0)
  );

  for (const root of roots) {
    candidatePaths.push(path.join(root, 'Microsoft Office', 'root', 'Office16', 'WINWORD.EXE'));
    candidatePaths.push(path.join(root, 'Microsoft Office', 'Office16', 'WINWORD.EXE'));
    candidatePaths.push(path.join(root, 'Microsoft Office', 'root', 'Office15', 'WINWORD.EXE'));
    candidatePaths.push(path.join(root, 'Microsoft Office', 'Office15', 'WINWORD.EXE'));
  }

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
