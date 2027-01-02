// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildCapabilityPrompt } from '../../../shared/capability-registry';
import type { GenerationJob } from '../../../shared/gateway';
import { assetRequest } from '../motion/assetClient';
import { bindChatAccount, generationSubmission } from '../motion/chatOwner';
import { gatewayRequest } from '../motion/gatewayClient';
import { beginPrivateOwnerVerification, clearPrivateSwrCache, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { mediaAgentInstructions, mediaThreadSummary, useMediaThreads, navigateMedia, type MediaTool } from '../composer/mediaThreads';
import MediaConversation, { mediaColumns } from './MediaConversation';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ locale: 'zh', t: (text: string) => text }) }));
vi.mock('../motion/AccountSettings', () => ({ useAccountSummary: () => ({ account: { state: 'signed-in', userId: 'test', activeWorkspace: { externalWorkspaceId: 'ws-1' } } }) }));
vi.mock('../motion/assetClient', () => ({ assetRequest: vi.fn() }));
vi.mock('../motion/gatewayClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../motion/gatewayClient')>();
  return { ...actual, gatewayRequest: vi.fn() };
});
vi.mock('./HomeMediaComposer', () => ({
  default: ({ kind, seed, onChange, active }: React.ComponentProps<typeof import('./HomeMediaComposer').default>) => (
    <div data-editor={active ? kind : undefined} data-capability-options={seed?.capabilityOptions ? JSON.stringify(seed.capabilityOptions) : ''}>
      <textarea defaultValue={seed?.prompt ?? ''} />
      <button onClick={() => onChange(kind === 'image' ? 'video' : 'image')}>Switch</button>
      <button data-agent onClick={() => onChange('agent')}>Agent</button>
    </div>
  ),
}));

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
let media: ReturnType<typeof useMediaThreads>;
function View() {
  const current = useMediaThreads(false);
  useLayoutEffect(() => { media = current; });
  return current.active && <MediaConversation media={current} thread={current.active} active renderAgent={change => <button data-back onClick={() => change('image')}>Back</button>} />;
}
const tool: MediaTool = { kind: 'image', scene: 'text-to-image' };
function job(id: string, state: GenerationJob['state'] = 'running') {
  return { id, prompt: '提示词' + id, state, modality: 'image', model: { label: 'Model' }, updatedAt: state === 'queued' ? 0 : state === 'running' ? 1 : 2,
    parameters: { aspect_ratio: '16:9' }, libraryAssets: state === 'completed' ? [{ assetId: id, versionId: id }] : [] } as GenerationJob;
}

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  navigateMedia();
  setCachedCloudDisklessMode(false);
  clearPrivateSwrCache();
  writeStorage('local', 'od.media.threads.v1/test/ws-1', null);
  writeStorage('local', 'od.media.threads.v1/test/', null);
  vi.clearAllMocks();
});

it('keeps the Generate again click owner while preparing the retry', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('original', 'failed')], tool));
  const bind = (userId: string) => bindChatAccount({
    state: 'signed-in', userId, activeWorkspace: { id: 'shared' },
  } as Parameters<typeof bindChatAccount>[0]);
  setCachedCloudDisklessMode(true);
  bind('first');
  try {
    vi.mocked(assetRequest).mockResolvedValueOnce({ job: job('retry') });
    const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Generate again')!;
    await act(async () => {
      retry.click();
      bind('second');
    });
    expect(assetRequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      action: 'generate', [generationSubmission]: expect.objectContaining({ binding: { owner: { user: 'first', workspace: 'shared' } } }),
    }), 'design');
  } finally { bindChatAccount(null); }
});

it('blocks media retries and thread edits until the owner is verified', async () => {
  const owner = { userId: 'test', workspaceId: 'ws-1' };
  setPrivateSwrIdentity(owner);
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('original', 'failed')], tool));
  const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Generate again')!;
  await act(async () => {
    beginPrivateOwnerVerification();
    retry.click();
    media.rename('original', 'Private title');
    media.append('original', [job('late')], tool);
    media.remove('original');
  });
  expect(assetRequest).not.toHaveBeenCalled();
  expect(media.threads).toEqual([]);
  await act(async () => { setPrivateSwrIdentity(owner); });
  expect(media.active?.title).toBeUndefined();
  expect(media.active?.turns).toHaveLength(1);
  expect(assetRequest).not.toHaveBeenCalled();
  vi.mocked(assetRequest).mockResolvedValueOnce({ job: job('fresh') });
  await act(async () => retry.click());
  expect(media.active?.turns[1].ids).toEqual(['fresh']);
});

it('does not send queued thread changes under an unverified session', async () => {
  const owner = { userId: 'test', workspaceId: 'ws-1' };
  setPrivateSwrIdentity(owner);
  setCachedCloudDisklessMode(true);
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('original', 'completed')], tool));
  vi.mocked(gatewayRequest).mockClear();
  await act(async () => {
    media.append(undefined, [job('queued', 'completed')], tool, { navigate: false });
    media.remove('original');
    beginPrivateOwnerVerification();
  });
  expect(gatewayRequest).not.toHaveBeenCalled();
  await act(async () => { setPrivateSwrIdentity(owner); });
  expect(media.threads.some(thread => thread.id === 'original')).toBe(true);
});

