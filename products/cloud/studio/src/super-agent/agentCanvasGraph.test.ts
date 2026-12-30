import { expect, it } from 'vitest';
import { emptyAgentCanvas, parseAgentCanvas } from '../../../shared/agent-canvas';
import { summarizeSuperAgentChat, type SuperAgentArtifact, type SuperAgentChat } from '../../../shared/super-agent';
import { agentCanvasGraph } from './agentCanvasGraph';

const make = (id: string, kind: SuperAgentArtifact['kind'], createdAt: number): SuperAgentArtifact =>
  ({ id, kind, createdAt, updatedAt: createdAt, title: id, assetId: id, versionId: 'v1' });
const photo = make('photo', 'asset-image', 2);
const video = make('film', 'asset-video', 4);
const chat: SuperAgentChat = {
  id: 'demo', title: 'Demo', permissionMode: 'auto', engine: 'pilot', approvals: [], state: 'idle',
  createdAt: 1, updatedAt: 10, messages: [
    { id: 'u1', role: 'user', text: 'Photo', createdAt: 1 },
    { id: 'u2', role: 'user', text: 'Animate', createdAt: 3, attachments: [
      { id: 'photo', title: 'Photo', kind: 'asset', modality: 'image', versionId: 'v1' },
    ] },
    { id: 'a2', role: 'assistant', text: '', artifactIds: ['film'], createdAt: 4 },
    { id: 'u3', role: 'user', text: 'Audio', createdAt: 5 },
  ], artifacts: [photo, video, make('music', 'asset-audio', 6)],
};

it('uses only media nodes with attachment provenance and restores saved positions', () => {
  const mixed = { ...chat, artifacts: [...chat.artifacts, make('site','web',5), make('design','design-project',6),
    make('game','game-project',7), make('clip','motion-project',8), { ...photo, id: 'alias' }] };
  const { nodes, edges, media } = agentCanvasGraph(mixed, { positions: [{ id: 'photo', x: 5, y: 7 }], edges: [] });
  expect(nodes.map(n => n.type)).toEqual(['image','video','audio']);
  expect(nodes[0].position).toEqual({ x: 5, y: 7 });
  expect(nodes[1].position.x).toBeGreaterThan(nodes[0].position.x);
  expect(edges).toMatchObject([{ source: 'photo', target: 'film' }]);
  expect(media.get('photo')?.resource).toMatchObject({ id: 'photo', versionId: 'v1' });
});

it('reconciles media in progress with the final artifact without duplication', () => {
  const turnActivity = { phase: 'tool' as const, startedAt: 3, updatedAt: 4, liveMediaJobs: [
    { id: 'j', modality: 'video' as const, title: 'Video', artifactId: 'film', state: 'running' as const, startedAt: 4, updatedAt: 4 },
  ] };
  const before = agentCanvasGraph({ ...chat, turnActivity, artifacts: [photo] }, emptyAgentCanvas());
  const after = agentCanvasGraph({ ...chat, turnActivity, artifacts: [photo,video] }, emptyAgentCanvas());
  expect(before.nodes[1].data.status).toBe('running');
  expect(after.nodes).toHaveLength(2);
  expect(after.nodes[1].position).toEqual(before.nodes[1].position);
  expect(after.nodes[1].data.status).toBe('completed');
});

it('keeps ordinary conversations separate and validates stored graph edits', () => {
  expect(summarizeSuperAgentChat(chat).hasCanvas).toBeUndefined();
  expect(summarizeSuperAgentChat({ ...chat, canvas: emptyAgentCanvas() }).hasCanvas).toBe(true);
  expect(() => parseAgentCanvas({ positions: [{ id: 'i', x: Infinity, y: 1 }], edges: [] })).toThrow();
  expect(() => parseAgentCanvas({ positions: [], edges: [{ source: 'i', target: 'i' }] })).toThrow();
  const layout = parseAgentCanvas({ positions: [], edges: [{ source: 'music', target: 'film', url: 'ignored' }] });
  expect(layout.edges[0]).toEqual({ source: 'music', target: 'film' });
  expect(agentCanvasGraph(chat, layout).edges).toHaveLength(2);
});

it('only infers a legacy animation link when the previous image is unambiguous', () => {
  const messages = [chat.messages[0], { ...chat.messages[1], text: '你能让这个小狗动起来吗', attachments: [] }];
  const legacy = { ...chat, messages, artifacts: [photo, video] };
  expect(agentCanvasGraph(legacy, emptyAgentCanvas()).edges).toMatchObject([{ source: 'photo', target: 'film' }]);
  expect(agentCanvasGraph({ ...legacy, artifacts: [...legacy.artifacts, make('cat', 'asset-image', 2)] },
    emptyAgentCanvas()).edges).toEqual([]);
  expect(agentCanvasGraph({ ...legacy, artifacts: [photo, { ...video, canvasGeneration: { id: 'run', sourceIds: [] } }] },
    emptyAgentCanvas()).edges).toEqual([]);
});
