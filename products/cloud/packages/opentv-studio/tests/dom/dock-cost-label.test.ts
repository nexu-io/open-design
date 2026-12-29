import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CanvasDocument, CanvasNode, ModelDescriptor } from '../../../opentv-shared/types.ts';
import { rememberCanvasBase } from '../../web/src/store/canvasBase.ts';
import { ApiError } from '../../web/src/api/job-poll.ts';
import { resolveAudioEstimateTextForGraph } from '../../../../services/opentv-api/server/cloud/pilot/quotes.ts';
import { prepareMediaEstimateSpec } from '../../../../services/opentv-api/server/cloud/pilot/media.ts';
import { draftAudioQuoteText, useDockCostLabel } from '../../web/src/components/canvas/useDockCostLabel.ts';

const mocks = vi.hoisted(() => ({
  preview: vi.fn(), estimate: vi.fn(),
  workspace: { id: 'ws', generation: 1, controller: new AbortController() },
}));
vi.mock('@/api/cloud', () => ({ cloudScope: () => mocks.workspace, isCloud: () => true }));
vi.mock('@/api/client', () => ({ api: { previewQuote: mocks.preview } }));
vi.mock('@/api/transport', () => ({ apiFetch: mocks.estimate }));
vi.mock('@/store/useAppStore', () => ({
  useAppStore: (select: Function) => select({
    locale: 'en-US', activeProjectId: 'p', projectAssets: {}, getActiveProject: () => undefined,
  }),
}));
vi.mock('../../web/src/components/canvas/nodeModelAvailability.ts', () => ({}));

const model = { id: 'opendesign:demo' } as ModelDescriptor;
const image = { id: 'n', type: 'image', position: { x: 0, y: 0 }, data: { model: model.id, resolution: '1K' } } as CanvasNode;
function snapshot(nodes = [image], revision = '1', id = 'c', edges: CanvasDocument['edges'] = []) {
  const doc = { nodes, revision, id, projectId: 'p', edges } as CanvasDocument;
  rememberCanvasBase(undefined, doc);
  return doc;
}
function Probe({ canvas }: { canvas: CanvasDocument }) {
  return useDockCostLabel({
    canvas, node: canvas.nodes[0], models: [model], model, modelId: model.id,
    catalogReady: true, blocked: false, atlasHasApiKey: false, promptLength: 5,
  });
}
let root: Root;
let container: HTMLElement;
const render = (canvas: CanvasDocument) => act(() => { root.render(createElement(Probe, { canvas })); });
const tick = (ms = 160) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  mocks.workspace = { id: 'ws', generation: 1, controller: new AbortController() };
  mocks.preview.mockReset().mockResolvedValue({ baselineCost: '4000' });
  mocks.estimate.mockReset().mockImplementation(async () => Response.json({ credits: 1200, costUsd: 0.12 }));
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('ignores a late saved response after a fast node switch', async () => {
  const old = Promise.withResolvers<{ baselineCost: string }>();
  mocks.preview.mockReturnValueOnce(old.promise);
  render(snapshot());
  await tick();
  render(snapshot([{ ...image, id: 'other' }]));
  await tick();
  expect(container.textContent).toBe('$0.40');
  await act(async () => old.resolve({ baselineCost: '8000' }));
  expect(container.textContent).toBe('$0.40');
});

