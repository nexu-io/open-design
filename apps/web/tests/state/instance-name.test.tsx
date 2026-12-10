// @vitest-environment jsdom
//
// #9730: a self-hosted daemon can report an optional instance name on
// /api/version. The web reads it from there only, puts it in the browser tab,
// and keeps "OpenDesign" when the daemon reports nothing.

import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceDocumentTitle } from '../../src/components/InstanceDocumentTitle';
import {
  DEFAULT_INSTANCE_TITLE,
  instanceDocumentTitle,
  instanceNameFromVersionResponse,
  loadInstanceName,
  resetInstanceNameCache,
  useInstanceName,
} from '../../src/state/instance-name';

function versionBody(instance?: unknown) {
  return {
    version: { version: '1.2.3', channel: 'stable', packaged: false, platform: 'linux', arch: 'x64' },
    ...(instance === undefined ? {} : { instance }),
  };
}

function stubVersion(instance?: unknown) {
  const fetchMock = vi.fn(async () => Response.json(versionBody(instance)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  resetInstanceNameCache();
  document.title = DEFAULT_INSTANCE_TITLE;
});

afterEach(() => {
  cleanup();
  resetInstanceNameCache();
  vi.unstubAllGlobals();
});

describe('instanceNameFromVersionResponse', () => {
  it('returns the configured name', () => {
    expect(instanceNameFromVersionResponse(versionBody({ name: 'Studio Nord' }))).toBe('Studio Nord');
  });

  it('treats an older daemon, a null name and malformed payloads as unset', () => {
    expect(instanceNameFromVersionResponse(versionBody())).toBeNull();
    expect(instanceNameFromVersionResponse(versionBody({ name: null }))).toBeNull();
    expect(instanceNameFromVersionResponse(versionBody({ name: 7 }))).toBeNull();
    expect(instanceNameFromVersionResponse(versionBody('Studio'))).toBeNull();
    expect(instanceNameFromVersionResponse(null)).toBeNull();
    expect(instanceNameFromVersionResponse('nope')).toBeNull();
  });

  it('treats an empty or blank name as unset', () => {
    expect(instanceNameFromVersionResponse(versionBody({ name: '' }))).toBeNull();
    expect(instanceNameFromVersionResponse(versionBody({ name: '   ' }))).toBeNull();
  });
});

describe('instanceDocumentTitle', () => {
  it('defaults to OpenDesign', () => {
    expect(instanceDocumentTitle(null)).toBe('OpenDesign');
    expect(instanceDocumentTitle(undefined)).toBe('OpenDesign');
    expect(instanceDocumentTitle('  ')).toBe('OpenDesign');
  });

  it('uses the instance name verbatim, accents and punctuation included', () => {
    expect(instanceDocumentTitle('Équipe Noël — l\'atelier (staging)!')).toBe('Équipe Noël — l\'atelier (staging)!');
  });
});

describe('loadInstanceName', () => {
  it('asks the daemon once and reuses the answer', async () => {
    const fetchMock = stubVersion({ name: 'Studio Nord' });

    await expect(loadInstanceName()).resolves.toBe('Studio Nord');
    await expect(loadInstanceName()).resolves.toBe('Studio Nord');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/version');
  });

  it('falls back to null when the daemon cannot be reached, and retries later', async () => {
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', failing);
    await expect(loadInstanceName()).resolves.toBeNull();

    stubVersion({ name: 'Studio Nord' });
    await expect(loadInstanceName()).resolves.toBe('Studio Nord');
  });

  it('falls back to null on an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    await expect(loadInstanceName()).resolves.toBeNull();
  });
});

describe('useInstanceName', () => {
  it('resolves to the configured name', async () => {
    stubVersion({ name: 'Studio Nord' });
    const { result } = renderHook(() => useInstanceName());

    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('Studio Nord'));
  });
});

describe('InstanceDocumentTitle', () => {
  it('keeps the default tab title when no instance name is configured', async () => {
    const fetchMock = stubVersion({ name: null });
    render(<InstanceDocumentTitle />);

    // Settle the same shared request the component is waiting on.
    await act(async () => {
      await expect(loadInstanceName()).resolves.toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('OpenDesign');
  });

  it('puts the configured name in the tab, accents and punctuation intact', async () => {
    const name = `Atelier Éloïse — "staging" <2> & co.`;
    stubVersion({ name });
    render(<InstanceDocumentTitle />);

    await waitFor(() => expect(document.title).toBe(name));
  });

  it('puts the name back when the framework rewrites the title on navigation', async () => {
    stubVersion({ name: 'Studio Nord' });
    render(<InstanceDocumentTitle />);
    await waitFor(() => expect(document.title).toBe('Studio Nord'));

    // What Next.js does with the metadata title after a client-side redirect.
    document.title = 'OpenDesign';

    await waitFor(() => expect(document.title).toBe('Studio Nord'));
  });

  it('picks up the name when a later consumer retries after the first request failed', async () => {
    // The layout mounts the title first; its request fails.
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('daemon still starting');
    }));
    render(<InstanceDocumentTitle />);
    await act(async () => {
      await expect(loadInstanceName()).resolves.toBeNull();
    });
    expect(document.title).toBe('OpenDesign');

    // A surface mounted later (the sidebar) retries and succeeds.
    stubVersion({ name: 'Studio Nord' });
    const { result } = renderHook(() => useInstanceName());

    await waitFor(() => expect(result.current).toBe('Studio Nord'));
    await waitFor(() => expect(document.title).toBe('Studio Nord'));
  });
});
