// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { orderedEditFixture } from '../../tests/orderedEditFixture';
import type { StudioShellValue } from '../contexts/StudioContext';
import { openTimelineSource } from '../player/lib/peerTimeline';
import { usePlayerStore } from '../player/store/playerStore';
import { editStudioCaptions, readStudioCaptionTracks } from './studioCaptionEdits';

const path = 'compositions/intro.html';
const html = '<main data-composition-id="intro" data-width="1920" data-height="1080" data-duration="10"></main>';
function openProject() {
  const projectId = crypto.randomUUID();
  setCachedCloudDisklessMode(true);
  onTestFinished(() => setCachedCloudDisklessMode(null));
  const shell = {
    projectId, activeCompPath: path, previewIframeRef: { current: null }, recordEdit: vi.fn(async () => {}), reloadPreview: vi.fn(),
  };
  usePlayerStore.setState({ timelineProjectId: projectId, elements: [], duration: 10 });
  onTestFinished(openTimelineSource(projectId, path));
  onTestFinished(() => { vi.unstubAllGlobals(); usePlayerStore.setState({ timelineProjectId: null, elements: [] }); });
  return { projectId, shell: shell as unknown as StudioShellValue, record: shell.recordEdit };
}
const segments = [{ id: 'line', text: 'Opening', start: 0, end: 2 }];
it('uses the same projected caption source in the panel, timeline and ordered transport before a save returns', async () => {
  const { projectId, shell, record } = openProject();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const server = orderedEditFixture(projectId, { [path]: html }, () => gate);
  let trackId = '';
  const add = editStudioCaptions(shell, { command: 'caption_add', segments }, id => { trackId = id; });
  await vi.waitFor(() => { expect(trackId).toBeTruthy(); expect(server.packets).toHaveLength(1); });
  expect(usePlayerStore.getState().elements.some(element => element.domId?.includes(trackId))).toBe(true);
  const color = editStudioCaptions(shell, { command: 'caption_update', transcriptId: trackId, captionSettings: { preset: 'card' } });
  const hide = editStudioCaptions(shell, { command: 'caption_toggle', visible: false });
  const imported = editStudioCaptions(shell, { command: 'caption_add', textKind: 'text', segments: [{ ...segments[0]!, text: 'Title' }] });
  const tracks = await readStudioCaptionTracks(projectId, path);
  expect(tracks.find(t => t.id === trackId)).toMatchObject({ cueCount: 1, settings: { preset: 'card', visible: false } });
  expect(tracks.find(t => t.kind === 'text')).toMatchObject({ cueCount: 1 });
  expect(server.files[path]).toBe(html);
  expect(record).not.toHaveBeenCalled();
  release(); await Promise.all([add, color, hide, imported]);
  expect(server.packets.map(packet => packet.length)).toEqual([1, 3]);
  const following = server.packets[1]!;
  expect(following[1]!.files[0]!.baseVersion).toEqual({after: following[0]!.id});
  expect(following[2]!.files[0]!.baseVersion).toEqual({after: following[1]!.id});
  expect(record).toHaveBeenCalledTimes(4);
  expect(await readStudioCaptionTracks(projectId, path)).toEqual(tracks);
  expect(server.files[path]).toContain('Opening');
  expect(server.files[path]).toContain('Title');
  expect(server.request.mock.calls.filter(([url]) => String(url).includes('/files/'))).toHaveLength(1);
});

it('persists one cue, a track and all subtitles independently without changing timing, text layers or visibility', async () => {
  const { projectId, shell } = openProject();
  const server = orderedEditFixture(projectId, { [path]: html });
  const track = crypto.randomUUID(), translation = crypto.randomUUID(), title = crypto.randomUUID();
  await editStudioCaptions(shell, { command: 'caption_add', transcriptId: track,
    segments: [...segments, { id: 'end', text: 'Ending', start: 4, end: 6 }] });
  await editStudioCaptions(shell, { command: 'caption_add', transcriptId: translation, segments, captionSettings: { visible: false } });
  await editStudioCaptions(shell, { command: 'caption_add', transcriptId: title, segments, textKind: 'text' });
  const cueId = `tr-${track}-end`;
  const read = async () => (await readStudioCaptionTracks(projectId, path, undefined, true)).find(t => t.id === track)!.cueSettings!;
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: track, appearanceTarget: { cueId },
    captionSettings: { preset: 'card', scale: 1.5 } });
  const cues = await read();
  expect(cues[cueId]).toMatchObject({ preset: 'card', scale: 1.5 });
  expect(cues[`transcript-${track}-line`]).toMatchObject({ preset: 'bar', scale: 1 });
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: track, appearanceTarget: {},
    captionSettings: { position: 'top' } });
  expect((await read())[cueId]).toMatchObject({ position: 'top', preset: 'card' });
  expect((await read())[`tr-${track}-line`]).toMatchObject({ position: 'top', preset: 'bar' });
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: track, appearanceTarget: { cueId, applyToAll: true } });
  const tracks = await readStudioCaptionTracks(projectId, path);
  expect(tracks.find(t => t.id === track)?.settings).toMatchObject({ preset: 'card', position: 'top', scale: 1.5 });
  expect(tracks.find(t => t.id === translation)?.settings).toMatchObject({ preset: 'card', position: 'top', scale: 1.5, visible: false });
  expect(tracks.find(t => t.id === title)?.settings).toMatchObject({ preset: 'clean', position: 'center', scale: 1 });
  expect(server.files[path]).toContain('data-start="4" data-duration="2"');
  expect(server.files[path]).toContain('>Ending</div>');
  const before = server.files[path];
  await expect(editStudioCaptions(shell, { command: 'caption_update', transcriptId: track,
    appearanceTarget: { cueId: 'missing', applyToAll: true } })).rejects.toThrow('Caption track no longer exists');
  expect(server.files[path]).toBe(before);
});

