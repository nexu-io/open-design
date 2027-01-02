import type { AuthFailure } from '@opendesignai/contracts';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import type { GameAccount } from './session.ts';

export { createGameAccount } from './session.ts';

export function gameAccount(): GameAccount {
  const { account } = getGameHost();
  if (!('read' in account)) throw new Error('Game account is not connected');
  return account as GameAccount;
}

export function currentReturnToPath() {
  const { route, basePath } = getGameHost();
  const { pathname, search, hash } = route.current();
  if (basePath !== '/' && pathname !== basePath && !pathname.startsWith(basePath + '/')) return basePath;
  return pathname + search + hash;
}

export function matchesAuthReturnPath(returnTo: string) {
  const { origin } = getGameHost().route.current();
  if (!URL.canParse(returnTo, origin)) return false;
  const expected = new URL(returnTo, origin);
  const actual = new URL(currentReturnToPath(), origin);
  for (const url of [expected, actual]) url.searchParams.delete('auth_cancelled');
  return expected.href === actual.href;
}

export async function reportAuthFailure({ status, code }: Pick<AuthFailure, 'status' | 'code'>) {
  const host = getGameHost();
  const account = gameAccount();
  const mismatch = status === 403 && (code === 'account_mismatch' || code === 'workspace_mismatch');
  if (mismatch && account.owner()) await account.invalidate();
  if (!isCurrentGameHost(host)) return false;
  const epoch = account.epoch();
  const result = await host.session.reportAuthFailure({ status, code, returnTo: currentReturnToPath() });
  if (!isCurrentGameHost(host) || epoch !== account.epoch()) return false;
  if (result.ok && result.data.sessionExpired && account.owner()) await account.invalidate();
  return result.ok && result.data.handled;
}

export function subscribeAccountChanged(listener: () => void) {
  return gameAccount().subscribeNotifications(listener);
}

export function notifyAccountChanged() {
  gameAccount().notify();
}

export function notifyProvidersChanged() {
  const account = gameAccount();
  if (account.owner()) void account.billing.refresh();
}

export function startAccountLogin({ hookId, entryId }: { hookId?: string; entryId?: string }) {
  return gameAccount().login({ hookId, entryId, returnTo: currentReturnToPath() });
}

export async function startDirectAccountSignIn(hookId: string, onFallback?: () => void) {
  const host = getGameHost();
  try {
    await startAccountLogin({ hookId });
  } catch {
    if (isCurrentGameHost(host)) onFallback?.();
  }
}

export async function accountGatewayRequest(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const account = gameAccount();
  method = method.toUpperCase();
  const [name, query] = path.split('?');
  if (name === 'account/summary' && method === 'GET') {
    // Verify a rejected draft without publishing a new binding or renewing a stale session.
    const host = getGameHost();
    const result = await host.session.getAccount({ refresh: true });
    if (!isCurrentGameHost(host) || !result.ok || result.data.state !== 'signed-in') return { authenticated: false };
    const { user, workspace } = result.data;
    return { authenticated: true, user: { id: user?.id }, activeWorkspace: { id: workspace?.id } };
  }
  if (name === 'settings/account' && method === 'GET') {
    return account.refresh(new URLSearchParams(query).get('refresh') === 'true');
  }
  if (name === 'settings/account/login' && method === 'POST') {
    const fields = typeof body === 'object' && body !== null ? body : {};
    return startAccountLogin({
      hookId: 'hookId' in fields && typeof fields.hookId === 'string' ? fields.hookId : undefined,
      entryId: 'entryId' in fields && typeof fields.entryId === 'string' ? fields.entryId : undefined,
    });
  }
  if (name === 'settings/account/cancel' && method === 'POST') {
    await account.cancel();
    return account.read();
  }
  throw new Error('Unsupported Game account operation');
}
