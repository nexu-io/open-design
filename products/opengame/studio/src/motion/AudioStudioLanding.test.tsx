// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider, type Locale } from '../i18n/I18n';
import { MotionApp } from './MotionApp';
import { sceneExamples } from './sceneShowcase';
import { savePersistedStudioDraft } from './authRecoveryStore';
import { getCachedCloudDisklessMode, setCachedCloudDisklessMode } from '../utils/cloudRuntime';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const music: Model = { id: 'opendesign:elevenlabs-music-v2', modelId: 'elevenlabs-music-v2', provider: 'opendesign',
  label: 'Eleven Music v2', modality: 'audio', mode: 'text-to-audio', source: 'live' };
const alternateMusic: Model = { ...music, id: 'opendesign:other-music', modelId: 'other-music', label: 'Other music' };
const generate = vi.fn();
let musicRoute: Model;

let root: Root, host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  generate.mockClear();
  musicRoute = music;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, location.origin);
    const hosted = getCachedCloudDisklessMode();
    if (pathname === (hosted ? '/motion-api/models/catalog' : '/motion-api/models')) return Response.json({ models: musicRoute === music ? [music] : [musicRoute, music], defaults: {}, nextOffset: null });
    if (pathname === (hosted ? '/motion-api/models/status' : '/motion-api/models/capabilities')) return Response.json({ providers: [{ id: music.provider, available: true }], routes: { audio: musicRoute.id }, agents: [], capabilities: [] });
    if (pathname.endsWith('/phase1/call')) {
      const args = JSON.parse(String(init?.body)).arguments;
      if (args.action === 'generate') {
        generate(args);
        return Response.json({ job: { id: 'generated', modality: 'audio', model: music, state: 'completed', createdAt: 1, updatedAt: 1, assets: [] } });
      }
      return Response.json({ jobs: [], assets: [], total: 0, nextOffset: null });
    }
    if (pathname.endsWith('/projects')) return Response.json({ projects: [], sessions: [] });
    return Response.json({ state: 'signed-in', plan: 'pro', agents: [], defaults: {} });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  sessionStorage.clear();
  setCachedCloudDisklessMode(null);
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function openPage(path: string, locale: Locale = 'en') {
  history.replaceState(null, '', path);
  await act(async () => root.render(<I18nProvider initialLocale={locale}><MotionApp /></I18nProvider>));
  await act(() => vi.dynamicImportSettled());
}

it.each([
  ['en', 'OpenDesign welcome soundtrack'],
  ['zh-CN', 'OpenDesign 欢迎片配乐'],
] as const)('uses the current brand for the featured music sample in %s', async (locale, title) => {
  await openPage('/audio/music', locale);
  expect(host.querySelector('.om-sound-row-title')?.textContent).toBe(title);
});

it.each([
  ['Notification chime', 'sfx', false], ['Success sound', 'sfx', false],
  ['Minimal product score', 'music', false], ['Minimal product score', 'music', true],
] as const)('opens the %s template in the %s composer with its full prompt (hosted=%s)', async (title, tab, hosted) => {
  setCachedCloudDisklessMode(hosted);
  const template = sceneExamples.music.find(example => example.title === title)!;
  if (tab === 'music') musicRoute = alternateMusic;
  savePersistedStudioDraft(`sound/${tab}`, { modality: 'audio', references: [], prompt: 'Previous draft' });
  await openPage('/sound');
  const article = [...host.querySelectorAll('article')].find(card => card.querySelector('strong')?.textContent === title)!;
  await act(async () => [...article.querySelectorAll('button')].find(button => button.textContent === 'Use prompt')!.click());
  await act(() => vi.dynamicImportSettled());
  expect(location.pathname).toBe(`/audio/${tab}`);
  expect(host.querySelector('.om-sound-tab[aria-current="page"]')?.getAttribute('data-sound-tab')).toBe(tab);
  expect(host.querySelector<HTMLTextAreaElement>('.om-sound-textarea')?.value).toBe(template.prompt);
  const submit = host.querySelector<HTMLButtonElement>('.om-sound-submit button[data-primary]')!;
  expect(submit.textContent).toContain(tab === 'music' ? 'Generate music' : 'Generate sound effect');
  if (tab === 'sfx') expect(submit.disabled).toBe(true);
  else expect(host.querySelector('button[aria-label="Generation model"]')?.textContent).toContain(music.label);
  expect(generate).not.toHaveBeenCalled();
});

it.each([
  ['en', 'Piano; room sound.\nA quiet ending.', 'Instrumental', 'instrumental, no vocals', 'Soft piano', 'soft piano'],
  ['zh-CN', '音乐标签验收。', '纯音乐', '纯音乐、无人声', '轻柔钢琴', '轻柔钢琴'],
] as const)('toggles compound %s prompt tags without changing neighbouring text or its punctuation', async (locale, original, label, phrase, piano, pianoPhrase) => {
  savePersistedStudioDraft('sound/music', { modality: 'audio', references: [], prompt: original });
  await openPage('/audio/music', locale);
  const tag = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.om-sound-tag')].find(button => button.textContent === label)!;
  const textarea = host.querySelector<HTMLTextAreaElement>('.om-sound-textarea')!;
  await act(async () => tag(label).click());
  expect(tag(label).getAttribute('aria-pressed')).toBe('true');
  expect(textarea.value).toBe(`${original} ${phrase}`);
  await act(async () => tag(piano).click());
  await act(async () => tag(label).click());
  expect(tag(label).getAttribute('aria-pressed')).toBe('false');
  expect(textarea.value).toBe(`${original} ${pianoPhrase}`);
  expect(tag(piano).getAttribute('aria-pressed')).toBe('true');
  await act(async () => tag(piano).click());
  expect(textarea.value).toBe(original);
});

it.each([false, true])('corrects out-of-range music durations on blur and submits seconds in the model unit (hosted=%s)', async hosted => {
  setCachedCloudDisklessMode(hosted);
  savePersistedStudioDraft('sound/music', { modality: 'audio', references: [], prompt: 'A short instrumental' });
  await openPage('/audio/music');
  const input = host.querySelector<HTMLInputElement>('[aria-label="Custom duration (seconds)"]')!;
  const prompt = host.querySelector<HTMLTextAreaElement>('.om-sound-textarea')!;
  const edit = async (text: string) => { await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }); };
  await edit('2');
  await act(async () => prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
  expect(generate).not.toHaveBeenCalled();
  await act(async () => input.blur());
  expect(input.value).toBe('3');
  await edit('301');
  await act(async () => input.blur());
  expect(input.value).toBe('300');
  await edit('4');
  await act(async () => host.querySelector<HTMLButtonElement>('.om-sound-submit button[data-primary]')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: music.id, parameters: { music_length_ms: 4000 } }));
});
