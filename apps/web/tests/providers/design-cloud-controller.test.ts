import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DesignCloudApiError, type DesignCloudClient, type DesignProjectDetail,
  type DesignProjectState, type DesignSnapshotResult,
} from '../../src/providers/design-cloud-client';
import { createDesignCloudProjectController } from '../../src/providers/design-cloud-controller';

const capabilities = {
  canWrite: true, canRestoreVersion: true, canComment: true, canExport: true,
  canPublish: true, canFork: true, canManageProject: true, canStopShare: true,
};
function remote(revision = '1'): DesignProjectState {
  return {
    projectId: 'p', headRevision: revision, currentVersionId: 'v' + revision,
    capabilities, updatedAt: 'now', versionCount: 1, openCommentCount: 0,
  };
}
const project: DesignProjectDetail = {
  ...remote(), title: 'T', description: '', ownerMemberId: 'me', workspaceId: 'w',
  visibility: 'private', projectMode: 'editable', isOwner: true, templateId: null,
  filesManifest: [], createdAt: 'then', entryPath: 'index.html',
};
function result(revision = '2'): DesignSnapshotResult {
  return {
    revision, versionId: 'v' + revision, applied: true, idempotentReplay: false,
    version: {
      version_id: 'v' + revision, shelf_revision: revision, project_id: 'p', files_manifest: [],
      source: 'manual', label: '', summary: '', request_id: 'r', restored_from_version_id: null,
      created_by_app_user_id: 'u', created_by_member_id: 'me', created_at: 'now',
    },
  };
}
const draft = { puts: [{ path: 'index.html', content: 'hello' }] };
const busy = new DesignCloudApiError(423, 'PROJECT_BUSY', 'Busy', true, false, { retryAfterMs: 500 });
const conflict = new DesignCloudApiError(409, 'REVISION_CONFLICT', 'Conflict', false, false, { headRevision: '3' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(pollIntervalMs?: number) {
  const client = {
    workspaceId: 'w',
    getProject: vi.fn<DesignCloudClient['getProject']>().mockResolvedValue(project),
    getProjectState: vi.fn<DesignCloudClient['getProjectState']>().mockResolvedValue(remote()),
    saveSnapshot: vi.fn<DesignCloudClient['saveSnapshot']>().mockResolvedValue(result()),
    restoreVersion: vi.fn<DesignCloudClient['restoreVersion']>().mockResolvedValue(result('5')),
    readProjectFile: vi.fn().mockResolvedValue(new Response('bytes')),
    readProjectFileText: vi.fn().mockResolvedValue('text'),
    buildProjectFileUrl: vi.fn().mockReturnValue('/file'),
    listVersions: vi.fn().mockResolvedValue([result().version]),
  };
  const hooks = {
    onSaved: vi.fn(), onConflict: vi.fn(), onRestored: vi.fn(),
    onRemoteRevisionChange: vi.fn(), onStateChange: vi.fn(), onPollError: vi.fn(),
  };
  const session = createDesignCloudProjectController({ client, projectId: 'p', pollIntervalMs, ...hooks });
  return { session, client, ...hooks };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('cloud project session', () => {
  it('shares initialization, loads project metadata and forwards scoped file and history reads', async () => {
    const { session, client } = setup();
    const [state] = await Promise.all([session.initialize(), session.initialize()]);
    expect(state).toMatchObject({
      project, headRevision: '1', currentVersionId: 'v1', capabilities, projectMode: 'editable',
      remoteHeadRevision: '1', hasUnsavedChanges: false,
    });
    expect(client.getProject).toHaveBeenCalledExactlyOnceWith('p');
    expect(client.getProjectState).toHaveBeenCalledExactlyOnceWith('p');
    const opts = { versionId: 'v1', signal: new AbortController().signal };
    expect(await (await session.readFile('a', opts)).text()).toBe('bytes');
    expect(await session.readFileText('a', opts)).toBe('text');
    expect(session.buildFileUrl('a', { versionId: 'v1' })).toBe('/file');
    expect(await session.listVersions({ limit: 2, signal: opts.signal })).toEqual([result().version]);
    expect(client.readProjectFile).toHaveBeenCalledWith('p', 'a', opts);
    expect(client.readProjectFileText).toHaveBeenCalledWith('p', 'a', opts);
    expect(client.buildProjectFileUrl).toHaveBeenCalledWith('p', 'a', { versionId: 'v1' });
    expect(client.listVersions).toHaveBeenCalledWith('p', { limit: 2, signal: opts.signal });
  });

  it('retries failed initialization and reconciles a newer scalar head', async () => {
    const { client, session, onRemoteRevisionChange } = setup();
    client.getProject.mockRejectedValueOnce(busy);
    await expect(session.initialize()).rejects.toBe(busy);
    client.getProjectState.mockResolvedValue(remote('9007199254740993'));
    expect((await session.initialize()).headRevision).toBe('9007199254740993');
    expect(onRemoteRevisionChange).toHaveBeenCalledOnce();
  });

  it.each([true, false])('honors stricter manifest permissions during a remote advance (dirty=%s)', async dirty => {
    const { client } = setup();
    const pending = deferred<DesignProjectDetail>();
    const session = createDesignCloudProjectController({ client, projectId: 'p', loadRemoteProject: () => pending.promise });
    await session.initialize();
    client.getProjectState.mockResolvedValue(remote('2'));
    await session.pollNow();
    if (dirty) session.setDirty(true);
    pending.resolve({ ...project, ...remote('2'), capabilities: frozen.capabilities });
    await pending.promise;
    expect(session.getState().headRevision).toBe(dirty ? '1' : '2');
    await expect(session.saveSnapshot(draft)).rejects.toThrow('read-only');
    expect(client.saveSnapshot).not.toHaveBeenCalled();
    session.dispose();
  });

  it.each([403, 500])('stops polling after a terminal manifest error (%i)', async status => {
    const { client } = setup();
    const error = new DesignCloudApiError(status, 'FAILED', 'Manifest failed', false, false);
    const loadRemoteProject = vi.fn().mockRejectedValue(error);
    const onManifestError = vi.fn();
    const session = createDesignCloudProjectController({ client, projectId: 'p', loadRemoteProject, onManifestError });
    await session.initialize();
    client.getProjectState.mockResolvedValue(remote('2'));
    session.startPolling();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(loadRemoteProject).toHaveBeenCalledOnce();
    expect(client.getProjectState).toHaveBeenCalledTimes(2);
    if (status === 403) expect(session.getState().accessDenied).toBe(error);
    else expect(onManifestError).toHaveBeenCalledExactlyOnceWith(error);
    session.dispose();
  });

  it.each(['draft', 'revoked', 'superseded'] as const)('ignores a late manifest after %s', async reason => {
    const { client } = setup();
    const pending = deferred<DesignProjectDetail>();
    const loadRemoteProject = vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ ...project, ...remote('3') });
    const session = createDesignCloudProjectController({ client, projectId: 'p', loadRemoteProject });
    await session.initialize();
    client.getProjectState.mockResolvedValue(remote('2'));
    await session.pollNow();
    const activeViewers = [{ memberId: 'a', displayName: 'Ada', role: 'member' as const }];
    client.getProjectState.mockResolvedValue({ ...remote('2'), activeViewers });
    await session.pollNow();
    expect(session.getState().activeViewers).toEqual(activeViewers);
    const waiting = session.getState();
    await session.pollNow();
    expect(session.getState()).toBe(waiting);
    expect(loadRemoteProject).toHaveBeenCalledOnce();
    await expect(session.restoreVersion('v0')).rejects.toThrow('revision');
    expect(client.restoreVersion).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ headRevision: '1', remoteHeadRevision: '2', project });
    if (reason === 'draft') session.setDirty(true);
    if (reason === 'revoked') session.revokeAccess(new DesignCloudApiError(403, 'DENIED', 'Denied', false, false));
    if (reason === 'superseded') {
      client.getProjectState.mockResolvedValue(remote('3'));
      await session.pollNow();
    }
    pending.resolve({ ...project, ...remote('2') });
    await pending.promise;
    const current = session.getState();
    expect(current.headRevision).toBe(reason === 'superseded' ? '3' : '1');
    expect(current.project?.headRevision).toBe(current.headRevision);
    expect(current.capabilities?.canWrite).toBe(reason !== 'revoked');
    expect(current.hasUnsavedChanges).toBe(reason === 'draft');
    session.dispose();
  });

  it('keeps the draft and request ID through busy and network errors, then syncs after success', async () => {
    const { session, client, onSaved } = setup();
    await session.initialize();
    session.setDirty(true);
    client.saveSnapshot.mockRejectedValueOnce(busy).mockRejectedValueOnce(new TypeError('offline'));
    await expect(session.saveSnapshot(draft)).rejects.toBe(busy);
    expect(session.getState()).toMatchObject({ busy, hasUnsavedChanges: true, headRevision: '1' });
    await expect(session.saveSnapshot(draft)).rejects.toThrow('offline');
    await session.saveSnapshot(draft);
    const id = client.saveSnapshot.mock.calls[0]![1].requestId;
    expect(id).toBeTruthy();
    for (const args of client.saveSnapshot.mock.calls) {
      expect(args).toEqual(['p', { ...draft, expectedRevision: '1', requestId: id }]);
    }
    expect(session.getState()).toMatchObject({
      headRevision: '2', currentVersionId: 'v2', hasUnsavedChanges: false, busy: null, conflict: null,
    });
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(result());
    expect(client.getProjectState).toHaveBeenCalledTimes(2);
    await session.saveSnapshot({ ...draft, expectedRevision: '1' });
    expect(client.saveSnapshot.mock.lastCall![1].requestId).not.toBe(id);
  });

  it('recognizes a retry with reordered object keys', async () => {
    const { session, client } = setup();
    await session.initialize();
    client.saveSnapshot.mockRejectedValueOnce(busy);
    await expect(session.saveSnapshot({ ...draft, label: 'retry' })).rejects.toBe(busy);
    await session.saveSnapshot({ label: 'retry', puts: [{ content: 'hello', path: 'index.html' }] });
    expect(client.saveSnapshot.mock.calls[0]![1].requestId).toBe(client.saveSnapshot.mock.calls[1]![1].requestId);
  });

  it('never replays an old request ID for different content', async () => {
    const { session, client } = setup();
    await session.initialize();
    client.saveSnapshot.mockRejectedValueOnce(busy);
    await expect(session.saveSnapshot({ ...draft, requestId: 'explicit' })).rejects.toBe(busy);
    await session.saveSnapshot({ deletes: ['a'] });
    expect(client.saveSnapshot.mock.calls[0]![1].requestId).toBe('explicit');
    expect(client.saveSnapshot.mock.calls[1]![1].requestId).not.toBe('explicit');
  });

  it.each([true, false])('pins a conflicted base even when remote refresh succeeds = %s', async refresh => {
    const { session, client, onConflict } = setup();
    await session.initialize();
    session.setDirty(true);
    client.saveSnapshot.mockRejectedValueOnce(conflict);
    if (refresh) client.getProjectState.mockResolvedValueOnce(remote('3'));
    else client.getProjectState.mockRejectedValueOnce(new Error('offline'));
    await expect(session.saveSnapshot(draft)).rejects.toBe(conflict);
    const banner = {
      error: conflict, remoteHeadRevision: '3', expectedRevision: '1', remoteState: refresh ? remote('3') : null,
    };
    expect(onConflict).toHaveBeenCalledExactlyOnceWith(banner);
    expect(session.getState()).toMatchObject({ headRevision: '1', hasUnsavedChanges: true, conflict: banner });
    client.saveSnapshot.mockResolvedValueOnce(result('4'));
    await session.saveSnapshot(draft);
    expect(client.saveSnapshot.mock.calls[1]![1].requestId).not.toBe(client.saveSnapshot.mock.calls[0]![1].requestId);
    expect(session.getState()).toMatchObject({ headRevision: '4', conflict: null, hasUnsavedChanges: false });
  });

  it('respects an explicit CAS base and keeps edits made during a pending save', async () => {
    const { session, client } = setup();
    await session.initialize();
    const pending = deferred<DesignSnapshotResult>();
    client.saveSnapshot.mockReturnValueOnce(pending.promise);
    session.setDirty(true);
    const saving = session.saveSnapshot({ ...draft, expectedRevision: 7 });
    session.setDirty(true);
    await expect(session.restoreVersion('old')).rejects.toThrow();
    pending.resolve(result('8'));
    await saving;
    expect(client.saveSnapshot.mock.calls[0]![1].expectedRevision).toBe(7);
    expect(session.hasUnsavedChanges).toBe(true);
    expect(session.getState().headRevision).toBe('8');
  });

  it('preserves a purged revision error and rolls a successful restore forward', async () => {
    const { session, client, onRestored } = setup();
    await session.initialize();
    const gone = new DesignCloudApiError(410, 'REVISION_GC_PURGED', 'Gone', false, false);
    client.restoreVersion.mockRejectedValueOnce(gone);
    await expect(session.restoreVersion('v0')).rejects.toBe(gone);
    expect(session.getState().headRevision).toBe('1');
    expect(client.restoreVersion.mock.calls[0]![2].requestId).toBeTruthy();
    expect(onRestored).not.toHaveBeenCalled();
    await session.restoreVersion('v1', { requestId: 'r', message: 'restore' });
    expect(client.restoreVersion).toHaveBeenLastCalledWith('p', 'v1', { requestId: 'r', label: 'restore' });
    expect(session.getState()).toMatchObject({ headRevision: '5', currentVersionId: 'v5' });
    expect(onRestored).toHaveBeenCalledExactlyOnceWith(result('5'));
  });
});