it.each([true, false])('previews only the selected cue while the cloud write is pending (accepted=%s)', async accepted => {
  const { projectId, shell } = openProject();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const server = orderedEditFixture(projectId, { [path]: html }, async () => {
    if (server.packets.length === 1) return;
    await gate;
    if (!accepted) return Response.json({ committed: [], failed: { id: server.packets.at(-1)![0]!.id, path,
      status: 409, code: 'VERSION_CONFLICT', message: 'File changed before this edit' } });
  });
  const id = crypto.randomUUID();
  await editStudioCaptions(shell, { command: 'caption_add', transcriptId: id,
    segments: [...segments, { id: 'end', text: 'Ending', start: 4, end: 6 }] });
  const before = server.files[path];
  const postMessage = vi.fn();
  const src = `https://preview.test/api/projects/${projectId}/preview?pt=preview`;
  const frame = { isConnected: true, getAttribute: (key: string) => key === 'src' ? src : null, src,
    contentWindow: { postMessage } } as unknown as HTMLIFrameElement;
  shell.previewIframeRef.current = frame;
  const cueId = `tr-${id}-end`;
  const save = editStudioCaptions(shell, { command: 'caption_update', transcriptId: id, appearanceTarget: { cueId },
    captionSettings: { preset: 'cinema', position: 'top' } });
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
  const [draft, origin] = postMessage.mock.calls[0]!;
  expect(origin).toBe('https://preview.test');
  expect(draft).toMatchObject({ type: 'inspector-styles', phase: 'show', hfId: cueId,
    sourceFile: path, fileVersion: await server.getVersion(path) });
  expect(Object.fromEntries(draft.styles)).toMatchObject({
    'font-family': 'Georgia,serif', 'background-color': 'transparent', top: '8%', bottom: 'auto',
  });
  expect(server.files[path]).toBe(before);
  // The document can close while the writer waits for confirmation.
  shell.previewIframeRef.current = null;
  release();
  if (accepted) await save;
  else await expect(save).rejects.toThrow();
  expect(postMessage.mock.calls.at(-1)![0]).toMatchObject({ phase: 'settle', editId: draft.editId, saved: accepted });
  expect(server.files[path] === before).toBe(!accepted);
});

it('rolls back a rejected optimistic caption and accepts a fresh SRT import on the same file', async () => {
  const { projectId, shell, record } = openProject();
  let fail = true;
  const server = orderedEditFixture(projectId, { [path]: html }, () => fail
    ? Response.json({ committed: [], failed: { id: server.packets.at(-1)![0]!.id, path, status: 409, code: 'VERSION_CONFLICT', message: 'File changed before this edit' } })
    : undefined);
  await expect(editStudioCaptions(shell, { command: 'caption_add', segments })).rejects.toThrow();
  expect(await readStudioCaptionTracks(projectId, path)).toEqual([]);
  expect(usePlayerStore.getState().elements).toHaveLength(0);
  expect(record).not.toHaveBeenCalled();
  fail = false;
  await editStudioCaptions(shell, { command: 'caption_add', subtitles: '1\n00:00:00,000 --> 00:00:02,000\nAfter retry' });
  expect(server.files[path]).toContain('After retry');
  expect(await readStudioCaptionTracks(projectId, path)).toHaveLength(1);
});