it('reconciles Generate again once when the result arrives during verification', async () => {
  const owner = { userId: 'test', workspaceId: 'ws-1' };
  setPrivateSwrIdentity(owner);
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('original', 'failed')], tool));
  const result = Promise.withResolvers<unknown>();
  vi.mocked(assetRequest).mockReturnValueOnce(result.promise);
  const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Generate again')!;
  await act(async () => retry.click());
  expect(assetRequest).toHaveBeenCalledOnce();
  await act(async () => beginPrivateOwnerVerification());
  await act(async () => result.resolve({ job: job('retry') }));
  expect(media.active?.turns).toHaveLength(1);
  await act(async () => { setPrivateSwrIdentity(owner); });
  expect(media.active?.turns.map(turn => turn.ids)).toEqual([['original'], ['retry']]);
  expect(assetRequest).toHaveBeenCalledOnce();
  expect(retry.disabled).toBe(false);
});

it('drops a Generate again request if verification starts during preparation', async () => {
  const owner = { userId: 'test', workspaceId: 'ws-1' };
  setPrivateSwrIdentity(owner);
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('original', 'failed')], tool));
  const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Generate again')!;
  await act(async () => {
    retry.click();
    beginPrivateOwnerVerification();
    setPrivateSwrIdentity(owner);
  });
  expect(assetRequest).not.toHaveBeenCalled();
  expect(retry.disabled).toBe(false);
});

it('fits landscape pairs and up to four square or portrait results', () => {
  expect([1,2,3,4].map(n => mediaColumns(16 / 9, n))).toEqual([1,2,2,2]);
  expect([1,2,3,4,5].map(n => mediaColumns(0.8, n))).toEqual([1,2,3,4,4]);
  expect(mediaColumns(1,4)).toBe(4);
});

it('previews the selected result in place and keeps the download action separate', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('preview-a', 'completed'), job('preview-b', 'completed')], tool));
  const url = window.location.href;
  const image = host.querySelectorAll<HTMLImageElement>('.mc-result img')[1];
  const trigger = image.closest('button')!;
  expect(host.querySelector('.mc-result [target="_blank"]')).toBeNull();
  expect(trigger.querySelector('a[download]')).toBeNull();
  await act(async () => trigger.click());
  const preview = document.querySelector('[role="dialog"]')!;
  expect(preview.querySelector('img')?.src).toBe(image.src);
  expect(preview.querySelector<HTMLAnchorElement>('a[download]')?.href).toBe(image.src);
  await act(async () => preview.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.location.href).toBe(url);
});

it('groups a batch, updates independent jobs, switches audio from queued to playable, and reopens the thread', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('a', 'queued'), job('b')], tool));
  expect(host.querySelectorAll('article')).toHaveLength(1);
  expect(host.querySelectorAll('.om-sa-chat-status[data-state="running"]')).toHaveLength(2);
  expect(host.textContent).toContain('Queued');
  expect(host.textContent).toContain('Generating');
  expect(host.querySelectorAll('.mc-wait button')).toHaveLength(2);
  vi.mocked(assetRequest).mockResolvedValueOnce({ job: { ...job('b'), state: 'cancelling' } });
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.mc-wait button')[1]!.click());
  expect(assetRequest).toHaveBeenCalledWith({ action: 'cancel', jobId: 'b' });
  expect(host.querySelectorAll('.mc-wait button')).toHaveLength(1);
  expect(host.textContent).toContain('Cancelling');
  expect(host.querySelector('progress,[role="progressbar"]')).toBeNull();
  expect(host.textContent).not.toContain('%');
  expect(readStorage('local', 'od.media.threads.v1/test/ws-1')).not.toContain('提示词');
  vi.mocked(assetRequest).mockResolvedValueOnce({ jobs: [job('a', 'completed'), job('b', 'failed')] });
  await act(async () => media.refresh());
  const image = host.querySelector('img')!;
  const download = host.querySelector<HTMLAnchorElement>('.mc-result > a.mc-download[download]')!;
  expect(download.href).toBe(image.src);
  expect(download.getAttribute('aria-label')).toBe('Download image');
  expect(host.textContent).not.toContain('用作参考');
  expect(host.querySelector('.mc-result .mc-tools')).toBeNull();
  expect(host.textContent).toContain('Generation failed');
  await act(async () => host.querySelector<HTMLButtonElement>('article > .mc-tools button')!.click());
  expect(host.querySelector('textarea')?.value).toBe('提示词a');
  const audio = { ...job('c','queued'), modality: 'audio' as const };
  await act(async () => media.append('a', [audio], { ...tool, kind: 'music', sound: 'speech' }));
  expect(host.textContent).toContain('Queued');
  expect(host.querySelectorAll('article')).toHaveLength(2);
  await act(async () => media.merge([{ ...job('c','completed'), modality: 'audio' }]));
  expect(host.querySelector<HTMLAnchorElement>('.mc-result > .mc-download[aria-label="Download audio"]')!.href)
    .toBe(host.querySelector('audio')!.src);
  expect(host.querySelector('.mc-skeleton')).toBeNull();
  await act(async () => navigateMedia());
  expect(host.querySelector('article')).toBeNull();
  await act(async () => navigateMedia('a'));
  expect(host.querySelectorAll('article')).toHaveLength(2);
  const video = { ...job('d','queued'), modality: 'video' as const };
  await act(async () => media.append('a', [video], { kind: 'video', scene: 'text-to-video' }));
  expect(host.textContent).toContain('Queued');
  vi.mocked(assetRequest).mockResolvedValueOnce({ job: { ...video, state: 'cancelled' } });
  await act(async () => host.querySelector<HTMLButtonElement>('.mc-wait button')!.click());
  expect(assetRequest).toHaveBeenCalledWith({ action: 'cancel', jobId: 'd' });
  expect(host.textContent).toContain('Cancelled');
  expect(host.querySelector('.mc-wait button')).toBeNull();
  await act(async () => media.append('a', [{ ...job('e','completed'), modality: 'video' }], { kind: 'video', scene: 'text-to-video' }));
  expect(host.querySelector<HTMLAnchorElement>('.mc-result > .mc-download[aria-label="Download video"]')!.href)
    .toBe(host.querySelector('video')!.src);
  expect(host.querySelectorAll('.mc-result > a[download]')).toHaveLength(3);
  expect(host.querySelector('.mc-result .mc-tools')).toBeNull();
});