describe('scalar polling', () => {
  it('checks only state every 2500ms, updates permissions, and stops cleanly', async () => {
    const { session, client, onRemoteRevisionChange } = setup();
    await session.initialize();
    session.startPolling();
    session.startPolling();
    await vi.advanceTimersByTimeAsync(2499);
    expect(client.getProjectState).toHaveBeenCalledOnce();
    const changed = { ...remote(), capabilities: { ...capabilities, canWrite: false }, projectMode: 'archived' };
    client.getProjectState.mockResolvedValue(changed);
    await vi.advanceTimersByTimeAsync(2501);
    expect(client.getProjectState).toHaveBeenCalledTimes(3);
    expect(client.getProject).toHaveBeenCalledOnce();
    expect(client.readProjectFile).not.toHaveBeenCalled();
    expect(client.readProjectFileText).not.toHaveBeenCalled();
    expect(client.listVersions).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ capabilities: changed.capabilities, projectMode: 'archived' });
    expect(onRemoteRevisionChange).not.toHaveBeenCalled();
    session.stopPolling();
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.getProjectState).toHaveBeenCalledTimes(3);
  });

  it.each([true, false])('notifies once per remote advance and protects dirty = %s', async dirty => {
    const { session, client, onRemoteRevisionChange } = setup(50);
    await session.initialize();
    session.setDirty(dirty);
    client.getProjectState.mockResolvedValue(remote('3'));
    session.startPolling();
    await vi.advanceTimersByTimeAsync(100);
    expect(onRemoteRevisionChange).toHaveBeenCalledExactlyOnceWith({
      previousRevision: '1', nextState: remote('3'), hasUnsavedChanges: dirty,
    });
    expect(session.getState()).toMatchObject({
      headRevision: dirty ? '1' : '3', currentVersionId: dirty ? 'v1' : 'v3', remoteHeadRevision: '3',
    });
    await session.saveSnapshot(draft);
    expect(client.saveSnapshot.mock.calls[0]![1].expectedRevision).toBe(dirty ? '1' : '3');
  });

  it('coalesces slow polls, ignores stale results and skips ticks during writes', async () => {
    const { session, client, onRemoteRevisionChange } = setup();
    await session.initialize();
    const slow = deferred<DesignProjectState>();
    client.getProjectState.mockReturnValueOnce(slow.promise);
    session.startPolling();
    const poll = session.pollNow();
    expect(session.pollNow()).toBe(poll);
    await vi.advanceTimersByTimeAsync(7500);
    expect(client.getProjectState).toHaveBeenCalledTimes(2);
    const save = deferred<DesignSnapshotResult>();
    client.saveSnapshot.mockReturnValueOnce(save.promise);
    const writing = session.saveSnapshot(draft);
    expect(client.getProjectState.mock.lastCall![1]?.aborted).toBe(true);
    slow.resolve(remote('7'));
    await poll;
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.getProjectState).toHaveBeenCalledTimes(2);
    expect(onRemoteRevisionChange).not.toHaveBeenCalled();
    save.resolve(result());
    await writing;
    const restore = deferred<DesignSnapshotResult>();
    client.restoreVersion.mockReturnValueOnce(restore.promise);
    const restoring = session.restoreVersion('old');
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.getProjectState).toHaveBeenCalledTimes(3);
    restore.resolve(result('5'));
    await restoring;
    expect(session.getState().headRevision).toBe('5');
  });

  it('avoids redundant editor updates and ignores late saves after disposal', async () => {
    const { session, client, onStateChange, onSaved } = setup();
    await session.initialize();
    onStateChange.mockClear();
    await session.pollNow();
    expect(onStateChange).not.toHaveBeenCalled();
    const pending = deferred<DesignSnapshotResult>();
    client.saveSnapshot.mockReturnValueOnce(pending.promise);
    const saving = session.saveSnapshot(draft);
    session.dispose();
    pending.resolve(result());
    await saving;
    expect(onSaved).not.toHaveBeenCalled();
    expect(onStateChange).not.toHaveBeenCalled();
    expect(client.getProjectState).toHaveBeenCalledTimes(2);
  });

  it('pauses while hidden, resumes immediately and detaches on disposal', async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    vi.stubGlobal('document', doc);
    const { session, client, onPollError } = setup();
    await session.initialize();
    session.startPolling();
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.getProjectState).toHaveBeenCalledOnce();
    client.getProjectState.mockRejectedValueOnce(busy);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onPollError).toHaveBeenCalledWith(busy);
    await vi.advanceTimersByTimeAsync(2500);
    expect(client.getProjectState).toHaveBeenCalledTimes(3);
    session.dispose();
    session.startPolling();
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.getProjectState).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('blocks archived mutations even with writable capabilities', async () => {
  const { session, client } = setup();
  client.getProject.mockResolvedValue({ ...project, projectMode: 'archived' });
  await session.initialize();
  await expect(session.saveSnapshot(draft)).rejects.toThrow('read-only');
  await expect(session.restoreVersion('v1')).rejects.toThrow('read-only');
  expect(client.saveSnapshot).not.toHaveBeenCalled();
  expect(client.restoreVersion).not.toHaveBeenCalled();
});

