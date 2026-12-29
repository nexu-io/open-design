import { describe, expect, it } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { findRemixSource, gameStatusBadge, isPlayableRemixDraft } from './gameStatusBadge';

type BadgeGame = Parameters<typeof gameStatusBadge>[0];

const mine = (overrides: Partial<BadgeGame> = {}): BadgeGame => ({
  source: 'mine',
  status: 'draft',
  remixOf: null,
  ...overrides,
});
const shared = (plays = 0): NonNullable<GameCard['shareStats']> => ({ status: 'published', plays, uniquePlayers: plays });

describe('gameStatusBadge', () => {
  it('shows no badge on template and community games', () => {
    expect(gameStatusBadge(mine({ source: 'template', status: 'ready' }))).toBeNull();
    expect(gameStatusBadge(mine({ source: 'community', status: 'published' }))).toBeNull();
  });

  it('drops "Ready to publish" once the game is shared to the web', () => {
    expect(gameStatusBadge(mine({ status: 'ready', shareStats: shared(612) }))).toBeNull();
    expect(gameStatusBadge(mine({ status: 'ready', shareStats: shared() }))).toBeNull();
    expect(gameStatusBadge(mine({ status: 'published' }))).toBeNull();
  });

  it('keeps "Ready to publish" for a playable game that is not shared', () => {
    expect(gameStatusBadge(mine({ status: 'ready' }))).toBe('Ready to publish');
    expect(gameStatusBadge(mine({ status: 'ready', shareStats: { status: 'stopped', plays: 9, uniquePlayers: 4 } })))
      .toBe('Ready to publish');
  });

  it('does not say "Waiting for your Agent" on a remix copied from a playable game', () => {
    const remix = mine({ status: 'draft', remixOf: 'ball-match' });
    expect(gameStatusBadge(remix, { status: 'ready' })).toBeNull();
    expect(gameStatusBadge(remix, { status: 'published' })).toBeNull();
    expect(isPlayableRemixDraft(remix, { status: 'published' })).toBe(true);
  });

  it('still waits for the Agent when the remix source is unknown or was never built', () => {
    const remix = mine({ status: 'draft', remixOf: 'unbuilt-draft' });
    expect(gameStatusBadge(remix)).toBe('Waiting for your Agent');
    expect(gameStatusBadge(remix, null)).toBe('Waiting for your Agent');
    expect(gameStatusBadge(remix, { status: 'draft' })).toBe('Waiting for your Agent');
    expect(gameStatusBadge(remix, { status: 'failed' })).toBe('Waiting for your Agent');
  });

  it('says "Waiting for your Agent" on a fresh draft', () => {
    expect(gameStatusBadge(mine())).toBe('Waiting for your Agent');
    // A source passed for a game that is not a remix is ignored.
    expect(gameStatusBadge(mine(), { status: 'ready' })).toBe('Waiting for your Agent');
  });

  it('reports work in progress and failures ahead of the share state', () => {
    expect(gameStatusBadge(mine({ status: 'building', shareStats: shared(3) }))).toBe('Agent is running');
    expect(gameStatusBadge(mine({ status: 'failed', shareStats: shared(3) }))).toBe('Not finished');
    expect(gameStatusBadge(mine({ status: 'building', remixOf: 'ball-match' }), { status: 'ready' })).toBe('Agent is running');
  });
});

describe('findRemixSource', () => {
  const games = [{ id: 'ball-match', status: 'ready' as const }, { id: 'other', status: 'draft' as const }];

  it('finds the game a remix was copied from', () => {
    expect(findRemixSource({ remixOf: 'ball-match' }, games)).toBe(games[0]);
  });

  it('returns undefined for originals and for sources missing from the catalogue', () => {
    expect(findRemixSource({ remixOf: null }, games)).toBeUndefined();
    expect(findRemixSource({ remixOf: 'deleted' }, games)).toBeUndefined();
  });
});
