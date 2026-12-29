import videos from './model-hubs/gemini-4/videos.json';
/** Gemini 4 videos shared on X, collected 2026-11-19. Media stays on the original posts; cards link back to each author. */
export interface HubVideo { id: string; title: string; authorName: string; avatar: string; variant: string; code: boolean; author: string; post: string; views: number; likes: number; poster: string; video: string; source: string; category: string; notes: string; /** English rendering of `notes`, shown outside Chinese. */ notesEn?: string; palette: string[]; duration: number; ratio: string; /** Where the original was shared; only X posts carry view counts. */ platform: 'x' | 'web' }

/** Local posters for posts whose X cover is a blank first frame; captured mid-video. */
const posterOverrides: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob('./model-hubs/gemini-4/posters/*.avif', { query: '?url', import: 'default', eager: true }) as Record<string, string>)
    .map(([path, url]) => [path.split('/').pop()!.replace(/\.avif$/, ''), url]),
);

/** Data lives in JSON: reference palettes are content, not interface colours. */
export const gemini4Videos: HubVideo[] = (videos as HubVideo[]).map(video =>
  posterOverrides[video.id] ? { ...video, poster: posterOverrides[video.id] } : video,
);
