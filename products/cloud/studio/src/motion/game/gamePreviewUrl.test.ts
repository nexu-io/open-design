import { describe, expect, it } from 'vitest';
import repositoryMedia from '../../../../repository-media.json';
import { resolveGamePreviewUrl } from './gamePreviewUrl';

const HERO_DRAFT_IDS = [
  'hero-ball-match',
  'hero-black-myth-wukong',
  'hero-block-blast',
  'hero-catch-fish',
  'hero-catch-goose-3d',
  'hero-catch-piggy',
  'hero-forza-horizon-5',
  'hero-gta-vi',
  'hero-ori',
  'hero-screw-puzzle',
  'hero-sea-of-stars',
  'hero-silksong',
  'hero-snow-dash-runner',
  'hero-tile-stack',
  'hero-zelda',
] as const;

describe('gamePreviewUrl', () => {
  it('never emits /game-preview-drafts/* URLs when dev drafts are disabled (production build)', () => {
    for (const id of HERO_DRAFT_IDS) {
      const url = resolveGamePreviewUrl(id, { allowDevDrafts: false });
      expect(url?.startsWith('/game-preview-drafts/')).not.toBe(true);
    }
    expect(resolveGamePreviewUrl('hero-ball-match', { allowDevDrafts: false })).toBeUndefined();
  });

  it('continues resolving hosted repository-media.json URLs identically in production', () => {
    const hosted = repositoryMedia.files.find(file => file.path === 'library/game-previews/ball-match.mp4');
    expect(hosted?.url).toBeTruthy();
    expect(resolveGamePreviewUrl('ball-match', { allowDevDrafts: false })).toBe(hosted!.url);
  });

  it('preserves local /game-preview-drafts/* fallback in Vite dev mode', () => {
    expect(resolveGamePreviewUrl('hero-ball-match', { allowDevDrafts: true })).toBe('/game-preview-drafts/hero-ball-match.mp4');
  });
});
