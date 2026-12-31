// @vitest-environment happy-dom
import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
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
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { MotionApp } from './MotionApp';
import { motionProjectUrl, navigateToMotionProject } from './StudioProjectsSection';

vi.mock('./MotionProjectEditor', () => ({ preloadMotionProjectEditor: vi.fn() }));
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: EditProbe }));

let rejectNavigation = false;
let save: ReturnType<typeof useEditorSave> | null;
function EditProbe({ artifact }: { artifact: { projectId: string; title: string } }) {
  const { projectId } = useServerConnection(artifact.projectId);
  const { writeProjectFile } = useProjectFileWriter({ projectId });
  const editor = useEditorSave({
    projectIdRef: useRef(projectId),
    editingFileRef: useRef({ path: 'index.html', content: artifact.title }),
    writeProjectFile, recordEdit: async () => {}, setRefreshKey: vi.fn(), showToast: vi.fn(),
  });
  const { registerEditor } = useWorkspaceChrome();
  React.useEffect(() => {
    registerEditor({
      blocked: false, saveState: '', message: '',
      waitForSaves: async () => {
        if (rejectNavigation) throw new Error('Stay in the current project');
        await save!.flushPendingSave();
      },
    });
    return () => registerEditor(null);
  }, [registerEditor]);
  React.useLayoutEffect(() => {
    save = editor;
    return () => { save = null; };
  });
  return <NLEProvider projectId={projectId!}>
    <div data-viewer-project={projectId}>{artifact.title}</div>
  </NLEProvider>;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => preloadAllWorkspacePages(), 90_000);

async function traverse(delta: number, verify: () => void) {
  await act(async () => { history.go(delta); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    verify();
  }, { timeout: 5000 });
}

it('replaces the editor and its autosave target on a Motion asset history push', async () => {
  const first = '11111111-1111-1111-1111-111111111111';
  const second = '22222222-2222-2222-2222-222222222222';
  let denyWrite = true;
  let releaseWrite!: () => void;
  const delayedWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  let retryStarted!: () => void;
  const retrying = new Promise<void>(resolve => { retryStarted = resolve; });
  const a = orderedEditFixture(first, { 'index.html': 'First' }, async () => {
    if (denyWrite) return Response.json({ message: 'Forbidden' }, { status: 403 });
    retryStarted();
    await delayedWrite;
  });
  const b = orderedEditFixture(second, { 'index.html': 'Second' });
  const projects = [{ id: first, title: 'First' }, { id: second, title: 'Second' }];
  let finish!: () => void;
  const opening = new Promise<void>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (pathname.startsWith('/api/projects/' + first + '/')) return a.request(url, init);
    if (pathname.startsWith('/api/projects/' + second + '/')) return b.request(url, init);
    if (pathname === '/motion-api/projects') return Response.json({ activeId: first, projects });
    const projectId = searchParams.get('projectId');
    if (pathname === '/motion-api/preview/open') {
      if (projectId === second) await opening;
      const title = (projectId === first ? a : b).files['index.html'];
      return Response.json({ projectId, sessionId: projectId, artifact: { id: projectId, projectId, kind: 'motion-project', title } });
    }
    return Response.json({ projectId, revision: 'r' });
  }));
  setCachedCloudDisklessMode(true);
  history.replaceState(null, '', motionProjectUrl(first));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider><MotionApp /></I18nProvider>));
    expect(host.querySelector('[data-viewer-project]')?.textContent).toBe('First');
    expect(usePlayerStore.getState().timelineProjectId).toBe(first);
    act(() => {
      usePlayerStore.getState().setDuration(54);
      usePlayerStore.getState().setIsPlaying(true);
    });
    act(() => save!.handleContentChange('Pending First'));
    await act(async () => writeWorkspaceHistory('/assets'));
    await act(async () => navigateToMotionProject(second));
    expect(location.pathname).toBe('/assets');
    expect(a.files['index.html']).toBe('First');
    expect(save!.getPendingCandidate()?.content).toBe('Pending First');
    expect(usePlayerStore.getState().timelineProjectId).toBe(first);
    denyWrite = false;
    await act(async () => {
      const switching = navigateToMotionProject(second);
      await retrying;
      expect(location.pathname).toBe('/assets');
      expect(a.files['index.html']).toBe('First');
      expect(b.files['index.html']).toBe('Second');
      releaseWrite();
      await switching;
    });
    expect(a.files['index.html']).toBe('Pending First');
    expect(location.pathname).toBe('/editor/' + second);
    await act(async () => {
      save?.handleContentChange('Intended for Second');
      await save?.flushPendingSave();
    });
    await vi.waitFor(() => expect(a.files['index.html']).toBe('Pending First'), { timeout: 5000 });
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
    expect(a.files['index.html']).toBe('Pending First');
    const expectEditor = (id: string) => {
      expect(location.pathname).toBe('/editor/' + id);
      expect(host.querySelector('[data-viewer-project]')?.getAttribute('data-viewer-project')).toBe(id);
      expect(usePlayerStore.getState().timelineProjectId).toBe(id);
    };
    await traverse(-1, () => expect(location.pathname).toBe('/assets'));
    await traverse(-1, () => expectEditor(first));
    act(() => save!.handleContentChange('Keep First'));
    const originalEditor = host.querySelector('[data-viewer-project]');
    rejectNavigation = true;
    await traverse(1, () => {
      expectEditor(first);
      expect(document.querySelector('[data-feedback-layer] [role=alert]')).not.toBeNull();
    });
    expect(host.querySelector('[data-viewer-project]')).toBe(originalEditor);
    expect(save!.getPendingCandidate()?.content ?? a.files['index.html']).toBe('Keep First');
    rejectNavigation = false;
    await traverse(1, () => expect(location.pathname).toBe('/assets'));
    expect(a.files['index.html']).toBe('Keep First');
    await traverse(1, () => expectEditor(second));
    await act(async () => {
      save!.handleContentChange('Second after Forward');
      await save!.flushPendingSave();
    });
    expect(b.files['index.html']).toBe('Second after Forward');
    expect(a.files['index.html']).toBe('Keep First');
  } finally {
    rejectNavigation = false;
    act(() => root.unmount());
    host.remove();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  }
});
