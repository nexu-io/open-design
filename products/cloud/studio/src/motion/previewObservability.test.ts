// @vitest-environment happy-dom

import 'fake-indexeddb/auto';
import { serializeEnvelope } from '@sentry/core';
import * as Sentry from '@sentry/react';
import { expect, it } from 'vitest';
import {
  captureBrowserException,
  initBrowserObservability,
  resetBrowserObservabilityForTests,
  setObservabilityContext,
} from '@openmotion/observability/browser';

it.each([
  ['assets', 'Preview readiness timeout'],
  ['script', 'Preview readiness timeout'],
  ['document', 'Preview readiness timeout'],
  ['player', 'Preview readiness timeout'],
  ['assets', 'Preview first-frame media error'],
])('isolates %s diagnostics (%s) without changing ordinary errors', async (stage, message) => {
  const bodies: string[] = [];
  const sessions: unknown[] = [];
  const path = '/editor/private-page';
  const url = 'https://studio.example.invalid' + path;
  initBrowserObservability({
    config: { dsn: 'https://publickey@sentry.example.invalid/42', environment: 'test', tracesSampleRate: 0, errorSampleRate: 1 },
    sdk: {
      ...Sentry,
      init: options => Sentry.init({
        ...options,
        transport: () => ({
          send: async envelope => {
            if (envelope[1][0]?.[0].type === 'event') bodies.push(String(serializeEnvelope(envelope)));
            for (const [header, payload] of envelope[1]) {
              if (header.type === 'session' || header.type === 'sessions') sessions.push(payload);
            }
            return { statusCode: 200 };
          },
          flush: async () => true,
        }),
      }),
    },
  });
  try {
    setObservabilityContext({
      userId: 'private-account', workspaceId: 'private-workspace', projectId: 'private-project', page: path,
    });
    // Let the browser integration finish its automatic session start.
    window.dispatchEvent(new Event('visibilitychange'));
    const session = Sentry.startSession({ release: 'test' });
    Sentry.captureSession();
    await Sentry.flush();
    expect(sessions.at(-1)).toMatchObject({ sid: session.sid, init: true, did: 'private-account', errors: 0 });
    sessions.length = 0;

    Sentry.addBreadcrumb({ category: 'navigation', data: { to: url } });
    Sentry.getClient()!.addEventProcessor(event => ({
      ...event, transaction: path, request: { url }, contexts: { ...event.contexts, page: { url } },
    }));

    captureBrowserException(new Error(message), {
      area: 'motion-preview', tags: { stage }, extra: { elapsedMs: 15000 },
    });
    await Sentry.flush();
    expect(sessions).toEqual([]);
    expect(session.errors).toBe(0);
    const body = bodies[0];
    expect(body).not.toMatch(/private-|studio\.example\.invalid/);
    const [header, , payload] = body.split('\n');
    expect(JSON.parse(header).trace).toBeUndefined();
    const event = JSON.parse(payload);
    expect(event.exception.values[0]).toEqual({ type: 'Error', value: message });
    expect(event.tags).toEqual({ stage });
    expect(event.extra).toEqual({ elapsedMs: 15000 });
    expect(event.user).toBeUndefined();
    expect(event.contexts).toBeUndefined();
    expect(event.request).toBeUndefined();
    expect(event.transaction).toBeUndefined();
    expect(event.breadcrumbs).toBeUndefined();

    captureBrowserException(new Error('Ordinary error'), { area: 'motion-preview' });
    await Sentry.flush();
    expect(sessions).toMatchObject([{ sid: session.sid, init: false, did: 'private-account', errors: 1 }]);
    const ordinary = JSON.parse(bodies.at(-1)!.split('\n')[2]);
    expect(ordinary).toMatchObject({
      user: { id: 'private-account' },
      tags: { workspace_id: 'private-workspace', project_id: 'private-project', studio_page: path },
      transaction: path,
      request: { url: path },
      breadcrumbs: expect.arrayContaining([expect.objectContaining({ category: 'navigation' })]),
    });
  } finally {
    Sentry.endSession();
    resetBrowserObservabilityForTests();
    await Sentry.close();
  }
});
