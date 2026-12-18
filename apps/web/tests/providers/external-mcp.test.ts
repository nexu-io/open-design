import { afterEach, expect, it, vi } from 'vitest';
import { createDesignCloudClient } from '../../src/providers/design-cloud-client';
import { createDesignCloudProjectController } from '../../src/providers/design-cloud-controller';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('10-06/15 keeps the original member and draft when a write lands during a visible-tab poll', async () => {
  vi.useFakeTimers();
  const workspaceId = 'team';
  const projectId = 'chain-10';
  const client = createDesignCloudClient(workspaceId, undefined, 'original');
  const requests: string[] = [];
  const state = (revision: string) => ({
    workspaceId, projectId, headRevision: revision, currentVersionId: 'v' + revision,
    capabilities: { canWrite: true }, projectMode: 'editable', versionCount: Number(revision),
  });
  let release!: (value: Response) => void;
  const remote = new Promise<Response>(resolve => { release = resolve; });
  let polls = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    expect(headers.get('x-od-workspace-id')).toBe(workspaceId);
    expect(headers.get('x-od-workspace-member-id')).toBe('original');
    expect(init.method).toBe('GET');
    const { pathname, searchParams } = new URL(url, 'https://design.test');
    requests.push(pathname);
    expect(searchParams.get('workspaceId')).toBe(workspaceId);
    if (pathname.endsWith('/file')) {
      expect(searchParams.get('versionId')).toBe('v1');
      return new Response('old');
    }
    if (pathname.endsWith('/state') && ++polls === 2) return remote;
    return Response.json(state('1'));
  });
  const changed = vi.fn();
  const session = createDesignCloudProjectController({ client, projectId, onRemoteRevisionChange: changed });
  try {
    await session.initialize();
    session.startPolling();
    await vi.advanceTimersByTimeAsync(2499);
    expect(polls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(polls).toBe(2);
    session.setDirty(true);
    release(Response.json(state('2')));
    await session.pollNow();
    expect(changed).toHaveBeenCalledExactlyOnceWith({
      previousRevision: '1', hasUnsavedChanges: true, nextState: state('2'),
    });
    // A stale replica cannot roll back the remote warning or switch the local file.
    await session.pollNow();
    expect(session.getState()).toMatchObject({
      currentVersionId: 'v1', headRevision: '1', remoteHeadRevision: '2', hasUnsavedChanges: true,
    });
    expect(await session.readFileText('index.html', { versionId: 'v1' })).toBe('old');
    expect(requests).toEqual(['', '/state', '/state', '/state', '/file'].map(s => '/api/design/projects/chain-10' + s));
  } finally {
    session.dispose();
  }
});
