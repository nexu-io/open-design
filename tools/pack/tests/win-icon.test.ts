import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { winResources } from '@/resources/index.js';
import winBuilderSource from '@/win/builder.ts?raw';
import winInstallerSource from '@/win/custom-installer.ts?raw';

describe('Windows app icon', () => {
  it('contains native 32-bit representations for common taskbar DPI scales', () => {
    const ico = readFileSync(winResources.icon);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = new Set<number>();
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16;
      const width = ico[entry] || 256;
      const height = ico[entry + 1] || 256;
      expect(width).toBe(height);
      expect(ico.readUInt16LE(entry + 6)).toBe(32);
      const length = ico.readUInt32LE(entry + 8);
      const start = ico.readUInt32LE(entry + 12);
      expect(start).toBeGreaterThanOrEqual(6 + count * 16);
      expect(start + length).toBeLessThanOrEqual(ico.length);
      sizes.add(width);
    }
    for (const size of [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]) {
      expect(sizes.has(size), `Missing ${size}px icon`).toBe(true);
    }
  });

  it('uses that same ICO for executable and installer resources', () => {
    expect(winBuilderSource).toContain('icon: paths.winIconPath');
    expect(winBuilderSource).toContain('hashPath(winResources.icon)');
    expect(winInstallerSource).toContain('/DAPP_ICON=${paths.winIconPath}');
  });
});