const frozen = { ...remote(), capabilities: { ...capabilities, canWrite: false, canRestoreVersion: false } };

it('holds a dirty draft through freeze and resumes only after a fresh permission update', async () => {
  const { session, client } = setup();
  await session.initialize();
  session.setDirty(true);
  client.getProjectState.mockResolvedValueOnce(frozen);
  await session.pollNow();
  await expect(session.saveSnapshot(draft)).rejects.toThrow('read-only');
  await expect(session.restoreVersion('v1')).rejects.toThrow('read-only');
  expect(client.saveSnapshot).not.toHaveBeenCalled();
  expect(client.restoreVersion).not.toHaveBeenCalled();
  expect(session.hasUnsavedChanges).toBe(true);
  await session.pollNow();
  await session.saveSnapshot(draft);
  expect(client.saveSnapshot).toHaveBeenCalledOnce();
});

it('a poll started before leaving the page cannot restore writes after returning', async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', doc);
  const { session, client } = setup();
  await session.initialize();
  session.startPolling();
  const old = deferred<DesignProjectState>();
  client.getProjectState.mockReturnValueOnce(old.promise).mockResolvedValueOnce(frozen);
  const pending = session.pollNow();
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  old.resolve(remote());
  await pending;
  expect(session.getState().capabilities).toEqual(frozen.capabilities);
  session.dispose();
});

