// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { LEGACY_API_PREFIX, apiUrl } from '../../../../shared/api-paths';
import { assetMediaUrl } from '../../../../shared/asset-library';
import type { PersonalAgentMessage, PersonalAgentStateSnapshot } from '../../../../shared/personal-agent';
import {
  PUBLIC_BASE_META_NAME,
  createPublicBase,
  renderPublicBaseMeta,
  resetPublicBaseCache,
  type PublicBase,
} from '../../../../shared/public-base';
import { SUPER_AGENT_API } from '../../../../shared/super-agent';
import { collectDrawerFiles, normalizeFileDedupKey } from './drawerHelpers';

const MERGED_ORIGIN = 'https://open-design.ai';
const APP_ORIGIN = 'https://apps.open-design.ai';
const ASSET_FILE_PATH = assetMediaUrl('asset-hero-1', 'ver-hero-1');
const FILE_CONTENT_PATH =
  `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fhero.png&raw=1`;
const FILE_CONTENT_DEDUP_PATH =
  'super-agent-file:chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fhero.png';
const DESIGN_RAW_PATH = apiUrl('design/raw/d1');
const DESIGN_RAW_PROJECT_PATH = apiUrl('design/raw/proj-design-1');

const PASSTHROUGH_BASE: PublicBase = createPublicBase({
  origin: MERGED_ORIGIN,
  pagePrefix: '/studio',
  apiPrefix: '/studio',
  authPrefix: '/studio',
  assetPrefix: '/studio',
})!;

const SPLIT_PREFIX_BASE: PublicBase = createPublicBase({
  origin: MERGED_ORIGIN,
  pagePrefix: '/studio',
  apiPrefix: '/studio/_api/site',
  authPrefix: '/studio/_api/game',
  assetPrefix: '/studio-assets/game/build123',
})!;

const identityT = (key: string) => key;

function mountPublicBaseMeta(base: PublicBase): void {
  document.head.querySelectorAll(`meta[name="${PUBLIC_BASE_META_NAME}"]`).forEach((el) => el.remove());
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
  resetPublicBaseCache();
}

function makeState(messages: PersonalAgentMessage[]): PersonalAgentStateSnapshot {
  return {
    profile: {
      name: 'Odi',
      activeWorkerChatId: null,
      compactedDigest: null,
      updatedAt: '2026-12-29T10:00:00.000Z',
    },
    messages,
    memories: [],
    sessions: [
      {
        chatId: 'chat-1',
        title: 'Hero Poster Pack',
        state: 'idle',
        updatedAt: '2026-12-29T10:00:00.000Z',
        messageCount: messages.length,
        artifactCount: 1,
        pendingApprovalCount: 0,
      },
    ],
    activities: [],
    schedules: [],
    briefs: [],
    memoryDigest: '',
    workspaceSummary: {
      activeSessions: 1,
      runningSessions: 0,
      totalArtifacts: 1,
      pendingApprovals: 0,
      activeSchedules: 0,
      unreadProactiveCount: 0,
    },
    limits: {
      userProfileMaxChars: 4000,
      workingMemoryMaxChars: 4000,
      userProfileUsedChars: 0,
      workingMemoryUsedChars: 0,
    },
  };
}

function makeMessage(
  overrides: Partial<PersonalAgentMessage> & Pick<PersonalAgentMessage, 'id'>,
): PersonalAgentMessage {
  return {
    role: 'assistant',
    text: 'Done',
    source: { kind: 'worker', workerChatId: 'chat-1' },
    createdAt: '2026-12-29T10:00:00.000Z',
    ...overrides,
  };
}

afterEach(() => {
  document.head.querySelectorAll(`meta[name="${PUBLIC_BASE_META_NAME}"]`).forEach((el) => el.remove());
  resetPublicBaseCache();
});

