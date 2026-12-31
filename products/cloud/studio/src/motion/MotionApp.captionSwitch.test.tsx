// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { orderedEditFixture } from '../../tests/orderedEditFixture';
import { I18nProvider } from '../i18n/I18n';
import { NLEProvider } from '../components/nle/NLEContext';
import { useStudioShellContext } from '../contexts/StudioContext';
import { usePlayerStore } from '../player/store/playerStore';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { buildProjectApiPath } from '../utils/projectRouting';
import { getStudioSaveSnapshot } from '../utils/studioSaveState';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { ManualTextPanel } from './ManualTextPanel';
import { MotionApp } from './MotionApp';
import { preloadMotionProjectEditor } from './MotionProjectEditor';
import { MotionEditorFrame } from './MotionStudioHost';
import { StudioHostContext } from './StudioHost';
import { readStudioCaptionTracks } from './studioCaptionEdits';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => { await Promise.all([preloadAllWorkspacePages(), preloadMotionProjectEditor()]); });

function CaptionFrame() {
  const { projectId } = useStudioShellContext();
  return <MotionEditorFrame>
    <NLEProvider projectId={projectId}><ManualTextPanel kind="caption" /></NLEProvider>
  </MotionEditorFrame>;
}

const go = (path: string) => act(async () => writeWorkspaceHistory(path));
const file = 'index.html';
const html = '<main data-composition-id="intro" data-width="1920" data-height="1080" data-duration="10"></main>';

async function addCaption() {
  const first = crypto.randomUUID(), second = crypto.randomUUID();
  const response = Promise.withResolvers<Response | void>();
  const a = orderedEditFixture(first, { [file]: html }, () => response.promise);
  const b = orderedEditFixture(second, { [file]: html });
  const previews: string[] = [];
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (pathname.startsWith(buildProjectApiPath(second, '/files/'))) return b.request(url, init);
    if (pathname.startsWith(buildProjectApiPath(first, '/files/')) || pathname.endsWith('/text-edits/batch')) return a.request(url, init);
    const projectId = searchParams.get('projectId');
    if (pathname === '/motion-api/projects') return Response.json({ activeId: first, projects: [first, second].map(id => ({ id, title: id })) });
    if (pathname === '/motion-api/preview/open') {
      previews.push(projectId!);
      return Response.json({ projectId, sessionId: projectId, artifact: { id: projectId, projectId, kind: 'motion-project', title: projectId } });
    }
    return Response.json({ projectId, revision: 'r', files: [], jobs: [], entries: [] });
  });
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', '/editor/' + first);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    vi.useRealTimers();
    response.resolve();
    act(() => root.unmount());
    host.remove();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });
  await act(async () => root.render(<I18nProvider initialLocale="en"><StudioHostContext.Provider value={{ AppFrame: CaptionFrame }}>
    <MotionApp />
  </StudioHostContext.Provider></I18nProvider>));
  const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Caption text"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Opening');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll('button')].find(node => node.textContent === 'Add captions')!.click());
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  expect(await readStudioCaptionTracks(first, file)).toHaveLength(1);
  expect(usePlayerStore.getState().elements.length).toBeGreaterThan(0);
  const settle = async (deny = false) => act(async () => {
    response.resolve(deny ? new Response(null, { status: 403 }) : undefined);
    await vi.waitFor(() => expect(getStudioSaveSnapshot(first).pending).toBe(0));
  });
  return { first, second, settle, previews, a };
}

it.each([false, true])('rolls back a rejected manual caption (visit Assets: %s)', async visit => {
  const { first, settle } = await addCaption();
  await settle(true);
  if (visit) {
    await go('/assets');
    await go('/editor/' + first);
  }
  expect(location.pathname).toBe('/editor/' + first);
  expect(getStudioSaveSnapshot(first).failed).toBe(true);
  expect(await readStudioCaptionTracks(first, file)).toEqual([]);
  expect(usePlayerStore.getState().elements).toHaveLength(0);
});

it.each(['before', 'after'])('blocks the switch once for a 403 %s choosing B', async when => {
  const { first, second, settle, previews } = await addCaption();
  if (when === 'before') await settle(true);
  await go('/assets');
  await go('/editor/' + second);
  if (when === 'after') await settle(true);
  expect(location.pathname).toBe('/editor/' + first);
  expect(document.body.textContent).toContain('Changes could not be saved');
  expect(previews).toEqual([first]);
  await go('/assets');
  await go('/editor/' + second);
  expect(previews).toEqual([first, second]);
});

it.each([5000, 20000])('waits for a manual caption with a %i ms response', async delay => {
  const { first, second, settle, previews, a } = await addCaption();
  await go('/assets');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await go('/editor/' + second);
  await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(delay, 15000)); });
  expect(previews).toEqual([first]);
  if (delay > 15000) {
    expect(location.pathname).toBe('/editor/' + first);
    expect(document.body.textContent).toContain('Changes could not be saved');
    await act(async () => { await vi.advanceTimersByTimeAsync(delay - 15000); });
  }
  vi.useRealTimers();
  await settle();
  expect(a.files[file]).toContain('Opening');
  expect(previews).toEqual(delay > 15000 ? [first] : [first, second]);
  expect(usePlayerStore.getState().timelineProjectId).toBe(delay > 15000 ? first : second);
});

it('honors a return to Assets while the caption is saving', async () => {
  const { first, second, settle, previews } = await addCaption();
  await go('/assets');
  await go('/editor/' + second);
  await go('/assets');
  await settle();
  expect(location.pathname).toBe('/assets');
  expect(previews).toEqual([first]);
});
