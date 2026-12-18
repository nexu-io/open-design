import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as runtime from '../../src/platform/hosted-runtime';
import {
  createDesignCloudClient, designLoginUrl, DesignCloudApiError, getDesignAuthSession,
  logoutDesignSession, resolveDesignCloudRuntime, selectDesignWorkspace,
} from '../../src/providers/design-cloud-client';

const workspaceId = 'w &1';
const id = 'p/1';
const project = '/api/design/projects/p%2F1';
const scope = '?workspaceId=w+%261';
const projects = '/api/design/workspaces/w%20%261/projects';
const client = createDesignCloudClient(workspaceId);
const send = vi.fn<typeof fetch>();

beforeEach(() => {
  send.mockReset();
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('window', {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function check(path: string, method = 'GET', body?: object) {
  const [url, init] = send.mock.lastCall!;
  expect(url).toBe(path);
  expect(init).toMatchObject({ method, credentials: 'include', cache: 'no-store' });
  expect(init?.body && JSON.parse(String(init.body))).toEqual(body);
  if (body) expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
}

describe('cloud runtime', () => {
  it('skips desktop and server rendering', async () => {
    vi.stubGlobal('window', { openDesignDesktop: {} });
    expect(await resolveDesignCloudRuntime()).toBeNull();
    vi.stubGlobal('window', undefined);
    expect(await resolveDesignCloudRuntime()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores local HTML and unrelated session responses', async () => {
    send.mockResolvedValueOnce(new Response('<html>')).mockResolvedValueOnce(Response.json({ authenticated: true }));
    expect(await resolveDesignCloudRuntime()).toBeNull();
    check('/api/auth/session');
  });

  it('opens the authorized workspace for a dev browser session', async () => {
    const session = { authenticated: true, mode: 'dev' };
    send.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({ context: { workspaceId } }));
    expect(await resolveDesignCloudRuntime()).toEqual({ session, workspaceId });
    check('/api/workspace/context');
  });

  it('does not turn a cloud auth outage into a local session', async () => {
    send.mockResolvedValueOnce(Response.json({ error: 'AUTH_UNAVAILABLE' }, { status: 503 }));
    await expect(resolveDesignCloudRuntime()).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE', retryable: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('supports a signed-out OIDC alias without requesting a workspace', async () => {
    const session = { authenticated: false, mode: 'oidc' };
    send.mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(Response.json(session));
    expect(await resolveDesignCloudRuntime()).toEqual({ session, workspaceId: null });
    check('/api/auth/session');
  });

  it('uses the canonical context after selection, never a stale last-active hint', async () => {
    const session = { authenticated: true, mode: 'oidc' };
    const context = { workspaceId, lastActiveWorkspaceId: 'old' };
    send.mockResolvedValueOnce(Response.json({ activeWorkspaceId: workspaceId, context }))
      .mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({ context }));
    await selectDesignWorkspace(workspaceId, 'member');
    check('/api/workspace/active', 'PUT', { workspaceId, workspaceMemberId: 'member' });
    expect(await resolveDesignCloudRuntime()).toEqual({ session, workspaceId });
    expect(send.mock.calls[1]?.[0]).toBe('/auth/session');
    check('/api/workspace/context');
  });

  it('encodes login return paths and posts logout', async () => {
    expect(designLoginUrl('/p?a=1&b=2')).toBe('/auth/login?returnTo=%2Fp%3Fa%3D1%26b%3D2');
    send.mockResolvedValueOnce(Response.json({ ok: true }));
    await logoutDesignSession();
    check('/auth/logout', 'POST');
  });

  it('routes through the installed host even when its prefix overlaps the API', async () => {
    vi.spyOn(runtime, 'workbenchHost').mockReturnValue({
      apiPrefix: '/api/design', fetch: send,
    } as unknown as runtime.WorkbenchHost);
    send.mockResolvedValueOnce(Response.json({ mode: 'oidc', authenticated: false }));
    await getDesignAuthSession();
    check('/api/design/auth/session');
    send.mockResolvedValueOnce(Response.json([]));
    await client.listProjects();
    check('/api/design' + projects);
    expect(client.buildProjectFileUrl(id, 'a')).toBe('/api/design' + project + '/file' + scope + '&filePath=a');
    send.mockResolvedValueOnce(new Response('content'));
    expect(await client.readProjectFileText(id, 'a')).toBe('content');
    check(client.buildProjectFileUrl(id, 'a'));
    expect(client.buildExportUrl(id, { format: 'zip' })).toBe('/api/design' + project + '/export' + scope + '&format=zip');
    expect(client.buildCommentPreviewUrl(id, 'c?')).toBe('/api/design' + project + '/comments/c%3F/preview' + scope);
  });
});

describe('workspace and project requests', () => {
  const template = { templateId: 't', requestId: 'r', title: 'demo', visibility: 'team' } as const;
  const fork = { destinationWorkspaceId: 'other', sourceVersionId: 'v', title: 'copy', requestId: 'r' };
  const comment = { body: 'note', filePath: 'a', anchor: { x: 1 }, previewDataUrl: 'data:image/png;base64,AAA=' };
  const batchStatus = { commentIds: ['c1', 'c2'], status: 'pending_review' as const };
  const snapshot = {
    requestId: 'stable', expectedRevision: '9007199254740993', source: 'visual' as const,
    puts: [{ path: 'a', content: 'YQ==', encoding: 'base64' as const, contentType: 'text/plain' }],
    blobRefs: [{ path: 'b', blobSha256: 'sha' }], deletes: ['c'], summary: 'edit', label: 'v2',
  };
  const restore = { requestId: 'restore', expectedRevision: 4, label: 'undo' };
  const cases: [string, () => Promise<unknown>, string, string, object?][] = [
    ['templates', client.listTemplates, '/api/design/templates', 'GET'],
    ['projects', client.listProjects, projects, 'GET'],
    ['workspace projects', client.listWorkspaceProjects, projects, 'GET'],
    ['create', () => client.createTemplateProject(template), projects, 'POST', template],
    ['detail', () => client.getProject(id), project + scope, 'GET'],
    ['visibility', () => client.updateProjectVisibility(id, 'private'), project + '/visibility', 'PATCH',
      { workspaceId, visibility: 'private' }],
    ['fork', () => client.forkProject(id, fork), project + '/fork', 'POST', { workspaceId, ...fork }],
    ['state', () => client.getProjectState(id), project + '/state' + scope, 'GET'],
    ['viewing', () => client.getProjectState(id, undefined, 'a b/#.html'), project + '/state' + scope + '&filePath=a+b%2F%23.html', 'GET'],
    ['oversized', () => client.getProjectState(id, undefined, 'x'.repeat(513)), project + '/state' + scope, 'GET'],
    ['versions', () => client.listVersions(id), project + '/versions' + scope, 'GET'],
    ['snapshot', () => client.saveSnapshot(id, snapshot), project + '/snapshot', 'POST', { workspaceId, ...snapshot }],
    ['restore', () => client.restoreVersion(id, 'v/1', restore), project + '/versions/v%2F1/restore', 'POST',
      { workspaceId, ...restore }],
    ['comments', () => client.listComments(id), project + '/comments' + scope, 'GET'],
    ['comment', () => client.createComment(id, comment), project + '/comments', 'POST', { workspaceId, ...comment }],
    ['resolve', () => client.updateComment(id, 'c?', { status: 'resolved' }), project + '/comments/c%3F', 'PATCH',
      { workspaceId, status: 'resolved' }],
    ['batch comment status', () => client.batchUpdateCommentsStatus(id, batchStatus), project + '/comments/batch-status', 'PATCH',
      { workspaceId, ...batchStatus }],
    ['delete', () => client.deleteComment(id, 'c?'), project + '/comments/c%3F' + scope, 'DELETE'],
  ];
  it.each(cases)('%s', async (_, call, path, method, body) => {
    const result = { projectId: id, headRevision: '9007199254740993' };
    send.mockResolvedValueOnce(Response.json(result));
    expect(await call()).toEqual(result);
    check(path, method, body);
  });

  it('preserves the request ID and full precision on a replay after a busy response', async () => {
    const revision = '9007199254740994';
    const version = {
      project_id: id, version_id: 'v2', shelf_revision: revision, source: 'visual',
      request_id: snapshot.requestId, label: snapshot.label, summary: snapshot.summary,
      restored_from_version_id: null, created_by_app_user_id: 'u', created_by_member_id: 'm',
      files_manifest: [], created_at: '2026-12-16T00:00:00Z',
    };
    const result = { applied: true, idempotentReplay: true, versionId: 'v2', revision, version };
    send.mockResolvedValueOnce(Response.json({
      error: { code: 'PROJECT_BUSY', message: 'Busy', retryable: true, applied: false },
    }, { status: 423 })).mockResolvedValueOnce(Response.json(result));
    await expect(client.saveSnapshot(id, snapshot)).rejects.toMatchObject({ retryable: true, applied: false });
    expect(await client.saveSnapshot(id, snapshot)).toEqual(result);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  });

  it('forwards version limits and cancellation and preserves revision precision', async () => {
    const { signal } = new AbortController();
    const versions = [{ version_id: 'v1', shelf_revision: '9007199254740993' }];
    send.mockResolvedValueOnce(Response.json(versions));
    expect(await client.listVersions(id, { limit: 10, signal })).toEqual(versions);
    check(project + '/versions' + scope + '&limit=10');
    expect(send.mock.lastCall?.[1]?.signal).toBe(signal);
  });

  it('encodes pinned file URLs and returns the untouched binary response', async () => {
    const { signal } = new AbortController();
    const path = 'assets/海 & #.png';
    const versionId = 'v/?+';
    const url = project + '/file' + scope + '&filePath=assets%2F%E6%B5%B7+%26+%23.png&versionId=v%2F%3F%2B';
    expect(client.buildProjectFileUrl(id, path, { versionId })).toBe(url);
    const response = new Response(Uint8Array.of(0, 255), { headers: { 'X-Design-Revision': '42' } });
    send.mockResolvedValueOnce(response);
    expect(await client.readProjectFile(id, path, { versionId, signal })).toBe(response);
    expect(response.bodyUsed).toBe(false);
    check(url);
    expect(send.mock.lastCall?.[1]?.signal).toBe(signal);
  });

  it('decodes head text and propagates historical file failures', async () => {
    const { signal } = new AbortController();
    send.mockResolvedValueOnce(new Response('项目'))
      .mockResolvedValueOnce(Response.json({ error: { code: 'REVISION_GC_PURGED', message: 'Gone' } }, { status: 410 }));
    expect(await client.readProjectFileText(id, 'index.html', { signal })).toBe('项目');
    check(project + '/file' + scope + '&filePath=index.html');
    expect(send.mock.lastCall?.[1]?.signal).toBe(signal);
    await expect(client.readProjectFileText(id, 'index.html', { versionId: 'v1' }))
      .rejects.toMatchObject({ code: 'REVISION_GC_PURGED', status: 410 });
    check(project + '/file' + scope + '&filePath=index.html&versionId=v1');
  });

  it('forwards explicit dev credentials on ZIP downloads without an upload ticket', async () => {
    const api = createDesignCloudClient(workspaceId, { userId: 'reader', role: 'viewer' });
    send.mockResolvedValueOnce(new Response('zip'));
    await api.downloadExport(id, { format: 'zip', versionId: 'v1' });
    check(project + '/export' + scope + '&format=zip&versionId=v1');
    expect(send.mock.lastCall?.[1]?.headers).toEqual({
      'x-dev-user-id': 'reader', 'x-dev-workspace-id': workspaceId, 'x-dev-role': 'viewer',
    });
  });

  it('leaves the download stream untouched and forwards cancellation', async () => {
    const response = new Response('html');
    send.mockResolvedValueOnce(response);
    const options = { format: 'html', versionId: 'v#', entryPath: 'docs/a & b.html' } as const;
    const url = project + '/export' + scope + '&format=html&versionId=v%23&filePath=docs%2Fa+%26+b.html';
    expect(client.buildExportUrl(id, options)).toBe(url);
    const { signal } = new AbortController();
    expect(await client.downloadExport(id, options, signal)).toBe(response);
    expect(response.bodyUsed).toBe(false);
    expect(send.mock.lastCall?.[1]?.signal).toBe(signal);
    check(url);
  });
});

describe('single publication per project', () => {
  const publication = { status: 'active', publicToken: 'token' };
  it('unwraps status and maps absence to an empty list', async () => {
    send.mockResolvedValueOnce(Response.json({ publication })).mockResolvedValueOnce(Response.json({ publication: null }));
    expect(await client.getPublication(id)).toEqual(publication);
    check(project + '/publication' + scope);
    expect(await client.listPublications(id)).toEqual([]);
  });

  it.each([
    ['publish', client.publishProject], ['update', client.updatePublication],
    ['stop', client.stopPublication], ['resume', client.resumePublication], ['new_link', client.rotatePublication],
  ] as const)('posts %s', async (action, call) => {
    const input = { requestId: 'r', versionId: 'v1' };
    send.mockResolvedValueOnce(Response.json({ publication }));
    expect(await call(id, input)).toEqual(publication);
    check(project + '/publication', 'POST', { workspaceId, action, ...input });
  });
});

describe('cloud failures', () => {
  it.each([
    [423, 'PROJECT_BUSY'], [409, 'REVISION_CONFLICT'], [410, 'REVISION_GC_PURGED'],
    [410, 'PUBLICATION_STOPPED'], [403, 'FORBIDDEN'], [401, 'UNAUTHORIZED'],
  ] as const)('decodes %i %s even for downloads', async (status, code) => {
    const error = { code, message: 'failed', retryable: false, applied: true, details: { headRevision: '42' } };
    send.mockResolvedValueOnce(Response.json({ error }, { status }));
    const result = client.downloadExport(id, { format: 'zip' });
    await expect(result).rejects.toBeInstanceOf(DesignCloudApiError);
    await expect(result).rejects.toMatchObject({ status, ...error });
  });

  it('preserves auth string errors and handles non-JSON gateway errors', async () => {
    send.mockResolvedValueOnce(Response.json({ error: 'UNAUTHORIZED' }, { status: 401 }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 503 }));
    await expect(client.getProject(id)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(client.getProject(id)).rejects.toMatchObject({ code: 'HTTP_ERROR', retryable: true, applied: false });
  });
});

it('scopes archive operations and keeps signed storage PUTs free of credentials and dev headers', async () => {
  const api = createDesignCloudClient(workspaceId, { userId: 'dev' });
  const root = '/api/workspaces/w%20%261/archives';
  const auth = { uploadToken: 'secret' };
  const input = { sourceProjectId: id, files: [] };
  send.mockImplementation(async () => Response.json(auth));
  expect(await api.issueArchiveUploadToken({ ttlSeconds: 60 })).toEqual(auth);
  expect(send.mock.lastCall).toMatchObject([root + '/tokens', { method: 'POST', body: '{"ttlSeconds":60}' }]);
  await api.negotiateArchive(input, auth);
  expect(send.mock.lastCall).toMatchObject([root + '/negotiate', { headers: { 'x-archive-upload-token': 'secret' } }]);
  const bytes = new Uint8Array([0, 255]);
  await api.uploadArchiveBlob(id, bytes, auth);
  expect(send.mock.lastCall).toMatchObject([root + '/blobs/p%2F1', {
    method: 'PUT', credentials: 'include', body: bytes.buffer,
    headers: { 'x-dev-user-id': 'dev', 'x-dev-workspace-id': workspaceId, 'x-archive-upload-token': 'secret' },
  }]);
  const presignedUrl = 'https://storage.example/put?sig=123';
  await api.uploadArchiveBlob(id, bytes, { ...auth, presignedUrl, contentType: 'image/png' });
  expect(send.mock.lastCall).toEqual([presignedUrl, {
    credentials: 'omit', method: 'PUT', body: bytes.buffer, headers: { 'Content-Type': 'image/png' },
  }]);
  await api.finalizeArchive({ ...input, title: 'Copy' }, auth);
  expect(send.mock.lastCall).toMatchObject([root + '/finalize', { method: 'POST', headers: { 'x-archive-upload-token': 'secret' } }]);
  await api.revokeArchiveUploadToken('secret');
  expect(send.mock.lastCall).toMatchObject([root + '/tokens/revoke', { headers: { 'x-archive-upload-token': 'secret' } }]);
  await api.deleteImportedCloudProject(id);
  expect(send.mock.lastCall).toMatchObject([root + '/projects/p%2F1', { method: 'DELETE' }]);
});

it('maps archive provenance without inferring it from mode', async () => {
  const { normalizeArchiveProject } = await import('../../src/providers/design-cloud-client');
  const wire = { project_id: id, project_mode: 'editable' as const, workspace_id: workspaceId, entry_path: 'a',
    head_revision: '2', current_version_id: null, source_archive_key: 'key', title: 'Copy', created_at: '', updated_at: '' };
  expect(normalizeArchiveProject(wire)).toMatchObject({ workspaceId, projectId: id, isImported: true, entryPath: 'a' });
  expect(normalizeArchiveProject({ ...wire, source_archive_key: null }).isImported).toBe(false);
});

describe('Pilot session scope', () => {
  const pilotId = 'project+1';
  const runs = '/api/design/projects/project%2B1/pilot/runs';
  const input = { requestId: 'run+1', text: 'Edit the cover' };
  const team = createDesignCloudClient(workspaceId, undefined, 'member');
  const scopeHeaders = { 'x-od-workspace-id': workspaceId, 'x-od-workspace-member-id': 'member' };

  it('uses the authenticated context member and pins it to project reads, writes and navigations', async () => {
    const session = { mode: 'oidc', authenticated: true };
    const context = { workspaceId, workspaceMemberId: 'member', lastActiveWorkspaceId: 'stale' };
    send.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({ context }));
    expect(await resolveDesignCloudRuntime()).toEqual({ session, workspaceId, workspaceMemberId: 'member' });

    send.mockImplementation(async () => Response.json({}));
    await team.getProject(id);
    expect(Object.fromEntries(new Headers(send.mock.lastCall![1]?.headers))).toEqual(scopeHeaders);
    await team.saveSnapshot(id, { requestId: 'save', expectedRevision: 1 });
    expect(Object.fromEntries(new Headers(send.mock.lastCall![1]?.headers))).toEqual({
      ...scopeHeaders, 'content-type': 'application/json',
    });
    for (const path of [team.buildExportUrl(id, { format: 'zip' }), team.buildProjectFileUrl(id, 'cover.html')]) {
      const params = new URL(path, 'https://example.test').searchParams;
      expect(params.get('workspaceId')).toBe(workspaceId);
      expect(params.get('workspaceMemberId')).toBe('member');
    }
  });

  it('uses same-origin authenticated requests for start, polling and cancellation through the host', async () => {
    const hostFetch = vi.fn<typeof fetch>(async () => Response.json({ requestId: input.requestId, state: 'running' }));
    vi.spyOn(runtime, 'workbenchHost').mockReturnValue({ apiPrefix: '/design', fetch: hostFetch } as unknown as runtime.WorkbenchHost);
    const { signal } = new AbortController();
    expect(await team.startPilotRun(pilotId, input, signal)).toMatchObject({ state: 'running' });
    await team.getPilotRun(pilotId, input.requestId, signal);
    await team.cancelPilotRun(pilotId, input.requestId, signal);
    expect(send).not.toHaveBeenCalled();
    expect(hostFetch).toHaveBeenCalledTimes(3);
    for (const [index, suffix, method, body] of [
      [0, '', 'POST', input], [1, '/run%2B1', 'GET', undefined], [2, '/run%2B1/cancel', 'POST', {}],
    ] as const) {
      const [url, init] = hostFetch.mock.calls[index]!;
      expect(url).toBe('/design' + runs + suffix);
      expect(init).toMatchObject({ method, credentials: 'include', cache: 'no-store', mode: 'same-origin', redirect: 'error' });
      expect(init?.signal).toBe(signal);
      expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
        ...scopeHeaders, ...(body && { 'content-type': 'application/json' }),
      });
      expect(init?.body).toEqual(body && JSON.stringify(body));
    }
  });

  it('does not inherit a different tab’s workspace during polling or after a denied request', async () => {
    const personal = createDesignCloudClient('personal', undefined, 'second');
    send.mockImplementation(async () => Response.json({ requestId: input.requestId, state: 'queued' }));
    await team.startPilotRun(pilotId, input);
    await personal.startPilotRun(pilotId, input);
    send.mockResolvedValueOnce(Response.json({ error: 'WORKSPACE_FORBIDDEN' }, { status: 403 }));
    await expect(team.getPilotRun(pilotId, input.requestId)).rejects.toMatchObject({ code: 'WORKSPACE_FORBIDDEN', status: 403 });
    expect(send.mock.calls.map(([, init]) => Object.fromEntries(new Headers(init?.headers))['x-od-workspace-member-id']))
      .toEqual(['member', 'second', 'member']);
    expect(Object.fromEntries(new Headers(send.mock.lastCall![1]?.headers))).toEqual(scopeHeaders);
  });

  it('fails closed without a membership and rejects unrelated or malformed runs', async () => {
    await expect(client.startPilotRun(pilotId, input)).rejects.toMatchObject({ code: 'WORKSPACE_FORBIDDEN' });
    const dev = createDesignCloudClient(workspaceId, { userId: 'dev' }, 'member');
    await expect(dev.startPilotRun(pilotId, input)).rejects.toMatchObject({ code: 'WORKSPACE_FORBIDDEN' });
    await expect(team.getPilotRun(pilotId, '..')).rejects.toThrow(TypeError);
    expect(send).not.toHaveBeenCalled();
    for (const data of [{ state: 'completed', requestId: 'other' }, { state: 'unknown', requestId: input.requestId }]) {
      send.mockResolvedValueOnce(Response.json(data));
      await expect(team.getPilotRun(pilotId, input.requestId)).rejects.toMatchObject({ code: 'INVALID_PILOT_RUN' });
    }
  });

  it('preserves request cancellation without issuing a remote cancel', async () => {
    const controller = new AbortController();
    controller.abort();
    send.mockImplementation(async (_url, init) => {
      init?.signal?.throwIfAborted();
      throw new Error('Expected an aborted signal');
    });
    await expect(team.getPilotRun(pilotId, input.requestId, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

it('scopes rename and soft deletion to the verified workspace and membership', async () => {
  const scoped = createDesignCloudClient(workspaceId, undefined, 'member');
  send.mockResolvedValueOnce(Response.json({ title: 'New' })).mockResolvedValueOnce(Response.json({ action: 'trash' }));
  await expect(scoped.renameProject(id, 'New')).resolves.toMatchObject({ title: 'New' });
  await scoped.trashProject(id);
  expect(send.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))])).toEqual([
    [project, 'PATCH', { workspaceId, title: 'New' }], [project + '/trash', 'POST', { workspaceId }],
  ]);
  for (const [, init] of send.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get('x-od-workspace-id')).toBe(workspaceId);
    expect(headers.get('x-od-workspace-member-id')).toBe('member');
  }
});
