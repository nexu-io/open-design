// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { buildSrcdoc } from '../../src/runtime/srcdoc';

function extractExportCaptureBridge(srcdoc: string): string {
  const match = srcdoc.match(/<script data-od-export-capture-bridge>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error('export capture bridge script not found in srcdoc');
  return match[1];
}

function setupExportBridgeWithSuspendedRaf() {
  const srcdoc = buildSrcdoc('<!doctype html><html><body><p>hello</p></body></html>');
  const script = extractExportCaptureBridge(srcdoc);
  const dom = new JSDOM('<!doctype html><html><body><p>hello</p></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const win = dom.window;
  const posted: Array<Record<string, unknown>> = [];
  Object.defineProperty(win, 'parent', {
    configurable: true,
    value: { postMessage: vi.fn((msg: Record<string, unknown>) => { posted.push(msg); }) },
  });
  // Chromium suspends requestAnimationFrame in an off-screen opaque-origin
  // iframe (the export iframe is left:-100000px + sandbox="allow-scripts"):
  // rAF accepts the callback but never invokes it.
  Object.defineProperty(win, 'requestAnimationFrame', {
    configurable: true,
    value: vi.fn(() => 1),
  });
  Object.defineProperty(win, 'cancelAnimationFrame', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(win, '__odCaptureSnapshot', {
    configurable: true,
    value: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,AAAA', w: 10, h: 10 })),
  });
  new win.Function(script).call(win);
  return { win, posted };
}

describe('export capture bridge raf fallback', () => {
  it('captures even when requestAnimationFrame is suspended', async () => {
    const { win, posted } = setupExportBridgeWithSuspendedRaf();
    win.dispatchEvent(new win.MessageEvent('message', {
      data: { type: 'od:export-capture', id: 'exp-1', mode: 'image', deck: true, delay: 0 },
    }));

    await vi.waitFor(() => {
      expect(posted.some((m) => m.type === 'od:export-capture:done')).toBe(true);
    }, { timeout: 1000, interval: 20 });

    expect(posted).toContainEqual(expect.objectContaining({
      type: 'od:export-capture:slide',
      index: 0,
      dataUrl: 'data:image/png;base64,AAAA',
    }));
  });
});
