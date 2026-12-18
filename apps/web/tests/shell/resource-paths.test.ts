import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchHost } from '../../src/platform/hosted-runtime';

describe('Hosted resource boundary', () => {
  it('keeps standalone URLs and paths unchanged', async () => {
    vi.resetModules();
    const runtime = await import('../../src/platform/hosted-runtime');
    expect(runtime.hostedResourceUrl('/api/projects')).toBe('/api/projects');
    expect(runtime.hostedPreviewUrl('/api/preview')).toBe('/api/preview');
    expect(runtime.hostedAssetUrl('/fonts/file.woff2')).toBe('/fonts/file.woff2');
    expect(runtime.legacyResourcePath('/api/projects')).toBe('/api/projects');
  });

  it('accepts in-memory previews and falls back to the original path for unsafe or missing overrides', async () => {
    vi.resetModules();
    const runtime = await import('../../src/platform/hosted-runtime');
    const path = '/api/design/templates/demo/preview';
    const resolvePreviewUrl = vi.fn<NonNullable<WorkbenchHost['resolvePreviewUrl']>>();
    runtime.installWorkbenchHost({ resolvePreviewUrl } as unknown as WorkbenchHost);
    expect(runtime.hostedPreviewUrl(path)).toBe(path);
    expect(resolvePreviewUrl).toHaveBeenCalledWith(path);
    for (const url of ['blob:https://host.invalid/id', 'data:image/png;base64,AA==']) {
      resolvePreviewUrl.mockReturnValue(url);
      expect(runtime.hostedPreviewUrl(path)).toBe(url);
    }
    for (const url of ['', 'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
      resolvePreviewUrl.mockReturnValue(url);
      expect(runtime.hostedPreviewUrl(path)).toBe(path);
    }
  });

  it('uses configured gateway and asset prefixes without double rewriting', async () => {
    vi.resetModules();
    const runtime = await import('../../src/platform/hosted-runtime');
    runtime.installWorkbenchHost({
      apiPrefix: '/studio/api/design',
      assetPrefix: '/studio/design-resources/revision/',
    } as WorkbenchHost);
    expect(runtime.hostedPreviewUrl('/api/preview')).toBe('/api/preview');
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
