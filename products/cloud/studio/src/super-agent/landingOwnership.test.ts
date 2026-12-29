// @vitest-environment happy-dom
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { claimLandingHomeHandoff, readLandingHomeHandoff } from './landingHomeHandoff';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function seed(ownerKind?: string) {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await new Promise<void>(resolve => {
    const open = indexedDB.open('opendesign.home-studio-handoff.v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
    open.onsuccess = () => {
      const tx = open.result.transaction('drafts', 'readwrite');
      tx.objectStore('drafts').put({ id: 'draft', ownerKind, ownerAccountId: ownerKind === 'guest' ? null : 'first',
        createdAt: Date.now(), prompt: 'original' });
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  });
}

it.each([undefined, 'unexpected'])('refuses to claim a stored draft with ownerKind %s', async kind => {
  await seed(kind);
  const owner = { appUserId: 'first', workspaceId: 'workspace' };
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'mismatch' });
});

it.each(['guest', 'authenticated'])('binds the %s owner and workspace in the claim transaction', async ownerKind => {
  await seed(ownerKind);
  const owner = { appUserId: 'first', workspaceId: 'original' };
  expect(await claimLandingHomeHandoff('draft', 'tab', owner, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', null)).toEqual({ status: 'unavailable' });
  expect(await claimLandingHomeHandoff('draft', 'tab', { ...owner, appUserId: 'other' })).toEqual({ status: 'mismatch' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ canAutoSend: true });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ canAutoSend: false });
  expect(await claimLandingHomeHandoff('draft', 'another', owner)).toEqual({ status: 'claimed-by-other' });
  for (const changed of [{ ...owner, appUserId: 'other' }, { ...owner, workspaceId: 'other' }]) {
    expect(await claimLandingHomeHandoff('draft', 'tab', changed)).toEqual({ status: 'mismatch' });
  }
});

it('retains the draft when the claim transaction aborts', async () => {
  await seed('guest');
  const owner = { appUserId: 'first', workspaceId: 'original' };
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value) {
    const request = put.call(this, value);
    this.transaction.abort();
    return request;
  });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'unavailable' });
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
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toMatchObject({ status: 'claimed', canAutoSend: true });

  await seed('guest');
  expect(await claimLandingHomeHandoff('draft', 'tab', null, true, true)).toEqual({ status: 'bound' });
  expect(await claimLandingHomeHandoff('draft', 'tab', owner)).toEqual({ status: 'unavailable' });
  expect(await readLandingHomeHandoff('draft')).toMatchObject({ prompt: 'original' });
});
