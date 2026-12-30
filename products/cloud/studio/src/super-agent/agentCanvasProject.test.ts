// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { emptyAgentCanvas, parseAgentCanvas } from '../../../shared/agent-canvas';
import { summarizeSuperAgentChat, type SuperAgentChat } from '../../../shared/super-agent';
import { isAgentMediaPath } from '../../../packages/opentv-shared/agent-canvas-media';
import { gameFetch } from '../gameHostBoundary/api';
import { editorMedia, openCanvasEditor } from './agentCanvasProject';

vi.mock('../gameHostBoundary/api', () => ({ gameFetch: vi.fn(), gameResourceUrl: (path: string) => path }));
vi.mock('./superAgentClient', () => ({ superAgentCacheOwner: () => 'cloud:user|1' }));

const editor = { projectId: 'p', canvasId: 'c', workspaceId: 'w' };
const chat: SuperAgentChat = {
  id: 'test-canvas', title: 'Demo', permissionMode: 'auto', engine: 'pilot', approvals: [], state: 'idle',
  createdAt: 1, updatedAt: 10, messages: [
    { id: 'u', role: 'user', text: 'Animate', createdAt: 2, attachments: [
      { id: 'a', kind: 'asset', title: 'Original', modality: 'image', versionId: 'v' },
    ] },
  ], artifacts: [
    { id: 'photo', kind: 'asset-image', title: 'Original', assetId: 'a', versionId: 'v', createdAt: 1, updatedAt: 1 },
    { id: 'film', kind: 'asset-video', title: 'Film', assetId: 'b', versionId: 'v2', createdAt: 3, updatedAt: 3 },
    { id: 'site', kind: 'web', title: 'Site', createdAt: 4, updatedAt: 4 },
  ],
};

it('coalesces editor opens and keeps the provisioned project after a failed chat update', async () => {
  vi.mocked(gameFetch).mockResolvedValueOnce(Response.json({ project: { id: 'p' }, canvas: { id: 'c' } }));
  const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const open = () => openCanvasEditor('cloud:user|1', chat, 'w', emptyAgentCanvas(), save);
  const first = open();
  expect(open()).toBe(first);
  await expect(first).rejects.toThrow('offline');
  await expect(open()).resolves.toEqual(editor);
  expect(gameFetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(vi.mocked(gameFetch).mock.calls[0][1]?.body))).toMatchObject({ creationSource: 'home' });
  expect(save).toHaveBeenLastCalledWith({ ...emptyAgentCanvas(), editor });
  await expect(openCanvasEditor('wrong', chat, 'w', emptyAgentCanvas(), save)).rejects.toThrow('Account changed');
});

it('keeps pinned references and lineage while excluding non-media outputs', () => {
  const canvas = parseAgentCanvas({ positions: [{ id: 'photo', x: 8, y: 4 }], edges: [], editor });
  expect(summarizeSuperAgentChat({ ...chat, canvas }).canvasProjectId).toBe('p');
  expect(() => parseAgentCanvas({ ...canvas, editor: { ...editor, projectId: '../p' } })).toThrow();
  const { media, references, keyForArtifact } = editorMedia(chat, canvas);
  expect(media.map(item => item.type)).toEqual(['image', 'video']);
  expect(keyForArtifact('photo')).toBe(media[0].key);
  expect(keyForArtifact('film')).toBe(media[1].key);
  expect(keyForArtifact('site')).toBeUndefined();
  expect(media[0].position).toEqual({ x: 8, y: 4 });
  expect(media[1].inputs).toEqual([media[0].key]);
  expect(references.get(media[0].key)).toMatchObject({ kind: 'asset', id: 'a', versionId: 'v' });
});

it('only permits scoped Studio file reads for media transfers', () => {
  expect(isAgentMediaPath('/cloud-api/super-agent/file-content?path=assets%2Fpic.png&raw=1&chatId=a')).toBe(true);
  expect(isAgentMediaPath('/cloud-api/super-agent/file-content?path=x')).toBe(false);
  expect(isAgentMediaPath('/cloud-api/super-agent/uploads/%2e%2e/other')).toBe(false);
  expect(isAgentMediaPath('https://example.com/private')).toBe(false);
  expect(isAgentMediaPath('/motion-api/games/p/play/assets/%2e%2e/file.png')).toBe(false);
  expect(isAgentMediaPath('/motion-api/games/p/play/assets/index.html')).toBe(false);
  expect(isAgentMediaPath('/motion-api/design/projects/p/exports/e?download=0')).toBe(false);
});

