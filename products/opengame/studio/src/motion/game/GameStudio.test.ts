import { describe, expect, it } from 'vitest';
import { CURATED_TOP_EARNING_ORDER } from '../../../../shared/game-contract';
import { trailerProjectHref } from './GameStudio';
import {
  applyCloudInteractionPatches,
  bundledGames,
  communityGames,
  communityRemixPrompt,
  isLocalOnly,
  isTopEarningGame,
  needsGameService,
  recordsGamePlay,
  TOP_EARNING_TAG,
} from './gameCatalog';

describe('trailerProjectHref', () => {
  it('routes to the canonical /editor/:projectId URL instead of reusing the Game Studio pathname', () => {
    expect(trailerProjectHref('trailer-proj-1', '?game=space-shooter')).toBe(
      '/editor/trailer-proj-1#project/trailer-proj-1',
    );
  });

  it('preserves orthogonal presentation and tracking query params while dropping Game Studio params', () => {
    const trackingId = '11111111-2222-3333-4444-555555555555';
    expect(
      trailerProjectHref(
        'proj with space',
        `?game=space-shooter&embed=1&sidebar=0&conversation=0&tracking_context=${trackingId}`,
      ),
    ).toBe(
      `/editor/proj%20with%20space?embed=1&sidebar=0&conversation=0&tracking_context=${trackingId}#project/proj%20with%20space`,
    );
  });
});

describe('cloud game interactions', () => {
  const community = communityGames[0]!;
  const template = bundledGames[0]!;

  it('neutralizes catalog viewer state until the account-scoped interactions response arrives', () => {
    // A cloud catalog card can still carry the retained workspace `.state.json` viewer fields, which
    // may belong to a previous account or to a load that failed after sign-out.
    const stale = { ...community, reaction: 1 as const, favorite: true };

    const [unhydrated] = applyCloudInteractionPatches([stale], {});
    expect(unhydrated!.reaction).toBe(0);
    expect(unhydrated!.favorite).toBe(false);
    // Aggregate counters are shared by everybody and stay untouched.
    expect(unhydrated!.likes).toBe(stale.likes);

    const [hydrated] = applyCloudInteractionPatches([stale], {
      [stale.id]: { reaction: -1, favorite: false, likes: 7, plays: 9 },
    });
    expect(hydrated!.reaction).toBe(-1);
    expect(hydrated!.favorite).toBe(false);
    expect(hydrated!.likes).toBe(7);
    expect(hydrated!.plays).toBe(9);

    // A partial favorite-only patch before hydration must still keep raw `.state.json` reaction neutralized.
    const [partialFavorite] = applyCloudInteractionPatches([stale], {
      [stale.id]: { favorite: true },
    });
    expect(partialFavorite!.favorite).toBe(true);
    expect(partialFavorite!.reaction).toBe(0);
  });

  it('records community play pings in cloud mode only and keeps local play counts unchanged', () => {
    expect(community.source).toBe('community');
    expect(community.external).toBeTruthy();
    // Cloud owns the `community-*` ids, so their plays count like any other card.
    expect(recordsGamePlay(community, true)).toBe(true);
    // The local game service does not serve embedded third-party cards.
    expect(recordsGamePlay(community, false)).toBe(false);
    expect(recordsGamePlay(template, false)).toBe(true);
    expect(recordsGamePlay(template, true)).toBe(true);
  });

  it('defaults bundled templates to an unreacted viewer state', () => {
    for (const game of bundledGames) {
      expect(game.reaction).toBe(0);
      expect(game.favorite).toBe(false);
    }
  });
});

