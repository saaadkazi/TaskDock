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

describe('Light/White Visual Theme Audit', () => {
  it('enforces light theme with no dark theme overrides or red accents in CSS tokens', () => {
    const tokensCss = fs.readFileSync(
      path.join(projectRoot, 'src', 'styles', 'tokens.css'),
      'utf-8'
    );

    expect(tokensCss).toMatch(/color-scheme:\s*light;/i);
    expect(tokensCss).toMatch(/--bg-canvas:\s*#ffffff;/i);
    expect(tokensCss).not.toMatch(/prefers-color-scheme:\s*dark/i);

    const hexMatches = tokensCss.match(/#[0-9a-fA-F]{3,6}\b/g) ?? [];
    expect(hexMatches.length).toBeGreaterThan(0);

    for (const hex of hexMatches) {
      const rgb = hexToRgb(hex);
      expect(isRedHue(rgb), `Unexpected red token color found: ${hex}`).toBe(false);
    }
  });

  it('locks Electron main window to light theme and white startup background', () => {
    const mainTs = fs.readFileSync(path.join(projectRoot, 'electron', 'main.ts'), 'utf-8');

    expect(mainTs).toContain("nativeTheme.themeSource = 'light'");
    expect(mainTs).toContain("backgroundColor: '#FFFFFF'");
  });
});
