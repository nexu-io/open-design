// @vitest-environment happy-dom
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { claimLandingHomeHandoff, readLandingHomeHandoff } from './landingHomeHandoff';

const workspace = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const otherWorkspace = 'aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function seed(ownerKind: string, ownerWorkspaceId?: unknown) {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await new Promise<void>(resolve => {
    const open = indexedDB.open('opendesign.home-studio-handoff.v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
    open.onsuccess = () => {
      const tx = open.result.transaction('drafts', 'readwrite');
      tx.objectStore('drafts').put({ id: 'draft', ownerKind, ownerAccountId: ownerKind === 'guest' ? null : 'first',
        ownerWorkspaceId, createdAt: Date.now(), prompt: 'original',
        rollout: { flowId: 'landing-prompt-to-studio', variant: 'new', reason: 'bucket', revision: '1',
          operationRef: '11111111-2222-4333-8444-555555555555', autoSend: true } });
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  });
}

it.each(['guest', 'authenticated', 'unknown'])('binds the %s owner and workspace in the claim transaction', async ownerKind => {
  await seed(ownerKind, workspace);
  const owner = { appUserId: 'first', workspaceId: workspace };
  expect(await claimLandingHomeHandoff('draft', 'tab', owner, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', null)).toEqual({ status: 'unavailable' });
  expect(await claimLandingHomeHandoff('draft', 'tab', { ...owner, appUserId: 'other' })).toEqual({ status: 'mismatch' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ canAutoSend: ownerKind === 'authenticated' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ canAutoSend: false });
  expect(await claimLandingHomeHandoff('draft', 'another', owner)).toEqual({ status: 'claimed-by-other' });
  for (const changed of [{ ...owner, appUserId: 'other' }, { ...owner, workspaceId: otherWorkspace }]) {
    expect(await claimLandingHomeHandoff('draft', 'tab', changed)).toEqual({ status: 'mismatch' });
  }
});

it('retains the draft when the claim transaction aborts', async () => {
  await seed('guest');
  const owner = { appUserId: 'first', workspaceId: workspace };
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value) {
    const request = put.call(this, value);
    this.transaction.abort();
    return request;
  });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'unavailable', writeFailed: true });
  expect(await readLandingHomeHandoff('draft')).toMatchObject({ prompt: 'original' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ status: 'claimed' });
});

it('remembers the first guest login across a reload before the workspace is known', async () => {
  await seed('guest');
  const partial = { appUserId: 'first', workspaceId: '' };
  expect(await claimLandingHomeHandoff('draft', 'tab', partial, true)).toEqual({ status: 'bound' });
  const complete = { ...partial, workspaceId: 'workspace' };
  expect(await claimLandingHomeHandoff('draft', 'tab', { ...complete, appUserId: 'other' })).toEqual({ status: 'mismatch' });
  expect(await claimLandingHomeHandoff('draft', 'tab', complete, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', complete)).toMatchObject({ status: 'claimed', canAutoSend: false });
  expect(await claimLandingHomeHandoff('draft', 'tab', { ...complete, workspaceId: 'changed' })).toEqual({ status: 'mismatch' });
});

it('leaves an inconclusive guest bind retryable and blocks a definite incomplete signed-in identity', async () => {
  await seed('guest');
  const owner = { appUserId: 'later', workspaceId: 'workspace' };
  expect(await claimLandingHomeHandoff('draft', 'tab', null, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ status: 'claimed', canAutoSend: false });

  await seed('guest');
  expect(await claimLandingHomeHandoff('draft', 'tab', null, true, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'unverified-guest' });
  expect(await readLandingHomeHandoff('draft')).toMatchObject({ prompt: 'original' });
});

it('binds the owner without taking an exclusive lock when a tab key cannot persist', async () => {
  await seed('authenticated');
  const owner = { appUserId: 'first', workspaceId: workspace };
  expect(await claimLandingHomeHandoff('draft', null, owner)).toMatchObject({ status: 'claimed', canAutoSend: false });
  expect(await claimLandingHomeHandoff('draft', 'new', { ...owner, workspaceId: otherWorkspace })).toEqual({ status: 'mismatch' });
  expect(await claimLandingHomeHandoff('draft', 'new', owner)).toMatchObject({ status: 'claimed', canAutoSend: false });
});

it('cannot grant automatic submission without a verified hosted identity', async () => {
  await seed('authenticated');
  expect(await claimLandingHomeHandoff('draft', 'tab', null)).toMatchObject({ status: 'claimed', canAutoSend: false });
});

it.each([undefined, '', '   ', 123, {}, null, 'not-a-uuid', ' ' + workspace, workspace + ' ', ' ' + workspace + ' '])('allows only prefill for a missing or invalid workspace %j', async ownerWorkspaceId => {
  await seed('authenticated', ownerWorkspaceId);
  const owner = { appUserId: 'first', workspaceId: workspace };
  expect(await readLandingHomeHandoff('draft')).toMatchObject({ ownerWorkspaceId: undefined, rolloutAutoSend: true });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner))
    .toMatchObject({ status: 'claimed', record: { prompt: 'original' }, canAutoSend: false });
});

it.each([workspace, otherWorkspace])('checks the source workspace before first binding for %s', async ownerWorkspaceId => {
  await seed('authenticated', ownerWorkspaceId);
  const owner = { appUserId: 'first', workspaceId: workspace };
  if (ownerWorkspaceId !== owner.workspaceId) {
    expect(await claimLandingHomeHandoff('draft', 'tab', owner, true)).toEqual({ status: 'mismatch' });
    expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'mismatch' });
    expect(await readLandingHomeHandoff('draft')).toMatchObject({ prompt: 'original' });
  }
  expect(await claimLandingHomeHandoff('draft', 'tab', { ...owner, workspaceId: ownerWorkspaceId }))
    .toMatchObject({ status: 'claimed', canAutoSend: true });
});
