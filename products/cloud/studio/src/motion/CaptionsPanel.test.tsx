// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { TimelineTrackControls } from '../player/components/TimelineTrackControls';
import { I18nProvider } from '../i18n/I18n';
import { CaptionsPanel } from './CaptionsPanel';
import { CloudCaptionProperties, useCloudCaptionInspector } from './CloudCaptionProperties';
import type { PropertyPanelProps } from '../components/editor/propertyPanelTypes';
import { TimelineCaptionsMenu } from './TimelineCaptionsMenu';
import { DEFAULT_CAPTION_SETTINGS } from '../../../shared/caption-style';
import { useCaptionWorkspace } from './captionWorkspace';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';
import { usePlayerStore } from '../player/store/playerStore';
import { notifyExternalFileReload } from '../hooks/externalFileReloadBus';
import type { RemoteFileRead } from '../hooks/remoteFileReads';
const state = vi.hoisted(() => ({ composition: 'index.html', fail: false, failWrite: false, tracks: [] as any[], documents: [] as any[], elements: [] as any[], wait: vi.fn(), receipt: vi.fn(), refresh: vi.fn(), toast: vi.fn(), calls: [] as any[] }));
vi.mock('../contexts/StudioContext', () => ({
  useStudioShellContextOptional: () => ({ projectId: 'project', activeCompPath: state.composition }),
  useStudioPlaybackContext: () => ({ timelineElements: state.elements }),
  useStudioShellContext: () => ({ projectId: 'project', activeCompPath: state.composition, showToast: state.toast, waitForPendingDomEditSaves: state.wait, writeBlockedReason: null, renderQueue: { isRendering: false } }),
}));
vi.mock('../contexts/FileManagerContext', () => ({ useFileManagerContext: () => ({ refreshFileTree: state.refresh }) }));
vi.mock('./transcriptClient', () => ({ transcriptRequest: vi.fn(async input => {
  state.calls.push(input);
  if (input.command === 'sources') return { sources: [] };
  if (input.command === 'models') return { models: [] };
  if (input.command === 'list') return { documents: state.documents, jobs: [] };
  if (input.command === 'get') return { document: { revision: 1 } };
  return {};
}) }));
vi.mock('./studioCaptionEdits', () => ({
  readStudioCaptionTracks: async (projectId: string, compositionPath: string, read?: RemoteFileRead) => {
    state.calls.push({ command: 'caption_tracks', projectId, compositionPath });
    if (state.fail) throw new Error('Disconnected');
    if (read) await read(projectId, compositionPath);
    return state.tracks;
  },
  editStudioCaptions: async (shell: { projectId: string; activeCompPath: string }, input: any, onProjected?: (id: string) => void) => {
    state.calls.push({ ...input, projectId: shell.projectId, compositionPath: shell.activeCompPath });
    if (input.command === 'caption_toggle') {
      if (state.failWrite) throw new Error('Version changed');
      if (!state.tracks.length && input.visible) state.tracks = [{ id: 'empty', kind: 'caption', track: 0, label: 'Captions', cueCount: 0, settings: { ...DEFAULT_CAPTION_SETTINGS }, locked: false }];
      state.tracks = state.tracks.map(t => t.kind === 'caption' ? { ...t, settings: { ...t.settings, visible: input.visible } } : t);
    }
    if (input.command === 'caption_update') {
      if (state.failWrite) throw new Error('Version changed');
      state.tracks = input.remove ? state.tracks.filter(t => t.id !== input.transcriptId) : state.tracks.map(t => t.id === input.transcriptId ? { ...t, settings: { ...t.settings, ...input.captionSettings } } : t);
    }
    useCaptionWorkspace.getState().changed();
    onProjected?.(input.transcriptId || 'manual-track');
    await state.receipt();
  },
}));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ revision: 'snapshot', currentVersionId: 'version' })) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(n => n.textContent?.trim() === label || n.getAttribute('aria-label') === label)!;
const render = async (node = <CaptionsPanel />) => act(async () => root.render(<I18nProvider initialLocale="en">{node}</I18nProvider>));
function Properties({ selectionId }: { selectionId?: string }) {
  const inspector = useCloudCaptionInspector(true);
  const id = selectionId ?? inspector?.clip?.id;
  const selection = id ? {
    id, sourceFile: 'index.html', tagName: 'div', selector: '#' + id, element: document.createElement('div'),
    textFields: [{ source: 'self', key: 'self', value: 'Current text' }],
    computedStyles: {}, inlineStyles: {}, dataAttributes: { start: '0' },
  } as PropertyPanelProps['element'] : null;
  const regular = (controls?: PropertyPanelProps['captionControls']) => <div>
    {controls?.scope}Regular properties{controls?.presets}{controls?.placement}
  </div>;
  return inspector ? <CloudCaptionProperties {...inspector} selection={selection}>{regular}</CloudCaptionProperties> : regular();
}
async function renderBoth() {
  useDockLayoutStore.setState({ visiblePanels: new Set(['captions', 'timeline', 'design']) });
  await render(<><aside><CaptionsPanel /></aside><main><Properties /></main></>);
}
const choose = async (label: string, option: string) => {
  await act(async () => button(label).click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role=option]')].find(n => n.textContent?.startsWith(option))!.click());
};
beforeEach(() => {
  usePlayerStore.setState({ currentTime: 0 });
  state.composition = 'index.html'; state.fail = false; state.failWrite = false; state.calls = []; state.elements = [];
  state.tracks = [{ id: 'doc', kind: 'caption', track: 4, label: 'Speech', cueCount: 2, settings: { ...DEFAULT_CAPTION_SETTINGS }, locked: false }];
  state.documents = [{ id: 'doc', source: { path: 'speech.wav', duration: 3 }, segmentCount: 2 }];
  state.receipt.mockReset().mockResolvedValue(undefined); state.wait.mockReset().mockResolvedValue(undefined); state.refresh.mockReset().mockResolvedValue(undefined); state.toast.mockReset();
  useCaptionWorkspace.setState({ selections: {}, requests: {}, inspection: undefined, epoch: 0 }); useDockLayoutStore.setState({ visiblePanels: new Set(['captions', 'timeline']) }); usePlayerStore.setState({ selectedElementId: null });
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); setCachedCloudDisklessMode(null); document.body.innerHTML = ''; vi.useRealTimers(); vi.restoreAllMocks(); });
it('clicking a style immediately patches only appearance and preserves hidden state and native edits', async () => {
  state.tracks[0].settings.visible = false;
  await render(); await act(async () => button('Paper card').click());
  const input = state.calls.find(c => c.command === 'caption_update');
  expect(input).toMatchObject({ projectId: 'project', compositionPath: 'index.html', transcriptId: 'doc', captionSettings: { preset: 'card' } });
  expect(input.captionSettings).toEqual({ preset: 'card' }); expect(input.segments).toBeUndefined(); expect(input.timelineStart).toBeUndefined(); expect(state.refresh).not.toHaveBeenCalled();
  expect(button('Paper card').getAttribute('aria-pressed')).toBe('true'); expect(document.querySelector('[aria-label="Show captions in video"]')?.getAttribute('aria-checked')).toBe('false');
  expect(button('Apply caption style')).toBeUndefined();
});
it('position and size commit immediately without changing the other settings', async () => {
  await render(); await choose('Caption position', 'Top'); await choose('Caption size', '125%');
  expect(state.calls.filter(c => c.command === 'caption_update').map(c => c.captionSettings)).toEqual([{ position: 'top' }, { scale: 1.25 }]);
});
it('a failed write keeps the persisted selection and presents the shared error toast', async () => {
  state.failWrite = true; await render(); await act(async () => button('Paper card').click());
  expect(button('Paper card').getAttribute('aria-pressed')).toBe('false'); expect(state.toast).toHaveBeenCalledWith('Version changed', 'error');
});
it('read recovery retains the track bar; locked tracks cannot be changed, hidden or removed', async () => {
  state.fail = true; await render(); await act(async () => button('Style').click()); expect(document.querySelector('[role=alert]')?.textContent).toContain('Could not load caption tracks'); expect(button('Caption track')).toBeDefined();
  state.fail = false; state.tracks[0].locked = true; await act(async () => button('Retry').click());
  expect(button('Paper card').disabled).toBe(true); expect(button('Hide').disabled).toBe(true); expect(button('Remove caption track').disabled).toBe(true);
});
it('an accepted style edit stays with its original composition while its receipt is pending', async () => {
  let finish!: () => void; state.receipt.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  await render(); await act(async () => button('Paper card').click());
  state.composition = 'other.html'; await render(); await act(async () => finish());
  expect(state.calls.filter(c => c.command === 'caption_update')).toMatchObject([{ compositionPath: 'index.html' }]);
  expect(state.wait).not.toHaveBeenCalled();
  expect(state.toast).not.toHaveBeenCalledWith('Captions updated', 'info');
});
it('new styles remain a draft until adding captions with explicit placement', async () => {
  state.tracks = []; await render(); await act(async () => button('Style').click()); await act(async () => button('Paper card').click()); await act(async () => button('Word highlight').click());
  expect(state.calls.some(c => ['caption_update', 'captions'].includes(c.command))).toBe(false);
  await act(async () => button('Add captions to video').click());
  expect(state.calls.find(c => c.command === 'captions')).toMatchObject({ transcriptId: 'doc', expectedTranscriptRevision: 1, captionSettings: { preset: 'card', pacing: 'word' }, sourceStart: 0, sourceEnd: 3, timelineStart: 0, playbackRate: 1, expectedRevision: 'snapshot', expectedVersionId: 'version' });
});
it('recreating a track is explicit, exposes replacement semantics and allows new pacing', async () => {
  await render(); await act(async () => button('Word highlight').click());
  expect(document.body.textContent).toContain('including manual edits'); expect(state.calls.some(c => c.command === 'captions')).toBe(false);
  await act(async () => button('Recreate captions').click()); expect(state.calls.find(c => c.command === 'captions').captionSettings.pacing).toBe('word');
});
it('new transcript captions stay selected through an old preview refresh and select their new clip', async () => {
  const oldClip = { id: 'old-clip', domId: 'transcript-doc-cue', tag: 'div', sourceFile: 'index.html' };
  const newClip = { id: 'new-clip', domId: 'transcript-recording-cue', tag: 'div', sourceFile: 'index.html' };
  state.elements = [oldClip]; usePlayerStore.setState({ selectedElementId: oldClip.id });
  state.documents.push({ id: 'recording', source: { path: 'recording.wav', duration: 3 }, segmentCount: 1 });
  await render(); await choose('Caption track', 'Create from transcript'); await choose('Caption transcript', 'Original · recording.wav');
  await act(async () => button('Word highlight').click());
  state.refresh.mockImplementation(async () => { state.tracks.push({ ...state.tracks[0], id: 'recording', track: 5, label: 'Recording', settings: { ...DEFAULT_CAPTION_SETTINGS, pacing: 'word' } }); });
  await act(async () => button('Add captions to video').click());
  state.elements = []; await render(); state.elements = [oldClip]; await render();
  expect(button('Word highlight').getAttribute('aria-pressed')).toBe('true');
  state.elements = [oldClip, newClip]; await render();
  expect(usePlayerStore.getState().selectedElementId).toBe('new-clip');
  await act(async () => button('By sentence').click());
  expect(button('Cancel')).toBeDefined(); await act(async () => button('Cancel').click());
  expect(button('Word highlight').getAttribute('aria-pressed')).toBe('true');
  await act(async () => button('By sentence').click()); expect(button('Recreate captions')).toBeDefined();
});
it('selecting a native caption clip selects its track without confusing display-lane numbers', async () => {
  state.tracks.push({ ...state.tracks[0], id: 'second', track: 8, label: 'French' });
  state.elements = [{ id: 'render-key', domId: 'transcript-second-cue', tag: 'div', track: 0, sourceFile: 'index.html' }];
  await render(); await act(async () => usePlayerStore.setState({ selectedElementId: 'render-key' })); await act(async () => button('Paper card').click());
  expect(state.calls.find(c => c.command === 'caption_update').transcriptId).toBe('second');
  expect(button('Edit transcript')).toBeUndefined(); expect(button('Edit text').disabled).toBe(false); expect(button('Word highlight')).toBeUndefined();
});
it('the CC On/Off label and panel share visibility and track removal', async () => {
  await render(<><CaptionsPanel /><TimelineCaptionsMenu /></>);
  expect(button('Caption visibility').textContent).toBe('On'); expect(button('Caption visibility').getAttribute('aria-pressed')).toBe('true');
  await act(async () => button('Hide').click()); expect(button('Caption visibility').getAttribute('aria-pressed')).toBe('false');
  await act(async () => button('Caption visibility').click()); await act(async () => button('Show C1 · Speech').click());
  expect(document.querySelector('[aria-label="Show captions in video"]')?.getAttribute('aria-checked')).toBe('true');
  await act(async () => button('Remove caption track').click()); expect(state.tracks).toHaveLength(0); expect(button('Add captions to video')).toBeDefined();
});

