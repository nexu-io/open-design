import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../web/src/api/client';
import { cloudWorkspaceReady, setCloudGuest, standaloneWorkspace, switchWorkspace } from '../../web/src/api/cloud';
import { canvasDocument, writeCloudCanvas, type CanvasRow } from '../../web/src/api/cloudCanvas';
import { apiFetch } from '../../web/src/api/transport';
import { canvasBase } from '../../web/src/store/canvasBase';
import { reconcileCanvas } from '../../web/src/store/reconcileCanvas';
import { canvasKey, initializeStore, retryCanvasSave, useAppStore, useCanvasSaveStatus } from '../../web/src/store/useAppStore';

const key = canvasKey('project', 'canvas');
const node = { id: 'image', type: 'image', data: { label: 'Image', batchCount: 2, prompt: 'original' } };
const base = canvasDocument('project', { id: 'canvas', revision: '1', graph: { nodes: [node] }, nodePositions: {} });
function result(revision: string, ...jobs: string[]) {
  const takes = jobs.map(id => ({ id, outputAssets: [{ id, relativePath: id + '.png' }] }));
  const data = { ...node.data, takes, takeHistory: takes, lastJobId: jobs.at(-1), outputAssets: takes.at(-1)?.outputAssets };
  return canvasDocument('project', {
    id: 'canvas', revision, graph: { nodes: [{ ...node, data }] }, nodePositions: {},
  });
}

let app: ReturnType<typeof initializeStore>;
let container: HTMLElement;
let root: Root;
function Status() {
  return useCanvasSaveStatus();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  switchWorkspace('team');
  app = initializeStore({ get: () => null, set() {} });
  useAppStore.setState({
    activeProjectId: 'project', activeCanvasId: 'canvas', canvases: { [key]: base },
    requestConfirmation: async () => true,
  });
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root.render(createElement(Status)));
});

afterEach(async () => {
  act(() => root.unmount());
  app.canvasSaves.resetWorkspace();
  await app.dispose();
  setCloudGuest(false);
  switchWorkspace();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reports a stale cloud rename as an ApiError 409 without writing the old revision', async () => {
  vi.spyOn(api, 'getCanvas').mockResolvedValue(result('2', 'first'));
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const rename = api.renameCanvas('project', 'canvas', 'Edited', '1');
  await expect(rename).rejects.toBeInstanceOf(ApiError);
  await expect(rename).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});

it('refreshes the tab and project list after a stale rename and keeps intervening worker takes', async () => {
  const latest = { ...result('3', 'first', 'second'), name: 'Remote' };
  const read = vi.spyOn(api, 'getCanvas')
    .mockResolvedValueOnce(result('2', 'first'))
    .mockResolvedValueOnce(latest);
  const list = vi.spyOn(api, 'listProjects').mockResolvedValue([]);
  await act(async () => {
    await expect(useAppStore.getState().renameCanvas(base, 'Edited')).resolves.toEqual(latest);
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledOnce();
  expect(useAppStore.getState().getActiveCanvas()).toEqual(latest);
});

it('writes a matching rename once with the current graph and revision', async () => {
  vi.spyOn(api, 'getCanvas').mockResolvedValue(base);
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
    id: 'canvas', revision: '2', graph: { name: 'Edited', nodes: [node] }, nodePositions: {},
  }));
  vi.stubGlobal('fetch', request);
  await expect(api.renameCanvas('project', 'canvas', 'Edited', '1')).resolves.toMatchObject({
    name: 'Edited', revision: '2',
  });
  expect(request).toHaveBeenCalledOnce();
  const init = request.mock.calls[0][1]!;
  expect(init.method).toBe('PUT');
  expect(JSON.parse(String(init.body))).toMatchObject({ revision: '1', graph: { name: 'Edited', nodes: [node] } });
});

it('replays edits on both worker takes after 409 and stays unsynced until the merged PUT is acknowledged', async () => {
  const latest = result('3', 'first', 'second');
  const read = Promise.withResolvers<typeof latest>();
  const ack = Promise.withResolvers<CanvasRow>();
  const get = vi.spyOn(api, 'getCanvas').mockReturnValue(read.promise);
  const put = vi.spyOn(api, 'saveCanvas')
    .mockRejectedValueOnce(new ApiError('conflict', 409))
    .mockImplementation((_project, doc) => writeCloudCanvas(async <T>() => await ack.promise as T, doc, canvasBase(doc)));
  let flush: Promise<void>;
  await act(async () => {
    useAppStore.getState().setNodes([{ ...base.nodes[0], data: { ...base.nodes[0].data, prompt: 'edited' } }]);
    flush = useAppStore.getState().saveActiveCanvas(true);
    await vi.waitFor(() => expect(get).toHaveBeenCalledOnce());
  });
  expect(container.textContent).toBe('syncing');
  await act(async () => {
    read.resolve(latest);
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  });
  expect(container.textContent).toBe('syncing');
  const merged = put.mock.calls[1][1];
  expect(merged.revision).toBe('3');
  expect(merged.nodes[0].data.prompt).toBe('edited');
  expect(merged.nodes[0].data.takeHistory?.map(t => t.id)).toEqual(['first', 'second']);
  await act(async () => {
    ack.resolve({ id: 'canvas', revision: '4', graph: { nodes: merged.nodes }, nodePositions: {} });
    await flush;
  });
  expect(container.textContent).toBe('synced');
  expect(canvasBase(useAppStore.getState().getActiveCanvas()!)?.revision).toBe('4');
});

