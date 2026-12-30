import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

if (process.platform !== 'win32') {
  process.exit(0);
}

const projectRoot = path.resolve(import.meta.dirname, '..');
const electronDir = path.join(projectRoot, 'node_modules', 'electron');
const electronExe = path.join(electronDir, 'dist', 'electron.exe');
const pathTxt = path.join(electronDir, 'path.txt');

if (!fs.existsSync(electronDir)) {
  process.exit(0);
}

if (fs.existsSync(electronExe) && fs.existsSync(pathTxt)) {
  process.exit(0);
}

// On Node.js v24 on Windows, electron's postinstall extract-zip@2.0.1 can exit early
// after downloading and caching the verified zip. Fall back to PowerShell Expand-Archive.
const require = createRequire(import.meta.url);
const { version } = require(path.join(electronDir, 'package.json'));
const { downloadArtifact } = require('@electron/get');

const zipPath = await downloadArtifact({
  version,
  artifactName: 'electron',
  platform: 'win32',
  arch: process.arch
});

const distDir = path.join(electronDir, 'dist');
fs.rmSync(distDir, { recursive: true, force: true });

execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${distDir.replace(/'/g, "''")}' -Force`
  ],
  { stdio: 'inherit' }
);

const extractedDts = path.join(distDir, 'electron.d.ts');
if (fs.existsSync(extractedDts)) {
  fs.renameSync(extractedDts, path.join(electronDir, 'electron.d.ts'));
}

fs.writeFileSync(pathTxt, 'electron.exe', 'utf-8');
