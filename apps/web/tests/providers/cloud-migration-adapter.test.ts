import { afterEach, expect, it, vi } from 'vitest';
import { createCloudMigrationAdapter, createHttpDesktopMigrationBridge } from '../../src/providers/cloud-migration-adapter';

afterEach(() => vi.unstubAllGlobals());
const targetAccount = 'cloud@example.org';
const params = { workspaceId: 'w', targetAccount, selectedIds: ['a', 'b'] };

function setup(desktopEmail = targetAccount, tokenStatus = 200) {
  const calls: { path: string; body: Record<string, string>; signal?: AbortSignal | null }[] = [];
  const receipts = new Map<string, { cloudProjectId: string }>();
  const stored = new Set<string>();
  const projects = new Set<string>();
  const send = vi.fn(async (path: string, init: RequestInit) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    calls.push({ path, body, signal: init.signal });
    const id = body.sourceProjectId;
    const json = (data: unknown) => Response.json(data);
    const project = { project_id: 'real-' + id, workspace_id: 'w', source_archive_key: id, project_mode: 'editable' };
    const space = { workspaceId: 'w', role: 'owner', workspaceName: 'Mine', workspaceType: 'personal', lifecycleState: 'active' };
    switch (path.split('/').pop()) {
      case 'session': return json({ authenticated: true, mode: 'oidc' });
      case 'me': return json({ user: { email: targetAccount }, workspace: space });
      case 'context': return json({ context: { ...space, workspaceId: 'r', permissions: { canWriteSyncedFiles: false } } });
      case 'directory': return json({ items: [space, { ...space, workspaceId: 'v', role: 'viewer' },
        { ...space, workspaceId: 'f', lifecycleState: 'frozen' }] });
      case 'account': return json({ desktopEmail, localProjectCount: 2 });
      case 'scan': return json({ snapshotId: 'snap', softHidden: false, desktopEmail, receipts: [...receipts.values()],
        items: [{ id: 'a', bucket: 'editable' }, { id: 'b', bucket: 'external_dir' }] });
      case 'approve-external': return json({ consentId: 'yes', approvedFileCount: body.includedPaths.length });
      case 'manifest': return json({ ...body, title: id, projectMode: 'editable', entryPath: 'index.html',
        files: [id + '1', id + '2'].map((blobSha256, index) => ({ path: index ? 'two.html' : 'one.html', blobSha256, contentType: 'text/html' })) });
      case 'tokens': return Response.json({ uploadToken: 'token' }, { status: tokenStatus });
      case 'negotiate': return projects.has(id) ? json({ status: 'already_imported', project, sourceArchiveKey: id })
        : json({ status: 'upload_required', sourceArchiveKey: id, missingBlobSha256s: [id + '1', id + '2'].filter(key => !stored.has(key)) });
      case 'finalize': projects.add(id); return json({ project, sourceArchiveKey: id, status: 'imported' });
      case 'receipts':
        if (body.upsert) receipts.set(body.upsert[0].cloudProjectId, body.upsert[0]);
        if (body.removeCloudProjectIds) receipts.delete(body.removeCloudProjectIds[0]);
        return json({ receipts: [...receipts.values()] });
      case 'soft-hide': return json({ softHidden: body.hidden });
      case 'revoke': return json({ revoked: true });
      default:
        if (init.method === 'DELETE') return json({ deleted: true });
        if (path.includes('/blobs/snap/')) return new Response('blob');
        if (init.method === 'PUT') { stored.add(path.split('/').pop()!); return json({}); }
        throw new Error(path);
    }
  });
  vi.stubGlobal('fetch', send);
  const api = createCloudMigrationAdapter({ bridge: createHttpDesktopMigrationBridge('http://localhost:43110') });
  return { api, calls, receipts, stored, projects, send };
}

it.each([targetAccount.toUpperCase(), 'another@example.org'])('checks identity and blocks restricted destinations for %s', async email => {
  const { api } = setup(email);
  expect((await api.checkAccountMatch()).matched).toBe(email.toLowerCase() === targetAccount);
  const { workspaces } = await api.scanLocalProjects();
  expect(workspaces.filter(w => w.lockedReason).map(w => w.id)).toEqual(['v', 'f', 'r']);
  await expect(api.startMigrationUpload({ ...params, workspaceId: 'v' })).rejects.toThrow();
});