it('creating from the track selector does not jump back to an existing track', async () => {
  await render(); await choose('Caption track', 'Create from transcript');
  expect(button('Recreate captions')).toBeDefined(); expect(button('Word highlight').disabled).toBe(false);
});

it('legacy text selection opens its styles and the CC menu targets that same track', async () => {
  state.documents = [];
  state.tracks = [{ ...state.tracks[0], id: 'old-text', kind: 'text', label: 'Text', settings: { ...DEFAULT_CAPTION_SETTINGS, preset: 'clean', position: 'center' } }];
  state.elements = [{ id: 'title', domId: 'text-old-text-cue', timelineRole: 'text', tag: 'div', track: 0, sourceFile: 'index.html' }];
  await render(<><CaptionsPanel /><TimelineCaptionsMenu /></>);
  await act(async () => usePlayerStore.setState({ selectedElementId: 'title' }));
  expect(button('Caption track').textContent).toContain('T1 · Text');
  expect(document.body.textContent).not.toContain('No caption tracks yet');
  expect(button('Word highlight')).toBeUndefined();
  await act(async () => button('Clean white').click());
  expect(state.calls.find(c => c.command === 'caption_update').transcriptId).toBe('old-text');
  await act(async () => useCaptionWorkspace.getState().open('project', { compositionPath: 'index.html', mode: 'manual' }));
  await act(async () => button('Caption visibility').click());
  await act(async () => button('T1 · Text').click());
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Style');
  expect(button('Caption track').textContent).toContain('T1 · Text');
});

