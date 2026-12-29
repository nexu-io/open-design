import type { HtmlCommunityCategory, HtmlCommunityItem } from '../../../shared/html-community.ts';
import { hostedDemoPreviewUrl } from '../../../shared/html-community-hosted-demos.ts';
import curatedShowcaseJson from './curated-showcase.json' with { type: 'json' };
import { normalizeHtmlExploreSeoSlug, normalizeHtmlTags } from './helpers.ts';
import type { HtmlCatalogPort } from './ports.ts';

type OpenSourceHtmlSeed = {
  id: string;
  title: string;
  zhTitle: string;
  description: string;
  zhDescription: string;
  category: HtmlCommunityCategory;
  tags: string[];
  url: string;
  repoUrl: string;
  license: string;
  authorName: string;
  authorHandle: string;
  stars: number;
  coverUrl?: string | null;
};

const OPEN_SOURCE_HTML_SHOWCASE = curatedShowcaseJson as readonly OpenSourceHtmlSeed[];

let cachedShowcase: HtmlCommunityItem[] | null = null;

function buildOpenSourceShowcaseItems(): HtmlCommunityItem[] {
  if (cachedShowcase) return cachedShowcase;
  cachedShowcase = OPEN_SOURCE_HTML_SHOWCASE.map((entry, idx) => {
    const publishedAt = 1_765_000_000_000 - idx * 86_400_000;
    const studioMode = entry.category === 'games' ? 'game' : entry.category === 'motion-3d' ? 'motion' : 'design';
    const coverUrl = entry.coverUrl ?? null;
    return {
      id: `oss-${entry.id}`,
      slug: normalizeHtmlExploreSeoSlug(entry.id, entry.title),
      title: entry.title,
      description: entry.description,
      category: entry.category,
      tags: normalizeHtmlTags(entry.tags),
      sourceKind: 'open-source',
      deploymentMode: 'builtin',
      shareUrl: entry.url,
      previewUrl: hostedDemoPreviewUrl(entry.url),
      coverUrl,
      sourceRepoUrl: entry.repoUrl,
      sourceLicense: entry.license,
      authorId: `github-${entry.authorHandle.replace(/^@/, '').toLowerCase()}`,
      authorName: entry.authorName,
      authorHandle: entry.authorHandle,
      visibility: 'public',
      moderationStatus: 'featured',
      editorialRank: idx + 1,
      allowRemix: true,
      remixTarget: {
        studio: studioMode,
        mode: studioMode,
        prompt: `Create an original interactive HTML ${entry.category} inspired by "${entry.title}" (${entry.repoUrl}): ${entry.description}`,
      },
      qualityScore: 95,
      createdAt: publishedAt,
      updatedAt: publishedAt,
      publishedAt,
      stats: {
        views: 0,
        plays: 0,
        likes: 0,
        remixes: 0,
        comments: 0,
        shares: 0,
        reactions: {},
      },
      i18n: {
        'zh-CN': {
          title: entry.zhTitle,
          description: entry.zhDescription,
        },
      },
    };
  });
  return cachedShowcase;
}

export function createCloudHtmlCatalog(): HtmlCatalogPort {
  return {
    async loadCuratedItems() {
      return buildOpenSourceShowcaseItems();
    },
  };
}