it('edits the title like an Agent chat and keeps the first cover after pinning and adding a video', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('cover', 'completed')], tool));
  const header = () => host.querySelector<HTMLButtonElement>('header .om-sa-stream-title')!;
  expect(header().textContent).toBe('提示词cover');
  expect(header().querySelector('.om-sa-stream-title-icon')?.getAttribute('data-tone')).toBe('image');
  const edit = async (value: string) => {
    await act(async () => header().click());
    const input = host.querySelector<HTMLInputElement>('.om-sa-head-rename input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return input;
  };
  const cancelled = await edit('不要保存');
  await act(async () => { cancelled.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(header().textContent).toBe('提示词cover');
  const edited = await edit('  测试会话  ');
  await act(async () => { edited.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(header().textContent).toBe('测试会话');
  await act(async () => media.togglePin('cover', true));
  await act(async () => media.append('cover', [{ ...job('movie'), modality: 'video' }], { kind: 'video', scene: 'text-to-video' }));
  const summary = mediaThreadSummary(media.active!, media.jobs, 'Generations');
  expect(summary).toMatchObject({ title: '测试会话', pinned: true, intent: 'image', busy: true });
  expect(summary.firstJob?.libraryAssets?.[0]?.assetId).toBe('cover');
  const stored = readStorage('local', 'od.media.threads.v1/test/ws-1')!;
  expect(JSON.parse(stored)[0]).toMatchObject({ pinned: true, title: '测试会话' });
  expect(stored).not.toContain('提示词');
  await act(async () => media.togglePin('cover', false));
  await act(async () => media.rename('cover', '来自侧栏'));
  expect(media.active?.pinned).toBe(false);
  expect(header().textContent).toBe('来自侧栏');
});

it('removes only the selected local conversation, without deleting assets or reviving late results', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('older', 'completed')], tool));
  await act(async () => media.append(undefined, [job('current', 'completed')], tool));
  await act(async () => media.remove('older'));
  expect(media.active?.id).toBe('current');
  expect(media.jobs.has('older')).toBe(false);
  await act(async () => media.remove('current'));
  expect(location.hash).toBe('');
  expect(media.active).toBeUndefined();
  expect(host.querySelector('article')).toBeNull();
  await act(async () => media.append('current', [job('late')], tool));
  expect(media.threads).toHaveLength(0);
  expect(media.jobs.size).toBe(0);
  expect(assetRequest).not.toHaveBeenCalled();
});

it('keeps the summary short for a batch and shows output metadata without counts or billing', async () => {
  await act(async () => root.render(<View />));
  const imageJob = { ...job('a', 'completed'), createdAt: new Date(2026, 11, 28, 11, 7).getTime(),
    parameters: { aspect_ratio: '16:9', resolution: '2K', quality: 'low', background: 'transparent', n: 2 } };
  await act(async () => media.append(undefined, [imageJob, job('b', 'completed')], tool));
  const specs = () => Array.from(host.querySelectorAll('.mc-spec'), node => node.textContent);
  expect(specs()).toEqual(['Model', '16:9', '2K']);
  const img = host.querySelector('.mc-result img')!;
  Object.defineProperties(img, { naturalWidth: { value: 1920 }, naturalHeight: { value: 1080 } });
  await act(async () => { img.dispatchEvent(new Event('load')); });
  await act(async () => host.querySelector<HTMLButtonElement>('.mc-details-trigger')!.click());
  const values = Array.from(document.querySelectorAll('.mc-details-panel dd'), node => node.textContent);
  expect(values).toEqual(['1920 × 1080', 'Transparent', 'low', '2026-12-28 11:07']);
});