it('includes standalone media delivered beside design and game projects but excludes code and documents', () => {
  const base = { title: 'Cover', createdAt: 4, updatedAt: 4 };
  const { media } = editorMedia({ ...chat, artifacts: [
    { ...base, id: 'd', kind: 'design-project' },
    { ...base, id: 'png', kind: 'workspace-file', filePath: 'cover.png',
      downloadUrl: '/motion-api/design/projects/p/exports/e?download=1' },
    { ...base, id: 'g', kind: 'game-project' },
    { ...base, id: 'music', kind: 'asset-audio', capabilityId: 'music',
      url: '/motion-api/games/p/play/assets/audio/theme.mp3?v=123', filePath: 'assets/audio/theme.mp3' },
    { ...base, id: 'code', kind: 'workspace-file', mimeType: 'text/javascript', filePath: 'app.js' },
    { ...base, id: 'pdf', kind: 'workspace-file', mimeType: 'application/pdf', filePath: 'cover.pdf' },
  ] }, emptyAgentCanvas());
  expect(media).toMatchObject([
    { type: 'image', mimeType: 'image/png', path: '/motion-api/design/projects/p/exports/e?download=1' },
    { type: 'audio', audioKind: 'music', path: '/motion-api/games/p/play/assets/audio/theme.mp3?v=123' },
  ]);
});

it('offers missing results on restore and connects a newly generated file even on a text-only turn', () => {
  const generated = { ...chat.artifacts[1], id: 'new', createdAt: 1, assetId: undefined, versionId: undefined,
    canvasGeneration: { id: 'run', sourceIds: ['photo'] } };
  const result = editorMedia({ ...chat, messages: [], artifacts: [generated, chat.artifacts[0], chat.artifacts[1]] },
    { ...emptyAgentCanvas(), editor });
  expect(result.media).toHaveLength(3);
  expect(result.media[0].type).toBe('image');
  expect(result.media[1].type).toBe('video');
  expect(result.media[1].inputs).toEqual([result.media[0].key]);
  expect(editorMedia({ ...chat, artifacts: [] }, emptyAgentCanvas()).media).toEqual([]);
});

it('keeps independent Motion renders, merges the exact archive and pins the video when reattached', () => {
  const render = { id: 'export:j1', jobId: 'j1', kind: 'motion-export' as const, projectId: 'p',
    title: 'Film', createdAt: 3, updatedAt: 3, archiveAssetId: 'a1', archiveVersionId: 'v1' };
  const next = { ...render, id: 'export:j2', jobId: 'j2', createdAt: 4, archiveAssetId: 'b', archiveVersionId: 'v2' };
  const archive = { ...chat.artifacts[1], title: '15', sourceExportJobId: 'j2' };
  const music = { ...archive, kind: 'asset-audio' as const, id: 'music', assetId: 'sound', sourceExportJobId: undefined };
  const project = { ...render, kind: 'motion-project' as const, id: 'project' };
  const restored = { ...emptyAgentCanvas(), editor };
  for (const artifacts of [[project, music, render, next, archive], [archive, render, project, next, music]]) {
    const { media, keyForArtifact, references } = editorMedia({ ...chat, artifacts }, restored);
    expect(media.map(item => item.type).sort()).toEqual(['audio', 'video', 'video']);
    const videos = media.filter(item => item.type === 'video');
    expect(videos.map(v => v.title)).toEqual(['Film · V1', 'Film · V2']);
    expect(keyForArtifact('project')).toBeUndefined();
    expect(keyForArtifact(archive.id)).toBe(keyForArtifact(next.id));
    expect(references.get(videos[1].key)).toMatchObject({ kind: 'asset', id: 'b', versionId: 'v2', modality: 'video' });
    expect(references.get(videos[1].alternateKey!)).toEqual(references.get(videos[1].key));
    const beforeArchive = editorMedia({ ...chat, artifacts: [{ ...next, archiveAssetId: undefined, archiveVersionId: undefined }] }, restored);
    expect(beforeArchive.media[0].key).toBe(videos[1].key);
    expect(beforeArchive.media[0].needsLibraryReference).toBe(true);
    expect(videos[1].needsLibraryReference).toBe(false);
    expect(beforeArchive.media[0].path).toContain('/exports/j2/view');
  }
});
