import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildPreviewBridgeScript } from '../shared/preview-bridge.ts';
import { PREVIEW_BRIDGE_SCRIPT, previewBuildBusyScript } from '../src/studio/engine/preview-bridge.ts';

test('preview bridge suppresses only Cloudflare beacon script load errors', () => {
  const script = buildPreviewBridgeScript('preview_test').match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(script);
  const errors: { text: string; line?: number }[] = [];
  const window = new EventTarget();
  Object.assign(window, { parent: { postMessage: (message: typeof errors[number]) => errors.push(message) } });
  runInNewContext(script[1], {
    window, URL, location: new URL('https://preview.example/game/'),
    document: {
      readyState: 'loading', addEventListener() {},
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    },
    setTimeout() {},
  });

  function resourceError(localName: string, src: string) {
    const event = new Event('error');
    Object.defineProperty(event, 'target', { value: { localName, src } });
    window.dispatchEvent(event);
  }

  const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';
  resourceError('script', beacon);
  resourceError('script', `${beacon}/vcd15cbe1992f4f16?cache=1`);
  assert.equal(errors.length, 0);

  for (const [tag, src] of [
    ['img', beacon],
    ['script', 'https://preview.example/game/main.js'],
    ['script', 'http://static.cloudflareinsights.com/beacon.min.js'],
    ['script', 'https://static.cloudflareinsights.com.example/beacon.min.js'],
    ['script', 'https://static.cloudflareinsights.com/other.js'],
    ['script', `${beacon}/v123/main.js`],
  ]) {
    resourceError(tag, src);
    assert.equal(errors.pop()?.text, `Failed to load resource: ${src}`);
  }

  window.dispatchEvent(Object.assign(new Event('error'), { message: 'Game loop failed', filename: beacon, lineno: 17 }));
  assert.equal(errors[0]?.text, 'Game loop failed');
  assert.equal(errors[0]?.line, 17);
});

test('game preview bridge posts om:tuning-ready to explicit parentOrigin instead of wildcard', () => {
  const script = buildPreviewBridgeScript('tuning_tok1', false, 'https://studio.example.test').match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(script);
  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  const win = new EventTarget();
  Object.assign(win, {
    parent: {
      postMessage: (message: unknown, targetOrigin: string) => posted.push({ message, targetOrigin }),
    },
    __omGame: {
      tuning: {
        set: () => {},
        get: () => ({ speed: 2 }),
      },
    },
  });
  runInNewContext(script[1], {
    window: win,
    URL,
    location: new URL('https://preview.example.test/game/'),
    document: {
      readyState: 'complete',
      referrer: '',
      addEventListener() {},
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    },
    setTimeout() {},
    clearTimeout() {},
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
  });

  const readyMsg = posted.find((entry) => (entry.message as { type?: string })?.type === 'om:tuning-ready');
  assert.ok(readyMsg, 'expected om:tuning-ready message');
  assert.equal(readyMsg.targetOrigin, 'https://studio.example.test');
});

test('studio preview bridge uses injected studioOrigin under no-referrer and rejects foreign origins on handshake', () => {
  const posted: Array<{ message: { type?: string }; targetOrigin: string }> = [];
  const parentWindow = {
    postMessage: (message: { type?: string }, targetOrigin: string) => posted.push({ message, targetOrigin }),
  };
  const win = new EventTarget();
  Object.assign(win, {
    parent: parentWindow,
    __player: { getTime: () => 0, getDuration: () => 5, isPlaying: () => false },
    __clipManifest: { compositionWidth: 1280, compositionHeight: 720, fps: 30, durationInFrames: 150, clips: [] },
  });
  const settingsJson = JSON.stringify({
    projectId: 'proj-1',
    compositionPath: 'index.html',
    sourceVersions: {},
    studioOrigin: 'https://studio.example.test',
  });
  runInNewContext(PREVIEW_BRIDGE_SCRIPT, {
    window: win,
    URL,
    location: new URL('https://preview.example.test/api/projects/proj-1/preview?pt=tok123'),
    document: {
      readyState: 'complete',
      referrer: '',
      currentScript: { getAttribute: () => settingsJson },
      addEventListener() {},
      querySelectorAll: () => [],
    },
    innerWidth: 1280,
    innerHeight: 720,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  });

  // Initial ready/timeline-state posts must target studioOrigin, never '*'.
  assert.ok(posted.length > 0);
  for (const entry of posted) {
    assert.equal(entry.targetOrigin, 'https://studio.example.test');
  }
  const beforeCount = posted.length;

  // Handshake from an untrusted origin must be ignored.
  const badEvent = new Event('message');
  Object.assign(badEvent, {
    source: parentWindow,
    origin: 'https://evil.example.test',
    data: { source: 'openmotion-studio', version: 1, type: 'handshake', projectId: 'proj-1', token: 'tok123', requestId: 'r1' },
  });
  win.dispatchEvent(badEvent);
  assert.equal(posted.length, beforeCount);

  // Handshake from studioOrigin succeeds and responds to studioOrigin.
  const goodEvent = new Event('message');
  Object.assign(goodEvent, {
    source: parentWindow,
    origin: 'https://studio.example.test',
    data: { source: 'openmotion-studio', version: 1, type: 'handshake', projectId: 'proj-1', token: 'tok123', requestId: 'r2' },
  });
  win.dispatchEvent(goodEvent);
  assert.ok(posted.length > beforeCount);
  assert.equal(posted.at(-1)?.targetOrigin, 'https://studio.example.test');

  // previewBuildBusyScript also posts to explicit studioOrigin under empty referrer.
  const busyPosted: Array<{ message: { type?: string }; targetOrigin: string }> = [];
  const busyWin = new EventTarget();
  Object.assign(busyWin, {
    parent: {
      postMessage: (message: { type?: string }, targetOrigin: string) => busyPosted.push({ message, targetOrigin }),
    },
  });
  runInNewContext(previewBuildBusyScript('proj-1', 2, 'https://studio.example.test'), {
    window: busyWin,
    URL,
    location: new URL('https://preview.example.test/api/projects/proj-1/preview?pt=tok123'),
    document: { referrer: '' },
  });
  assert.equal(busyPosted.length, 1);
  assert.equal(busyPosted[0].message.type, 'preview-build-busy');
  assert.equal(busyPosted[0].targetOrigin, 'https://studio.example.test');
});
