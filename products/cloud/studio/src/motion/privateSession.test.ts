// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { TV_DRAFT_RECORD_KEY } from '../../../shared/tv-draft-storage';
import { clearRecoveredWorkspaceDraft, readRecoveredWorkspaceDraft, stashRecoveredWorkspaceDraft } from '../../../shared/workspace-switch-guard';
import { AcceptedChatOutsideScope } from '../utils/chatResponseScope';
import { isDesktopApp } from '../utils/platformHost';
import { safeLocalStorage } from '../utils/safeStorage';
import { studioApiFetch } from '../utils/studioApiFetch';
import { getPrivateAccountLeaveEpoch, getPrivateUserLeaveEpoch, logoutRevision } from './swrCache';
import { InvalidAccountSummary } from './normalizeAccountSummary';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from './privateSession';

const projects = apiUrl('design/projects');
const summary = apiUrl('account/summary');
const response = (owner?: string, body: object = {}, status = 200) =>
  Response.json(body, { status, headers: owner ? { 'X-Studio-Owner': owner } : {} });
const me = (owner: string) => response(owner, { authenticated: true, user: { id: owner }, activeWorkspaceId: 'workspace' });
const network = vi.fn<typeof fetch>();
const verified = vi.fn();
let dispose: () => void;

beforeEach(() => {
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-auth="/studio/auth-api" data-api="/studio/site-api" data-assets="/studio/assets">`;
  resetPublicBaseCache();
  vi.stubGlobal('fetch', network.mockReset());
  verified.mockClear();
  dispose = installPrivateSession(verified);
});

afterEach(() => {
  dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearRecoveredWorkspaceDraft();
  safeLocalStorage()!.clear();
});

it('binds the first private payload before any summary and rejects a late import', async () => {
  const late = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(response('one')).mockReturnValueOnce(late.promise).mockResolvedValueOnce(me('two'));
  await studioApiFetch(projects);
  const old = studioApiFetch(projects, { method: 'POST' });
  await studioApiFetch(summary);
  late.resolve(response('one'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPrivateView().revision).toBe(1);
});

it.each(['', '<html>Offline</html>', '{"authenticated":', '{}', '{"authenticated":true,"state":null,"user":{"id":"two"},"activeWorkspaceId":"new"}'])(
  'keeps the original owner covered after an unreadable summary (%s)', async body => {
    const probe = Promise.withResolvers<Response>();
    network.mockResolvedValueOnce(response('one')).mockReturnValueOnce(probe.promise)
      .mockResolvedValueOnce(new Response(body, { headers: { 'X-Studio-Owner': 'two' } }));
    await studioApiFetch(projects);
    const epoch = getPrivateAccountLeaveEpoch();
    verifyPrivateSession(true);
    await expect(studioApiFetch(summary)).rejects.toBeInstanceOf(InvalidAccountSummary);
    expect(verified).not.toHaveBeenCalled();
    expect(getPrivateAccountLeaveEpoch()).toBe(epoch);
    expect(readPrivateView()).toMatchObject({ owner: 'one', masked: true, revision: 0 });
    await expect(studioApiFetch(projects, { method: 'POST' })).rejects.toMatchObject({ name: 'AbortError' });
    expect(network).toHaveBeenCalledTimes(3);
    probe.resolve(me('one'));
    await vi.waitFor(() => expect(readPrivateView().masked).toBe(false));
  },
);

it.each(['guest', 'another workspace'])('retires a first labelled response without signing out other tabs on confirmation of %s', async next => {
  const storage = safeLocalStorage()!;
  const drafts = JSON.stringify([['homeDraft.first', 'Unsent script']]);
  storage.setItem(TV_DRAFT_RECORD_KEY, drafts);
  stashRecoveredWorkspaceDraft({ sourceOwner: 'cloud:first|one', text: 'Manual recovery', attachmentCount: 0 });
  const revision = logoutRevision();
  const user = getPrivateUserLeaveEpoch();
  const workspace = getPrivateAccountLeaveEpoch();
  network.mockResolvedValueOnce(response('first-workspace')).mockResolvedValueOnce(next === 'guest'
    ? response(undefined, { authenticated: false })
    : response('second-workspace', { authenticated: true, user: { id: 'first' }, activeWorkspaceId: 'two' }));
  await studioApiFetch(projects);
  await studioApiFetch(summary);
  expect(getPrivateAccountLeaveEpoch()).toBeGreaterThan(workspace);
  expect(getPrivateUserLeaveEpoch()).toBe(user);
  expect(storage.getItem(TV_DRAFT_RECORD_KEY)).toBe(drafts);
  expect(logoutRevision()).toBe(revision);
  expect(readRecoveredWorkspaceDraft()?.text).toBe(next === 'guest' ? undefined : 'Manual recovery');
});

it.each(['one', 'two'])('waits for a return check and reuses only a matching first read (%s)', async owner => {
  const first = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  network.mockReturnValueOnce(first.promise).mockReturnValueOnce(check.promise).mockResolvedValueOnce(response(owner));
  const read = studioApiFetch(projects);
  verifyPrivateSession();
  first.resolve(response('one'));
  await Promise.resolve();
  check.resolve(me(owner));
  expect((await read).headers.get('X-Studio-Owner')).toBe(owner);
  expect(network).toHaveBeenCalledTimes(owner === 'one' ? 2 : 3);
});

it.each(['one', 'two'])('holds a known owner’s late read across a covered recheck (%s)', async owner => {
  const late = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(response('one')).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(response(undefined, {}, 503)).mockReturnValueOnce(check.promise);
  await studioApiFetch(projects);
  const delivered = vi.fn();
  const read = studioApiFetch(projects).then(delivered, delivered);
  verifyPrivateSession(true);
  late.resolve(response('one'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(delivered).not.toHaveBeenCalled();
  verifyPrivateSession();
  check.resolve(me(owner));
  await read;
  expect(delivered).toHaveBeenCalledWith(owner === 'one' ? expect.any(Response) : expect.objectContaining({ name: 'AbortError' }));
});

it('caps covered retries at five seconds and stops when the same owner returns', async () => {
  vi.useFakeTimers();
  network.mockResolvedValueOnce(response('one')).mockImplementation(async () => response(undefined, {}, 503));
  await studioApiFetch(projects);
  verifyPrivateSession(true);
  await vi.advanceTimersByTimeAsync(33200);
  // One immediate check, then 0.8, 3.2 and five-second intervals through 33.2s.
  expect(network.mock.calls.filter(([path]) => path === '/auth/me')).toHaveLength(9);
  expect(readPrivateView()).toMatchObject({ masked: true, revision: 0 });
  network.mockResolvedValueOnce(me('one'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(readPrivateView()).toEqual({ owner: 'one', masked: false, revision: 0, guest: false });
  await vi.advanceTimersByTimeAsync(60000);
  expect(network).toHaveBeenCalledTimes(11);
});

it('pauses covered retries in the background and checks immediately on return', async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const page: EventTarget = document;
  try {
    network.mockImplementation(async () => response(undefined, {}, 503));
    verifyPrivateSession(true);
    await vi.advanceTimersByTimeAsync(1);
    hidden.mockReturnValue(true);
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60000);
    expect(network).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    network.mockResolvedValueOnce(me('one'));
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1);
    expect(network).toHaveBeenCalledTimes(2);
    expect(readPrivateView().masked).toBe(false);
  } finally {
    hidden.mockRestore();
  }
});

it.each(['', '?refresh=false', '?refresh=true'])('keeps a summary%s valid across a background check', async query => {
  const late = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  network.mockReturnValueOnce(late.promise).mockReturnValueOnce(check.promise);
  const read = studioApiFetch(summary + query);
  verifyPrivateSession();
  late.resolve(me('one'));
  await expect(read).resolves.toBeInstanceOf(Response);
  expect(readPrivateView().owner).toBe('one');
  check.resolve(me('two'));
  await vi.waitFor(() => expect(readPrivateView().owner).toBe('two'));
});

it('rejects an older identity check after a newer summary confirms another owner', async () => {
  const late = Promise.withResolvers<Response>();
  network.mockReturnValueOnce(late.promise).mockResolvedValueOnce(me('two'));
  verifyPrivateSession();
  await studioApiFetch(summary);
  late.resolve(me('one'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(readPrivateView().owner).toBe('two');
  expect(verified).toHaveBeenCalledOnce();
});

it('uses the verified account even when the summary is denied', async () => {
  network.mockResolvedValueOnce(response('one')).mockResolvedValueOnce(response(undefined, {}, 401)).mockResolvedValueOnce(me('two'));
  await studioApiFetch(projects);
  await studioApiFetch(summary);
  await vi.waitFor(() => expect(readPrivateView().revision).toBe(1));
  expect(verified).toHaveBeenCalledWith(expect.objectContaining({ user: { id: 'two' } }), true);
});

it('requires the business error code on the identity endpoint and ignores a superseded logout', async () => {
  vi.useFakeTimers();
  const stale = Promise.withResolvers<Response>();
  const guest = () => response(undefined, { errorCode: 'auth_required' }, 401);
  network.mockResolvedValueOnce(response('one')).mockResolvedValueOnce(response(undefined, {}, 401))
    .mockReturnValueOnce(stale.promise).mockResolvedValueOnce(me('one')).mockResolvedValueOnce(guest());
  await studioApiFetch(projects);
  verifyPrivateSession(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView().masked).toBe(true);
  verifyPrivateSession(true);
  verifyPrivateSession();
  stale.resolve(guest());
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView()).toEqual({ owner: 'one', masked: false, revision: 0, guest: false });
  verifyPrivateSession();
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView()).toEqual({ owner: null, masked: false, revision: 1, guest: true });
});

it('allows unlabelled data during deployment without inferring its owner from a marker', async () => {
  safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'other:workspace');
  network.mockResolvedValueOnce(response()).mockResolvedValueOnce(me('one'));
  await studioApiFetch(projects);
  await studioApiFetch(summary);
  expect(readPrivateView().revision).toBe(0);
});

it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])('checks a conflicting %s without replaying writes', async method => {
  network.mockResolvedValueOnce(me('one')).mockResolvedValueOnce(response('two'))
    .mockResolvedValueOnce(me('one')).mockResolvedValueOnce(response('two'));
  await studioApiFetch(summary);
  await expect(studioApiFetch(projects, { method })).rejects.toMatchObject({ name: 'AbortError' });
  expect(network.mock.calls.filter(([path]) => path === '/auth/me')).toHaveLength(1);
  expect(network.mock.calls.filter(([path]) => path === projects)).toHaveLength(method === 'GET' ? 2 : 1);
  expect(readPrivateView().revision).toBe(0);
});

it('rejects the conflicting response and resets lists only after the new owner is verified', async () => {
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(response('one')).mockResolvedValueOnce(response('two')).mockReturnValueOnce(check.promise);
  await studioApiFetch(projects);
  const read = studioApiFetch(projects);
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(3));
  expect(readPrivateView().revision).toBe(0);
  check.resolve(me('two'));
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPrivateView().revision).toBe(1);
  expect(network).toHaveBeenCalledTimes(3);
});

it('keeps an asset list for the account being verified without replaying its POST', async () => {
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(check.promise).mockResolvedValueOnce(response('two'));
  await studioApiFetch(summary);
  verifyPrivateSession();
  const list = studioApiFetch(apiUrl('phase1/call'), { method: 'POST' });
  await new Promise(resolve => setTimeout(resolve, 0));
  check.resolve(me('two'));
  expect((await list).headers.get('X-Studio-Owner')).toBe('two');
  expect(network).toHaveBeenCalledTimes(3);
});

it('rebinds workspace data without resetting an open project for the same user', async () => {
  network.mockResolvedValueOnce(me('one')).mockResolvedValueOnce(response('second-workspace', {
    authenticated: true, user: { id: 'one' }, activeWorkspaceId: 'second',
  }));
  await studioApiFetch(summary);
  await studioApiFetch(summary);
  expect(verified).toHaveBeenLastCalledWith(expect.objectContaining({ activeWorkspaceId: 'second' }), true);
  expect(readPrivateView().revision).toBe(0);
});

it.each(['turn', 'queue'])('discards an accepted %s response without treating it as a failed send', async action => {
  const late = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(late.promise).mockResolvedValueOnce(me('two'));
  await studioApiFetch(summary);
  const write = studioApiFetch(apiUrl('super-agent/chats/existing/' + action), { method: 'POST' });
  await studioApiFetch(summary);
  late.resolve(response('one', { conversation: { id: 'private' } }));
  await expect(write).rejects.toBeInstanceOf(AcceptedChatOutsideScope);
  expect(network).toHaveBeenCalledTimes(3);
});

it('rechecks the account when a cached page is restored without a focus event', async () => {
  network.mockResolvedValueOnce(me('one')).mockResolvedValueOnce(me('two'));
  await studioApiFetch(summary);
  const show = (persisted: boolean) => document.body.dispatchEvent(new PageTransitionEvent('pageshow', { persisted, bubbles: true }));
  show(false);
  expect(network).toHaveBeenCalledOnce();
  document.body.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true, bubbles: true }));
  show(true);
  expect(network).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(readPrivateView()).toMatchObject({ owner: 'two', revision: 1 }));
});

it('reuses the visibility check on a cached restore but interrupts it on an account notice', async () => {
  network.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(me('two'));
  document.body.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  const signal = network.mock.calls[0][1]?.signal;
  document.body.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true, bubbles: true }));
  expect(network).toHaveBeenCalledOnce();
  expect(signal?.aborted).toBe(false);
  verifyPrivateSession(true);
  expect(signal?.aborted).toBe(true);
  await vi.waitFor(() => expect(readPrivateView().owner).toBe('two'));
});

it('blocks writes before dispatch while the account is covered and never replays them', async () => {
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(check.promise).mockResolvedValue(response());
  await studioApiFetch(summary);
  verifyPrivateSession(true);
  const write = apiUrl('project/write');
  await expect(studioApiFetch(write, { method: 'POST', body: 'draft' })).rejects.toMatchObject({ name: 'AbortError' });
  check.resolve(me('one'));
  await vi.waitFor(() => expect(readPrivateView().masked).toBe(false));
  expect(network).toHaveBeenCalledTimes(2);
  expect(readPrivateView().revision).toBe(0);
});

it('bounds conflicting reads to one shared check and its backoff until identity recovers', async () => {
  vi.useFakeTimers();
  let offline = true;
  network.mockResolvedValueOnce(me('one')).mockImplementation(async input =>
    input === '/auth/me' ? offline ? response(undefined, {}, 503) : me('two') : response('two'));
  await studioApiFetch(summary);
  const settled = vi.fn();
  const reads = [projects, apiUrl('project/status')].map(url => studioApiFetch(url).then(settled, settled));
  await vi.advanceTimersByTimeAsync(2500);
  expect(settled).not.toHaveBeenCalled();
  expect(network.mock.calls.filter(([url]) => url === '/auth/me')).toHaveLength(2);
  expect(network).toHaveBeenCalledTimes(5);
  offline = false;
  await vi.advanceTimersByTimeAsync(700);
  await Promise.all(reads);
  expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false, revision: 1 });
  expect(network).toHaveBeenCalledTimes(6);
});

it('shares an unfinished restore check with a late focus and reconnect', async () => {
  vi.useFakeTimers();
  const check = Promise.withResolvers<Response>();
  network.mockReturnValueOnce(check.promise).mockResolvedValue(response(undefined, {}, 503));
  document.body.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true, bubbles: true }));
  await vi.advanceTimersByTimeAsync(315);
  document.body.dispatchEvent(new Event('focus', { bubbles: true }));
  document.body.dispatchEvent(new Event('online', { bubbles: true }));
  expect(network).toHaveBeenCalledOnce();
  expect(network.mock.calls[0][1]?.signal?.aborted).toBe(false);
  check.resolve(me('two'));
  await vi.advanceTimersByTimeAsync(135);
  expect(readPrivateView().owner).toBe('two');
});

it('keeps asset reads pending during a covered switch without allowing writes on the same endpoint', async () => {
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(check.promise).mockImplementation(async (_, init) =>
    response(String(init?.body).includes('list') ? 'two' : undefined));
  await studioApiFetch(summary);
  verifyPrivateSession(true);
  const call = (action: string) => studioApiFetch(apiUrl('phase1/call'), {
    method: 'POST', body: JSON.stringify({ name: 'openmotion_assets_use', arguments: { action } }),
  });
  await expect(call('generate')).rejects.toMatchObject({ name: 'AbortError' });
  expect(network).toHaveBeenCalledTimes(2);
  const delivered = vi.fn();
  const list = call('list').then(delivered, delivered);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(delivered).not.toHaveBeenCalled();
  check.resolve(me('two'));
  await list;
  expect(delivered).toHaveBeenCalledWith(expect.any(Response));
  expect(network).toHaveBeenCalledTimes(3);
});

it('includes the time spent on an unanswered probe in the five-second retry interval', async () => {
  vi.useFakeTimers();
  network.mockResolvedValueOnce(me('one'))
    .mockResolvedValueOnce(response(undefined, {}, 503))
    .mockResolvedValueOnce(response(undefined, {}, 503))
    .mockImplementationOnce((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')));
    }))
    .mockResolvedValueOnce(me('two'));
  await studioApiFetch(summary);
  verifyPrivateSession(true);
  await vi.advanceTimersByTimeAsync(8199);
  expect(network).toHaveBeenCalledTimes(4);
  expect(readPrivateView().masked).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(network).toHaveBeenCalledTimes(5);
  expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false });
});

it('checks owners and blocks covered writes on a direct cloud host', async () => {
  dispose();
  document.head.innerHTML = '<meta name="openmotion-runtime" content="cloud-diskless">';
  resetPublicBaseCache();
  dispose = installPrivateSession(verified);
  const check = Promise.withResolvers<Response>();
  const late = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(late.promise).mockReturnValueOnce(check.promise);
  await studioApiFetch(summary);
  expect(readPrivateView().owner).toBe('one');
  const old = studioApiFetch(projects, { method: 'POST' });
  verifyPrivateSession(true);
  await expect(studioApiFetch(projects, { method: 'POST' })).rejects.toMatchObject({ name: 'AbortError' });
  expect(network).toHaveBeenCalledTimes(3);
  check.resolve(me('two'));
  late.resolve(response('one'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false });
});

it.each(['local', 'desktop'])('leaves unlabelled %s requests and focus handling unchanged', async runtime => {
  dispose();
  document.head.innerHTML = '';
  if (runtime === 'desktop') vi.stubGlobal('__OPENMOTION_DESKTOP__', { getChromeState: vi.fn() });
  expect(isDesktopApp()).toBe(runtime === 'desktop');
  resetPublicBaseCache();
  dispose = installPrivateSession(verified);
  expect(window.fetch).toBe(network);
  const data = response();
  network.mockResolvedValue(data);
  document.body.dispatchEvent(new Event('focus', { bubbles: true }));
  verifyPrivateSession(true);
  await expect(studioApiFetch(summary)).resolves.toBe(data);
  await expect(studioApiFetch(projects, { method: 'POST' })).resolves.toBe(data);
  expect(network).toHaveBeenCalledTimes(2);
  expect(verified).not.toHaveBeenCalled();
  expect(readPrivateView().masked).toBe(false);
});

it.each(['focus', 'pageshow'])('lets the server refuse a save on %s when another account returned', async event => {
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(check.promise)
    .mockResolvedValueOnce(Response.json({ errorCode: 'studio_owner_changed' }, { status: 409 })).mockResolvedValue(me('two'));
  await studioApiFetch(summary);
  document.body.dispatchEvent(event === 'focus' ? new Event(event, { bubbles: true })
    : new PageTransitionEvent(event, { persisted: true, bubbles: true }));
  expect(network.mock.calls[1][0]).toBe('/auth/me');
  expect(readPrivateView().masked).toBe(false);
  const write = apiUrl('design/projects/p/write');
  const save = studioApiFetch(write, { method: 'POST', body: 'draft' }).catch(error => error);
  expect(network.mock.calls[2][0]).toBe(write);
  expect(new Headers(network.mock.calls[2][1]?.headers).get('X-Studio-Owner')).toBe('one');
  expect(await save).toMatchObject({ name: 'AbortError' });
  check.resolve(me('two'));
  await vi.waitFor(() => expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false }));
  expect(network.mock.calls.filter(([path]) => path === write)).toHaveLength(1);
});

it('covers a conflicting project read during a failed return probe and retries identity', async () => {
  vi.useFakeTimers();
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(check.promise)
    .mockImplementation(async path => path === '/auth/me' ? me('two') : response('two'));
  await studioApiFetch(summary);
  document.body.dispatchEvent(new Event('focus', { bubbles: true }));
  const settled = vi.fn();
  const read = studioApiFetch(projects).then(settled, settled);
  await vi.advanceTimersByTimeAsync(1);
  check.resolve(response(undefined, {}, 503));
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView()).toMatchObject({ masked: true, owner: 'one' });
  expect(settled).not.toHaveBeenCalled();
  expect(network).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(800);
  await read;
  expect(readPrivateView()).toMatchObject({ masked: false, owner: 'two', revision: 1 });
  expect(network).toHaveBeenCalledTimes(4);
});

it.each(['matching', '503', 'timeout'])('sends a save once without waiting for the return check (%s)', async result => {
  vi.useFakeTimers();
  const check = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockImplementationOnce((_, init) => {
    init?.signal?.addEventListener('abort', () => check.reject(new DOMException('Timed out', 'AbortError')));
    return check.promise;
  }).mockResolvedValue(response('one'));
  await studioApiFetch(summary);
  document.body.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  const save = studioApiFetch(projects, { method: 'POST', body: 'draft' });
  await expect(save).resolves.toBeInstanceOf(Response);
  expect(network).toHaveBeenCalledTimes(3);
  if (result === 'timeout') await vi.advanceTimersByTimeAsync(4000);
  else check.resolve(result === 'matching' ? me('one') : response(undefined, {}, 503));
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView()).toMatchObject({ masked: false, owner: 'one' });
  expect(network.mock.calls.filter(([path]) => path === projects)).toHaveLength(1);
});

it('covers a conflicting read started before focus when the return check is still pending', async () => {
  vi.useFakeTimers();
  const check = Promise.withResolvers<Response>();
  const list = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(list.promise).mockReturnValueOnce(check.promise)
    .mockImplementation(async path => path === '/auth/me' ? me('two') : response('two'));
  await studioApiFetch(summary);
  const read = studioApiFetch(projects).catch(error => error);
  document.body.dispatchEvent(new Event('focus', { bubbles: true }));
  list.resolve(response('two'));
  await vi.advanceTimersByTimeAsync(1);
  check.resolve(response(undefined, {}, 503));
  await vi.advanceTimersByTimeAsync(1);
  expect(readPrivateView().masked).toBe(true);
  await vi.advanceTimersByTimeAsync(800);
  await read;
  expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false });
});

it('dispatches the bound owner immediately and retires a stale probe on a write conflict', async () => {
  const old = Promise.withResolvers<Response>();
  const fresh = Promise.withResolvers<Response>();
  const write = '/studio/site-api/cloud-api/super-agent/chats';
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(response(undefined, { errorCode: 'studio_owner_changed' }, 409))
    .mockReturnValueOnce(fresh.promise);
  await studioApiFetch(summary);
  verifyPrivateSession();
  const request = new Request(location.origin + write, { method: 'POST', headers: { 'X-Test': 'preserved' }, body: 'draft' });
  const save = studioApiFetch(request).catch(error => error);
  expect(network).toHaveBeenCalledTimes(3);
  const headers = new Headers(network.mock.calls[2][1]?.headers);
  expect(headers.get('X-Studio-Owner')).toBe('one');
  expect(headers.get('X-Test')).toBe('preserved');
  expect(await save).toMatchObject({ name: 'AbortError' });
  old.resolve(me('one'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(readPrivateView().masked).toBe(true);
  fresh.resolve(me('two'));
  await vi.waitFor(() => expect(readPrivateView()).toMatchObject({ owner: 'two', masked: false }));
  expect(network.mock.calls.map(([url]) => url)).toEqual([summary, '/auth/me', request, '/auth/me']);
});

it('keeps the view covered when a successful return probe predates a conflicting read', async () => {
  const old = Promise.withResolvers<Response>();
  const fresh = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(response('two')).mockReturnValueOnce(fresh.promise);
  await studioApiFetch(summary);
  verifyPrivateSession();
  const read = studioApiFetch(projects).catch(error => error);
  await vi.waitFor(() => expect(readPrivateView().masked).toBe(true));
  old.resolve(me('one'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(readPrivateView().masked).toBe(true);
  fresh.resolve(me('two'));
  await read;
  expect(readPrivateView().owner).toBe('two');
});

it('retires a signed-out write even when an older return probe succeeds', async () => {
  const old = Promise.withResolvers<Response>();
  const signedOut = () => response(undefined, { errorCode: 'auth_required' }, 401);
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(signedOut()).mockResolvedValueOnce(signedOut());
  await studioApiFetch(summary);
  verifyPrivateSession();
  const write = studioApiFetch(projects, { method: 'DELETE' });
  await expect(write).rejects.toMatchObject({ name: 'AbortError' });
  old.resolve(me('one'));
  await vi.waitFor(() => expect(readPrivateView()).toMatchObject({ guest: true, owner: null }));
  expect(network).toHaveBeenCalledTimes(4);
});

it('leaves guest writes, reads, external PUTs and ordinary business conflicts alone', async () => {
  const conflict = response(undefined, { errorCode: 'revision_conflict' }, 409);
  network.mockResolvedValueOnce(response()).mockResolvedValueOnce(me('one')).mockResolvedValueOnce(response('one'))
    .mockResolvedValueOnce(response()).mockResolvedValueOnce(conflict);
  await studioApiFetch(projects, { method: 'POST' });
  await studioApiFetch(summary);
  await studioApiFetch(projects);
  await studioApiFetch('https://storage.example.test/upload', { method: 'PUT' });
  await expect(studioApiFetch(projects, { method: 'PATCH' })).resolves.toBe(conflict);
  expect(network.mock.calls.map(([, init]) => new Headers(init?.headers).get('X-Studio-Owner')))
    .toEqual([null, null, null, null, 'one']);
  expect(readPrivateView().masked).toBe(false);
});

it('sends one owner-bound save without waiting for an unavailable identity service', async () => {
  const pending = Promise.withResolvers<Response>();
  network.mockResolvedValueOnce(me('one')).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response('one'));
  await studioApiFetch(summary);
  verifyPrivateSession();
  const save = studioApiFetch(projects, { method: 'PUT', body: 'draft' });
  expect(network).toHaveBeenCalledTimes(3);
  expect(new Headers(network.mock.calls[2][1]?.headers).get('X-Studio-Owner')).toBe('one');
  await expect(save).resolves.toBeInstanceOf(Response);
  pending.resolve(response(undefined, {}, 503));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(readPrivateView()).toMatchObject({ owner: 'one', masked: false });
  expect(network).toHaveBeenCalledTimes(3);
});
