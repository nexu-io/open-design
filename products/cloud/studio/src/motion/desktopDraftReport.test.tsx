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

it('never overlaps caption writes and reports the last one after the editor closes', async () => {
  const replies: (() => void)[] = [];
  const request = vi.fn(() => new Promise<Response>(resolve => { replies.push(() => resolve(new Response('{}'))); }));
  vi.stubGlobal('fetch', request);
  function Captions() {
    useCaptionSync('project');
    return null;
  }
  await render(<Captions />);
  const edit = () => act(async () => useCaptionStore.setState({
    isEditMode: true, sourceFilePath: 'captions.html',
    model: { width: 1, height: 1, duration: 1, segments: new Map(), groups: new Map(), groupOrder: [] } as never,
  }));
  await edit();
  const first = flushDesktopDrafts(5000);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await edit();
  const second = flushDesktopDrafts(5000);
  await act(async () => { await Promise.resolve(); });
  expect(request).toHaveBeenCalledTimes(1);
  await render(null);
  expect(desktopDraftStatus().state).toBe('saving');
  while (replies.length) await act(async () => { replies.shift()!(); await new Promise(resolve => setTimeout(resolve)); });
  await Promise.all([first, second]);
  await vi.waitFor(() => expect(desktopDraftStatus().state).toBe('saved'));
});
