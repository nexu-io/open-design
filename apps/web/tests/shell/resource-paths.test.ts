import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchHost } from '../../src/platform/hosted-runtime';

describe('Hosted resource boundary', () => {
  it('keeps standalone URLs and paths unchanged', async () => {
    vi.resetModules();
    const runtime = await import('../../src/platform/hosted-runtime');
    expect(runtime.hostedResourceUrl('/api/projects')).toBe('/api/projects');
    expect(runtime.hostedAssetUrl('/fonts/file.woff2')).toBe('/fonts/file.woff2');
    expect(runtime.legacyResourcePath('/api/projects')).toBe('/api/projects');
  });

  it('uses configured gateway and asset prefixes without double rewriting', async () => {
    vi.resetModules();
    const runtime = await import('../../src/platform/hosted-runtime');
    runtime.installWorkbenchHost({
      apiPrefix: '/studio/api/design',
      assetPrefix: '/studio/design-resources/revision/',
    } as WorkbenchHost);
    for (const path of ['/api/projects?view=all', '/artifacts/example.html', '/frames/example.png']) {
      const mapped = runtime.hostedResourceUrl(path);
      expect(mapped).toBe('/studio/api/design' + path);
      expect(runtime.hostedResourceUrl(mapped)).toBe(mapped);
      expect(runtime.legacyResourcePath(mapped)).toBe(path);
    }
    expect(runtime.hostedResourceUrl('https://elsewhere.invalid/api/projects')).toBe('https://elsewhere.invalid/api/projects');
    expect(runtime.hostedResourceUrl('//elsewhere.invalid/api/projects')).toBe('//elsewhere.invalid/api/projects');
    expect(runtime.hostedResourceUrl('/settings')).toBe('/settings');
    expect(runtime.hostedAssetUrl('/fonts/file.woff2')).toBe('/studio/design-resources/revision/fonts/file.woff2');
  });
});