describe('normalizeFileDedupKey', () => {
  it('strips passthrough merged-site prefixes for API and page URLs on the merged origin or root-relative paths', () => {
    expect(
      normalizeFileDedupKey(`${MERGED_ORIGIN}/studio${ASSET_FILE_PATH}?download=1`, PASSTHROUGH_BASE),
    ).toBe(ASSET_FILE_PATH);
    expect(normalizeFileDedupKey(`/studio${ASSET_FILE_PATH}?download=1`, PASSTHROUGH_BASE)).toBe(ASSET_FILE_PATH);

    expect(
      normalizeFileDedupKey(`${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}&download=1`, PASSTHROUGH_BASE),
    ).toBe(FILE_CONTENT_DEDUP_PATH);

    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/editor/proj-1`, PASSTHROUGH_BASE)).toBe(
      'motion-project:proj-1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/design/projects/d1`, PASSTHROUGH_BASE)).toBe(
      'design-project:d1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio${DESIGN_RAW_PATH}`, PASSTHROUGH_BASE)).toBe(
      'design-project:d1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/studios/game?game=g1`, PASSTHROUGH_BASE)).toBe(
      'game-project:g1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/game/?game=g1`, PASSTHROUGH_BASE)).toBe(
      'game-project:g1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio`, PASSTHROUGH_BASE)).toBe('/');
    expect(normalizeFileDedupKey('/studio/', PASSTHROUGH_BASE)).toBe('/');
  });

  it('strips split-prefix apiPrefix and pagePrefix independently without stripping non-page or auth/asset paths', () => {
    expect(
      normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/_api/site${ASSET_FILE_PATH}?download=1`, SPLIT_PREFIX_BASE),
    ).toBe(ASSET_FILE_PATH);
    expect(
      normalizeFileDedupKey(`/studio/_api/site${FILE_CONTENT_PATH}&download=1`, SPLIT_PREFIX_BASE),
    ).toBe(FILE_CONTENT_DEDUP_PATH);
    expect(
      normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/_api/site${DESIGN_RAW_PATH}`, SPLIT_PREFIX_BASE),
    ).toBe('design-project:d1');

    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/editor/proj-1`, SPLIT_PREFIX_BASE)).toBe(
      'motion-project:proj-1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/design/projects/d1`, SPLIT_PREFIX_BASE)).toBe(
      'design-project:d1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/studios/game?game=g1`, SPLIT_PREFIX_BASE)).toBe(
      'game-project:g1',
    );
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio/game/?game=g1`, SPLIT_PREFIX_BASE)).toBe(
      'game-project:g1',
    );

    // Do not strip pagePrefix when the remainder is an API, auth, asset, or nested prefix path.
    expect(normalizeFileDedupKey(`/studio${ASSET_FILE_PATH}`, SPLIT_PREFIX_BASE)).toBe(`/studio${ASSET_FILE_PATH}`);
    expect(normalizeFileDedupKey('/studio/_api/site/not-an-api', SPLIT_PREFIX_BASE)).toBe(
      '/studio/_api/site/not-an-api',
    );
    expect(normalizeFileDedupKey('/studio/_api/game/auth/login', SPLIT_PREFIX_BASE)).toBe(
      '/studio/_api/game/auth/login',
    );
    expect(normalizeFileDedupKey('/studio/auth/login', PASSTHROUGH_BASE)).toBe('/studio/auth/login');
    expect(normalizeFileDedupKey('/studio/editor-assets/logo.png', PASSTHROUGH_BASE)).toBe(
      '/studio/editor-assets/logo.png',
    );
    expect(normalizeFileDedupKey('/studio-other/foo', PASSTHROUGH_BASE)).toBe('/studio-other/foo');
    expect(normalizeFileDedupKey('/studio//editor/proj-1', SPLIT_PREFIX_BASE)).toBe('/studio//editor/proj-1');
    expect(normalizeFileDedupKey('//open-design.ai/studio/foo', PASSTHROUGH_BASE)).toBe('//open-design.ai/studio/foo');
  });

  it('preserves standalone deduplication when base is null', () => {
    expect(normalizeFileDedupKey(`${APP_ORIGIN}${ASSET_FILE_PATH}?download=1`, null)).toBe(ASSET_FILE_PATH);
    expect(normalizeFileDedupKey(`${APP_ORIGIN}/editor/proj-1`, null)).toBe('motion-project:proj-1');
    expect(normalizeFileDedupKey(`${APP_ORIGIN}/design/projects/d1`, null)).toBe('design-project:d1');
    expect(normalizeFileDedupKey(`${APP_ORIGIN}${DESIGN_RAW_PATH}`, null)).toBe('design-project:d1');
    expect(normalizeFileDedupKey(`${APP_ORIGIN}/studios/game?game=g1`, null)).toBe('game-project:g1');
    // Standalone mode does not strip /studio.
    expect(normalizeFileDedupKey(`${MERGED_ORIGIN}/studio${ASSET_FILE_PATH}`, null)).toBe(
      `/studio${ASSET_FILE_PATH}`,
    );
  });

  it('keeps distinct super-agent file-content identity keys and ignores presentation params', () => {
    const expectedA = 'super-agent-file:chatId=chat-1&rootKey=workspace%3Achat-1&path=a.png';
    expect(
      normalizeFileDedupKey(
        `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=a.png`,
        PASSTHROUGH_BASE,
      ),
    ).toBe(expectedA);
    expect(
      normalizeFileDedupKey(
        `${LEGACY_API_PREFIX}/super-agent/file-content?path=a.png&rootKey=workspace%3Achat-1&chatId=chat-1&raw=1&download=1`,
        PASSTHROUGH_BASE,
      ),
    ).toBe(expectedA);
    expect(
      normalizeFileDedupKey(
        `${MERGED_ORIGIN}/studio${SUPER_AGENT_API}/file-content?path=a.png&rootKey=workspace%3Achat-1&chatId=chat-1&raw=1&download=1`,
        PASSTHROUGH_BASE,
      ),
    ).toBe(expectedA);

    const expectedB = 'super-agent-file:chatId=chat-1&rootKey=workspace%3Achat-1&path=b.png';
    expect(
      normalizeFileDedupKey(
        `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=b.png`,
        PASSTHROUGH_BASE,
      ),
    ).toBe(expectedB);
    expect(expectedA).not.toBe(expectedB);

    expect(
      normalizeFileDedupKey(
        `${SUPER_AGENT_API}/file-content?path=a.png&chatId=chat-2&rootKey=workspace%3Achat-1`,
        PASSTHROUGH_BASE,
      ),
    ).not.toBe(expectedA);
    expect(
      normalizeFileDedupKey(
        `${SUPER_AGENT_API}/file-content?path=a.png&chatId=chat-1&rootKey=workspace%3Achat-1&rootId=root-2`,
        PASSTHROUGH_BASE,
      ),
    ).not.toBe(expectedA);
    expect(
      normalizeFileDedupKey(
        `${SUPER_AGENT_API}/file-content?path=a.png&chatId=chat-1&rootKey=workspace%3Achat-2`,
        PASSTHROUGH_BASE,
      ),
    ).not.toBe(expectedA);
  });

  it('never strips merged-site prefixes from third-party origins', () => {
    expect(normalizeFileDedupKey('https://example.com/studio/foo', PASSTHROUGH_BASE)).toBe('/studio/foo');
    expect(normalizeFileDedupKey('https://example.com/studio/foo', SPLIT_PREFIX_BASE)).toBe('/studio/foo');
    expect(
      normalizeFileDedupKey(`https://example.com/studio${ASSET_FILE_PATH}`, PASSTHROUGH_BASE),
    ).toBe(`/studio${ASSET_FILE_PATH}`);
    expect(normalizeFileDedupKey('https://example.com/studio/editor/proj-1', PASSTHROUGH_BASE)).toBe(
      '/studio/editor/proj-1',
    );
    expect(normalizeFileDedupKey('https://open-design.ai.evil.com/studio/foo', PASSTHROUGH_BASE)).toBe('/studio/foo');
  });
});

