import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, onTestFinished, vi } from 'vitest';
import { resetAccountSummaryCacheForTest, useAccountSummary } from './AccountSettings';
import { workspaceRetryKey } from '../../../shared/chat-submission';
import { safeSessionStorage } from '../utils/safeStorage';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';

export const hydrationCases = (['summary', 'response'] as const).flatMap(stage =>
  (['same', 'user', 'workspace'] as const).map(change => ({ stage, change })),
);

// Hold the click's summary and the server response separately. A second summary
// goes through the page's real account hook, including its cache invalidation.
export function chatHydration({ stage, change }: typeof hydrationCases[number]) {
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  setClientCacheOverrideForTest(true);
  const first = { user: 'first', workspace: 'shared' };
  const current = {
    user: change === 'user' ? 'second' : first.user,
    workspace: change === 'workspace' ? 'next' : first.workspace,
  };
  const summary = ({ user, workspace }: typeof first) =>
    Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: workspace } });
  let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
  function Account() {
    refresh = useAccountSummary({ eager: false }).refresh;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Account />));
  onTestFinished(() => {
    act(() => root.unmount());
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setClientCacheOverrideForTest(null);
    safeSessionStorage()?.removeItem(workspaceRetryKey);
  });
  const pending = Promise.withResolvers<Response>();
  const response = Promise.withResolvers<void>();
  const headers: Headers[] = [];
  const rejected = stage === 'summary' && change !== 'same';
  const read = vi.fn().mockImplementationOnce(() => pending.promise).mockImplementation(() => summary(current));
  return {
    read,
    rejected,
    async post(init: RequestInit, success: () => Response) {
      headers.push(new Headers(init.headers));
      await response.promise;
      if (!rejected) return success();
      return Response.json({
        code: change === 'user' ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH',
        current: { ...current, label: 'Second' },
      }, { status: 409 });
    },
    async finish({ switchBack = false } = {}) {
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      expect(getPrivateSwrIdentity()).toBeNull();
      const resolve = () => act(async () => pending.resolve(summary(first)));
      if (stage === 'response') {
        await resolve();
        await vi.waitFor(() => expect(headers).toHaveLength(1));
      }
      await act(async () => { await refresh(); });
      expect(getPrivateSwrIdentity()).toBe(`${current.user}:${current.workspace}`);
      if (switchBack) {
        read.mockImplementationOnce(() => summary(first));
        await act(async () => { await refresh(); });
        expect(getPrivateSwrIdentity()).toBe(`${first.user}:${first.workspace}`);
      }
      if (stage === 'summary') {
        expect(headers).toHaveLength(0);
        await resolve();
      }
      await vi.waitFor(() => expect(headers).toHaveLength(1));
      expect(headers[0].get('x-studio-draft-user-id')).toBe(first.user);
      expect(headers[0].get('x-studio-draft-workspace-id')).toBe(first.workspace);
      await act(async () => response.resolve());
      expect(headers).toHaveLength(1);
    },
  };
}