it('displays the duration only once and keeps audio options out of the summary', async () => {
  await act(async () => root.render(<View />));
  const audio = { ...job('audio', 'completed'), modality: 'audio' as const,
    parameters: { duration_seconds: 3, loop: false, prompt_influence: 0.3 } };
  await act(async () => media.append(undefined, [audio], { kind: 'music', scene: 'music', sound: 'sfx' }));
  const video = { ...job('video', 'completed'), modality: 'video' as const,
    parameters: { ratio: '9:16', resolution: '720p', duration: '5s', generate_audio: true } };
  await act(async () => media.append('audio', [video], { kind: 'video', scene: 'text-to-video' }));
  expect(Array.from(host.querySelectorAll('article'), article =>
    Array.from(article.querySelectorAll('.mc-spec'), node => node.textContent)))
    .toEqual([['Model', '3s'], ['Model', '9:16', '720p', '5s']]);
});

it('restores per-mode drafts and only replaces the target draft when re-editing', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('saved', 'completed')], tool));
  const input = () => host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')!;
  const toggle = () => act(async () => host.querySelector<HTMLButtonElement>('[data-editor] button')!.click());
  input().value = 'image draft';
  await toggle();
  expect(input().value).toBe('');
  input().value = 'video draft';
  await toggle();
  expect(input().value).toBe('image draft');
  await toggle();
  expect(input().value).toBe('video draft');
  await act(async () => host.querySelector<HTMLButtonElement>('article > .mc-tools button')!.click());
  expect(input().value).toBe('提示词saved');
  await toggle();
  expect(input().value).toBe('video draft');
});

it('opens a workspace media destination with skeletons until the history arrives', async () => {
  const { writeWorkspaceHistory } = await import('../utils/workspaceHistory');
  const turns = ['history-a', 'history-b'].map(id => ({ ...tool, ids: [id] }));
  writeStorage('local', 'od.media.threads.v1/test/ws-1', JSON.stringify([{ id: 'history', turns }]));
  history.replaceState(null, '', '/agent/chat-1');
  await act(async () => root.render(<View />));
  await act(async () => writeWorkspaceHistory('/agent#media-history'));
  expect(media.active?.id).toBe('history');
  expect(host.querySelectorAll('article[aria-busy=true]')).toHaveLength(2);
  expect(host.querySelectorAll('.mc-placeholder-grid > div')).toHaveLength(8);
  expect(host.textContent).not.toContain('Loading task');
  await act(async () => media.merge([job('history-a'), job('history-b', 'queued')]));
  expect(host.querySelector('.mc-placeholder')).toBeNull();
  expect(host.querySelectorAll('.mc-wait button')).toHaveLength(2);
  await act(async () => writeWorkspaceHistory('/agent/chat-1'));
  expect(media.active).toBeUndefined();
});

it('stacks ordered frame thumbnails in the same strip as other references', async () => {
  await act(async () => root.render(<View />));
  const clip: GenerationJob = { ...job('frames'), modality: 'video', imageReferences: [
    { assetId: 'first', versionId: '1', role: 'first_frame' },
    { assetId: 'last', versionId: '2', role: 'last_frame' },
  ] };
  await act(async () => media.append(undefined, [clip], { kind: 'video', scene: 'image-to-video' }));
  expect(host.querySelector('.mc-refs')?.getAttribute('data-stack')).toBe('2');
  expect(Array.from(host.querySelectorAll('.mc-ref'), el => el.getAttribute('aria-label'))).toEqual(['First frame', 'End frame']);
  expect(host.querySelectorAll('.mc-ref img')).toHaveLength(2);
});

it('switches to Agent and back without leaving the thread or losing the media draft', async () => {
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, [job('switch-agent', 'completed')], tool));
  const url = location.href;
  const card = host.querySelector('article');
  host.querySelector('textarea')!.value = 'draft';
  await act(async () => host.querySelector<HTMLButtonElement>('[data-agent]')!.click());
  expect(location.href).toBe(url);
  expect(host.querySelector('article')).toBe(card);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-back]')!.click());
  expect(host.querySelector('[data-editor="image"] textarea')).toHaveProperty('value', 'draft');
  expect(assetRequest).not.toHaveBeenCalled();
});

