// @vitest-environment happy-dom
import { readProducts, saveProduct } from '../scenario/productLibrary';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllSwrCache,
  dispatchPrivateAccountChanged,
  getPrivateStorageEpoch,
  isCurrentPrivateStorageEpoch,
  subscribePrivateStorageInvalidation,
  clearPrivateSwrCache,
  readSwrCache,
  getPrivateSwrIdentity,
  subscribePrivateSwrIdentity,
  setPrivateSwrIdentity,
  setSwrCacheEnabledForTests,
  writeSwrCache,
} from './swrCache';

describe('swrCache', () => {
  beforeEach(() => {
    setSwrCacheEnabledForTests(true);
    clearAllSwrCache();
    localStorage.clear();
  });

  afterEach(() => {
    clearAllSwrCache();
    localStorage.clear();
    setSwrCacheEnabledForTests(null);
    vi.useRealTimers();
  });

  it('persists public and private snapshots across reloads and isolates scopes by account/workspace', () => {
    // Private reads/writes require a verified identity.
    writeSwrCache('private', 'workspace-catalog', { activeId: 'anon', projects: [] });
    expect(readSwrCache('private', 'workspace-catalog')).toBeNull();

    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-1' });
    writeSwrCache('public', 'template-catalog:en:1', { items: [{ id: 't1' }], catalogVersion: 'v1' });
    writeSwrCache('private', 'workspace-catalog', { activeId: 'p1', projects: [{ id: 'p1', title: 'Demo' }] });

    expect(readSwrCache('public', 'template-catalog:en:1')).toEqual({
      items: [{ id: 't1' }],
      catalogVersion: 'v1',
    });
    expect(readSwrCache('private', 'workspace-catalog')).toEqual({
      activeId: 'p1',
      projects: [{ id: 'p1', title: 'Demo' }],
    });

    // Switching workspace immediately clears the previous workspace's private snapshot while keeping public cache.
    expect(setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-2' })).toBe(true);
    expect(readSwrCache('private', 'workspace-catalog')).toBeNull();
    expect(readSwrCache('public', 'template-catalog:en:1')).toEqual({
      items: [{ id: 't1' }],
      catalogVersion: 'v1',
    });

    writeSwrCache('private', 'workspace-catalog', { activeId: 'p2', projects: [{ id: 'p2', title: 'WS2' }] });
    // Switching account also purges previous private snapshots.
    expect(setPrivateSwrIdentity({ userId: 'user-b', workspaceId: 'ws-2' })).toBe(true);
    expect(readSwrCache('private', 'workspace-catalog')).toBeNull();

    // Clearing private cache (e.g. on sign-out / 401) preserves public catalog snapshots.
    writeSwrCache('private', 'workspace-catalog', { activeId: 'p3', projects: [] });
    clearPrivateSwrCache();
    expect(readSwrCache('private', 'workspace-catalog')).toBeNull();
    expect(readSwrCache('public', 'template-catalog:en:1')).toEqual({
      items: [{ id: 't1' }],
      catalogVersion: 'v1',
    });
  });

  const privateKeys = [
    'motion.super-agent.read-result.chat-a',
    'motion.super-agent.read-result.chat-b',
    'motion.conversation.draft.v1:session-a',
    'opendesign.artifact-browser.v1:session-a',
    'hf-studio-hidden-renders:project-a',
    'hf-studio-ui-preferences:project-a',
    'motion.mvp.dock.v1:project-a',
    'om:multipart:v1:project-a:asset',
    'om-studio-agent-task:run-a',
    'openmotion.studio.products.v1',
    'openmotion.template-guide.v1:template-a',
    'openmotion.template-guide.v1:template-a:create',
    'om.game-feed.reactions.v1',
    'opengame.upgradeIntent.v1',
    'opengame.build-wait.v1:user-a:workspace-a',
    'opengame.first-export-upsell.dismissed.v1:user-a',
    'om.game-feed.reactions.v2:user-a:workspace-a',
    'og.remix-flow.copies.v2:cloud:user-a:workspace-a',
    'og.remix-flow.ai-themes.v1:cloud:user-a:workspace-a',
    'opengame.share-guide.seen.v1',
    'opengame.build-wait.v1',
    'om-game-instructions',
    'motion.home.draft.v1',
  ];
  const retainedKeys = [
    'motion.studio.locale', 'hf-studio-ui-preferences', 'motion.mvp.dock.v1',
    'om.game-feed.audio.v1', 'om.superAgent.favoriteModels.v1',
    'om_od_silent_signin_opt_out', 'om_onetap_logout_sync', 'om:swr:v1:public:templates',
    'og.remix-flow.copies.v2:cloud:guest', 'og.remix-flow.ai-themes.v1:cloud:guest',
    'unrelated-key',
  ];

  it.each(['switch', 'sign-out', 'clear'] as const)('purges every private key on %s but retains device and public state', change => {
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    for (const key of [...privateKeys, ...retainedKeys]) localStorage.setItem(key, 'fixture');
    const beforeRefresh = getPrivateStorageEpoch();
    window.dispatchEvent(new Event('motion:account-changed')); // Same-account plan/balance refresh.
    expect(isCurrentPrivateStorageEpoch(beforeRefresh)).toBe(true);
    expect(privateKeys.every(key => localStorage.getItem(key) === 'fixture')).toBe(true);
    const epoch = getPrivateStorageEpoch();
    if (change === 'switch') setPrivateSwrIdentity({ userId: 'user-b', workspaceId: 'workspace-b' });
    else if (change === 'sign-out') {
      setPrivateSwrIdentity(null);
      dispatchPrivateAccountChanged(true);
    } else clearPrivateSwrCache();
    expect(privateKeys.filter(key => localStorage.getItem(key) !== null)).toEqual([]);
    expect(retainedKeys.filter(key => localStorage.getItem(key) !== 'fixture')).toEqual([]);
    expect(isCurrentPrivateStorageEpoch(epoch)).toBe(false);
  });

  it('does not restore the former account’s actual product library', () => {
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    saveProduct({ id: 'product-a', name: 'Private product', url: '', description: 'Example', images: [{ assetId: 'asset-a', versionId: 'version-a', name: 'Photo' }], createdAt: 1 });
    expect(readProducts()).toHaveLength(1);
    setPrivateSwrIdentity({ userId: 'user-b', workspaceId: 'workspace-b' });
    expect(readProducts()).toEqual([]);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    expect(readProducts()).toEqual([]);
  });

  it('preserves intentional home draft and upgrade handoff from a guest signing in', () => {
    setPrivateSwrIdentity(null);
    localStorage.setItem('motion.home.draft.v1', 'guest request');
    localStorage.setItem('opengame.upgradeIntent.v1', 'guest upgrade');
    clearPrivateSwrCache();
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    expect(localStorage.getItem('motion.home.draft.v1')).toBe('guest request');
    expect(localStorage.getItem('opengame.upgradeIntent.v1')).toBe('guest upgrade');
  });

  it('clears legacy read markers on confirmed sign-out even without a known scope', () => {
    setPrivateSwrIdentity(null);
    localStorage.setItem(privateKeys[0]!, 'fixture');
    dispatchPrivateAccountChanged(true);
    expect(localStorage.getItem(privateKeys[0]!)).toBeNull();
  });

  it('invalidates the receiving tab without deleting the new account’s shared storage', () => {
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'workspace-a' });
    const listener = vi.fn();
    const unsubscribe = subscribePrivateStorageInvalidation(listener);
    try {
      const epoch = getPrivateStorageEpoch();
      localStorage.setItem('om:swr:v1:private-scope', 'user-b:workspace-b');
      localStorage.setItem('motion.super-agent.read-result.new-chat', 'new-read-result');
      expect(isCurrentPrivateStorageEpoch(epoch)).toBe(false);
      window.dispatchEvent(new StorageEvent('storage', { key: 'om:swr:v1:private-scope', storageArea: localStorage }));
      expect(listener).toHaveBeenCalledTimes(1);
      expect(getPrivateSwrIdentity()).toBe('user-b:workspace-b');
      expect(localStorage.getItem('motion.super-agent.read-result.new-chat')).toBe('new-read-result');
    } finally {
      unsubscribe();
      clearPrivateSwrCache();
    }
  });

  it('expires stale snapshots once TTL elapses and recovers from corrupt storage entries', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T00:00:00Z'));

    writeSwrCache('public', 'short-lived', { ok: true }, 5_000);
    expect(readSwrCache('public', 'short-lived')).toEqual({ ok: true });

    vi.advanceTimersByTime(6_000);
    expect(readSwrCache('public', 'short-lived')).toBeNull();

    localStorage.setItem('om:swr:v1:public:corrupt', '{bad-json');
    expect(readSwrCache('public', 'corrupt')).toBeNull();
    expect(localStorage.getItem('om:swr:v1:public:corrupt')).toBeNull();
  });

  it('notifies identity subscribers only when the scope changes, including an explicit cache clear', () => {
    setPrivateSwrIdentity(null);
    const scopes: Array<string | null> = [];
    const unsubscribe = subscribePrivateSwrIdentity(() => scopes.push(getPrivateSwrIdentity()));
    try {
      setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' });
      setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' });
      clearPrivateSwrCache();
      clearPrivateSwrCache();
      expect(scopes).toEqual(['test-user:test-workspace', null]);
    } finally {
      unsubscribe();
    }
  });
});