it('a rejected membership check disables stale permissions until a successful scoped refresh', async () => {
  const { session, client } = setup();
  await session.initialize();
  client.getProjectState.mockRejectedValueOnce(new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Denied', false, false));
  await session.pollNow();
  expect(session.getState().capabilities?.canWrite).toBe(false);
  await expect(session.restoreVersion('v1')).rejects.toThrow('read-only');
  expect(client.restoreVersion).not.toHaveBeenCalled();
  await session.pollNow();
  expect(session.getState().capabilities).toEqual(capabilities);
});

it('does not let a parallel initialization snapshot override a read-only manifest', async () => {
  const { session, client, onStateChange } = setup();
  client.getProject.mockResolvedValueOnce({ ...project, capabilities: frozen.capabilities });
  await session.initialize();
  expect(onStateChange.mock.calls.every(([state]) => !state.capabilities.canWrite)).toBe(true);
  await expect(session.saveSnapshot(draft)).rejects.toThrow('read-only');
  await session.pollNow();
  expect(session.getState().capabilities?.canWrite).toBe(true);
});

it('ignores a grant from a different project when refreshing a frozen project', async () => {
  const { session, client } = setup();
  client.getProjectState.mockResolvedValueOnce(frozen);
  await session.initialize();
  client.getProjectState.mockResolvedValueOnce({ ...remote('5'), projectId: 'other' });
  await session.pollNow();
  expect(session.getState()).toMatchObject({ headRevision: '1', capabilities: frozen.capabilities });
});

it('rechecks the same project when a billing popup returns focus and detaches on disposal', async () => {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  const { session, client } = setup();
  await session.initialize();
  session.startPolling();
  const old = deferred<DesignProjectState>();
  client.getProjectState.mockReturnValueOnce(old.promise).mockResolvedValueOnce(frozen);
  const pending = session.pollNow();
  win.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(0);
  old.resolve(remote());
  await pending;
  expect(client.getProjectState).toHaveBeenLastCalledWith('p', expect.any(AbortSignal));
  expect(session.getState().capabilities).toEqual(frozen.capabilities);
  session.dispose();
  win.dispatchEvent(new Event('focus'));
  expect(client.getProjectState).toHaveBeenCalledTimes(3);
});

it('locks capabilities and marks accessDenied immediately when saveSnapshot fails with 403 while keeping dirty state', async () => {
  const onAccessDenied = vi.fn();
  const { session, client } = setup();
  const scoped = createDesignCloudProjectController({ client, projectId: 'p', onAccessDenied });
  await scoped.initialize();
  scoped.setDirty(true);
  const denied = new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Removed from workspace', false, false);
  client.saveSnapshot.mockRejectedValueOnce(denied);
  await expect(scoped.saveSnapshot(draft)).rejects.toBe(denied);
  expect(onAccessDenied).toHaveBeenCalledWith(denied);
  expect(scoped.getState().accessDenied).toBe(denied);
  expect(scoped.getState().hasUnsavedChanges).toBe(true);
  expect(scoped.getState().capabilities).toEqual({
    canWrite: false, canComment: false, canFork: false, canRestoreVersion: false,
    canExport: false, canPublish: false, canStopShare: false, canManageProject: false,
  });
  await expect(scoped.saveSnapshot(draft)).rejects.toThrow('read-only');
  expect(client.saveSnapshot).toHaveBeenCalledOnce();
  scoped.dispose();
  session.dispose();
});

it('reports the selected file on existing polls and publishes only viewer changes', async () => {
  const { client, session, onStateChange } = setup();
  client.getProjectState.mockResolvedValueOnce({ ...remote(), activeViewers: [{ memberId: 'me', displayName: 'Me', role: 'owner' }] });
  await session.initialize();
  session.setViewingFile('dir/next.html');
  expect(client.getProjectState).toHaveBeenCalledTimes(1);
  const viewer = { memberId: 'a', displayName: 'Ada', role: 'member' as const, filePath: 'index.html' };
  client.getProjectState.mockResolvedValue({ ...remote(), activeViewers: [viewer] });
  await session.pollNow();
  expect(client.getProjectState).toHaveBeenLastCalledWith('p', expect.any(AbortSignal), 'dir/next.html');
  expect(session.getState().activeViewers).toEqual([viewer]);
  onStateChange.mockClear();
  client.getProjectState.mockResolvedValue({ ...remote(), activeViewers: [{ ...viewer }] });
  await session.pollNow();
  expect(onStateChange).not.toHaveBeenCalled();
  client.getProjectState.mockResolvedValue({ ...remote(), activeViewers: [{ ...viewer, filePath: 'next.html' }] });
  await session.pollNow();
  expect(onStateChange).toHaveBeenCalledOnce();
  client.getProjectState.mockResolvedValue(remote());
  await session.pollNow();
  expect(session.getState().activeViewers).toEqual([]);
});

it('omits the viewing path for a private project and after access is revoked', async () => {
  const { client, session } = setup();
  await session.initialize();
  session.setViewingFile('private.html');
  await session.pollNow();
  expect(client.getProjectState).toHaveBeenLastCalledWith('p', expect.any(AbortSignal));
  client.getProjectState.mockResolvedValueOnce({ ...remote(), activeViewers: [{ memberId: 'me', displayName: 'Me', role: 'owner' }] });
  await session.pollNow();
  session.revokeAccess(new DesignCloudApiError(403, 'FORBIDDEN', 'Removed', false, false));
  await session.pollNow();
  expect(client.getProjectState).toHaveBeenLastCalledWith('p', expect.any(AbortSignal));
});
