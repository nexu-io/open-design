import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, vi } from 'vitest';
import type { CanvasDocument, ProjectMetadata } from '../../../opentv-shared/types';
import { api } from '../../web/src/api/client';
import { initializeStore, useAppStore as store } from '../../web/src/store/useAppStore';

let app: ReturnType<typeof initializeStore>;
beforeEach(() => {
  app = initializeStore({ get: () => null, set() {} });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.dispose();
});

const doc = (projectId: string, id = 'a'): CanvasDocument => ({
  projectId, id, name: id, revision: '1', nodes: [], edges: [],
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
});
const project = (id: string): ProjectMetadata => ({
  id, name: id, kind: 'short-drama', rootDir: id, aspectRatio: '9:16', activeCanvasId: 'a',
  canvases: [], totalCostUsd: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
});
const history = [{ nodes: [], edges: [] }];

test('closing tabs evicts their own saved canvases and history, including after a delayed save', async () => {
  const { canvasSaves } = app;
  const canvases = {
    'p:a': doc('p'), 'p:b': doc('p', 'b'), 'p:c': doc('p', 'c'),
    'p:new': { ...doc('p', 'new'), revision: undefined }, 'pp:a': doc('pp'), 'q:a': doc('q'),
  };
  const histories = Object.fromEntries(Object.keys(canvases).map(key => [key, history]));
  store.setState({
    route: 'workspace', projects: ['p', 'pp', 'q'].map(project),
    activeProjectId: 'pp', activeCanvasId: 'a', openProjectIds: ['p', 'q', 'pp'],
    canvases, historyPast: histories, historyFuture: histories, canvasMediaHealth: { 'p:a': {}, 'pp:a': {} },
  });
  const { closeProjectTab, handleAppEvent } = store.getState();
  const write = Promise.withResolvers<void>();
  canvasSaves.enqueue('p:c', () => write.promise);
  const saving = canvasSaves.flush('p:c');
  assert.equal(closeProjectTab('p').wasActive, false);
  for (const field of ['canvases', 'historyPast', 'historyFuture'] as const) {
    assert.deepEqual(Object.keys(store.getState()[field]), ['p:c', 'p:new', 'pp:a', 'q:a']);
  }
  assert.equal(store.getState().getActiveCanvas(), canvases['pp:a']);
  assert.deepEqual(store.getState().canvasMediaHealth, { 'pp:a': {} });
  handleAppEvent({ type: 'canvas:updated', timestamp: canvases['p:a'].updatedAt, projectId: 'p', canvasId: 'a', payload: { canvas: doc('p') } });
  assert.equal(store.getState().canvases['p:a'], undefined);
  write.resolve();
  await saving;
  assert.equal(store.getState().canvases['p:c'], undefined);
  assert.equal(store.getState().historyPast['p:c'], undefined);
  assert.deepEqual(closeProjectTab('pp'), { wasActive: true, nextProjectId: 'q', nextCanvasId: 'a' });
  assert.equal(store.getState().canRedo, true);
  assert.equal(store.getState().getActiveCanvas(), canvases['q:a']);
  assert.equal(store.getState().historyFuture['pp:a'], undefined);
  closeProjectTab('q');
  assert.equal(store.getState().route, 'home');
  assert.deepEqual(Object.keys(store.getState().canvases), ['p:new']);
});

test('only eight saved inactive canvases without history survive, based on actual visits', async () => {
  const { canvasSaves } = app;
  const write = Promise.withResolvers<void>();
  canvasSaves.enqueue('dirty:a', () => write.promise);
  store.setState({ canvases: { 'dirty:a': doc('dirty') }, openProjectIds: ['dirty'] });
  function visit(id: string) {
    const s = store.getState();
    const key = id + ':a';
    store.setState({
      activeProjectId: id, activeCanvasId: 'a', openProjectIds: [...new Set([...s.openProjectIds, id])],
      canvases: { ...s.canvases, [key]: doc(id) },
      historyPast: { ...s.historyPast, [key]: [] }, historyFuture: { ...s.historyFuture, [key]: [] },
    });
  }
  for (let i = 0; i < 9; i++) visit(String(i));
  visit('0');
  visit('9');
  assert.ok(store.getState().canvases['0:a']);
  assert.equal(store.getState().canvases['1:a'], undefined);
  for (let i = 10; i < 40; i++) visit(String(i));
  const state = store.getState();
  assert.equal(state.getActiveCanvas()?.projectId, '39');
  assert.ok(state.canvases['dirty:a']);
  assert.equal(Object.keys(state.canvases).length, 10);
  for (const field of ['historyPast', 'historyFuture'] as const) {
    assert.equal(Object.keys(state[field]).length, 9);
    assert.equal(state[field]['1:a'], undefined);
  }
  write.resolve();
  await canvasSaves.flushAll();
  assert.equal(Object.keys(store.getState().canvases).length, 9);
});