it('text blocks sharing one timeline lane retain its number and use their edited content in both selectors', async () => {
  state.documents = [];
  state.tracks = ['first', 'second'].map(id => ({ ...state.tracks[0], id, kind: 'text', label: 'Original text', track: 5 }));
  state.elements = state.tracks.map((track, index) => ({ id: track.id, domId: `text-${track.id}-cue`, timelineRole: 'text', tag: 'div', track: 0, sourceFile: 'index.html', text: { value: index ? 'Second title' : 'Edited title' } }));
  await render(<><CaptionsPanel /><TimelineCaptionsMenu /></>);
  expect(button('Caption track').textContent).toContain('T1 · Edited title');
  await act(async () => button('Caption visibility').click());
  expect(button('T1 · Edited title')).toBeDefined();
  expect(button('T1 · Second title')).toBeDefined();
  expect(button('T2 · Second title')).toBeUndefined();
  await act(async () => button('T1 · Second title').click());
  expect(button('Caption track').textContent).toContain('T1 · Second title');
  await act(async () => button('Paper card').click());
  expect(state.calls.find(c => c.command === 'caption_update').transcriptId).toBe('second');
});

it('empty styles offer both creation routes and CC opens a specific tool even while the panel is visible', async () => {
  state.tracks = []; state.documents = [];
  await render(<><CaptionsPanel /><TimelineCaptionsMenu /></>);
  await act(async () => button('Style').click());
  expect(button('Caption track')).toBeUndefined();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid=caption-controls] button')].find(n => n.textContent === 'Add captions')!.click());
  expect(document.querySelector('textarea[aria-label="Caption text"]')).not.toBeNull();
  await act(async () => button('Caption visibility').click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(n => n.textContent === 'Auto captions' && n.getAttribute('role') !== 'tab')!.click());
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Auto captions');
});

