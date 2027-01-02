// @vitest-environment happy-dom
import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { orderedEditFixture } from '../../tests/orderedEditFixture';
import { NLEProvider } from '../components/nle/NLEContext';
import { usePlayerStore } from '../player/store/playerStore';
import { useEditorSave } from '../hooks/useEditorSave';
import { useProjectFileWriter } from '../hooks/useProjectFileWriter';
import { useServerConnection } from '../hooks/useServerConnection';
import { I18nProvider } from '../i18n/I18n';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { MotionApp } from './MotionApp';
import { motionProjectUrl } from './StudioProjectsSection';
import * as workspaceFrame from './WorkspaceFrame';

vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: EditProbe }));

let save: ReturnType<typeof useEditorSave> | null;
function EditProbe({ artifact }: { artifact: { projectId: string; title: string } }) {
  const { projectId } = useServerConnection(artifact.projectId);
  const { writeProjectFile } = useProjectFileWriter({ projectId });
  const editor = useEditorSave({
    projectIdRef: useRef(projectId),
    editingFileRef: useRef({ path: 'index.html', content: artifact.title }),
    writeProjectFile, recordEdit: async () => {}, setRefreshKey: vi.fn(), showToast: vi.fn(),
  });
  React.useLayoutEffect(() => {
    save = editor;
    return () => { save = null; };
  });
  return <NLEProvider projectId={projectId!}>
    <div data-viewer-project={projectId}>{artifact.title}</div>
  </NLEProvider>;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => preloadAllWorkspacePages());

const first = '11111111-1111-1111-1111-111111111111';
const second = '22222222-2222-2222-2222-222222222222';
const third = '33333333-3333-3333-3333-333333333333';

async function openFirst(beforeCommit?: () => Promise<Response | void> | Response | void, link?: string) {
  const a = orderedEditFixture(first, { 'index.html': 'First' }, beforeCommit);
  const b = orderedEditFixture(second, { 'index.html': 'Second' });
  const c = orderedEditFixture(third, { 'index.html': 'Third' });
  const projects = [{ id: first, title: 'First' }, { id: second, title: 'Second' }, { id: third, title: 'Third' }];
  const previews: string[] = [];
  let finish!: () => void;
  const opening = new Promise<void>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (pathname.startsWith('/api/projects/' + first + '/')) return a.request(url, init);
    if (pathname.startsWith('/api/projects/' + second + '/')) return b.request(url, init);
    if (pathname.startsWith('/api/projects/' + third + '/')) return c.request(url, init);
    if (pathname === '/motion-api/projects') return Response.json({
      activeId: first, projects,
      sessions: projects.map(({ id }) => ({ id, activeArtifactId: id === first ? undefined : id, artifacts: [{ id, projectId: id }] })),
    });
    if (pathname === '/motion-api/sessions/' + first) return Response.json({ id: first, artifacts: [{ id: first, projectId: first }] });
    const projectId = searchParams.get('projectId');
    if (pathname === '/motion-api/preview/open') {
      previews.push(projectId!);
      if (projectId === (link ? first : second)) await opening;
      const title = projects.find(item => item.id === projectId)!.title;
      return Response.json({ projectId, sessionId: projectId, artifact: { id: projectId, projectId, kind: 'motion-project', title } });
    }
    return Response.json({ projectId, revision: 'r' });
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', link ?? motionProjectUrl(first));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    finish();
    act(() => root.unmount());
    host.remove();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });
  await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
  if (link) return { host, a, b, finish, previews };
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('First');
  expect(usePlayerStore.getState().timelineProjectId).toBe(first);
  return { host, a, b, finish, previews };
}

it('replaces the editor and its autosave target on a Motion asset history push', async () => {
  const { host, a, b, finish } = await openFirst();
  act(() => {
    usePlayerStore.getState().setDuration(54);
    usePlayerStore.getState().setIsPlaying(true);
  });
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  expect(location.pathname).toBe('/editor/' + second);
  await act(async () => {
    save?.handleContentChange('Intended for Second');
    await save?.flushPendingSave();
  });
  expect(a.files['index.html']).toBe('First');
  expect(host.querySelector('[data-viewer-project]')).toBeNull();
  expect(host.querySelector('.motion-loading')).not.toBeNull();
  await act(async () => finish());
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('Second');
  expect(usePlayerStore.getState()).toMatchObject({ timelineProjectId: second, duration: 0, isPlaying: false });
  await act(async () => {
    save!.handleContentChange('Edited Second');
    await save!.flushPendingSave();
  });
  expect(b.files['index.html']).toBe('Edited Second');
  expect(a.files['index.html']).toBe('First');
});

