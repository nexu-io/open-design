// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCaptionSync } from '../captions/hooks/useCaptionSync';
import { useCaptionStore } from '../captions/store';
import { I18nProvider } from '../i18n/I18n';
import { desktopDraftStatus, flushDesktopDrafts } from '../utils/desktopDrafts';
import { SignoutConfirmation } from './SignoutConfirmation';
import { useUnsentContent } from './unsentContent';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement('div'))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  useCaptionStore.getState().reset();
  vi.unstubAllGlobals();
});
const render = (children: ReactNode) => act(async () => root.render(
  <I18nProvider initialLocale="en"><SignoutConfirmation>{children}</SignoutConfirmation></I18nProvider>,
));

it('reports composers through the same checks as signing out', async () => {
  const content = { composer: false, stored: true };
  function Composer() {
    useUnsentContent(() => content.composer);
    useUnsentContent(() => content.stored, { restored: true });
    return null;
  }
  expect(desktopDraftStatus().state).toBe('unknown');
  await render(<Composer />);
  expect(desktopDraftStatus()).toMatchObject({ state: 'saved', localOnly: true });
  content.composer = true;
  expect(desktopDraftStatus().state).toBe('unsaved');
  content.composer = content.stored = false;
  expect(desktopDraftStatus()).toEqual({ state: 'saved', revision: 0 });
  await act(async () => root.render(null));
  expect(desktopDraftStatus().state).toBe('unknown');
});

it('flushes a pending caption edit and keeps a failed one unsaved', async () => {
  let status = 500;
  const request = vi.fn(async () => new Response('{}', { status }));
  vi.stubGlobal('fetch', request);
  function Captions() {
    useCaptionSync('project');
    return null;
  }
  await render(<Captions />);
  const model = { width: 1, height: 1, duration: 1, segments: new Map(), groups: new Map(), groupOrder: [] };
  await act(async () => useCaptionStore.setState({ isEditMode: true, sourceFilePath: 'captions.html', model: model as never }));
  expect(desktopDraftStatus().state).toBe('saving');
  await act(async () => { expect((await flushDesktopDrafts(1000)).state).toBe('unsaved'); });
  status = 200;
  await act(async () => { expect((await flushDesktopDrafts(1000)).state).toBe('saved'); });
  expect(request).toHaveBeenCalledTimes(2);
});

function Captions() {
  useCaptionSync('project');
  return null;
}
const editCaptions = (x: number) => act(async () => useCaptionStore.setState({
  isEditMode: true, sourceFilePath: 'captions.html', model: captionModel(x) as never,
}));
const captionModel = (x: number) => ({
  width: 1, height: 1, duration: 1, groupOrder: ['g'], groups: new Map([['g', { segmentIds: ['s'] }]]),
  segments: new Map([['s', { wordId: 'w0', style: { x } }]]),
});
const writtenX = (init: RequestInit) => JSON.parse(String(init.body))[0].x;
// Telemetry shares fetch and must not count as a caption write.
function stubCaptionWrites(write: (init: RequestInit) => Promise<Response>) {
  const request = vi.fn(write);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (
    String(url).includes('caption-overrides') ? request(init) : new Response('{}')));
  return request;
}

it('never overlaps caption writes from a flush, the debounce or a closing editor', async () => {
  const replies: (() => void)[] = [];
  const request = stubCaptionWrites(() => new Promise<Response>(resolve => { replies.push(() => resolve(new Response('{}'))); }));
  await render(<Captions />);
  await editCaptions(1);
  const first = flushDesktopDrafts(5000);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await editCaptions(2);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
  await editCaptions(3);
  await render(null);
  expect(request).toHaveBeenCalledTimes(1);
  expect(desktopDraftStatus().state).toBe('saving');
  await act(async () => { replies.shift()!(); });
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(desktopDraftStatus().state).toBe('saving');
  await act(async () => { replies.shift()!(); });
  await vi.waitFor(() => expect(desktopDraftStatus().state).toBe('saved'));
  await first;
  expect(request.mock.calls.map(([init]) => writtenX(init))).toEqual([1, 3]);
});

it('keeps a failed caption write reported after the editor closes, and can retry it', async () => {
  let status = 500;
  const request = stubCaptionWrites(async () => new Response('{}', { status }));
  await render(<Captions />);
  await editCaptions(1);
  await render(null);
  await vi.waitFor(() => expect(desktopDraftStatus().state).toBe('unsaved'));
  status = 200;
  await act(async () => { expect((await flushDesktopDrafts(1000)).state).toBe('saved'); });
  expect(request).toHaveBeenCalledTimes(2);
});

it('names the caption version it replaces and never overwrites a newer one', async () => {
  let stored = { version: '"v1"', content: '[]' };
  let loseReply = false;
  const request = stubCaptionWrites(async (init) => {
    if (init.method !== 'PUT') return Response.json(stored);
    if (new Headers(init.headers).get('If-Match') !== stored.version)
      return Response.json({ currentVersion: stored.version, currentContent: stored.content }, { status: 409 });
    stored = { version: `"v${Number(stored.version.slice(2, -1)) + 1}"`, content: String(init.body) };
    if (!loseReply) return Response.json({ version: stored.version });
    loseReply = false;
    throw new TypeError('offline');
  });
  let sync!: ReturnType<typeof useCaptionSync>;
  function Loaded() {
    sync = useCaptionSync('project');
    return null;
  }
  await render(<Loaded />);
  await act(async () => useCaptionStore.setState({ sourceFilePath: 'captions.html', model: captionModel(0) as never }));
  await act(async () => { await sync.loadOverrides(); });
  const flush = async () => {
    let state = '';
    await act(async () => { ({ state } = await flushDesktopDrafts(1000)); });
    return state;
  };
  await editCaptions(1);
  await editCaptions(2);
  expect(await flush()).toBe('saved');
  loseReply = true;
  await editCaptions(3);
  expect(await flush()).toBe('unsaved');
  expect(await flush()).toBe('saved');
  expect(stored.version).toBe('"v3"');

  stored = { version: '"v9"', content: '["someone else"]' };
  await editCaptions(4);
  expect(await flush()).toBe('unsaved');
  expect(stored.content).toBe('["someone else"]');
  expect(useCaptionStore.getState().syncError).toContain('changed elsewhere');
  expect(request).toHaveBeenCalled();
});