it('creation selects its returned track after asynchronous track and preview refresh', async () => {
  await render();
  await act(async () => useCaptionWorkspace.getState().open('project', { compositionPath: 'index.html', mode: 'style', trackId: 'created', selectClip: true }));
  state.tracks = [...state.tracks, { ...state.tracks[0], id: 'created', label: 'New captions' }];
  state.elements = [{ id: 'new-cue', domId: 'transcript-created-cue', tag: 'div', sourceFile: 'index.html' }];
  await act(async () => useCaptionWorkspace.getState().changed());
  await render();
  expect(button('Caption track').textContent).toContain('New captions');
  expect(usePlayerStore.getState().selectedElementId).toBe('new-cue');
  await act(async () => button('Paper card').click());
  expect(state.calls.find(c => c.command === 'caption_update').transcriptId).toBe('created');
});

it('a panel request for another composition does not override this composition', async () => {
  useCaptionWorkspace.getState().open('project', { compositionPath: 'other.html', mode: 'manual' });
  await render();
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Style');
});

it('refreshes a visible track from its file-change event without consulting unrelated compositions', async () => {
  await render();
  const read = vi.fn(async () => ({ content: 'peer source', version: 'peer', missing: false }));
  state.calls = [];
  await act(async () => notifyExternalFileReload('other.html', read));
  expect(read).not.toHaveBeenCalled();
  state.tracks = [{ ...state.tracks[0], settings: { ...state.tracks[0].settings, preset: 'card', visible: false } }];
  await act(async () => notifyExternalFileReload('index.html', read));
  expect(read).toHaveBeenCalledWith('project', 'index.html');
  expect(button('Paper card').getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('[aria-label="Show captions in video"]')?.getAttribute('aria-checked')).toBe('false');
});

