// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { orderedEditFixture } from '../../tests/orderedEditFixture';
import { I18nProvider } from '../i18n/I18n';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';
import { NLEProvider } from '../components/nle/NLEContext';
import { useStudioShellContext } from '../contexts/StudioContext';
import { usePlayerStore } from '../player/store/playerStore';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { desktopDraftStatus } from '../utils/desktopDrafts';
import { buildProjectApiPath, parseProjectHashRoute } from '../utils/projectRouting';
import { getStudioSaveSnapshot } from '../utils/studioSaveState';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { CaptionsPanel } from './CaptionsPanel';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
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
    <NLEProvider projectId={projectId}><CaptionsPanel /></NLEProvider>
  </MotionEditorFrame>;
}

const go = (path: string) => act(async () => writeWorkspaceHistory(path));
const file = 'index.html';
const html = '<main data-composition-id="intro" data-width="1920" data-height="1080" data-duration="10"></main>';

async function mountCaptions(signedIn = false, native = false, initialTime?: number) {
  useDockLayoutStore.setState({ visiblePanels: new Set(['captions']) });
  const first = crypto.randomUUID(), second = crypto.randomUUID();
  const response = Promise.withResolvers<Response | void>();
  const a = orderedEditFixture(first, { [file]: html }, vi.fn().mockImplementationOnce(() => response.promise));
  const b = orderedEditFixture(second, { [file]: html });
  const preview = Promise.withResolvers<void>();
  const previews: string[] = [];
  const read = Promise.withResolvers<void>();
  const writes: string[] = [];
  let pauseRead = false;
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (native && pathname.includes('/files/')) {
      if (!pathname.endsWith('/files/' + file)) return Response.json({ missing: true, content: '', version: null });
      const target = pathname.startsWith(buildProjectApiPath(first, '/files/')) ? a : b;
      if (init?.method === 'PUT') {
        writes.push(pathname);
        if (writes.length === 1) return new Response(null, { status: 403 });
        target.files[file] = String(init.body);
        return Response.json({ version: 'updated' });
      }
      if (pauseRead && target === a) await read.promise;
      return Response.json({ content: target.files[file] });
    }
    if (pathname.startsWith(buildProjectApiPath(second, '/files/')) || pathname === buildProjectApiPath(second, '/text-edits/batch')) return b.request(url, init);
    if (pathname.startsWith(buildProjectApiPath(first, '/files/')) || pathname === buildProjectApiPath(first, '/text-edits/batch')) return a.request(url, init);
    if (signedIn && (pathname.endsWith('/account/summary') || pathname === '/auth/session')) {
      return Response.json({ authenticated: true, user: { id: 'ada', name: 'Ada' }, activeWorkspace: { id: 'ws' } });
    }
    const projectId = searchParams.get('projectId');
    if (native && pathname.startsWith('/design-api/sessions/')) {
      const id = pathname.split('/').at(-1);
      return Response.json({ id, artifacts: [{ id, projectId: id }] });
    }
    if (pathname === '/motion-api/projects') return Response.json({
      activeId: first, projects: [first, second].map(id => ({ id, title: id })),
      sessions: native ? [first, second].map(id => ({ id, artifacts: [{ projectId: id }] })) : undefined,
    });
    if (pathname === '/motion-api/preview/open') {
      previews.push(projectId!);
      if (initialTime !== undefined) await preview.promise;
      return Response.json({ projectId, sessionId: projectId, artifact: { id: projectId, projectId, kind: 'motion-project', title: projectId } });
    }
    return Response.json({ projectId, revision: 'r', files: [], jobs: [], entries: [], documents: [], sources: [], models: [] });
  });
  setCachedCloudDisklessMode(!native);
  history.replaceState(null, '', '/editor/' + first + (initialTime === undefined ? '' : `#project/${first}?t=${initialTime}`));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    vi.useRealTimers();
    preview.resolve();
    read.resolve();
    response.resolve();
    act(() => root.unmount());
    host.remove();
    if (signedIn) setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });
  await act(async () => root.render(<I18nProvider initialLocale="en"><StudioHostContext.Provider value={{ AppFrame: CaptionFrame }}>
    <MotionApp />
  </StudioHostContext.Provider></I18nProvider>));
  const settle = async (deny = false) => act(async () => {
    response.resolve(deny ? new Response(null, { status: 403 }) : undefined);
    await vi.waitFor(() => expect(getStudioSaveSnapshot(first).pending).toBe(0));
  });
  const input = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Caption text"]')!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = () => act(async () => [...host.querySelectorAll('button:not([role="tab"])')].find(node => node.textContent === 'Add captions')!.click());
  pauseRead = native;
  return { preview, read, writes, first, second, settle, previews, a, b, input, type, submit };
}

