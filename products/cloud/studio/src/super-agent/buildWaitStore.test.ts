// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { buildWaitTitleFrom, finishedBuildPhase, readBuildWait, updateBuildWait, writeBuildWait } from './buildWaitStore';

const base = { chatId: 'chat-1', artifactId: 'game:g1', title: 'Fruit Catch', startedAt: 1000, phase: 'building' as const, updatedAt: 0 };

afterEach(() => {
  vi.restoreAllMocks();
  writeBuildWait(null);
  window.localStorage.clear();
});

describe('buildWaitStore', () => {
  it('purges a hosted build notice when the signed-in workspace changes', () => {
    setCachedCloudDisklessMode(true);
    try {
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'first' });
      writeBuildWait(base);
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'second' });
      expect(readBuildWait()).toBeNull();
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'first' });
      expect(readBuildWait()).toBeNull();
      expect(localStorage.getItem('opengame.build-wait.v1:player:first')).toBeNull();
      setPrivateSwrIdentity(null);
      expect(readBuildWait()).toBeNull();
    } finally {
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('does not revive an old build record before the remote sign-out storage event arrives', () => {
    setCachedCloudDisklessMode(true);
    try {
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'first' });
      localStorage.removeItem('om:swr:v1:private-scope');
      writeBuildWait(base);
      expect(localStorage.getItem('opengame.build-wait.v1:player:first')).toBeNull();
    } finally {
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('retires the in-memory fallback when leaving an account', () => {
    setCachedCloudDisklessMode(true);
    try {
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'first' });
      const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
      writeBuildWait(base);
      expect(readBuildWait()?.chatId).toBe(base.chatId);
      blocked.mockRestore();
      setPrivateSwrIdentity({ userId: 'other', workspaceId: 'second' });
      setPrivateSwrIdentity({ userId: 'player', workspaceId: 'first' });
      expect(readBuildWait()).toBeNull();
    } finally {
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('persists the build across reads so a reload still knows about it', () => {
    writeBuildWait(base);
    expect(JSON.parse(window.localStorage.getItem('opengame.build-wait.v1')!).chatId).toBe('chat-1');
    expect(readBuildWait()).toMatchObject({ chatId: 'chat-1', phase: 'building', title: 'Fruit Catch' });
  });

  it('moves the build to ready and clears it', () => {
    writeBuildWait(base);
    updateBuildWait({ phase: 'ready', focusRequested: true });
    expect(readBuildWait()).toMatchObject({ phase: 'ready', focusRequested: true });
    writeBuildWait(null);
    expect(readBuildWait()).toBeNull();
  });

  it('ignores malformed or stale records', () => {
    window.localStorage.setItem('opengame.build-wait.v1', '{"chatId":1}');
    expect(readBuildWait()).toBeNull();
    window.localStorage.setItem('opengame.build-wait.v1', JSON.stringify({ ...base, updatedAt: Date.now() - 2 * 24 * 3600 * 1000 }));
    expect(readBuildWait()).toBeNull();
  });

  it('keeps the build in memory when storage refuses writes', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    writeBuildWait(base);
    expect(readBuildWait()).toMatchObject({ chatId: 'chat-1', phase: 'building' });
    updateBuildWait({ phase: 'ready' });
    expect(readBuildWait()).toMatchObject({ phase: 'ready' });
  });
});

describe('finishedBuildPhase', () => {
  it('trusts a playable game over a failed run', () => {
    expect(finishedBuildPhase('failed', { buildPhase: 'ready' })).toBe('ready');
    expect(finishedBuildPhase('cancelled', { playableRevision: 'r3' })).toBe('ready');
    expect(finishedBuildPhase('failed', { buildPhase: 'building' })).toBe('stopped');
    expect(finishedBuildPhase('idle', { buildPhase: 'building' })).toBe('stopped');
    expect(finishedBuildPhase('idle', { buildPhase: 'playable_preview' })).toBe('ready');
    expect(finishedBuildPhase('idle', undefined)).toBe('ready');
  });
});

describe('buildWaitTitleFrom', () => {
  it('uses the artifact title the game preview shows, trimmed', () => {
    expect(buildWaitTitleFrom({ title: '  Orchard Catch ' })).toBe('Orchard Catch');
    expect(buildWaitTitleFrom({ title: '   ' })).toBeNull();
    expect(buildWaitTitleFrom({})).toBeNull();
    expect(buildWaitTitleFrom(undefined)).toBeNull();
  });
});
