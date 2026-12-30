import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { workspaceMediaKey, type AgentCanvasMedia } from '../../../opentv-shared/agent-canvas-media';
import { api } from '../../web/src/api/client';
import { switchWorkspace } from '../../web/src/api/cloud';
import { canvasDocument } from '../../web/src/api/cloudCanvas';
import { useAgentCanvasBridge } from '../../web/src/components/canvas/useAgentCanvasBridge';
import { initializeStore, useAppStore as store } from '../../web/src/store/useAppStore';

vi.mock('../../web/src/utils/studioEmbed', async importOriginal => ({
  ...await importOriginal<typeof import('../../web/src/utils/studioEmbed')>(), isArtifactPaneEmbed: () => true,
}));

it('adds real native nodes, preserves deletions and reuses manually created nodes attached to a subsequent turn', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = { postMessage: vi.fn() };
  vi.stubGlobal('parent', host);
  switchWorkspace('team');
  const app = initializeStore({ get: () => null, set() {} });
  const initial = canvasDocument('p', { id: 'c', revision: '1', graph: { nodes: [] }, nodePositions: {} });
  store.setState({
    activeProjectId: 'p', activeCanvasId: 'c', canvases: { 'p:c': initial },
    saveActiveCanvas: vi.fn(), refreshCanvasMediaHealth: vi.fn(), refreshProjectAssets: vi.fn(),
  });
  const photo: AgentCanvasMedia = { type: 'image', title: 'Photo', assetId: 'a', versionId: 'v', key: workspaceMediaKey('a', 'v'), inputs: [] };
  const film: AgentCanvasMedia = { type: 'video', title: 'Clip', assetId: 'b', versionId: 'v', key: workspaceMediaKey('b', 'v'), inputs: [photo.key] };
  const copy = vi.spyOn(api, 'importWorkspaceAsset').mockImplementation(async (projectId, asset) => ({
    ...asset, projectId, relativePath: 'media/' + asset.name, width: 512, height: 512,
  }));
  const publish = vi.spyOn(api, 'exportAssetToWorkspaceLibrary').mockResolvedValue({
    assetId: 'manual', versionId: 'v', name: 'manual', instantCommitted: true,
  });
  const doc = () => store.getState().getActiveCanvas()!;
  let bridge: ReturnType<typeof useAgentCanvasBridge>;
  function Harness() {
    bridge = useAgentCanvasBridge(doc(), 'Attachment failed');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const deliver = async (media: AgentCanvasMedia[], workspaceId = 'team', needsLibraryReference: string[] = []) => {
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: location.origin, source: window.parent,
        data: { type: 'opentv:agent-media', workspaceId, projectId: 'p', canvasId: 'c', media, needsLibraryReference },
      }));
    });
  };
  try {
    await act(async () => root.render(createElement(Harness)));
    expect(host.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'opentv:agent-canvas-ready' }), location.origin);
    await deliver([photo], 'other');
    expect(copy).not.toHaveBeenCalled();
    await deliver([photo, film]);
    expect(doc().nodes.map(n => n.type)).toEqual(['image', 'video']);
    expect(doc().nodes[0].data.aspectRatio).toBe('1:1');
    expect(doc().edges).toMatchObject([{ source: doc().nodes[0].id, target: doc().nodes[1].id }]);
    // Remount from the stored graph: no history replay, writes or position resets.
    const snapshot = JSON.parse(JSON.stringify(doc()));
    await act(async () => root.render(null));
    store.setState({ canvases: { 'p:c': snapshot } });
    vi.mocked(store.getState().saveActiveCanvas).mockClear();
    await act(async () => root.render(createElement(Harness)));
    expect(host.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:agent-canvas-ready', savedKeys: [photo.key, film.key], legacyKeys: [],
    }), location.origin);
    await deliver([]);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(store.getState().saveActiveCanvas).not.toHaveBeenCalled();
    expect(doc()).toEqual(snapshot);
    const focus = async (key: string) => act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: location.origin, source: window.parent,
        data: { type: 'opentv:agent-focus', workspaceId: 'team', projectId: 'p', canvasId: 'c', key, nonce: 5 },
      }));
    });
    await focus(photo.key);
    expect(store.getState().focusNodeId).toBe(doc().nodes[0].id);
    expect(host.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:agent-focus-result', found: true, nonce: 5,
    }), location.origin);
    const click = async (target: Element, id: string) => act(async () => {
      bridge.onNodeClick({ button: 0, detail: 1, target } as React.MouseEvent, { id });
    });
    host.postMessage.mockClear();
    await click(document.createElement('button'), doc().nodes[0].id);
    expect(host.postMessage).not.toHaveBeenCalled();
    await click(document.createElement('video'), doc().nodes[1].id);
    expect(host.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'opentv:agent-attach', automatic: true, assets: [expect.objectContaining({ key: film.key })],
    }), location.origin);
    await act(async () => bridge.attach([doc().nodes[0]]));
    expect(publish).not.toHaveBeenCalled();
    // An export without a library reference is made attachable once, on click.
    await deliver([], 'team', [film.key]);
    publish.mockResolvedValueOnce({ assetId: 'exported', versionId: 'v', name: 'Film', instantCommitted: true });
    await act(async () => bridge.attach([doc().nodes[1]], true));
    await act(async () => bridge.attach([doc().nodes[1]], true));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(host.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:agent-attach', automatic: true, assets: [expect.objectContaining({ assetId: 'exported', versionId: 'v' })],
    }), location.origin);
    publish.mockClear();
    const manual = store.getState().addNode('image', {
      data: { outputAssets: [{ ...doc().nodes[0].data.outputAssets![0], relativePath: 'manual.png' }] },
    })!;
    await act(async () => bridge.attach([manual]));
    await act(async () => bridge.attach([manual]));
    expect(publish).toHaveBeenCalledTimes(1);
    store.setState({ canvases: { 'p:c': { ...doc(), nodes: [manual], edges: [] } } });
    await deliver([photo, film, { ...photo, assetId: 'manual', key: workspaceMediaKey('manual', 'v') }]);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(doc().nodes.map(n => n.id)).toEqual([manual.id]);
    await focus(photo.key);
    expect(host.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:agent-focus-result', found: false, nonce: 5,
    }), location.origin);
  } finally {
    act(() => root.unmount());
    await app.dispose();
    switchWorkspace();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
