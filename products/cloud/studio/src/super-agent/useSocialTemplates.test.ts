import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialTemplateCard, SocialTemplatePage } from '../../../shared/social-templates';
import { clearSwrScope, setSwrCacheEnabledForTests } from '../motion/swrCache';
import {
  loadSocialTemplates,
  readCachedSocialTemplates,
  SocialTemplateCatalogNotReady,
} from './useSocialTemplates';

function makeCard(id: string, title: string): SocialTemplateCard {
  return {
    id,
    title,
    tagline: `Tagline ${id}`,
    summary: `Summary ${id}`,
    category: 'social-viral',
    studio: 'video',
    tags: ['pet'],
    aspectRatio: '9:16',
    coverUrl: `https://r.open-design.ai/files/${'a'.repeat(64)}`,
    previewVideoUrl: `https://r.open-design.ai/files/${'b'.repeat(64)}`,
    featured: false,
    sortOrder: 1,
    inputForm: {
      ctaLabel: 'Remix this look',
      fields: [{ key: 'petPhoto', label: 'Upload pet photo', type: 'image', required: true }],
    },
  };
}

describe('loadSocialTemplates', () => {
  beforeEach(() => {
    setSwrCacheEnabledForTests(true);
    clearSwrScope('public');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearSwrScope('public');
    setSwrCacheEnabledForTests(null);
  });

  it('paginates via next cursor, verifies catalogVersion, and caches the full snapshot', async () => {
    const page1: SocialTemplatePage = {
      items: [makeCard('santa-drop', '圣诞贴贴')],
      total: 2,
      catalogTotal: 2,
      catalogVersion: 'prism-social:dev:pub-1',
      catalogReady: true,
      offset: 0,
      next: 1,
    };
    const page2: SocialTemplatePage = {
      items: [makeCard('surprise-unboxing', '意外开箱')],
      total: 2,
      catalogTotal: 2,
      catalogVersion: 'prism-social:dev:pub-1',
      catalogReady: true,
      offset: 1,
      next: null,
    };

    const seenUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('offset=0')) return Response.json(page1);
      if (url.includes('offset=1')) return Response.json(page2);
      return new Response(null, { status: 404 });
    }));

    const firstPages: SocialTemplatePage[] = [];
    const snapshot = await loadSocialTemplates('zh-CN', new AbortController().signal, p => firstPages.push(p), {
      firstPageSize: 1,
    });

    expect(seenUrls).toHaveLength(2);
    expect(firstPages).toHaveLength(1);
    expect(snapshot.items.map(x => x.id)).toEqual(['santa-drop', 'surprise-unboxing']);
    expect(readCachedSocialTemplates('zh-CN')?.items.map(x => x.id)).toEqual(['santa-drop', 'surprise-unboxing']);
  });

  it('stops after the first page when firstPageOnly is true without polluting the full cache', async () => {
    const page1: SocialTemplatePage = {
      items: [makeCard('santa-drop', '圣诞贴贴')],
      total: 2,
      catalogTotal: 2,
      catalogVersion: 'prism-social:dev:pub-1',
      catalogReady: true,
      offset: 0,
      next: 1,
    };
    const fetchMock = vi.fn(async () => Response.json(page1));
    vi.stubGlobal('fetch', fetchMock);

    const partial = await loadSocialTemplates('zh-CN', new AbortController().signal, undefined, {
      firstPageSize: 1,
      firstPageOnly: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(partial.partial).toBe(true);
    expect(partial.items).toHaveLength(1);
    expect(readCachedSocialTemplates('zh-CN')).toBeNull();
  });

  it('throws SocialTemplateCatalogNotReady when the backend catalog is still warming up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      items: [],
      total: 0,
      catalogTotal: 0,
      catalogVersion: 'prism-social:dev:warming',
      catalogReady: false,
      offset: 0,
      next: null,
    })));

    await expect(loadSocialTemplates('zh-CN', new AbortController().signal)).rejects.toBeInstanceOf(
      SocialTemplateCatalogNotReady,
    );
  });
});