async function visitProject(id: string) {
  await go('/assets');
  await go('/editor/' + id);
}

it('restores unsubmitted captions only in their project and submits them there once', async () => {
  const { first, second, a, b, input, type, submit, settle } = await mountCaptions();
  const duration = () => document.querySelector<HTMLInputElement>('input[aria-label="Duration (seconds)"]')!;
  await type('Alpha\nOpening');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(duration(), '4');
    duration().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await visitProject(second);
  expect(input().value).toBe('');
  expect(Number(duration().value)).toBe(3);
  expect(desktopDraftStatus().state).toBe('unsaved');
  await type('Beta');
  await visitProject(first);
  expect(input().value).toBe('Alpha\nOpening');
  expect(Number(duration().value)).toBe(4);
  expect(a.packets).toHaveLength(0);
  await submit();
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  await settle();
  expect(a.files[file]).toContain('Alpha');
  expect(a.files[file]).not.toContain('Beta');
  expect(b.packets).toHaveLength(0);
  await visitProject(second);
  expect(input().value).toBe('Beta');
  await type('');
  await visitProject(first);
  await act(async () => document.querySelector<HTMLButtonElement>('[role="tablist"][aria-label="Caption tools"] [role="tab"]')!.click());
  expect(input().value).toBe('');
  await type('Next caption');
  await visitProject(second);
  expect(input().value).toBe('');
  await visitProject(first);
  expect(input().value).toBe('Next caption');
  expect(a.packets).toHaveLength(1);
  await type('');
  expect(desktopDraftStatus().state).toBe('saved');
});