it('keeps a rejected draft until retrying the switch saves it to the original project', async () => {
  let denied = true;
  const { host, a, b, finish, previews } = await openFirst(() => {
    if (denied) return new Response(null, { status: 403 });
  });
  await act(async () => {
    save!.handleContentChange('Draft');
    expect((await save!.flushPendingSave()).status).toBe('failed');
  });
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  await act(async () => vi.waitFor(() => expect(location.pathname).toBe('/editor/' + first)));
  expect(document.body.textContent).toContain('Changes could not be saved');
  expect(save?.getPendingCandidate()?.content).toBe('Draft');
  expect(previews).toEqual([first]);
  expect(a.packets).toHaveLength(2);

  denied = false;
  finish();
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  await act(async () => vi.waitFor(() => expect(save?.getPendingCandidate()).toBeFalsy()));
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('Second');
  expect(a.files['index.html']).toBe('Draft');
  await act(async () => {
    save!.handleContentChange('Edited Second');
    await save!.flushPendingSave();
  });
  expect(b.files['index.html']).toBe('Edited Second');
  expect(a.files['index.html']).toBe('Draft');
});

it.each([second, third, null])('keeps the editor inactive during a slow write and honors the last destination %s', async destination => {
  const write = Promise.withResolvers<void>();
  onTestFinished(() => write.resolve());
  const { a, host, previews, finish } = await openFirst(() => write.promise);
  finish();
  act(() => save!.handleContentChange('Slow draft'));
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  expect(host.querySelector('[data-viewer-project]')?.closest('[hidden][inert]')).toBeTruthy();
  expect(host.querySelector('.motion-loading')).not.toBeNull();
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  expect(previews).toEqual([first]);
  if (destination !== second) {
    await act(async () => writeWorkspaceHistory(destination ? motionProjectUrl(destination) : '/assets'));
  }
  await act(async () => {
    write.resolve();
    await save?.flushPendingSave();
  });
  expect(a.files['index.html']).toBe('Slow draft');
  expect(previews).toEqual(destination ? [first, destination] : [first]);
  expect(location.pathname).toBe(destination ? '/editor/' + destination : '/assets');
});