describe('collectDrawerFiles merged-site deduplication', () => {
  it('deduplicates root-relative artifacts against merged-site passthrough links via document meta', () => {
    mountPublicBaseMeta(PASSTHROUGH_BASE);
    const state = makeState([
      makeMessage({
        id: 'msg-1',
        artifacts: [
          {
            id: 'art-asset',
            kind: 'asset-image',
            title: 'Hero Poster.png',
            assetId: 'asset-hero-1',
            versionId: 'ver-hero-1',
            url: ASSET_FILE_PATH,
            previewUrl: ASSET_FILE_PATH,
            downloadUrl: `${ASSET_FILE_PATH}?download=1`,
          },
          {
            id: 'art-file-content',
            kind: 'asset-image',
            title: 'Workspace Hero.png',
            url: FILE_CONTENT_PATH,
            previewUrl: FILE_CONTENT_PATH,
            downloadUrl: `${FILE_CONTENT_PATH}&download=1`,
          },
          {
            id: 'art-motion',
            kind: 'motion-project',
            title: 'Motion Cut',
            projectId: 'proj-motion-1',
          },
          {
            id: 'art-design',
            kind: 'design-project',
            title: 'Brand Poster',
            projectId: 'proj-design-1',
          },
          {
            id: 'art-game',
            kind: 'game-project',
            title: 'Arcade Runner',
            projectId: 'game-1',
          },
        ],
        links: [
          {
            label: 'Download Hero Poster.png',
            url: `${MERGED_ORIGIN}/studio${ASSET_FILE_PATH}?download=1`,
          },
          {
            label: 'Download Workspace Hero.png',
            url: `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}&download=1`,
          },
          {
            label: 'Edit Motion Cut',
            url: `${MERGED_ORIGIN}/studio/editor/proj-motion-1`,
          },
          {
            label: 'Open Brand Poster',
            url: `${MERGED_ORIGIN}/studio/design/projects/proj-design-1`,
          },
          {
            label: 'Raw Brand Poster',
            url: `${MERGED_ORIGIN}/studio${DESIGN_RAW_PROJECT_PATH}`,
          },
          {
            label: 'Play Arcade Runner (direct)',
            url: `${MERGED_ORIGIN}/studio/studios/game?game=game-1`,
          },
          {
            label: 'Play Arcade Runner (merged route)',
            url: `${MERGED_ORIGIN}/studio/game/?game=game-1`,
          },
        ],
      }),
    ]);

    const files = collectDrawerFiles(state, identityT);
    expect(files.map((item) => item.title)).toEqual([
      'Hero Poster.png',
      'Workspace Hero.png',
      'Motion Cut',
      'Brand Poster',
      'Arcade Runner',
    ]);
  });

  it('deduplicates split-prefix merged-site API and page URLs with explicit base', () => {
    const state = makeState([
      makeMessage({
        id: 'msg-split',
        artifacts: [
          {
            id: 'art-asset',
            kind: 'asset-image',
            title: 'Hero Poster.png',
            url: ASSET_FILE_PATH,
            previewUrl: ASSET_FILE_PATH,
          },
          {
            id: 'art-motion',
            kind: 'motion-project',
            title: 'Motion Cut',
            projectId: 'proj-motion-1',
          },
        ],
        links: [
          {
            label: 'Download Hero Poster.png',
            url: `${MERGED_ORIGIN}/studio/_api/site${ASSET_FILE_PATH}?download=1`,
          },
          {
            label: 'Edit Motion Cut',
            url: `${MERGED_ORIGIN}/studio/editor/proj-motion-1`,
          },
        ],
      }),
    ]);

    const files = collectDrawerFiles(state, identityT, SPLIT_PREFIX_BASE);
    expect(files.map((item) => item.title)).toEqual([
      'Hero Poster.png',
      'Motion Cut',
    ]);
  });

  it('keeps different super-agent file-content paths and deduplicates the same file across merged-site links', () => {
    mountPublicBaseMeta(PASSTHROUGH_BASE);
    const state = makeState([
      makeMessage({
        id: 'msg-file-content',
        artifacts: [
          {
            id: 'art-a',
            kind: 'asset-image',
            title: 'a.png',
            url: `${SUPER_AGENT_API}/file-content?chatId=c1&rootKey=workspace%3Ac1&path=a.png`,
            previewUrl: `${SUPER_AGENT_API}/file-content?chatId=c1&rootKey=workspace%3Ac1&path=a.png`,
          },
          {
            id: 'art-b',
            kind: 'asset-image',
            title: 'b.png',
            url: `${SUPER_AGENT_API}/file-content?chatId=c1&rootKey=workspace%3Ac1&path=b.png`,
            previewUrl: `${SUPER_AGENT_API}/file-content?chatId=c1&rootKey=workspace%3Ac1&path=b.png`,
          },
        ],
        links: [
          {
            label: 'Download a.png',
            url: `${MERGED_ORIGIN}/studio${SUPER_AGENT_API}/file-content?path=a.png&rootKey=workspace%3Ac1&chatId=c1&raw=1&download=1`,
          },
        ],
      }),
    ]);

    const files = collectDrawerFiles(state, identityT);
    expect(files.map((item) => item.title)).toEqual(['a.png', 'b.png']);
  });

  it('preserves standalone dedup and keeps third-party /studio URLs distinct', () => {
    const standaloneState = makeState([
      makeMessage({
        id: 'msg-standalone',
        artifacts: [
          {
            id: 'art-asset',
            kind: 'asset-image',
            title: 'Hero Poster.png',
            url: ASSET_FILE_PATH,
            previewUrl: ASSET_FILE_PATH,
          },
        ],
        links: [
          {
            label: 'Download Hero Poster.png',
            url: `${APP_ORIGIN}${ASSET_FILE_PATH}?download=1`,
          },
        ],
      }),
    ]);
    expect(collectDrawerFiles(standaloneState, identityT, null).map((item) => item.title)).toEqual([
      'Hero Poster.png',
    ]);

    const thirdPartyState = makeState([
      makeMessage({
        id: 'msg-third-party',
        artifacts: [
          {
            id: 'art-asset',
            kind: 'asset-image',
            title: 'Hero Poster.png',
            url: ASSET_FILE_PATH,
            previewUrl: ASSET_FILE_PATH,
          },
        ],
        links: [
          {
            label: 'External Studio Asset',
            url: `https://example.com/studio${ASSET_FILE_PATH}`,
          },
          {
            label: 'External Docs',
            url: 'https://example.com/studio/foo',
          },
        ],
      }),
    ]);
    expect(collectDrawerFiles(thirdPartyState, identityT, PASSTHROUGH_BASE).map((item) => item.title)).toEqual([
      'Hero Poster.png',
      'External Studio Asset',
      'External Docs',
    ]);
  });
});