it('limits Agent history to loaded jobs from the selected thread and preserves instructions', () => {
  const thread = { id: 'one', turns: [{ ...tool, ids: ['one', 'two'] }] };
  const jobs = new Map(['one', 'two', 'other'].map(id => [id, job(id, 'completed')]));
  const context = mediaAgentInstructions(thread, jobs, 'base')!;
  expect(context).toContain('base');
  expect(context).toContain('提示词one');
  expect(context).toContain('"assetId":"two"');
  expect(context).not.toContain('other');
  expect(mediaAgentInstructions(thread, jobs, 'x'.repeat(19999))).toHaveLength(19999);
});

it('unwraps feature preset directions and restores capability options on Edit again', async () => {
  await act(async () => root.render(<View />));
  const relightJob: GenerationJob = {
    ...job('relight-1', 'completed'),
    prompt: buildCapabilityPrompt('relight', 'Keep the rim light soft.', { direction: 'back', temperature: 'cool', mood: 'neon' }),
    capabilityOptions: { direction: 'back', temperature: 'cool', mood: 'neon' },
  };
  await act(async () => media.append(undefined, [relightJob], { kind: 'image', scene: 'relight' }));
  await act(async () => host.querySelector<HTMLButtonElement>('article > .mc-tools button')!.click());
  expect(host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')?.value).toBe('Keep the rim light soft.');
  expect(host.querySelector<HTMLElement>('[data-editor]')?.dataset.capabilityOptions).toBe(
    JSON.stringify({ direction: 'back', temperature: 'cool', mood: 'neon' }),
  );

  const multiShotJob: GenerationJob = {
    ...job('ms-1', 'completed'),
    modality: 'video',
    prompt: buildCapabilityPrompt('multi-shot', 'A courier bikes across a rainy bridge.', { shots: '4', style: 'match' }),
  };
  await act(async () => media.append('relight-1', [multiShotJob], { kind: 'video', scene: 'video-multi-shot' }));
  const articles = host.querySelectorAll('article');
  await act(async () => articles[articles.length - 1]!.querySelector<HTMLButtonElement>('.mc-tools button')!.click());
  expect(host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')?.value).toBe('A courier bikes across a rainy bridge.');
  expect(host.querySelector<HTMLElement>('[data-editor]')?.dataset.capabilityOptions).toBe(
    JSON.stringify({ shots: '4', style: 'match' }),
  );
});

it.each([2, 3, 4])('keeps all %i acknowledged downloads when a poll predates the resumed batch', async count => {
  setCachedCloudDisklessMode(true);
  const batch = Array.from({ length: count }, (_, i) => job('image-' + i, 'completed'));
  const ids = batch.map(item => item.id);
  const thread = (ids: string[]) => ({ id: ids[0], turns: [{ ...tool, ids }] });
  const poll = Promise.withResolvers<unknown>();
  vi.mocked(gatewayRequest)
    .mockResolvedValueOnce({ thread: thread(ids.slice(0, 1)) })
    .mockReturnValueOnce(poll.promise)
    .mockResolvedValueOnce({ thread: thread(ids) });
  vi.mocked(assetRequest).mockResolvedValueOnce({ jobs: batch.slice(0, 1) });
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, batch.slice(0, 1), tool));
  const refresh = media.refresh();
  await act(async () => media.append(undefined, batch.slice(1), { ...tool, previousIds: [ids[0]] }));
  expect(media.hasPendingCloudSync()).toBe(false);
  expect(host.querySelectorAll('.mc-result > a[download]')).toHaveLength(count);
  await act(async () => {
    poll.resolve({ threads: [thread(ids.slice(0, 1))] });
    await refresh;
  });
  expect(host.querySelectorAll('.mc-result > a[download]')).toHaveLength(count);
  expect(media.active?.turns).toEqual(thread(ids).turns);
});

it.each(['rename', 'pin'])('keeps all acknowledged downloads after a delayed %s', async action => {
  setCachedCloudDisklessMode(true);
  const batch = ['a', 'b', 'c', 'd'].map(id => job(id, 'completed'));
  const initial = { id: 'a', turns: [{ ...tool, ids: ['a', 'b'] }] };
  const resumed = { id: 'a', turns: [{ ...tool, ids: ['a', 'b', 'c', 'd'] }] };
  const patch = Promise.withResolvers<unknown>();
  vi.mocked(gatewayRequest)
    .mockResolvedValueOnce({ thread: initial })
    .mockReturnValueOnce(patch.promise)
    .mockResolvedValueOnce({ thread: resumed });
  await act(async () => root.render(<View />));
  await act(async () => media.append(undefined, batch.slice(0, 2), tool));
  await act(async () => action === 'rename' ? media.rename('a', 'New title') : media.togglePin('a', true));
  await act(async () => media.append(undefined, batch.slice(2), { ...tool, previousIds: ['a', 'b'] }));
  expect(media.hasPendingCloudSync()).toBe(false);
  expect(host.querySelectorAll('.mc-result > a[download]')).toHaveLength(4);
  const changes = action === 'rename' ? { title: 'New title' } : { pinned: true };
  await act(async () => patch.resolve({ thread: { ...initial, ...changes } }));
  expect(host.querySelectorAll('.mc-result > a[download]')).toHaveLength(4);
  expect(media.active).toMatchObject({ ...resumed, ...changes });
});