it('writes through the conditional file writer and keeps undo on the standalone file server', async () => {
  const { projectId, shell, record } = openProject();
  setCachedCloudDisklessMode(false);
  let content = html;
  const reads = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toContain('/files/' + encodeURIComponent(path));
    expect(init?.method ?? 'GET').toBe('GET');
    return Response.json({ content, version: '"native-file"' });
  });
  vi.stubGlobal('fetch', reads);
  shell.writeProjectFile = vi.fn(async (_path: string, after: string, before?: string) => {
    expect(before).toBe(content);
    content = after;
  });
  await Promise.all([
    editStudioCaptions(shell, { command: 'caption_add', segments }),
    editStudioCaptions(shell, { command: 'caption_toggle', visible: false }),
  ]);
  expect(record).toHaveBeenCalledTimes(2);
  expect(shell.writeProjectFile).toHaveBeenCalledTimes(2);
  expect((await readStudioCaptionTracks(projectId, path))[0]).toMatchObject({ settings: { visible: false } });
});

it('saves only the selected lane of a split transcript and reopens both lanes independently', async () => {
  const { projectId, shell } = openProject();
  const { createCaptionSourceOperations } = await import('../../../packages/edit-core/captions');
  const ops = createCaptionSourceOperations(await import('@hyperframes/parsers/html-attribute-spans'), (await import('htmlparser2')).parseDocument);
  const id = crypto.randomUUID();
  const source = ops.editCaptionSource(html, 'caption_add', id, {
    segments: [...segments, { id: 'second', text: 'Second', start: 2, end: 4 }, { id: 'third', text: 'Third', start: 4, end: 6 }],
    captionSettings: { position: 'bottom' },
  }).content;
  let index = 0;
  const split = source.replace(/data-track-index="\d+"/g, () => ++index === 1 ? 'data-track-index="4"' : 'data-track-index="5"');
  const server = orderedEditFixture(projectId, { [path]: split });
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: id, captionSettings: { position: 'top' },
    appearanceTarget: { laneCueId: 'tr-' + id + '-second', laneCueIds: ['tr-' + id + '-second', 'tr-' + id + '-third'] } });
  const saved = ops.captionTracks(server.files[path], undefined, true).find(track => track.id === id)!.cueSettings!;
  expect(saved['tr-' + id + '-line'].position).toBe('bottom');
  expect(saved['tr-' + id + '-second'].position).toBe('top');
  expect(saved['tr-' + id + '-third'].position).toBe('top');
});

it.each(['lane', 'cue'])('uses the displayed %s cue as the source for all captions', async scope => {
  const { projectId, shell } = openProject();
  const { createCaptionSourceOperations } = await import('../../../packages/edit-core/captions');
  const ops = createCaptionSourceOperations(await import('@hyperframes/parsers/html-attribute-spans'), (await import('htmlparser2')).parseDocument);
  const id = crypto.randomUUID();
  const first = 'tr-' + id + '-line', second = 'tr-' + id + '-second';
  const source = ops.editCaptionSource(html, 'caption_add', id, {
    segments: [...segments, { id: 'second', text: 'Second', start: 2, end: 4 }],
  }).content;
  const server = orderedEditFixture(projectId, { [path]: source });
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: id, captionSettings: { preset: 'card' },
    appearanceTarget: { cueId: second } });
  const target = scope === 'lane' ? { laneCueId: second, laneCueIds: [first, second] } : { cueId: second };
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: id, appearanceTarget: { ...target, applyToAll: true } });
  const saved = ops.captionTracks(server.files[path], undefined, true)[0]!.cueSettings!;
  expect([saved[first].preset, saved[second].preset]).toEqual(['card', 'card']);
});

it('styles only the displayed lane of overlapping imported cues with a shared source index', async () => {
  const { projectId, shell } = openProject();
  const { createCaptionSourceOperations } = await import('../../../packages/edit-core/captions');
  const ops = createCaptionSourceOperations(await import('@hyperframes/parsers/html-attribute-spans'), (await import('htmlparser2')).parseDocument);
  const id = crypto.randomUUID();
  const first = 'tr-' + id + '-line', second = 'tr-' + id + '-second';
  const source = ops.editCaptionSource(html, 'caption_add', id, {
    segments: [{ ...segments[0]!, end: 3 }, { id: 'second', text: 'Second', start: 1, end: 5 }],
    captionSettings: { position: 'bottom' },
  }).content;
  const server = orderedEditFixture(projectId, { [path]: source });
  await editStudioCaptions(shell, { command: 'caption_update', transcriptId: id, captionSettings: { position: 'top' },
    appearanceTarget: { laneCueId: second, laneCueIds: [second] } });
  const saved = ops.captionTracks(server.files[path], undefined, true)[0]!.cueSettings!;
  expect([saved[first].position, saved[second].position]).toEqual(['bottom', 'top']);
});