describe('gameCatalog multi-file detection and internal tags', () => {
  it('omits withdrawn templates from the offline catalogue', () => {
    const ids = bundledGames.map(game => game.id);
    expect(ids).toContain('tidebreaker');
    for (const id of ['school-tycoon-3d', 'arrow-pop-clear', 'shaman-block-pop']) {
      expect(ids).not.toContain(id);
    }
  });

  it('keeps isolated game preview links local when copied', () => {
    expect(isLocalOnly('http://opengame-preview-0123456789abcdef01234567.localhost:54123/api/games/tidebreaker/play/index.html')).toBe(true);
  });

  it('requires the local game service for sibling assets, src bundles, and relative script/style files', () => {
    expect(needsGameService('<script src="src/system.bundle.js"></script>')).toBe(true);
    expect(needsGameService('<link rel="stylesheet" href="style.css">')).toBe(true);
    expect(needsGameService('<script>fetch("./assets/app.part0.js")</script>')).toBe(true);
    expect(needsGameService('<script>fetch("./app.part0.js")</script>')).toBe(true);
    expect(needsGameService('<!doctype html><script>console.log("inline")</script>')).toBe(false);
  });

  it('exposes the featured TOP赚钱 tag helper and marks all curated uploaded templates', () => {
    expect(isTopEarningGame({ tags: ['TOP赚钱'] })).toBe(true);
    expect(isTopEarningGame({ tags: ['top赚钱'] })).toBe(true);
    expect(isTopEarningGame({ tags: [] })).toBe(false);
    expect(isTopEarningGame({})).toBe(false);
    const tagged = bundledGames.filter(isTopEarningGame).map(game => game.id).sort();
    expect(tagged).toEqual(expect.arrayContaining([
      '3d-mahjong',
      'backpack-hero',
      'ball-match',
      'block-blast',
      'breakout-fire',
      'candy-match',
      'catch-fish',
      'catch-piggy',
      'chubby-bird-gym',
      'doomsday-survivor',
      'escape-match',
      'gold-miner',
      'hanzi-meme',
      'mahjong-pairs',
      'ocean-fish-match',
      'plants-vs-zombies',
      'screw-puzzle',
      'tile-stack',
      'village-defense',
    ]));
    for (const colleagueId of ['kazehane', 'shanghai-vice', 'vice-beach-golf-club', 'vice-beach-motor-club']) {
      expect(tagged).not.toContain(colleagueId);
    }
    for (const game of bundledGames.filter(isTopEarningGame)) {
      expect(game.tags).toContain(TOP_EARNING_TAG);
    }
  });

  it('orders the Top-100 curated flagship TOP赚钱 hits uniquely ahead of alphabetical uncurated ties', () => {
    expect(CURATED_TOP_EARNING_ORDER).toHaveLength(100);
    expect(new Set(CURATED_TOP_EARNING_ORDER).size).toBe(CURATED_TOP_EARNING_ORDER.length);
    const topIds = bundledGames.filter(isTopEarningGame).map(game => game.id);
    expect(topIds.slice(0, CURATED_TOP_EARNING_ORDER.length)).toEqual([...CURATED_TOP_EARNING_ORDER]);
  });

  it('frames community remix briefs and descriptions as source inspiration without baking non-binding UI format toggles', () => {
    const turboKart = communityGames.find(g => g.id === 'community-turbo-kart');
    expect(turboKart).toBeDefined();
    const briefPrompt = communityRemixPrompt(turboKart!);
    // Default community remix must never force a playable-ad rewrite in the user's voice (composer toggle is non-binding)
    expect(briefPrompt).not.toContain('Make an original 30–60s portrait playable-ad');
    expect(briefPrompt).toContain('"rules"');
    expect(briefPrompt).toContain('describe the source game, not a requirement to skip multimodal art/audio');

    // Unseen synthetic card with conflicting procedural/single-file description notes
    const unseenCard = {
      ...turboKart!,
      id: 'community-unseen-synth-test',
      title: 'Unseen Synth Arena',
      description: 'All models, sound, and textures generated from scratch in a single zero-dependency bundle.',
    };
    const unseenPrompt = communityRemixPrompt(unseenCard);
    expect(unseenPrompt).toContain('implementation notes about tech stack, file layout, or how the original\'s art/audio was made describe the source game');
    expect(unseenPrompt).toContain(unseenCard.description);
  });
});