it('records background jobs without navigating away when navigate is false and recovers from transient cloud POST/DELETE/deep-link failures', async () => {
  setCachedCloudDisklessMode(true);
  clearPrivateSwrCache();

  let postAttempts = 0;
  let deepLinkAttempts = 0;
  const serverThreads: Array<{ id: string; turns: Array<MediaTool & { ids: string[] }>; updatedAt: number }> = [];
  vi.mocked(gatewayRequest).mockImplementation(async (route, method = 'GET', body?: unknown) => {
    if (route === 'media-threads' && method === 'GET') return { threads: [...serverThreads] };
    if (route === 'media-threads' && method === 'POST') {
      postAttempts += 1;
      if (postAttempts === 1) throw Object.assign(new Error('Service unavailable'), { status: 503 });
      const payload = body as { id?: string; turn: MediaTool & { ids: string[] }; updatedAt?: number };
      const saved = { id: payload.id ?? payload.turn.ids[0]!, turns: [payload.turn], updatedAt: payload.updatedAt ?? 300 };
      serverThreads.push(saved);
      return { thread: saved };
    }
    if (route === 'media-threads/bg-1' && method === 'DELETE') {
      throw Object.assign(new Error('Delete failed'), { status: 503 });
    }
    if (route === 'media-threads/retry-deep' && method === 'GET') {
      deepLinkAttempts += 1;
      if (deepLinkAttempts === 1) throw Object.assign(new Error('Temporary 503'), { status: 503 });
      return { thread: { id: 'retry-deep', turns: [{ kind: 'image', scene: 'text-to-image', ids: ['retry-deep'] }], updatedAt: 400 } };
    }
    return {};
  });
  vi.mocked(assetRequest).mockResolvedValue({ jobs: [job('bg-1', 'completed'), job('retry-deep', 'completed')] });

  await act(async () => root.render(<View />));
  // Background job with navigate: false must NOT alter location.hash
  await act(async () => media.append(undefined, [job('bg-1', 'completed')], tool, { navigate: false }));
  expect(location.hash).toBe('');
  expect(media.threads.map(t => t.id)).toEqual(['bg-1']);
  // First POST failed with 503; refresh retries and preserves the thread instead of dropping it
  await act(async () => media.refresh());
  expect(postAttempts).toBe(2);
  expect(media.threads.map(t => t.id)).toEqual(['bg-1']);

  // Failed DELETE restores the thread and sets error state
  await act(async () => media.remove('bg-1'));
  await vi.waitFor(() => expect(media.threads.map(t => t.id)).toEqual(['bg-1']));
  expect(media.error).toBe(true);

  // Transient 503 on deep link retries on next refresh instead of staying permanently hidden
  await act(async () => navigateMedia('retry-deep'));
  await act(async () => media.refresh());
  expect(media.active).toBeUndefined();
  await act(async () => media.refresh());
  expect(deepLinkAttempts).toBe(2);
  expect(media.active?.id).toBe('retry-deep');

  // Permanent 403 save failure stops retrying while keeping error state visible across refresh()
  let permAttempts = 0;
  vi.mocked(gatewayRequest).mockImplementation(async (route, method = 'GET') => {
    if (route === 'media-threads' && method === 'POST') {
      permAttempts += 1;
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    }
    if (route === 'media-threads' && method === 'GET') return { threads: [...serverThreads] };
    return {};
  });
  await act(async () => media.append(undefined, [job('perm-403', 'completed')], tool, { navigate: false }));
  await act(async () => media.refresh());
  expect(permAttempts).toBe(1);
  expect(media.error).toBe(true);
  // Retaining the failed local thread prevents silent data loss across subsequent refreshes
  expect(media.threads.some(t => t.id === 'perm-403')).toBe(true);
});

