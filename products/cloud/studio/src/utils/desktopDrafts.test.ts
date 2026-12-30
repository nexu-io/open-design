// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Drafts = typeof import('./desktopDrafts');
let drafts: Drafts;
const cleanups: (() => void)[] = [];
const register = (source: Parameters<Drafts['registerDraftSource']>[0]) => {
  const remove = drafts.registerDraftSource(source);
  cleanups.push(remove);
  return remove;
};
function fire(target: EventTarget, event: Event) {
  Object.defineProperty(event, 'isTrusted', { value: true });
  target.dispatchEvent(event);
}
function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  field.value = text;
  fire(field, new InputEvent('input', { bubbles: true }));
}
function field(attributes = '') {
  document.body.insertAdjacentHTML('beforeend', '<textarea ' + attributes + '></textarea>');
  return document.body.lastElementChild as HTMLTextAreaElement;
}

beforeEach(async () => {
  vi.resetModules();
  drafts = await import('./desktopDrafts');
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'odDraftsV1');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('publishes one read-only object on the top-level page', async () => {
  register({ status: () => 'saved' });
  const host = Reflect.get(window, 'odDraftsV1');
  expect(host.status()).toEqual({ state: 'unknown', revision: 0 });
  register({ workspace: true, status: () => 'saved' });
  expect(Reflect.get(window, 'odDraftsV1')).toBe(host);
  expect(host.status()).toEqual({ state: 'saved', revision: 0 });
  await expect(host.flush(100)).resolves.toEqual({ state: 'saved', revision: 0 });
  expect(Object.isFrozen(host)).toBe(true);
});

it('stays silent inside an embedded page', () => {
  const listen = vi.spyOn(window, 'addEventListener');
  vi.stubGlobal('top', {});
  register({ workspace: true, status: () => 'saved' });
  expect(listen).not.toHaveBeenCalled();
  expect(Reflect.has(window, 'odDraftsV1')).toBe(false);
  listen.mockRestore();
});

it('reports the worst source and falls back when one fails', () => {
  const states = { a: 'saved', b: 'local' } as Record<string, 'saved' | 'local' | 'saving' | 'unsaved'>;
  register({ workspace: true, status: () => states.a! });
  register({ status: () => states.b! });
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'saved', revision: 0, localOnly: true });
  states.a = 'saving';
  expect(drafts.desktopDraftStatus().state).toBe('saving');
  states.b = 'unsaved';
  expect(drafts.desktopDraftStatus().state).toBe('unsaved');
  states.a = states.b = 'saved';
  register({ status: () => { throw new Error('gone'); } });
  expect(drafts.desktopDraftStatus().state).toBe('unknown');
});

it('never vouches for text in a field that no source reports', () => {
  register({ workspace: true, status: () => 'saved' });
  const stray = field();
  type(stray, 'unsent');
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'unknown', revision: 1 });
  type(stray, '');
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'saved', revision: 2 });
  type(field('data-draft-tracked'), 'submitted');
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'saved', revision: 3 });
});

it('ignores controls without text and releases removed fields', () => {
  register({ workspace: true, status: () => 'saved' });
  document.body.innerHTML = '<input type="checkbox"><input type="range">';
  for (const control of document.querySelectorAll('input')) fire(control, new InputEvent('input', { bubbles: true }));
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'saved', revision: 2 });
  const removed = field();
  type(removed, 'gone');
  removed.remove();
  expect(drafts.desktopDraftStatus().state).toBe('saved');
});

it('reports and flushes the canvas of an embedded page', async () => {
  register({ workspace: true, status: () => 'saved' });
  let dirty = true;
  const contentWindow = { hasUnsavedCanvas: () => dirty, flushCanvasSaves: async () => { dirty = false; return true; } };
  cleanups.push(drafts.registerCanvasFrame(() => ({ contentWindow }) as unknown as HTMLIFrameElement));
  expect(drafts.desktopDraftStatus().state).toBe('saving');
  expect((await drafts.flushDesktopDrafts(100)).state).toBe('saved');
  cleanups.push(drafts.registerCanvasFrame(() => null));
  expect(drafts.desktopDraftStatus().state).toBe('saved');
});

it('treats an unfinished composition as unsaved', () => {
  register({ workspace: true, status: () => 'saved' });
  const input = field('data-draft-tracked');
  fire(input, new CompositionEvent('compositionstart', { bubbles: true }));
  expect(drafts.desktopDraftStatus().state).toBe('unsaved');
  // Chromium dispatches this one with isTrusted false.
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  expect(drafts.desktopDraftStatus()).toEqual({ state: 'saved', revision: 2 });
});

it('flushes every source and reads the state again', async () => {
  let saved = false;
  register({ workspace: true, status: () => 'saved' });
  register({ status: () => saved ? 'saved' : 'saving', flush: async () => { saved = true; } });
  register({ status: () => 'saved', flush: () => { throw new Error('offline'); } });
  await expect(drafts.flushDesktopDrafts(1000)).resolves.toEqual({ state: 'saved', revision: 0 });
});

it('reports unsaved when a save outlives the deadline', async () => {
  vi.useFakeTimers();
  register({ workspace: true, status: () => 'saving', flush: () => new Promise(() => {}) });
  const result = drafts.flushDesktopDrafts(60_000);
  await vi.advanceTimersByTimeAsync(5000);
  await expect(result).resolves.toEqual({ state: 'unsaved', revision: 0 });
});
