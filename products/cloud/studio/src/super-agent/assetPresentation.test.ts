import { describe, expect, it } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import {
  collapseSupersededProjectArtifacts,
  computeMotionExportVersionMeta, filterDuplicateTurnExportAssets,
  dedupeTurnProjectArtifacts,
  labelPromptArtifacts,
  presentChatArtifacts,
} from './assetPresentation';

it('only relabels legacy synthetic prompt snippets, leaving named assets intact', () => {
  const prompt = 'Long audio prompt '.repeat(6);
  const item = { id: 'pilot-asset:test', kind: 'asset-audio' as const, title: prompt.slice(0, 72),
    prompt, capabilityId: 'music', createdAt: 1, updatedAt: 2 };
  const results = labelPromptArtifacts([item, { ...item, capabilityId: 'sound-effects' },
    { ...item, title: 'Original Score' }, { ...item, id: 'asset:library' }], key => key);
  expect(results.map(a => a.title)).toEqual(['Music 1', 'SFX 1', 'Original Score', item.title]);
});

function gameArtifact(
  id: string,
  overrides: Partial<SuperAgentArtifact> = {},
): SuperAgentArtifact {
  return {
    id,
    kind: 'game-project',
    title: 'Fruit Stack',
    subtitle: 'casual · Game Studio',
    projectId: 'p1',
    url: `/motion-api/games/${overrides.projectId ?? 'p1'}/play/index.html`,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

describe('project artifact deduplication', () => {
  it('drops superseded building placeholders for the same game project and records redirect mapping', () => {
    const staleBuilding = gameArtifact('game:p1@1', {
      projectId: 'p1',
      buildPhase: 'building',
      playableRevision: '1',
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    const readyOld = gameArtifact('game:p1@4', {
      projectId: 'p1',
      buildPhase: 'ready',
      playableRevision: '4',
      createdAt: 2_000,
      updatedAt: 2_000,
      presentedAt: 2_000,
    });
    const readyNew = gameArtifact('game:p2@7', {
      projectId: 'p2',
      buildPhase: 'ready',
      playableRevision: '7',
      createdAt: 2_100,
      updatedAt: 2_100,
      presentedAt: 2_100,
      previewUrl: '/motion-api/games/p2/play/assets/cover.png',
    });

    const { artifacts, replaced } = collapseSupersededProjectArtifacts([staleBuilding, readyOld, readyNew]);
    expect(artifacts.map(item => item.id)).toEqual(['game:p1@4', 'game:p2@7']);
    expect(replaced.get('game:p1@1')).toBe('game:p1@4');
    expect(replaced.size).toBe(1);
  });

  it('preserves completed cross-turn snapshots and newer follow-up building placeholders', () => {
    const turn1Ready = gameArtifact('game:p1@1', {
      projectId: 'p1',
      buildPhase: 'ready',
      playableRevision: '1',
      createdAt: 1_000,
      updatedAt: 1_000,
      presentedAt: 1_000,
    });
    const turn2Building = gameArtifact('game:p1@2', {
      projectId: 'p1',
      buildPhase: 'building',
      playableRevision: '2',
      createdAt: 5_000,
      updatedAt: 5_000,
    });
    const turn2Ready = gameArtifact('game:p1@4', {
      projectId: 'p1',
      buildPhase: 'ready',
      playableRevision: '4',
      createdAt: 9_000,
      updatedAt: 9_000,
      presentedAt: 9_000,
    });

    const whileBuilding = collapseSupersededProjectArtifacts([turn1Ready, turn2Building]);
    expect(whileBuilding.artifacts.map(item => item.id)).toEqual(['game:p1@1', 'game:p1@2']);
    expect(whileBuilding.replaced.size).toBe(0);

    const afterTurn2 = collapseSupersededProjectArtifacts([turn1Ready, turn2Building, turn2Ready]);
    expect(afterTurn2.artifacts.map(item => item.id)).toEqual(['game:p1@1', 'game:p1@4']);
    expect(afterTurn2.replaced.get('game:p1@2')).toBe('game:p1@4');
  });

  it('collapses duplicate building placeholders with identical timestamps without dropping both', () => {
    const first = gameArtifact('game:p1@alpha', {
      projectId: 'p1',
      buildPhase: 'building',
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    const second = gameArtifact('game:p1@beta', {
      projectId: 'p1',
      buildPhase: 'building',
      createdAt: 1_000,
      updatedAt: 1_000,
    });

    const result = collapseSupersededProjectArtifacts([first, second]);
    expect(result.artifacts.map(item => item.id)).toEqual(['game:p1@beta']);
    expect(result.replaced.get('game:p1@alpha')).toBe('game:p1@beta');
  });

  it('deduplicates same-turn project artifacts by (kind, projectId) keeping the strongest latest revision', () => {
    const oldRev = gameArtifact('game:p1@1', {
      projectId: 'p1',
      buildPhase: 'building',
      playableRevision: '1',
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    const readyRev = gameArtifact('game:p1@4', {
      projectId: 'p1',
      buildPhase: 'ready',
      playableRevision: '4',
      createdAt: 2_000,
      updatedAt: 2_000,
      presentedAt: 2_000,
    });
    const newerReadyRev = gameArtifact('game:p1@5', {
      projectId: 'p1',
      buildPhase: 'ready',
      playableRevision: '5',
      createdAt: 2_500,
      updatedAt: 2_500,
      presentedAt: 2_500,
    });
    const imageAsset: SuperAgentArtifact = {
      id: 'asset:img-1:v1',
      kind: 'asset-image',
      assetId: 'img-1',
      versionId: 'v1',
      title: 'Cover',
      url: '/motion-api/assets/img-1/versions/v1/media',
      createdAt: 2_100,
      updatedAt: 2_100,
    };

    const deduped = dedupeTurnProjectArtifacts([oldRev, imageAsset, readyRev, newerReadyRev]);
    expect(deduped.map(item => item.id)).toEqual(['game:p1@5', 'asset:img-1:v1']);
  });

  it('deduplicates workspace pilot-asset media cards superseded by an archived library asset in the same turn', () => {
    const pilotImg: SuperAgentArtifact = {
      id: 'pilot-asset:chat-1:assets/wabi-sabi-lamp-hero-16x9.png',
      kind: 'asset-image',
      title: 'Wabi-sabi plaster desk lamp — 16:9 product image',
      filePath: 'assets/wabi-sabi-lamp-hero-16x9.png',
      previewUrl: '/cloud-api/super-agent/file-content?path=assets/wabi-sabi-lamp-hero-16x9.png',
      url: '/cloud-api/super-agent/file-content?path=assets/wabi-sabi-lamp-hero-16x9.png',
      createdAt: 1_000,
      updatedAt: 1_000,
    };
    const archivedImg: SuperAgentArtifact = {
      id: 'asset:ab1ea84e:v1',
      kind: 'asset-image',
      assetId: 'ab1ea84e',
      versionId: 'v1',
      title: 'wabi-sabi-lamp-hero-16x9',
      url: '/motion-api/assets/ab1ea84e/versions/v1/file',
      createdAt: 1_200,
      updatedAt: 1_200,
    };
    const distinctImg: SuperAgentArtifact = {
      id: 'pilot-asset:chat-1:assets/another-angle.png',
      kind: 'asset-image',
      title: 'Another angle',
      filePath: 'assets/another-angle.png',
      url: '/cloud-api/super-agent/file-content?path=assets/another-angle.png',
      createdAt: 1_300,
      updatedAt: 1_300,
    };

    const singleTurn = dedupeTurnProjectArtifacts([pilotImg, archivedImg]);
    expect(singleTurn).toHaveLength(1);
    expect(singleTurn[0].id).toBe('asset:ab1ea84e:v1');
    expect(singleTurn[0].previewUrl).toBe(pilotImg.previewUrl);

    const multiTurn = dedupeTurnProjectArtifacts([pilotImg, archivedImg, distinctImg]);
    expect(multiTurn.map(item => item.id)).toEqual(['asset:ab1ea84e:v1', distinctImg.id]);
  });

  it('OPEND-8473: presentChatArtifacts collapses duplicate pilot-asset and archived library media tabs while preserving localized title', () => {
    const pilotVideo: SuperAgentArtifact = {
      id: 'pilot-asset:chat-1:assets/kitten-play-ball.mp4',
      kind: 'asset-video',
      title: '小猫玩球',
      filePath: 'assets/kitten-play-ball.mp4',
      previewUrl: '/cloud-api/super-agent/file-content?path=assets/kitten-play-ball.mp4',
      url: '/cloud-api/super-agent/file-content?path=assets/kitten-play-ball.mp4',
      createdAt: 1_000,
      updatedAt: 1_000,
    };
    const archivedVideo: SuperAgentArtifact = {
      id: 'asset:vid-1:v1',
      kind: 'asset-video',
      assetId: 'vid-1',
      versionId: 'v1',
      title: 'kitten-play-ball',
      url: '/motion-api/assets/vid-1/versions/v1/file',
      createdAt: 1_200,
      updatedAt: 1_200,
    };
    const presented = presentChatArtifacts([pilotVideo, archivedVideo]);
    expect(presented.artifacts).toHaveLength(1);
    expect(presented.artifacts[0].id).toBe('asset:vid-1:v1');
    expect(presented.artifacts[0].title).toBe('小猫玩球');
    expect(presented.artifacts[0].assetId).toBe('vid-1');
    expect(presented.replaced.get(pilotVideo.id)).toBe(archivedVideo.id);
  });
});

describe('Motion export history', () => {
  const card = gameArtifact('export:one', {
    kind: 'motion-export', jobId: 'one', url: undefined, downloadUrl: apiUrl('exports/one/file'),
    archiveAssetId: 'asset', archiveVersionId: 'v', exportRequestedAt: '2026-01-01T00:00:00Z',
  });
  const asset = gameArtifact('video', { kind: 'asset-video', assetId: 'asset', versionId: 'v', sourceExportJobId: 'one' });
  it('retains exports and orders ISO and numeric requests independently of completion', () => {
    const next = { ...card, id: 'export:two', exportRequestedAt: Date.parse('2026-01-02'), createdAt: 10 };
    const other = { ...card, id: 'other', projectId: 'p2' };
    const all = [next, card, other];
    expect(presentChatArtifacts(all).artifacts).toEqual(all);
    const meta = computeMotionExportVersionMeta(all);
    expect(meta.get(card.id)).toEqual({ versionNumber: 1, totalVersions: 2, isLatest: false });
    expect(meta.get(next.id)?.isLatest).toBe(true);
    expect(meta.get(other.id)?.totalVersions).toBe(1);
  });
  it('requires exact consistent evidence and an available export in this turn', () => {
    const filter = (a: Partial<SuperAgentArtifact>, e: Partial<SuperAgentArtifact> = {}) =>
      filterDuplicateTurnExportAssets([{ ...card, ...e }], [{ ...asset, ...a }], new Set());
    expect(filter({})).toEqual([]);
    expect(filter({ sourceExportJobId: undefined })).toEqual([]);
    expect(filter({ versionId: undefined })).toEqual([]);
    expect(filter({ versionId: 'other' })).toHaveLength(1);
    expect(filter({ sourceExportJobId: 'other' })).toHaveLength(1);
    expect(filter({ sourceExportJobId: undefined, versionId: undefined })).toHaveLength(1);
    expect(filter({ sourceExportJobId: 'other', assetId: 'other' })).toHaveLength(1);
    expect(filter({ kind: 'asset-audio' })).toHaveLength(1);
    expect(filter({}, { exportAvailable: false })).toHaveLength(1);
    expect(filter({}, { downloadUrl: undefined, jobId: undefined })).toHaveLength(1);
    expect(filterDuplicateTurnExportAssets([card], [asset], new Set([card.id]))).toEqual([asset]);
    expect(filterDuplicateTurnExportAssets([], [asset], new Set())).toEqual([asset]);
  });
});

it('hides only confirmed archived Motion projects and makes restored projects visible', () => {
  const project = gameArtifact('main', { kind: 'motion-project', projectId: 'main' });
  const reference = { ...project, id: 'ref', projectId: 'ref', title: 'Working copy' };
  const cards = [project, reference];
  const change = (trashed: boolean, status: 'failed' | 'completed' = 'completed') => ({
    id: String(trashed), role: 'tool' as const, text: '', createdAt: 5,
    toolEvent: { callId: 'call', tool: 'opendesign_project_write', label: 'Change', status,
      outputPreview: JSON.stringify({ studio: 'motion', projectId: 'ref', trashed }) },
  });
  expect(presentChatArtifacts(cards, [change(true)]).artifacts).toEqual([project]);
  expect(presentChatArtifacts(cards, [change(true), change(false)]).artifacts).toEqual(cards);
  expect(presentChatArtifacts(cards, [change(true, 'failed')]).artifacts).toEqual(cards);
});