it('preserves an unsent follow-up prompt when delayed history arrives or Generate again adds a new turn', async () => {
  await act(async () => root.render(<View />));
  const turns = [{ ...tool, ids: ['wait-1'] }];
  writeStorage('local', 'od.media.threads.v1/test/ws-1', JSON.stringify([{ id: 'wait-1', turns }]));
  await act(async () => navigateMedia('wait-1'));
  const textarea = host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')!;
  textarea.value = 'Unsent next prompt';
  // Delayed initial job arrives: must NOT remount composer or clear textarea
  await act(async () => media.merge([job('wait-1', 'completed')]));
  expect(host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')?.value).toBe('Unsent next prompt');
  // Generate again appends a new turn: must NOT clear textarea either
  await act(async () => media.append('wait-1', [job('wait-2', 'queued')], tool));
  expect(host.querySelectorAll('article')).toHaveLength(2);
  expect(host.querySelector<HTMLTextAreaElement>('[data-editor] textarea')?.value).toBe('Unsent next prompt');
});

it('persists media threads in cloud PostgreSQL API, migrates legacy localStorage once, and retries transient 503 job lookups', async () => {
  const storageKey = 'od.media.threads.v1/test/ws-1';
  writeStorage('local', storageKey, JSON.stringify([
    { id: 'legacy-1', title: 'Legacy Cut', turns: [{ kind: 'image', scene: 'text-to-image', ids: ['legacy-1'] }], updatedAt: 100 },
  ]));
  setCachedCloudDisklessMode(true);
  clearPrivateSwrCache();

  const serverThreads = [
    { id: 'cloud-1', title: 'Cloud Cut', pinned: true, turns: [{ kind: 'image', scene: 'text-to-image', ids: ['cloud-1'] }], updatedAt: 200 },
  ];
  vi.mocked(gatewayRequest).mockImplementation(async (route, method = 'GET', body?: unknown) => {
    if (route === 'media-threads/import' && method === 'POST') return { imported: 1 };
    if (route === 'media-threads' && method === 'GET') return { threads: serverThreads };
    if (route === 'media-threads/older-deep' && method === 'GET') {
      return { thread: { id: 'older-deep', turns: [{ kind: 'image', scene: 'text-to-image', ids: ['older-deep'] }], updatedAt: 50 } };
    }
    if (route === 'media-threads' && method === 'POST') {
      const payload = body as { id?: string; turn: MediaTool & { ids: string[] }; updatedAt?: number };
      return { thread: { id: payload.id ?? payload.turn.ids[0], turns: [payload.turn], updatedAt: payload.updatedAt ?? 300 } };
    }
    if (route.startsWith('media-threads/') && method === 'PATCH') {
      return { thread: { ...serverThreads[0], ...(body as Record<string, unknown>) } };
    }
    if (route.startsWith('media-threads/') && method === 'DELETE') {
      return { ok: true, deleted: true };
    }
    return {};
  });
  vi.mocked(assetRequest)
    .mockResolvedValueOnce({ jobs: [job('cloud-1', 'completed')] })
    // Deep link older-deep lookup: first attempt hits transient 503, second attempt gets 404
    .mockResolvedValueOnce({ jobs: [job('cloud-1', 'completed')] })
    .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }))
    .mockResolvedValueOnce({ jobs: [job('cloud-1', 'completed')] })
    .mockRejectedValueOnce(Object.assign(new Error('Job not found'), { status: 404 }));

  await act(async () => root.render(<View />));
  await act(async () => media.refresh());

  expect(gatewayRequest).toHaveBeenCalledWith('media-threads/import', 'POST', expect.objectContaining({
    threads: [expect.objectContaining({ id: 'legacy-1', title: 'Legacy Cut' })],
  }), { suppressAuthRecovery: true });
  expect(readStorage('local', storageKey)).toBeNull();
  expect(media.threads.map(item => item.id)).toEqual(['cloud-1']);

  // Rename, pin, append, and remove sync to cloud endpoints
  await act(async () => media.rename('cloud-1', 'Renamed Cloud'));
  expect(gatewayRequest).toHaveBeenCalledWith('media-threads/cloud-1', 'PATCH', { title: 'Renamed Cloud' });
  await act(async () => media.togglePin('cloud-1', false));
  expect(gatewayRequest).toHaveBeenCalledWith('media-threads/cloud-1', 'PATCH', { pinned: false });
  await act(async () => media.append(undefined, [job('fresh-cloud', 'completed')], tool));
  expect(gatewayRequest).toHaveBeenCalledWith('media-threads', 'POST', expect.objectContaining({
    turn: { kind: 'image', scene: 'text-to-image', ids: ['fresh-cloud'] },
  }));
  await act(async () => media.remove('fresh-cloud'));
  expect(gatewayRequest).toHaveBeenCalledWith('media-threads/fresh-cloud', 'DELETE');

  // Deep link loads thread by ID, transient 503 does NOT mark job unavailable, confirmed 404 DOES
  await act(async () => navigateMedia('older-deep'));
  await act(async () => media.refresh());
  expect(media.active?.id).toBe('older-deep');
  expect(media.unavailable.has('older-deep')).toBe(false);
  await act(async () => media.refresh());
  expect(media.unavailable.has('older-deep')).toBe(true);
});