it('does no recurring caption discovery and refreshes visible consumers after edits', async () => {
 vi.useFakeTimers();
 const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
 await render(<><CaptionsPanel /><TimelineCaptionsMenu /></>);
 state.calls = [];
 await act(async () => vi.advanceTimersByTimeAsync(20000));
 expect(state.calls).toHaveLength(0);
 await act(async () => useDockLayoutStore.setState({ visiblePanels: new Set(['timeline']) }));
 await act(async () => useCaptionWorkspace.getState().changed());
 expect(state.calls.map(c => c.command)).toEqual(['caption_tracks']);
 state.calls = [];
 await act(async () => { visibility.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange')); });
 await act(async () => { useCaptionWorkspace.getState().changed(); await vi.advanceTimersByTimeAsync(20000); });
 expect(state.calls).toHaveLength(0);
 await act(async () => { visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); });
 expect(state.calls.map(c => c.command)).toEqual(['caption_tracks']);
});

const selectedTab = () => document.querySelector('[role=tab][aria-selected=true]')?.textContent;
const captionInput = () => document.querySelector<HTMLTextAreaElement>('[aria-label="Caption text"]');

async function deferSelectedTrack() {
  const [track] = state.tracks;
  state.tracks = [];
  state.elements = ['first', 'second'].map(id => ({ id, domId: `transcript-doc-${id}`, tag: 'div', sourceFile: 'index.html' }));
  usePlayerStore.setState({ selectedElementId: 'first' });
  await render();
  state.tracks = [track];
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const read = vi.fn(async () => {
    await promise;
    return { content: 'captions', version: 'updated', missing: false };
  });
  await act(async () => notifyExternalFileReload('index.html', read));
  expect(read).toHaveBeenCalledOnce();
  return { resolve, reject };
}

it.each(['Add captions', 'Auto captions', 'Style'])(
  'targets the selected clip when its second track arrives after choosing %s',
  async tab => {
    state.elements = [{ id: 'clip', domId: 'transcript-second-cue', tag: 'div', sourceFile: 'index.html' }];
    usePlayerStore.setState({ selectedElementId: 'clip' });
    await render();
    expect(button('Caption track').textContent).toContain('Speech');

    const gate = Promise.withResolvers<void>();
    state.tracks = [...state.tracks, { ...state.tracks[0], id: 'second', track: 8, label: 'French' }];
    await act(async () => notifyExternalFileReload('index.html', async () => {
      await gate.promise;
      return { content: 'captions', version: 'updated', missing: false };
    }));
    await act(async () => button(tab).click());
    await act(async () => gate.resolve());
    const panelAfterRead = selectedTab();
    if (panelAfterRead !== 'Style') await act(async () => button('Style').click());
    await act(async () => button('Paper card').click());
    expect(state.calls.find(call => call.command === 'caption_update')?.transcriptId).toBe('second');
    expect(button('Caption track').textContent).toContain('French');
    expect(panelAfterRead).toBe(tab === 'Add captions' ? 'Add captions' : 'Style');
  },
);

it('keeps a manual draft when the selected clip’s track arrives and opens its submitted captions', async () => {
  const pending = await deferSelectedTrack();
  await act(async () => button('Add captions').click());
  const enterText = (value: string) => act(async () => {
    const input = captionInput()!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await enterText('First manual caption');
  await act(async () => pending.resolve());
  expect(selectedTab()).toBe('Add captions');
  expect(captionInput()?.value).toBe('First manual caption');
  await enterText(`${captionInput()!.value}\nSecond manual caption`);

  state.tracks = [...state.tracks, { ...state.tracks[0], id: 'manual-track', label: 'New captions' }];
  await act(async () => document.querySelector<HTMLButtonElement>('section[aria-label="Manual captions"] button')!.click());
  expect(state.calls.find(call => call.command === 'caption_add')).toMatchObject({
    segments: [{ text: 'First manual caption' }, { text: 'Second manual caption' }],
  });
  expect(selectedTab()).toBe('Style');
  expect(button('Caption track').textContent).toContain('New captions');
});

it('opens styles for a late track without a tab choice and resets the choice for each clip', async () => {
  const pending = await deferSelectedTrack();
  expect(selectedTab()).toBe('Auto captions');
  await act(async () => pending.resolve());
  expect(selectedTab()).toBe('Style');
  await act(async () => button('Add captions').click());
  await act(async () => usePlayerStore.setState({ selectedElementId: 'second' }));
  expect(selectedTab()).toBe('Style');
  await act(async () => button('Add captions').click());
  await act(async () => usePlayerStore.setState({ selectedElementId: 'first' }));
  expect(selectedTab()).toBe('Style');
});

it('keeps the existing Auto captions behavior for timeline requests and same-track clip changes', async () => {
  const pending = await deferSelectedTrack();
  await act(async () => useCaptionWorkspace.getState().open('project', { compositionPath: 'index.html', mode: 'auto' }));
  await act(async () => pending.resolve());
  expect(selectedTab()).toBe('Style');
  await act(async () => button('Auto captions').click());
  await act(async () => usePlayerStore.setState({ selectedElementId: 'second' }));
  expect(selectedTab()).toBe('Auto captions');
});

it('respects a manual panel choice from the timeline while the selected track loads', async () => {
  const pending = await deferSelectedTrack();
  await act(async () => useCaptionWorkspace.getState().open('project', { compositionPath: 'index.html', mode: 'manual' }));
  await act(async () => pending.resolve());
  expect(selectedTab()).toBe('Add captions');
});

it('keeps the chosen panel through a failed track read and recovery on the same clip', async () => {
  const pending = await deferSelectedTrack();
  await act(async () => button('Add captions').click());
  await act(async () => pending.reject(new Error('Disconnected')));
  expect(selectedTab()).toBe('Add captions');
  await act(async () => useCaptionWorkspace.getState().changed());
  expect(selectedTab()).toBe('Add captions');
});

it('a late created-clip refresh does not replace a newer manual-caption draft', async () => {
  await render();
  await act(async () => useCaptionWorkspace.getState().open('project', { compositionPath: 'index.html', mode: 'style', trackId: 'doc', selectClip: true }));
  await act(async () => button('Add captions').click());
  const input = document.querySelector<HTMLTextAreaElement>('[aria-label="Caption text"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Keep this draft'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  state.elements = [{ id: 'created', domId: 'transcript-doc-cue', tag: 'div', track: 4, sourceFile: 'index.html' }];
  await render();
  expect(document.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('Add captions');
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Caption text"]')?.value).toBe('Keep this draft');
  expect(usePlayerStore.getState().selectedElementId).toBeNull();
});


it('skips the CC menu and its track reads in the cloud Agent editor but keeps it in plugin embeds', async () => {
  setCachedCloudDisklessMode(true);
  vi.spyOn(window, 'parent', 'get').mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  const originalUrl = location.href;
  try {
    history.replaceState(null, '', '/?embed=1&hostChrome=1&superAgent=1&saBridge=fixture');
    await render(<TimelineCaptionsMenu />);
    expect(button('Caption visibility')).toBeUndefined();
    expect(state.calls).toHaveLength(0);

    history.replaceState(null, '', '/?embed=1&hostChrome=1');
    await render(<TimelineCaptionsMenu />);
    expect(button('Caption visibility').textContent).toBe('On');
    expect(state.calls.map(call => call.command)).toEqual(['caption_tracks']);
  } finally {
    history.replaceState(null, '', originalUrl);
  }
});

it('the CC switch enables an empty track once and retains Off after reload', async () => {
  state.tracks = [];
  await render(<TimelineCaptionsMenu />); expect(button('Caption visibility').textContent).toBe('Off');
  await act(async () => button('Caption visibility').click());
  await act(async () => button('On').click());
  expect(state.calls.find(c => c.command === 'caption_toggle')).toMatchObject({ visible: true, compositionPath: 'index.html' });
  expect(button('Caption visibility').textContent).toBe('On'); expect(state.tracks).toHaveLength(1);
  await act(async () => button('Off').click());
  expect(button('Caption visibility').textContent).toBe('Off'); expect(state.tracks).toHaveLength(1);
  await render(<TimelineCaptionsMenu />); expect(button('Caption visibility').textContent).toBe('Off');
});
it('a rejected global caption toggle leaves the saved state and reports a toast', async () => {
  await render(<TimelineCaptionsMenu />); state.failWrite = true;
  await act(async () => button('Caption visibility').click()); await act(async () => button('Off').click());
  expect(button('Caption visibility').textContent).toBe('On'); expect(state.toast).toHaveBeenCalledWith('Version changed', 'error');
});

it.each([
  ['srt', '1\n00:00:00,000 --> 00:00:02,000\nCloud subtitle'],
  ['vtt', 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nCloud subtitle'],
])('opens directly on creation with existing cloud tracks and imports %s without reading tracks', async (extension, subtitles) => {
  setCachedCloudDisklessMode(true);
  await renderBoth();
  expect(state.calls).toEqual([]);
  expect(document.querySelector('aside h2')?.textContent).toBe('Add subtitles');
  expect(document.querySelector('aside [aria-label="Caption style"]')).toBeNull();
  expect(document.querySelector('main')?.textContent).toBe('Regular properties');
  for (const label of ['Back', 'Add subtitles', 'Auto captions', 'Edit text', 'Caption track']) {
    expect(button(label)).toBeUndefined();
  }
  expect(button('Import SRT / VTT').disabled).toBe(false);
  const input = document.querySelector<HTMLInputElement>('input[accept=".srt,.vtt"]')!;
  Object.defineProperty(input, 'files', { value: [new File([subtitles], 'captions.' + extension)] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(state.calls).toEqual([expect.objectContaining({ command: 'caption_add', subtitles })]);
  expect(button('Add to timeline')).toBeDefined();
});

function cue(id: string, track: number, start = 0) {
  return { id: `transcript-${id}-cue-${start}`, tag: 'div', sourceFile: 'index.html', timelineRole: 'caption', track, start, duration: 3 };
}
function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('keeps the cloud form together and writes each line at the existing duration from the playhead', async () => {
  setCachedCloudDisklessMode(true);
  state.tracks = [];
  await render();
  expect(document.querySelector('[role=tablist]')).toBeNull();
  expect(button('Back')).toBeUndefined();
  expect(button('Add to timeline').disabled).toBe(true);
  const text = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Caption text"]')!;
  const seconds = document.querySelector<HTMLInputElement>('input[type=number]')!;
  expect(text.closest('label')?.textContent).toBe('Caption text');
  expect(seconds.closest('label')?.textContent).toBe('Caption duration (seconds)');
  expect(seconds.value).toBe('3');
  await act(async () => { typeInto(text, '第一句\n第二句'); typeInto(seconds, '0'); });
  expect(button('Add to timeline').disabled).toBe(true);
  await act(async () => { typeInto(seconds, '1.5'); usePlayerStore.setState({ currentTime: 7 }); });
  await act(async () => button('Add to timeline').click());
  expect(state.calls.filter(call => call.command === 'caption_add')).toEqual([expect.objectContaining({
    textKind: 'caption', timelineStart: 7, segments: [
      { id: 'cue-1', text: '第一句', start: 0, end: 1.5 },
      { id: 'cue-2', text: '第二句', start: 1.5, end: 3 },
    ],
  })]);
});

it('keeps the add form and draft independent from selected captions and edits only in Properties', async () => {
  setCachedCloudDisklessMode(true);
  const first = cue('doc', 4), next = cue('doc', 4, 3);
  state.elements = [first, next];
  state.tracks[0].cueSettings = { [first.id]: DEFAULT_CAPTION_SETTINGS, [next.id]: DEFAULT_CAPTION_SETTINGS };
  usePlayerStore.getState().setSelectedElementId(first.id);
  await renderBoth();
  const input = document.querySelector<HTMLTextAreaElement>('aside textarea')!;
  expect(input.value).toBe('');
  await act(async () => typeInto(input, 'A new draft'));
  await act(async () => usePlayerStore.getState().setSelectedElementId(next.id));
  expect(document.querySelector('aside textarea')).toBe(input);
  expect(input.value).toBe('A new draft');
  expect(document.querySelector('aside')?.textContent).not.toMatch(/Current caption|Edit text|Back|Track style|Caption track/);
  expect(document.querySelector('main')?.textContent).toContain('Current caption');
  await act(async () => button('Paper card').click());
  expect(state.calls.filter(c => c.command === 'caption_update')).toEqual([
    expect.objectContaining({ transcriptId: 'doc', appearanceTarget: { cueId: next.id }, captionSettings: { preset: 'card' } }),
  ]);
  await act(async () => button('Add to timeline').click());
  expect(state.calls.find(c => c.command === 'caption_add')).toMatchObject({
    textKind: 'caption', segments: [{ text: 'A new draft' }],
  });
  expect(input.value).toBe('');
  await act(async () => typeInto(input, 'Next draft'));
  const created = cue('manual-track', 5);
  state.elements = [...state.elements, created];
  state.tracks.push({ ...state.tracks[0], id: 'manual-track', track: 5, cueSettings: { [created.id]: DEFAULT_CAPTION_SETTINGS } });
  await renderBoth();
  expect(usePlayerStore.getState().selectedElementId).toBe(created.id);
  expect(useDockLayoutStore.getState().pendingActivation).toBe('design');
  await act(async () => usePlayerStore.getState().setSelectedElementId(first.id));
  await renderBoth();
  expect(usePlayerStore.getState().selectedElementId).toBe(first.id);
  expect(input.value).toBe('Next draft');
  expect(document.querySelector('aside textarea')).toBe(input);
});

it('follows the selected timeline cue without offering a second track picker in cloud Properties', async () => {
  setCachedCloudDisklessMode(true);
  const second = { ...state.tracks[0], id: 'en', label: 'English', track: 5,
    settings: { ...DEFAULT_CAPTION_SETTINGS, visible: false, scale: 1.1 } };
  state.tracks.push(second);
  state.elements = [cue('doc', 4), cue('en', 5), cue('en', 5, 3)];
  state.tracks[0].cueSettings = { [state.elements[0].id]: DEFAULT_CAPTION_SETTINGS };
  state.tracks[1].cueSettings = { [state.elements[1].id]: second.settings };
  usePlayerStore.getState().setSelectedElementId(state.elements[1].id);
  await renderBoth();
  await act(async () => button('Track style').click());
  expect(document.querySelector('aside [role=combobox]')).toBeNull();
  expect(document.querySelector('main [role=combobox]')).toBeNull();
  expect(button('Caption track')).toBeUndefined();
  expect(button('Rename track for this session')).toBeUndefined();
  expect(document.querySelector('main')?.textContent).toContain('C2');
  expect(usePlayerStore.getState().selectedElementId).toBe(state.elements[1].id);
  expect(useDockLayoutStore.getState().pendingActivation).toBe('design');
  expect(document.body.textContent).toContain('Captions hidden');
  await act(async () => button('Top').click());
  await act(async () => button('Increase font size').click());
  await act(async () => button('Paper card').click());
  expect(state.calls.filter(c => c.command === 'caption_update').map(c => [c.transcriptId, c.captionSettings])).toEqual([
    ['en', { position: 'top' }], ['en', { scale: 1.25 }], ['en', { preset: 'card' }],
  ]);
  expect(state.tracks[1].settings.visible).toBe(false);
  expect(state.tracks[0].settings).toEqual(DEFAULT_CAPTION_SETTINGS);
  await act(async () => usePlayerStore.getState().setSelectedElementId(state.elements[0].id));
  expect(button('Caption track')).toBeUndefined();
  expect(button('Current caption').getAttribute('aria-pressed')).toBe('true');
  await act(async () => button('Track style').click());
  expect(document.querySelector('main')?.textContent).toContain('C1');
  expect(button('Caption track')).toBeUndefined();
  await act(async () => button('Center').click());
  expect(state.calls.filter(call => call.command === 'caption_update').at(-1)).toMatchObject({
    transcriptId: 'doc', captionSettings: { position: 'center' }, appearanceTarget: {},
  });
});

it('prevents edits to locked captions and leaves creation available', async () => {
  setCachedCloudDisklessMode(true);
  const clip = cue('doc', 3);
  state.elements = [clip];
  state.tracks[0].locked = true;
  state.tracks[0].cueSettings = { [clip.id]: DEFAULT_CAPTION_SETTINGS };
  usePlayerStore.getState().setSelectedElementId(clip.id);
  await renderBoth();
  expect(button('Paper card').disabled).toBe(true);
  await act(async () => button('Track style').click());
  for (const name of ['Top', 'Decrease font size', 'Paper card']) expect(button(name).disabled).toBe(true);
  expect(document.querySelector<HTMLTextAreaElement>('aside textarea')?.disabled).toBe(false);
  expect(state.calls.every(c => c.command === 'caption_tracks')).toBe(true);
});

it('inspects individual cues without the left panel and resets the target on a new selection', async () => {
  setCachedCloudDisklessMode(true);
  const first = cue('doc', 4), next = { ...cue('doc', 4, 3), hfId: 'tr-doc-cue-3' };
  state.elements = [first, next, { id: 'video', tag: 'video' }];
  state.tracks[0].cueSettings = {
    [first.id]: { ...DEFAULT_CAPTION_SETTINGS, preset: 'clean' },
    [next.hfId]: { ...DEFAULT_CAPTION_SETTINGS, position: 'top' },
  };
  useDockLayoutStore.setState({ visiblePanels: new Set(['design']), pendingActivation: null });
  usePlayerStore.getState().setSelectedElementId(next.id);
  await render(<Properties />);
  expect(useDockLayoutStore.getState().pendingActivation).toBe('design');
  expect(button('Top').getAttribute('aria-pressed')).toBe('true');
  expect(document.body.textContent).toContain('Regular properties');
  expect(button('Increase font size')).toBeUndefined();
  await act(async () => button('Paper card').click());
  await act(async () => button('Apply to all captions').click());
  await act(async () => button('Track style').click());
  expect(button('Increase font size').disabled).toBe(false);
  expect(document.body.textContent).not.toContain('Regular properties');
  await act(async () => button('Center').click());
  expect(state.calls.filter(c => c.command === 'caption_update').map(c => c.appearanceTarget)).toEqual([
    { cueId: next.hfId }, { cueId: next.hfId, applyToAll: true }, { laneCueId: next.hfId, laneCueIds: [first.id, next.hfId] },
  ]);
  await act(async () => usePlayerStore.getState().setSelectedElementId(first.id));
  expect(button('Current caption').getAttribute('aria-pressed')).toBe('true');
  expect(button('Clean white').getAttribute('aria-pressed')).toBe('true');
  expect(button('Increase font size')).toBeUndefined();
  await act(async () => usePlayerStore.getState().setSelectedElementId('video'));
  expect(button('Apply to all captions')).toBeUndefined();
  expect(document.body.textContent).toContain('Regular properties');
});

it('does not bind a stale text selection to a newly selected caption', async () => {
  setCachedCloudDisklessMode(true);
  const clip = cue('doc', 4);
  state.elements = [clip];
  state.tracks[0].cueSettings = { [clip.id]: DEFAULT_CAPTION_SETTINGS };
  useDockLayoutStore.setState({ visiblePanels: new Set(['design']) });
  usePlayerStore.getState().setSelectedElementId(clip.id);
  await render(<Properties selectionId="other" />);
  expect(document.body.textContent).not.toContain('Regular properties');
  expect(button('Top')).toBeDefined();
  await render(<Properties />);
  expect(document.body.textContent).toContain('Regular properties');
  expect(document.querySelectorAll('[aria-label="Caption position"]')).toHaveLength(1);
});

it('labels the selected lane C2 when two lanes share a transcript', async () => {
  setCachedCloudDisklessMode(true);
  const first = cue('doc', 4), second = cue('doc', 5, 3);
  state.elements = [first, second];
  state.tracks[0].cueSettings = { [first.id]: DEFAULT_CAPTION_SETTINGS, [second.id]: DEFAULT_CAPTION_SETTINGS };
  useDockLayoutStore.setState({ visiblePanels: new Set(['timeline', 'design']), pendingActivation: null });
  await render(<><Properties /><TimelineTrackControls elements={[second]}
    track={5} number={2} label="Captions" hidden={false} audioOnly={false} toggleHidden={vi.fn()} /></>);
  await act(async () => button('C2 · Track style').click());
  expect(document.querySelector('[data-motion-inspector]')?.textContent).toContain('C2');
  await act(async () => button('Top').click());
  expect(state.calls.find(call => call.command === 'caption_update')).toMatchObject({
    transcriptId: 'doc', captionSettings: { position: 'top' }, appearanceTarget: { laneCueId: second.id, laneCueIds: [second.id] },
  });
});

it('opens the clicked cloud timeline track in Properties and does not target its first cue', async () => {
  setCachedCloudDisklessMode(true);
  state.tracks.push({ ...state.tracks[0], id: 'english', label: 'English', track: 5 });
  state.elements = [cue('doc', 4), cue('english', 5)];
  useDockLayoutStore.setState({ visiblePanels: new Set(['timeline', 'design']), pendingActivation: null });
  usePlayerStore.getState().setSelectedElementId(state.elements[0].id);
  await render(<><Properties /><TimelineTrackControls elements={[state.elements[1]]}
    track={5} number={2} label="English" hidden={false} audioOnly={false} toggleHidden={vi.fn()} /></>);
  await act(async () => button('C2 · Track style').click());
  expect(usePlayerStore.getState().selectedElementId).toBeNull();
  expect(useDockLayoutStore.getState().pendingActivation).toBe('design');
  expect(button('Caption track')).toBeUndefined();
  expect(document.querySelector('[data-motion-inspector]')?.textContent).toContain('C2');
  expect(useCaptionWorkspace.getState().requests.project).toBeUndefined();
  await act(async () => button('Top').click());
  expect(state.calls.find(call => call.command === 'caption_update')).toMatchObject({
    transcriptId: 'english', captionSettings: { position: 'top' }, appearanceTarget: {},
  });
});

it('keeps appearance in Properties even when cloud speech recognition is available', async () => {
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ asr: true });
  try {
    state.elements = [cue('doc', 4)];
    state.tracks[0].cueSettings = { [state.elements[0].id]: DEFAULT_CAPTION_SETTINGS };
    usePlayerStore.getState().setSelectedElementId(state.elements[0].id);
    await renderBoth();
    expect(button('Auto captions').getAttribute('aria-selected')).toBe('false');
    expect(button('Manual captions').getAttribute('aria-selected')).toBe('true');
    expect(button('Style')).toBeUndefined();
    expect(document.querySelector('aside [aria-label="Caption style"]')).toBeNull();
    expect(document.querySelector('main [aria-label="Caption style"]')).toBeTruthy();
  } finally { setCloudFeatureOverridesForTest(null); }
});

it('leaves the original caption tabs, track actions and text form in external embeds', async () => {
  setCachedCloudDisklessMode(true);
  const originalUrl = location.href;
  try {
    history.replaceState(null, '', '/?embed=1&hostChrome=1');
    await renderBoth();
    expect(document.querySelector('main')?.textContent).toBe('Regular properties');
    expect(button('Style').getAttribute('aria-selected')).toBe('true');
    expect(button('Remove caption track')).toBeDefined();
    await act(async () => button('Add captions').click());
    expect(button('Import SRT / VTT').disabled).toBe(false);
    expect(document.querySelector('.om-cloud-captions')).toBeNull();
  } finally {
    history.replaceState(null, '', originalUrl);
  }
});