it('keeps new worker outputs when a stale deletion or partial take history races a batch', () => {
  const first = result('2', 'first');
  const second = result('3', 'first', 'second');
  for (const local of [{ ...first, nodes: [] }, { ...first, nodes: base.nodes }]) {
    const merged = reconcileCanvas(local, second, first);
    expect(merged.nodes[0].data).toEqual(second.nodes[0].data);
  }
  expect(reconcileCanvas({ ...second, nodes: [] }, second, second).nodes).toEqual([]);
});

it('repairs stripped output references after a same-revision conflict without losing prompt edits', async () => {
  const latest = result('3', 'first', 'second');
  act(() => useAppStore.setState({ canvases: { [key]: latest } }));
  vi.spyOn(api, 'getCanvas').mockResolvedValue(latest);
  const put = vi.spyOn(api, 'saveCanvas')
    .mockRejectedValueOnce(new ApiError('conflict', 409))
    .mockImplementation(async (_project, doc) => ({ ...doc, revision: '4' }));
  const original = latest.nodes[0];
  const stripped = original.data.takes?.map(take => ({ ...take, outputAssets: [] }));
  await act(async () => {
    useAppStore.getState().setNodes([{ ...original, data: {
      ...original.data, prompt: 'edited', takes: stripped, takeHistory: stripped,
    } }]);
    await useAppStore.getState().saveActiveCanvas(true);
  });
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[1][1].nodes[0].data).toEqual({ ...original.data, prompt: 'edited' });
  expect(container.textContent).toBe('synced');
});

it('rejects an incomplete acknowledgement and never reports a pending retry or an unqueued node as synced', async () => {
  expect(container.textContent).toBe('synced');
  act(() => useAppStore.getState().setNodes([...base.nodes, { ...base.nodes[0], id: 'another' }], false));
  expect(container.textContent).toBe('error');
  const retry = Promise.withResolvers<typeof base>();
  vi.spyOn(api, 'saveCanvas')
    .mockImplementationOnce((_project, doc) => writeCloudCanvas(async <T>() => ({
      id: 'canvas', revision: '2', graph: { nodes: [node] }, nodePositions: {},
    }) as T, doc, canvasBase(doc)))
    .mockReturnValueOnce(retry.promise);
  await act(async () => retryCanvasSave());
  expect(api.saveCanvas).toHaveBeenCalledOnce();
  expect(container.textContent).toBe('error');
  let flush: Promise<void>;
  act(() => { flush = useAppStore.getState().saveActiveCanvas(true); });
  expect(container.textContent).toBe('syncing');
  await act(async () => {
    retry.reject(new Error('offline'));
    await flush;
  });
  expect(container.textContent).toBe('error');
});

it('blocks unresolved embeds despite stale tab storage and aborts the previous workspace on switch', async () => {
  history.replaceState(null, '', '/?cloud=1&embed=studio');
  sessionStorage.setItem('opentv.cloud.workspace', 'old');
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'));
  vi.stubGlobal('fetch', request);
  act(() => switchWorkspace(standaloneWorkspace(new URL(location.href), sessionStorage, true)));
  expect(cloudWorkspaceReady()).toBe(false);
  await expect(apiFetch('/features')).rejects.toThrow('Workspace required');
  expect(request).not.toHaveBeenCalled();
  act(() => switchWorkspace('new-team'));
  await apiFetch('/projects');
  const init = request.mock.calls[0][1] as RequestInit;
  expect(new Headers(init.headers).get('x-od-workspace-id')).toBe('new-team');
  act(() => { switchWorkspace(''); setCloudGuest(true); });
  expect(init.signal?.aborted).toBe(true);
  await expect(apiFetch('/projects')).rejects.toThrow('Workspace required');
  await apiFetch('/public/features');
  expect(request).toHaveBeenCalledTimes(2);
});