it.each([third, null])('ignores a late preview after navigating to %s', async destination => {
  const { finish, previews } = await openFirst();
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  expect(previews).toEqual([first, second]);
  await act(async () => {
    writeWorkspaceHistory(destination ? motionProjectUrl(destination) : '/assets');
    finish();
    // Let the response settle before React cleans up the previous route.
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(location.pathname).toBe(destination ? '/editor/' + destination : '/assets');
});

it('opens the previous editor once when going back through Assets during a preview lookup', async () => {
  const { previews, finish } = await openFirst();
  await act(async () => writeWorkspaceHistory('/assets'));
  await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
  for (const path of ['/assets', '/editor/' + first]) {
    await act(async () => history.back());
    expect(location.pathname).toBe(path);
  }
  await act(async () => finish());
  expect(previews).toEqual([first, second, first]);
  expect(location.pathname).toBe('/editor/' + first);
});

it.each([false, true])('returns to the draft on timeout and ignores the late switch after timestamp change: %s', async changeTime => {
  const write = Promise.withResolvers<void>();
  onTestFinished(() => write.resolve());
  const { host, a, previews } = await openFirst(() => write.promise);
  act(() => save!.handleContentChange('Slow draft'));
  await act(async () => writeWorkspaceHistory('/assets'));
  let saving!: Promise<unknown>;
  await act(async () => {
    saving = save!.flushPendingSave();
    await vi.waitFor(() => expect(a.packets).toHaveLength(1));
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await act(async () => writeWorkspaceHistory(motionProjectUrl(second)));
    if (changeTime) history.replaceState(history.state, '', motionProjectUrl(second) + '?t=3');
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(location.pathname).toBe('/editor/' + first);
    expect(document.body.textContent).toContain('Changes could not be saved');
    expect(host.querySelector('[data-viewer-project]')?.closest('[inert]')).toBeNull();
    expect(save?.getPendingCandidate()?.content).toBe('Slow draft');
  } finally {
    vi.useRealTimers();
    await act(async () => {
      write.resolve();
      await saving;
    });
  }
  expect(a.files['index.html']).toBe('Slow draft');
  expect(previews).toEqual([first]);
});

it.each([false, true])('opens the onNavigate target when history catches up before lookup completes: %s', async catchesUp => {
  const frame = vi.spyOn(workspaceFrame, 'WorkspaceFrame');
  onTestFinished(() => { frame.mockRestore(); });
  const { host, finish, previews } = await openFirst();
  const target = motionProjectUrl(second);
  await act(async () => frame.mock.lastCall![0].onNavigate!(target));
  expect(previews).toEqual([first, second]);
  expect(location.pathname).toBe('/editor/' + first);
  if (catchesUp) history.replaceState(history.state, '', target);
  await act(async () => finish());
  expect(location.pathname).toBe('/editor/' + second);
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('Second');
});

it.each([`/editor?session=${first}`, `/editor#project/${first}`])('discards a late lookup from %s in the same turn as navigation', async link => {
  const { host, a, b, finish, previews } = await openFirst(undefined, link);
  expect(previews).toContain(first);
  await act(async () => {
    writeWorkspaceHistory(motionProjectUrl(second));
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(location.pathname).toBe('/editor/' + second);
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('Second');
  await act(async () => {
    save!.handleContentChange('Edited Second');
    await save!.flushPendingSave();
  });
  expect(a.packets).toHaveLength(0);
  expect(b.files['index.html']).toBe('Edited Second');
});

it.each([`/editor/${first}?session=${first}`, `/editor?session=${first}`])('opens %s after checkout cleanup during lookup', async link => {
  const { host, finish, previews } = await openFirst(undefined, link + '&checkout=success');
  expect(previews).toContain(first);
  history.replaceState(history.state, '', link);
  await act(async () => finish());
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('First');
  expect(location.pathname).toBe('/editor/' + first);
});

it.each([`/editor?session=${first}`, `/editor#project/${first}`, `/?project=${first}`, `/#project/${first}`])('opens an uninterrupted link from %s', async link => {
  const { host, finish } = await openFirst(undefined, link);
  await act(async () => finish());
  expect(location.pathname).toBe('/editor/' + first);
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('First');
});

it.each([
  [`/editor#project/${second}`, second],
  [`/editor?session=${second}`, second],
  ['/editor', first],
  [`/editor/${first}?session=${first}`, first],
])('restarts a pending lookup once for %s', async (link, expected) => {
  const { host, previews, finish } = await openFirst(undefined, motionProjectUrl(first));
  expect(previews).toEqual([first]);
  await act(async () => writeWorkspaceHistory(link));
  expect(previews).toEqual([first, expected]);
  await act(async () => finish());
  expect(host.querySelector(`[data-viewer-project="${expected}"]`)).not.toBeNull();
  expect(previews).toEqual([first, expected]);
});

it.each(['cleanup', 'timestamp', 'rejection'])('settles a pending switch after URL replacement with %s', async scenario => {
  const write = Promise.withResolvers<Response | void>();
  onTestFinished(() => write.resolve());
  const { a, host, previews, finish } = await openFirst(() => write.promise);
  finish();
  act(() => save!.handleContentChange('Slow draft'));
  await act(async () => writeWorkspaceHistory('/assets'));
  const target = `/editor/${second}?session=${second}`;
  const hash = `#project/${second}`;
  await act(async () => writeWorkspaceHistory(target + (scenario === 'timestamp' ? hash : '&checkout=success' + hash)));
  await act(async () => vi.waitFor(() => expect(a.packets).toHaveLength(1)));
  const latest = target + hash + (scenario === 'timestamp' ? '?t=3' : '');
  history.replaceState(history.state, '', latest);
  await act(async () => {
    write.resolve(scenario === 'rejection' ? new Response(null, { status: 403 }) : undefined);
    await save?.flushPendingSave();
  });
  if (scenario === 'rejection') {
    expect(location.pathname).toBe('/editor/' + first);
    expect(document.body.textContent).toContain('Changes could not be saved');
    expect(previews).toEqual([first]);
    return;
  }
  expect(previews).toEqual([first, second]);
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('Second');
  expect(location.href).toBe(location.origin + latest);
});

it('keeps one pending lookup across equivalent editor links', async () => {
  const { host, previews, finish } = await openFirst(undefined, motionProjectUrl(first));
  await act(async () => writeWorkspaceHistory(`/editor#project/${first}?t=3`));
  await act(async () => finish());
  expect(previews).toEqual([first]);
  expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('First');
});