it.each([
  { label: '1-char remoteId', id: 'resume-1', remoteId: 'r' },
  { label: '180-char remoteId', id: 'resume-180', remoteId: 'x'.repeat(180) },
])('offers action=resume before Generate again for unresolved interrupted jobs ($label)', async ({ id, remoteId }) => {
  await act(async () => root.render(<View />));
  const interrupted: GenerationJob = {
    ...job(id, 'failed'),
    model: { id: 'opendesign:nano-banana-3', label: 'Nano Banana 3', provider: 'opendesign', modelId: 'nano-banana-3', modality: 'image' },
    remoteId,
    error: 'Polling stopped before provider finished',
  };
  await act(async () => media.append(undefined, [interrupted], tool));

  expect(host.querySelectorAll('article')).toHaveLength(1);
  expect(host.textContent).toContain('Generation needs attention');
  expect(host.textContent).not.toContain('Generation failed');
  expect(host.textContent).toContain('Check original task');
  expect(host.textContent).not.toContain('Generate again');

  const checkButton = Array.from(host.querySelectorAll<HTMLButtonElement>('.mc-wait button'))
    .find(btn => btn.textContent?.includes('Check original task'))!;
  expect(checkButton).toBeTruthy();

  vi.mocked(assetRequest).mockResolvedValueOnce({
    job: { ...interrupted, state: 'running', phase: 'resuming', error: undefined },
  });
  await act(async () => checkButton.click());

  expect(assetRequest).toHaveBeenCalledExactlyOnceWith({
    action: 'resume',
    jobId: id,
    requestId: 'resume-' + id,
  });
  expect(host.querySelectorAll('article')).toHaveLength(1);
  expect(media.active?.turns).toHaveLength(1);
  expect(host.textContent).toContain('Generating');

  // Once the provider confirms terminal failure, recovery hides and Generate again returns.
  await act(async () => media.merge([{ ...interrupted, state: 'failed', remoteTerminal: true }]));
  expect(host.textContent).toContain('Generation failed');
  expect(host.textContent).not.toContain('Check original task');
  expect(host.textContent).toContain('Generate again');
});

it('closes and unmounts the Agent CreationTypeMenu portal when switching back from Agent mode inside Activity', async () => {
  const { CreationTypeMenu } = await import('./CreationTypeMenu');
  function RealMenuView() {
    const current = useMediaThreads(false);
    useLayoutEffect(() => { media = current; });
    return current.active && (
      <MediaConversation
        media={current}
        thread={current.active}
        active
        renderAgent={(switchMode, agentActive) => (
          <div data-agent-composer>
            {agentActive && <CreationTypeMenu value="agent" onChange={switchMode} />}
          </div>
        )}
      />
    );
  }

  await act(async () => root.render(<RealMenuView />));
  await act(async () => media.append(undefined, [job('portal-1', 'completed')], tool));

  // Switch from Image to Agent mode.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-agent]')!.click());
  const trigger = host.querySelector<HTMLButtonElement>('[data-agent-composer] .om-creation-mode-trigger')!;
  expect(trigger).not.toBeNull();

  // Open the real portaled CreationTypeMenu in Agent mode.
  await act(async () => trigger.click());
  await vi.waitFor(() => {
    expect(document.querySelector('.om-creation-mode-menu [data-creation-option="image"]')).not.toBeNull();
  });

  // Choose Image generation from the Agent menu: mode switches AND the portaled menu must disappear.
  const imageOption = document.querySelector<HTMLElement>('.om-creation-mode-menu [data-creation-option="image"]')!;
  await act(async () => imageOption.click());
  await vi.waitFor(() => {
    expect(document.querySelector('.om-creation-mode-menu')).toBeNull();
  });
  expect(host.querySelector('[data-editor="image"]')).not.toBeNull();

  // Re-entering Agent mode remounts a closed CreationTypeMenu ready to open cleanly again.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-agent]')!.click());
  expect(document.querySelector('.om-creation-mode-menu')).toBeNull();
  const reopenedTrigger = host.querySelector<HTMLButtonElement>('[data-agent-composer] .om-creation-mode-trigger')!;
  await act(async () => reopenedTrigger.click());
  await vi.waitFor(() => {
    expect(document.querySelector('.om-creation-mode-menu [data-creation-option="video"]')).not.toBeNull();
  });
  await act(async () => document.querySelector<HTMLElement>('.om-creation-mode-menu [data-creation-option="video"]')!.click());
  await vi.waitFor(() => {
    expect(document.querySelector('.om-creation-mode-menu')).toBeNull();
  });
  expect(host.querySelector('[data-editor="video"]')).not.toBeNull();
});

it.each([
  ['image', 'text-to-image', 'image', 'design'],
  ['video', 'text-to-video', 'video', 'cinema'],
  ['music', 'music', 'audio', 'sound'],
] as const)('routes Generate again through the original %s workbench', async (kind, scene, modality, workbench) => {
  await act(async () => root.render(<View />));
  const original = job('original', 'failed');
  const failed = {
    ...original, modality, remoteTerminal: true,
    model: { ...original.model, id: 'opendesign:sample', modality, nativeOptions: { durations: [5], ratios: ['16:9'] } },
  };
  await act(async () => media.append(undefined, [failed], { kind, scene }));
  const retry = Array.from(host.querySelectorAll<HTMLButtonElement>('.mc-tools button'))
    .find(button => button.textContent?.includes('Generate again'))!;
  vi.mocked(assetRequest).mockResolvedValueOnce({ job: { ...job('new'), modality } });
  setCachedCloudDisklessMode(true);
  await act(async () => retry.click());
  expect(assetRequest).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ action: 'generate', modality, prompt: failed.prompt }), workbench,
  );
});
