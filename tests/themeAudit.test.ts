import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(__dirname, '..');

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((c) => c + c)
          .join('')
      : normalized;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16)
  };
}

function isRedHue({ r, g, b }: { r: number; g: number; b: number }): boolean {
  // Flags distinctly red accents/backgrounds (high red, low green & blue; excluding warm amber where green is high)
  return r >= 150 && g <= 95 && b <= 95 && r - g >= 70;
}

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('Light/White Visual Theme Audit', () => {
  it('enforces light theme with no dark theme overrides or red accents across all CSS, HTML, and UI source files', () => {
    const tokensCss = fs.readFileSync(
      path.join(projectRoot, 'src', 'styles', 'tokens.css'),
      'utf-8'
    );
    const indexHtml = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf-8');

    expect(tokensCss).toMatch(/color-scheme:\s*light;/i);
    expect(tokensCss).toMatch(/--bg-canvas:\s*#e9edf2;/i);
    expect(tokensCss).toMatch(/--bg-surface:\s*#fafbfc;/i);
    expect(tokensCss).toMatch(/--accent-primary:\s*#142b4a;/i);
    expect(tokensCss).toMatch(/--accent-primary-hover:\s*#1d3b63;/i);
    expect(tokensCss).toMatch(/--accent-gold:\s*#b8862d;/i);
    expect(tokensCss).toMatch(/--accent-gold-on-navy:\s*#d4a843;/i);
    expect(tokensCss).toMatch(/--border-subtle:\s*#c9d0d8;/i);
    expect(tokensCss).toMatch(/--text-primary:\s*#202833;/i);
    expect(tokensCss).toMatch(/--text-secondary:\s*#5f6b78;/i);
    expect(tokensCss).toMatch(/--status-success-text:\s*#2e7d52;/i);
    expect(tokensCss).toMatch(/--radius-xs:\s*2px;/i);
    expect(tokensCss).toMatch(/--radius-sm:\s*4px;/i);
    expect(tokensCss).toMatch(/--radius-md:\s*6px;/i);
    expect(indexHtml).toMatch(/name="color-scheme"\s+content="light"/i);

    const uiFiles = [
      path.join(projectRoot, 'index.html'),
      ...collectFiles(path.join(projectRoot, 'src'), ['.css', '.tsx', '.ts'])
    ];
    expect(uiFiles.length).toBeGreaterThanOrEqual(4);

    const namedRedPattern =
      /(?:color|background|border|accent|fill|stroke)[^;{}]*:\s*(?:red|crimson|firebrick|darkred|tomato|indianred|salmon|scarlet)\b/i;

    for (const file of uiFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      const rel = path.relative(projectRoot, file);

      expect(content, `Dark media query found in ${rel}`).not.toMatch(
        /prefers-color-scheme:\s*dark/i
      );
      expect(content, `Dark color-scheme found in ${rel}`).not.toMatch(/color-scheme:\s*dark/i);
      expect(content, `Named red style found in ${rel}`).not.toMatch(namedRedPattern);

      const hexMatches = content.match(/#[0-9a-fA-F]{3,6}\b/g) ?? [];
      for (const hex of hexMatches) {
        if (hex.length !== 4 && hex.length !== 7) continue;
        const rgb = hexToRgb(hex);
        expect(isRedHue(rgb), `Unexpected red color ${hex} found in ${rel}`).toBe(false);
      }

      const rgbMatches = content.matchAll(
        /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)/gi
      );
      for (const match of rgbMatches) {
        const rgb = {
          r: Number(match[1]),
          g: Number(match[2]),
          b: Number(match[3])
        };
        expect(isRedHue(rgb), `Unexpected red rgb() color ${match[0]} found in ${rel}`).toBe(false);
      }
    }
  });

  it('locks Electron main window to light theme and white startup background', () => {
    const mainTs = fs.readFileSync(path.join(projectRoot, 'electron', 'main.ts'), 'utf-8');

    expect(mainTs).toContain("nativeTheme.themeSource = 'light'");
    expect(mainTs).toContain("backgroundColor: '#E9EDF2'");
    expect(mainTs).toContain("const APP_USER_MODEL_ID = 'com.taskdock.desktop'");
    expect(mainTs).toContain('app.setAppUserModelId(APP_USER_MODEL_ID)');
    expect(mainTs).toContain('resolveAppIconPath');
  });

  it('includes a valid multi-resolution TaskDock .ico, light/white SVG logo, and NSIS per-user installer configuration', () => {
    const icoPath = path.join(projectRoot, 'build', 'icon.ico');
    expect(fs.existsSync(icoPath)).toBe(true);
    const icoBytes = fs.readFileSync(icoPath);
    // Windows ICO header: reserved=0 (2 bytes), type=1 (2 bytes), imageCount (2 bytes)
    expect(icoBytes.readUInt16LE(0)).toBe(0);
    expect(icoBytes.readUInt16LE(2)).toBe(1);
    const frameCount = icoBytes.readUInt16LE(4);
    expect(frameCount).toBeGreaterThanOrEqual(6);

    const frameWidths: number[] = [];
    for (let i = 0; i < frameCount; i += 1) {
      const w = icoBytes.readUInt8(6 + i * 16);
      frameWidths.push(w === 0 ? 256 : w);
    }
    expect(frameWidths).toEqual(expect.arrayContaining([16, 32, 48, 256]));

    const svgPath = path.join(projectRoot, 'src', 'assets', 'taskdock-logo.svg');
    expect(fs.existsSync(svgPath)).toBe(true);
    const svgContent = fs.readFileSync(svgPath, 'utf-8');
    const svgHexes = svgContent.match(/#[0-9a-fA-F]{3,6}\b/g) ?? [];
    expect(svgHexes.length).toBeGreaterThan(0);
    for (const hex of svgHexes) {
      expect(isRedHue(hexToRgb(hex)), `Unexpected red color ${hex} in taskdock-logo.svg`).toBe(
        false
      );
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8')) as {
      build?: {
        appId?: string;
        productName?: string;
        win?: { icon?: string };
        nsis?: {
          perMachine?: boolean;
          createDesktopShortcut?: boolean;
          createStartMenuShortcut?: boolean;
          deleteAppDataOnUninstall?: boolean;
        };
      };
    };

    expect(pkg.build?.appId).toBe('com.taskdock.desktop');
    expect(pkg.build?.productName).toBe('TaskDock');
    expect(pkg.build?.win?.icon).toBe('build/icon.ico');
    expect(pkg.build?.nsis?.perMachine).toBe(false);
    expect(pkg.build?.nsis?.createDesktopShortcut).toBe(true);
    expect(pkg.build?.nsis?.createStartMenuShortcut).toBe(true);
    expect(pkg.build?.nsis?.deleteAppDataOnUninstall).toBe(false);
  });
});