test('ten open tabs keep undo and redo across visits and save notifications until closed', async () => {
  const { canvasSaves } = app;
  const ids = Array.from({ length: 10 }, (_, i) => String(i));
  store.setState({ route: 'workspace', projects: ids.map(project) });
  for (const id of ids) {
    if (id === '9') store.setState({ activeProjectId: '0' });
    const s = store.getState();
    const key = id + ':a';
    store.setState({
      activeProjectId: id, activeCanvasId: 'a', openProjectIds: [...s.openProjectIds, id],
      canvases: { ...s.canvases, [key]: doc(id) },
      historyPast: { ...s.historyPast, [key]: id === '2' ? [] : history },
      historyFuture: { ...s.historyFuture, [key]: id === '3' ? [] : history },
    });
  }
  // Fill the LRU too, so even a tab with only one stack must be protected.
  const siblings = Object.fromEntries(ids.slice(0, 8).map(id => [id + ':b', doc(id, 'b')]));
  store.setState({ canvases: { ...store.getState().canvases, ...siblings } });
  canvasSaves.enqueue('9:a', async () => {});
  await canvasSaves.flush('9:a');
  assert.equal(Object.keys(store.getState().canvases).length, 18);
  for (const id of ids.reverse()) {
    const s = store.getState();
    const key = id + ':a';
    assert.equal(s.getActiveCanvas()?.projectId, id);
    assert.equal(s.historyPast[key].length, id === '2' ? 0 : 1);
    assert.equal(s.historyFuture[key].length, id === '3' ? 0 : 1);
    s.closeProjectTab(id);
    for (const field of ['canvases', 'historyPast', 'historyFuture'] as const) {
      assert.equal(store.getState()[field][key], undefined);
    }
  }
  assert.deepEqual(store.getState().canvases, {});
});

test('reconnect refreshes assets immediately, defers the canvas during edits and ignores late reads after close', async () => {
  const initial = doc('p');
  const refreshProjectAssets = vi.fn(async () => {});
  store.setState({
    route: 'workspace', activeProjectId: 'p', activeCanvasId: 'a', openProjectIds: ['p'],
    canvases: { 'p:a': initial }, loadAgentTasks: async () => {}, loadSessions: async () => {},
    refreshCanvasMediaHealth: async () => ({}), refreshProjectJobs: async () => {}, refreshProjectAssets,
  });
  const { handleAppEvent, getActiveCanvas } = store.getState();
  const remote = { ...initial, revision: '2' };
  const read = vi.spyOn(api, 'getCanvas').mockResolvedValue(remote);
  const connected = { type: 'connected', timestamp: initial.updatedAt } as const;
  handleAppEvent({ ...connected, payload: { graceful: true } });
  assert.deepEqual(refreshProjectAssets.mock.calls, []);
  assert.equal(read.mock.calls.length, 0);
  app.canvasSaves.enqueue('p:a', async () => {});
  handleAppEvent(connected);
  assert.deepEqual(refreshProjectAssets.mock.calls, [['p']]);
  assert.equal(read.mock.calls.length, 0);
  await app.canvasSaves.flushAll();
  assert.deepEqual(read.mock.calls, [['p', 'a']]);
  assert.equal(getActiveCanvas(), remote);
  const response = Promise.withResolvers<CanvasDocument>();
  read.mockReturnValueOnce(response.promise);
  handleAppEvent(connected);
  store.getState().closeProjectTab('p');
  response.resolve(remote);
  await response.promise;
  assert.deepEqual(store.getState().canvases, {});
});
