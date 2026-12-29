import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../../shared/super-agent';
import { webPublishClient } from '../../components/webPublishClient';
import { publishGameLink } from './gamePublishAdapter';
import { buildGamePublishOpenInput, resolveGameCloudTarget, resolvePublishCoverUrl } from './gamePublishEntry';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolvePublishCoverUrl', () => {
  it('reads cover.webp from a built-in template or its remix instead of assuming assets/cover.png', () => {
    expect(resolvePublishCoverUrl({ id: 'snow-dash-runner', cover: 'cover.webp' }))
      .toBe('/motion-api/games/snow-dash-runner/play/cover.webp');
    expect(resolvePublishCoverUrl({ id: 'my remix', cover: 'cover.webp' }))
      .toBe('/motion-api/games/my%20remix/play/cover.webp');
  });

  it('keeps a captured cover and maps server-absolute paths onto the Studio API prefix', () => {
    expect(resolvePublishCoverUrl({ id: 'g1', cover: 'assets/cover.png' }))
      .toBe('/motion-api/games/g1/play/assets/cover.png');
    expect(resolvePublishCoverUrl({ id: 'g1', cover: '/api/games/g1/play/assets/cover.png' }))
      .toBe('/motion-api/games/g1/play/assets/cover.png');
  });

  it('returns undefined for a game without a cover so the panel shows its placeholder', () => {
    expect(resolvePublishCoverUrl({ id: 'g2', cover: null })).toBeUndefined();
    expect(resolvePublishCoverUrl(null)).toBeUndefined();
    expect(resolvePublishCoverUrl(undefined)).toBeUndefined();
  });
});

describe('historical game delivery revision pinning (SA-09)', () => {
  it('extracts pinned revision and base gameId from per-revision artifact IDs', () => {
    const artifact: SuperAgentArtifact = {
      id: 'game:g-sa09@18',
      kind: 'game-project',
      title: 'Neon Runner',
      projectId: 'g-sa09',
      url: '/motion-api/games/g-sa09/play/index.html?revision=18',
      createdAt: 1,
      updatedAt: 2,
    };
    expect(resolveGameCloudTarget(artifact)).toEqual({
      targetId: 'g-sa09',
      filePath: undefined,
      revision: '18',
    });
    const openInput = buildGamePublishOpenInput(artifact, { chatId: 'chat-1' });
    expect(openInput?.artifactId).toBe('game:g-sa09@18');
    expect(openInput?.gameId).toBe('g-sa09');
    expect(openInput?.revision).toBe('18');
    expect(openInput?.link?.revision).toBe('18');

    // Even without projectId, game:<id>@<rev> resolves the base gameId cleanly
    const externalFallback: SuperAgentArtifact = {
      id: 'game:g-sa09@18',
      kind: 'game-project',
      title: 'External',
      url: 'https://example.test/play',
      createdAt: 1,
      updatedAt: 2,
    };
    expect(resolveGameCloudTarget(externalFallback)).toEqual({
      targetId: 'g-sa09',
      embedUrl: 'https://example.test/play',
    });

    // When artifact.url is on an isolated preview origin or omits ?revision=, fall back to the @<rev> suffix in artifact.id
    const isolatedOriginCard: SuperAgentArtifact = {
      id: 'game:g-sa09@4',
      kind: 'game-project',
      title: 'Neon Runner R1',
      projectId: 'g-sa09',
      url: 'https://preview.opengame.test/motion-api/games/g-sa09/play/index.html?revision=4',
      createdAt: 1,
      updatedAt: 2,
    };
    expect(resolveGameCloudTarget(isolatedOriginCard)).toEqual({
      targetId: 'g-sa09',
      filePath: undefined,
      revision: '4',
    });
  });

  it('sends pinRevision=true when publishGameLink publishes an explicitly pinned historical card', async () => {
    const spy = vi.spyOn(webPublishClient, 'publish').mockResolvedValue({
      publication: {} as never,
      deployment: {} as never,
      url: 'https://preview.games.test/share/game/v1/index.html',
      updated: true,
    });
    await publishGameLink({
      targetId: 'g-sa09',
      revision: '18',
      title: 'Neon Runner',
    });
    expect(spy).toHaveBeenCalledWith('game', 'g-sa09', expect.objectContaining({
      revision: '18',
      pinRevision: true,
      deployMode: 'publish',
      name: 'Neon Runner',
    }));
  });
});