it.each(['workspace', 'canvas'])('clears prices immediately on a %s switch', async change => {
  render(snapshot());
  await tick();
  expect(container.textContent).toBe('$0.40');
  if (change === 'workspace') mocks.workspace = { id: 'other', generation: 2, controller: new AbortController() };
  render(snapshot([image], '1', change === 'canvas' ? 'other' : 'c'));
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it('keeps failed previews blank without falling back to a draft price', async () => {
  mocks.preview.mockRejectedValueOnce(new Error('unavailable'));
  render(snapshot());
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  expect(mocks.estimate).not.toHaveBeenCalled();
  expect(container.textContent).toBe('');
});

it('keeps a saved total across dragging, unrelated edits and autosave', async () => {
  const base = snapshot([image, { ...image, id: 'other' }]);
  render(base);
  await tick();
  const moved = { ...image, position: { x: 100, y: 90 } };
  const draft = { ...base, nodes: [moved, { ...base.nodes[1], data: { resolution: '4K' } }] };
  rememberCanvasBase(base, draft);
  render(draft);
  expect(container.textContent).toBe('$0.40');
  await tick();
  render(snapshot(draft.nodes, '2'));
  expect(container.textContent).toBe('$0.40');
  await tick();
  expect(mocks.estimate).not.toHaveBeenCalled();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
});

it('reuses recent selections, but refreshes expired quotes', async () => {
  const first = snapshot();
  render(first);
  await tick();
  render(snapshot([{ ...image, id: 'other' }]));
  await tick();
  render(first);
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  await tick(31_000);
  expect(mocks.preview).toHaveBeenCalledTimes(3);
});

it('invalidates the total before a price edit is saved and requests the new revision', async () => {
  const base = snapshot();
  render(base);
  await tick();
  const draft = { ...base, nodes: [{ ...image, data: { ...image.data, resolution: '4K' } }] };
  rememberCanvasBase(base, draft);
  render(draft);
  expect(container.textContent).toBe('');
  await tick();
  expect(container.textContent).toBe('Est. $0.12');
  render(snapshot(draft.nodes, '2'));
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenLastCalledWith('p', expect.objectContaining({ expectedRevision: '2' }), expect.anything());
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it('invalidates on upstream speech edits and link removal', async () => {
  const audio = { ...image, type: 'audio' as const };
  const source = { ...image, id: 'src', type: 'text' as const, data: { outputText: 'Hello' } };
  const edges = [{ id: 'e', source: 'src', target: 'n' }];
  render(snapshot([audio, source], '1', 'c', edges));
  await tick();
  render(snapshot([audio, { ...source, data: { outputText: 'Hello world' } }], '2', 'c', edges));
  expect(container.textContent).toBe('');
  await tick();
  render(snapshot([audio, source], '3'));
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(3);
});

it('does not submit a draft with more than 32 images or show a capped price', async () => {
  const inputAssets = Array.from({ length: 33 }, (_, i) => ({
    id: String(i), name: String(i), kind: 'image' as const, relativePath: i + '.png', createdAt: '',
  }));
  render({ ...snapshot(), nodes: [{ ...image, data: { ...image.data, inputAssets } }] });
  await tick();
  expect(mocks.estimate).not.toHaveBeenCalled();
  expect(container.textContent).toBe('');
});

it.each(['image', 'video'] as const)('uses only explicit quote inputs for %s draft references', async type => {
  const inputAssets = [{ id: 'a', name: 'a', kind: type, relativePath: 'a', durationSec: 8, createdAt: '' }];
  const data = { ...image.data, inputAssets, durationSec: 5, mode: type === 'video' ? 'video-to-video' : 'image-to-image' };
  const node = { ...image, type, data } as CanvasNode;
  render({ ...snapshot(), nodes: [node] });
  await tick();
  const body = JSON.parse(mocks.estimate.mock.calls[0][1].body);
  expect(body.inputImages).toBeUndefined();
  expect(body.inputVideoSeconds).toBeUndefined();
  render({ ...snapshot(), nodes: [{ ...node, data: { ...node.data, inputImages: 2, inputVideoSeconds: 6 } }] });
  await tick();
  const explicit = JSON.parse(mocks.estimate.mock.calls[1][1].body);
  expect(explicit.inputImages).toBe(2);
  if (type === 'video') expect(explicit.inputVideoSeconds).toBe(6);
});

it('clears a draft price on canvas change even for identical estimate payloads', async () => {
  render({ ...snapshot() });
  await tick();
  expect(container.textContent).toBe('Est. $0.12');
  render({ ...snapshot(), id: 'another' });
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.estimate).toHaveBeenCalledTimes(2);
});

it('uses the latest revision during debounce and shares an in-flight quote on reselection', async () => {
  const pending = Promise.withResolvers<{ baselineCost: string }>();
  mocks.preview.mockReturnValueOnce(pending.promise);
  render(snapshot());
  await tick(100);
  render(snapshot([image], '2'));
  await tick(60);
  expect(mocks.preview).toHaveBeenCalledWith('p', expect.objectContaining({ expectedRevision: '2' }), expect.anything());
  render(snapshot([{ ...image, id: 'other' }]));
  await tick();
  render(snapshot([image], '2'));
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  await act(async () => pending.resolve({ baselineCost: '1800' }));
  expect(container.textContent).toBe('$0.18');
});

it('does not reuse a failed preview on a later selection', async () => {
  mocks.preview.mockRejectedValueOnce(new Error('unavailable'));
  render(snapshot());
  await tick();
  render(snapshot([{ ...image, id: 'other' }]));
  await tick();
  render(snapshot());
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(3);
  expect(container.textContent).toBe('$0.40');
});

it('invalidates a saved quote when the batch size changes', async () => {
  render(snapshot());
  await tick();
  render(snapshot([{ ...image, data: { ...image.data, batchCount: 4 } }], '2'));
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

const conflict = () => new ApiError('Canvas changed', 409, { error: 'REVISION_CONFLICT' });

it('recovers a conflicted preview once the saved revision advances', async () => {
  mocks.preview.mockRejectedValueOnce(conflict());
  render(snapshot());
  await tick();
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  render(snapshot([image], '2'));
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(mocks.preview).toHaveBeenLastCalledWith('p', expect.objectContaining({ expectedRevision: '2' }), expect.anything());
  expect(container.textContent).toBe('$0.40');
});

it('recovers when a newer revision arrives before the old request rejects', async () => {
  const pending = Promise.withResolvers<{ baselineCost: string }>();
  mocks.preview.mockReturnValueOnce(pending.promise);
  render(snapshot([image], '9'));
  await tick();
  render(snapshot([image], '10'));
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  await act(async () => pending.reject(conflict()));
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(container.textContent).toBe('$0.40');
});

it('keeps a successful price across revision changes without a new request', async () => {
  render(snapshot());
  await tick();
  render(snapshot([image], '2'));
  expect(container.textContent).toBe('$0.40');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
});

it('limits repeated revision conflicts to one retry per preview', async () => {
  mocks.preview.mockRejectedValue(conflict());
  for (const revision of ['1', '2', '3', '4']) {
    render(snapshot([image], revision));
    await tick();
  }
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(container.textContent).toBe('');
});

it.each([new ApiError('Other conflict', 409, { error: 'QUOTE_CHANGED' }), new ApiError('Unavailable', 503)])
  ('does not retry %s on revision changes', async error => {
    mocks.preview.mockRejectedValue(error);
    render(snapshot());
    await tick();
    render(snapshot([image], '2'));
    await tick();
    expect(mocks.preview).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe('');
  });

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

it('expires a hidden price without polling and resumes only once when visible', async () => {
  render(snapshot());
  await tick();
  expect(container.textContent).toBe('$0.40');
  setVisibility('hidden');
  await tick(95_000);
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  expect(container.textContent).toBe('');
  const next = Promise.withResolvers<{ baselineCost: string }>();
  mocks.preview.mockReturnValueOnce(next.promise);
  setVisibility('visible');
  setVisibility('visible');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(container.textContent).toBe('');
  await act(async () => next.resolve({ baselineCost: '5400' }));
  expect(container.textContent).toBe('$0.54');
});

it('defers an initially hidden request and keeps an unexpired price on a short tab switch', async () => {
  setVisibility('hidden');
  render(snapshot());
  await tick(31_000);
  expect(mocks.preview).not.toHaveBeenCalled();
  setVisibility('visible');
  await tick();
  setVisibility('hidden');
  await tick(1_000);
  setVisibility('visible');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  expect(container.textContent).toBe('$0.40');
});

it('clears a stale price on return even if the browser suspended its expiry timer', async () => {
  render(snapshot());
  await tick();
  setVisibility('hidden');
  vi.setSystemTime(Date.now() + 35_000);
  setVisibility('visible');
  expect(container.textContent).toBe('');
  await tick();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it.each([
  [{ dialogueText: '  Hi 🌙 ', prompt: 'unused' }, 'Hi 🌙'],
  [{ prompt: 'Local only' }, 'Local only'],
  [{ text: 'Legacy text' }, 'Legacy text'],
  [{}, 'First\nSecond\nShot: Forest: "Run"'],
] as const)('counts the same speech text as a saved quote for %j', async (data, expected) => {
  const audio = { ...image, type: 'audio' as const, data: { model: 'byteplus-tts', ...data } };
  const nodes = [
    audio,
    { ...image, id: 'b', type: 'text', data: { prompt: 'Second' } },
    { ...image, id: 'a', type: 'director', data: { outputText: 'First', prompt: 'unused' } },
    { ...image, id: 's', type: 'script', data: { scriptShots: [{ title: 'Shot', scene: 'Forest', dialogue: 'Run' }] } },
  ] as CanvasNode[];
  const canvas = snapshot(nodes, '1', 'c', ['a', 'b', 's'].map(source => ({ id: source, source, target: 'n' })));
  const upstream = resolveAudioEstimateTextForGraph(canvas, audio);
  const saved: Record<string, unknown> = { ...audio.data, nodeType: 'audio', ...(upstream ? { prompt: upstream } : {}) };
  const quote = prepareMediaEstimateSpec(saved, {});
  const savedText = String(saved.dialogueText ?? saved.prompt ?? saved.text ?? '').trim();
  expect(savedText).toBe(expected);
  expect(draftAudioQuoteText(audio, canvas)).toBe(savedText);
  expect(quote.amrBody?.input_characters).toBe(Array.from(expected).length);
  render({ ...canvas });
  await tick();
  const body = JSON.parse(mocks.estimate.mock.calls[0][1].body);
  expect(body.inputCharacters).toBe(quote.amrBody?.input_characters);
  expect(body).not.toHaveProperty('dialogueText');
  expect(body).not.toHaveProperty('prompt');
});