it.each(['account switch', 'logout'])('retires mounted and parked caption drafts on %s', async reason => {
  const { first, second, input, type } = await mountCaptions(true);
  await act(async () => { setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' }); });
  const owner = getPrivateSwrIdentity();
  await type('Private A');
  await visitProject(second);
  expect(getPrivateSwrIdentity()).toBe(owner);
  await type('Private B');
  await act(async () => {
    if (reason === 'logout') setPrivateSwrIdentity(null, true);
    else setPrivateSwrIdentity({ userId: 'other', workspaceId: 'ws' });
  });
  expect(input().value).toBe('');
  await visitProject(first);
  expect(input().value).toBe('');
});

async function addCaption() {
  const panel = await mountCaptions();
  const { a, first } = panel;
  await panel.type('Opening');
  await panel.submit();
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  expect(await readStudioCaptionTracks(first, file)).toHaveLength(1);
  expect(usePlayerStore.getState().elements.length).toBeGreaterThan(0);
  return panel;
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

async function captionBetweenEditors(direction: 'back' | 'forward') {
  const panel = await mountCaptions();
  const { first, second, previews, a, type, submit } = panel;
  await go('/editor/' + second);
  if (direction === 'back') await go('/editor/' + first);
  else await act(async () => history.back());
  expect(location.pathname).toBe('/editor/' + first);
  previews.length = 0;
  await type('Opening');
  await submit();
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  return panel;
}

it.each(['back', 'forward'] as const)('waits for a manual caption on direct editor history %s', async direction => {
  const { second, previews, a, b, settle } = await captionBetweenEditors(direction);
  await act(async () => history[direction]());
  expect(previews).toEqual([]);
  await settle();
  expect(previews).toEqual([second]);
  expect(a.files[file]).toContain('Opening');
  expect(b.packets).toHaveLength(0);
});

it('cancels a pending editor Back when the user opens Assets', async () => {
  const { previews, settle } = await captionBetweenEditors('back');
  await act(async () => history.back());
  await go('/assets');
  await settle();
  expect(location.pathname).toBe('/assets');
  expect(previews).toEqual([]);
});

it.each(['rejection', 'timeout'])('keeps A on history %s and allows a later switch', async reason => {
  const { first, second, previews, a, b, type, submit, settle } = await captionBetweenEditors('back');
  if (reason === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await act(async () => history.back());
  if (reason === 'timeout') {
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    vi.useRealTimers();
  } else await settle(true);
  expect(location.pathname).toBe('/editor/' + first);
  expect(document.body.textContent).toContain('Changes could not be saved');
  if (reason === 'timeout') await settle();
  else {
    await act(async () => document.querySelector<HTMLButtonElement>('[role="tablist"][aria-label="Caption tools"] [role="tab"]')!.click());
    await type('Retry');
    await submit();
    await act(async () => vi.waitFor(() => expect(a.files[file]).toContain('Retry')));
  }
  expect(previews).toEqual([]);
  await act(async () => history.back());
  expect(location.pathname).toBe('/editor/' + second);
  expect(b.packets).toHaveLength(0);
});

it('opens the requested editor when only the timestamp changes during lookup', async () => {
  const { first, preview, previews, input } = await mountCaptions(false, false, 7);
  expect(previews).toEqual([first]);
  await go(`/editor/${first}#project/${first}?t=3`);
  await act(async () => preview.resolve());
  expect(parseProjectHashRoute(location.hash)?.params.get('t')).toBe('3');
  expect(usePlayerStore.getState().timelineProjectId).toBe(first);
  expect(input()).not.toBeNull();
});

it('keeps an invalid native caption draft without blocking a project switch', async () => {
  const { first, second, read, writes, type, submit, input, previews } = await mountCaptions(false, true);
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Caption tools"] [role="tab"]')[1]!.click());
  const draft = 'Opening\n   \nClosing';
  await type(draft);
  await submit();
  await act(async () => {
    read.resolve();
    await vi.waitFor(() => expect(getStudioSaveSnapshot(first).pending).toBe(0));
  });
  expect(input().value).toBe(draft);
  expect(writes).toEqual([]);
  expect.soft(getStudioSaveSnapshot(first).failed).toBe(false);
  await type('');
  await visitProject(second);
  expect.soft(document.body.textContent).not.toContain('Changes could not be saved');
  expect(previews).toEqual([first, second]);
});

it('waits for a native caption source read and keeps a rejected write in A for retry', async () => {
  const { first, second, read, writes, a, b, type, submit, previews } = await mountCaptions(false, true);
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Caption tools"] [role="tab"]')[1]!.click());
  await type('Native opening');
  await submit();
  expect(getStudioSaveSnapshot(first).pending).toBeGreaterThan(0);
  await visitProject(second);
  expect(previews).toEqual([first]);
  expect(writes).toEqual([]);
  await act(async () => {
    read.resolve();
    await vi.waitFor(() => expect(getStudioSaveSnapshot(first).failed).toBe(true));
  });
  expect(location.pathname).toBe('/editor/' + first);
  expect(document.body.textContent).toContain('Changes could not be saved');
  await type('Native retry');
  await submit();
  await visitProject(second);
  await act(async () => vi.waitFor(() => expect(getStudioSaveSnapshot(first).pending).toBe(0)));
  expect(previews).toEqual([first, second]);
  expect(writes).toEqual(Array(2).fill(buildProjectApiPath(first, '/files/' + file)));
  expect(a.files[file]).toContain('Native retry');
  expect(b.files[file]).toBe(html);
});
