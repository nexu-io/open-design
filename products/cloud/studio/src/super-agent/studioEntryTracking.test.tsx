// @vitest-environment happy-dom
import { act, createRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../motion/trackingV2';
import { resolveStudioEntryMode, useStudioCardViews, useStudioEntryTracking } from './studioEntryTracking';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const handle = createRef<ReturnType<typeof useStudioEntryTracking>>();
let observe: IntersectionObserverCallback;
const events: { event_name: string; properties: Record<string, unknown> }[] = [];
function Harness({ scope = 'a', suppressed = false, mode = 'motion' }: {
  scope?: string; suppressed?: boolean; mode?: 'motion' | 'design';
}) {
  const route = { page: 'studio', studio: mode, workType: mode, suppressed } as const;
  const entries = useStudioEntryTracking(route, mode, scope);
  useImperativeHandle(handle, () => entries, [entries]);
  useStudioCardViews(entries.host, route, mode, true);
  return <section ref={entries.host}>
    <div className="om-sa-composer-editor" />
    {[1, 2].map(i => <button key={i} data-studio-position={i} data-motion-template={'tpl-' + i} />)}
  </section>;
}
beforeEach(() => {
  events.length = 0;
  resetTrackingV2ForTests();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { observe = callback; }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const list = JSON.parse(init.body).events;
    events.push(...list);
    return Response.json({ ok: true, acceptedCount: list.length });
  }));
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    posthogEnabled: true, allowlistEnabled: true, protocol: 'v2', env: 'test', surface: 'cloud_web',
    appVersion: '2.0.0', appCommit: '1234567', testRunId: '55555555-5555-4555-8555-555555555555',
  }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('enables landing send tracking for both Motion engines from the active mode', () => {
  expect(resolveStudioEntryMode(true, 'motion')).toBe('motion');
  expect(resolveStudioEntryMode(true, 'design')).toBe('design');
  expect(resolveStudioEntryMode(true, 'media')).toBeNull();
  expect(resolveStudioEntryMode(false, 'motion')).toBeNull();
});

it.each(['design', 'motion'] as const)('deduplicates visible %s cards separately and ignores stale observers', async mode => {
  const listeners = vi.spyOn(document, 'addEventListener');
  await act(async () => root.render(<Harness mode={mode} />));
  const report = (ratio: number) => observe(Array.from(document.querySelectorAll('button'), target =>
    ({ target, isIntersecting: true, intersectionRatio: ratio } as IntersectionObserverEntry)), {} as IntersectionObserver);
  report(0.49);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  report(0.5);
  await flushTrackingV2();
  expect(events).toHaveLength(0);
  hidden.mockReturnValue(false);
  const listener = listeners.mock.calls.find(([name]) => name === 'visibilitychange')?.[1];
  expect(typeof listener).toBe('function');
  if (typeof listener === 'function') listener.call(document, new Event('visibilitychange'));
  report(1);
  await flushTrackingV2();
  expect(events.map(e => e.properties.position)).toEqual([1, 2]);
  expect(events.every(e => e.event_name === 'element_viewed')).toBe(true);
  expect(events[0].properties.template_id).toBe(mode === 'motion' ? 'tpl-1' : undefined);
  await act(async () => root.render(<Harness suppressed mode={mode} />));
  document.querySelector('button')!.dataset.motionTemplate = 'tpl-3';
  report(1);
  await flushTrackingV2();
  expect(events).toHaveLength(2);
});

it('distinguishes scene toggles, native edits, clearing and scope resets without reporting draft content', async () => {
  await act(async () => root.render(<Harness />));
  handle.current!.scene('logo', 4, false);
  handle.current!.scene('logo', 4, true);
  handle.current!.template('tpl-1', 1);
  handle.current!.recordEdit.current?.(true);
  handle.current!.send('send_button', 'image');
  const editor = document.querySelector('.om-sa-composer-editor')!;
  const input = (hasText: boolean, inputType = 'insertText') => {
    editor.dispatchEvent(new InputEvent('input', { inputType, data: 'private text', bubbles: true }));
    handle.current!.recordEdit.current?.(hasText);
  };
  input(true);
  handle.current!.send('send_enter', 'image');
  input(false);
  input(true, 'insertFromPaste');
  handle.current!.send('send_enter', 'image');
  handle.current!.template('tpl-2', 2);
  editor.innerHTML = '<p>first line</p><p>second line</p>';
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  editor.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'replacement', bubbles: true }));
  handle.current!.recordEdit.current?.(true);
  handle.current!.send('send_button', 'image');
  selection.removeAllRanges();
  await act(async () => root.render(<Harness scope="b" />));
  handle.current!.send('send_button', 'image');
  await act(async () => root.render(<Harness suppressed />));
  handle.current!.send('send_enter', 'image');
  handle.current!.template('tpl-2', 2);
  await flushTrackingV2();
  expect(events.map(({ properties: p }) => [p.element, p.option_value, p.template_id])).toEqual([
    ['scene_select', 'logo', undefined], ['scene_clear', 'logo', undefined], ['use_template', undefined, 'tpl-1'],
    ['send_button', 'use_template', 'tpl-1'], ['send_enter', 'use_template_edited', 'tpl-1'],
    ['send_enter', 'paste', undefined], ['use_template', undefined, 'tpl-2'],
    ['send_button', 'manual', undefined], ['send_button', 'unknown', undefined],
  ]);
  expect(JSON.stringify(events)).not.toContain('private text');
});