it('rejects empty external consent before requesting a manifest', async () => {
  const { api, calls } = setup();
  await api.scanLocalProjects();
  expect((await api.startMigrationUpload({ ...params, selectedIds: ['b'] })).failedIds).toEqual(['b']);
  expect(calls.some(c => c.path.endsWith('/manifest'))).toBe(false);
});

it('negotiates only missing blobs on retry, replays with no upload and deletes verified IDs only', async () => {
  const { api, calls, receipts, stored } = setup();
  await api.scanLocalProjects();
  const input = { ...params, externalFileSelections: { b: ['one.html', 'two.html'] } };
  const result = await api.startMigrationUpload({ ...input, simulateNetworkDrop: true });
  expect(result).toMatchObject({ uploadedIds: ['a'], failedIds: ['b'], migratedItems: [{ id: 'real-a' }] });
  expect([...stored]).toEqual(['a1', 'a2', 'b1']);
  expect(calls.find(c => c.path.endsWith('/approve-external'))?.body.includedPaths).toEqual(['one.html', 'two.html']);
  expect(calls.find(c => c.path.endsWith('/manifest') && c.body.sourceProjectId === 'b')?.body.consentId).toBe('yes');
  expect(await api.startMigrationUpload({ ...input, selectedIds: result.failedIds })).toMatchObject({ ok: true, uploadedIds: ['b'] });
  expect(await api.startMigrationUpload(input)).toMatchObject({ ok: true, migratedItems: [{ id: 'real-a' }, { id: 'real-b' }] });
  expect(calls.filter(c => c.path.includes('/blobs/snap/')).map(c => c.path.slice(-2))).toEqual(['a1', 'a2', 'b1', 'b2']);
  expect(calls.filter(c => c.path.endsWith('/finalize')).map(c => c.body.visibility)).toEqual(['private', 'private']);
  for (const hidden of [true, false]) {
    await api.setLocalSoftHide(hidden);
    expect(api.getSoftHideState?.()).toBe(hidden);
    expect(calls.at(-1)?.body).toEqual({ hidden, sourceProjectIds: ['a', 'b'] });
  }
  await api.deleteCloudCopies(['other', 'a', 'real-b']);
  expect(calls.filter(c => c.path.includes('/projects/')).map(c => c.path.split('/').pop())).toEqual(['real-a', 'real-b']);
  expect(receipts.size).toBe(0);
});

it('aborts the current upload and revokes without clearing finalized receipts', async () => {
  const { api, calls, receipts } = setup();
  await api.scanLocalProjects();
  let revoke: Promise<void> | undefined;
  await api.startMigrationUpload({ ...params, onProgress(percent) {
    if (percent === 50) revoke = api.revokeUploadAuth();
  } });
  await revoke;
  expect(calls.find(c => c.path.endsWith('/negotiate'))?.signal?.aborted).toBe(true);
  expect(calls.at(-1)?.path).toMatch(/tokens\/revoke$/);
  expect([...receipts.keys()]).toEqual(['real-a']);
});

it.each([404, 403])('allows token fallback exclusively on 404 (%i)', async status => {
  const { api } = setup(targetAccount, status);
  await api.scanLocalProjects();
  expect((await api.startMigrationUpload({ ...params, selectedIds: ['a'] })).ok).toBe(status === 404);
});

it('stops before negotiation if the daemon includes an unapproved external file', async () => {
  const { api, calls } = setup();
  await api.scanLocalProjects();
  const result = await api.startMigrationUpload({
    ...params, selectedIds: ['b'], externalFileSelections: { b: ['one.html'] },
  });
  expect(result.failedIds).toEqual(['b']);
  expect(calls.some(c => c.path.endsWith('/negotiate'))).toBe(false);
});

it('uses the active context when dev auth has no directory or email', async () => {
  const { api, send } = setup();
  send.mockImplementation(async path => {
    if (path.endsWith('/account')) return Response.json({ desktopEmail: targetAccount, localProjectCount: 1 });
    if (path.endsWith('/session')) return Response.json({ authenticated: true, mode: 'dev' });
    if (path.endsWith('/context')) return Response.json({ context: { workspaceId: 'w' } });
    if (path.endsWith('/scan')) return Response.json({ desktopEmail: targetAccount, items: [], receipts: [] });
    throw new Error(path);
  });
  expect(await api.checkAccountMatch()).toMatchObject({ matched: false, cloudEmail: '' });
  expect((await api.scanLocalProjects()).workspaces).toMatchObject([{ id: 'w', name: 'w', kind: 'personal' }]);
});
