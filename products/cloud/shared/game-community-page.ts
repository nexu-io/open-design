import type { CommunityFeedItem, CommunityHotTopic } from './game-community-feed.ts';

export const communityPackLocales = ['de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'ru', 'tr'] as const;

export type CommunityLocalePack = {
  locale: string;
  items: Record<string, { title: string; summary: string; keyPoints?: string[] }>;
  topics: Record<string, string>;
};

export type CommunityIndexEntry = Pick<CommunityFeedItem, 'id' | 'type' | 'region' | 'gamePlatform' | 'topicId'>;
export type CommunityBoard = { posts: CommunityFeedItem[]; topics: CommunityHotTopic[] };
export type CommunityPage = {
  items: CommunityFeedItem[];
  translations?: CommunityLocalePack;
  nextOffset: number | null;
  overview?: {
    index: CommunityIndexEntry[];
    boards: Record<7 | 30, CommunityBoard>;
  };
};
