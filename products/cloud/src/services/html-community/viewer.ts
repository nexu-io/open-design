import type { AuthContext } from '../../contracts/auth.ts';
import { loadAccountPlan, type AccountPlanSource } from '../account-plan.ts';
import type { HtmlCloudViewer } from './ports.ts';

export async function resolveHtmlCloudViewer(
  auth: AuthContext | undefined,
  source: AccountPlanSource,
  signal?: AbortSignal,
): Promise<HtmlCloudViewer> {
  if (!auth) return { userId: null, displayName: 'Guest', handle: 'guest', signedIn: false };
  const { user, planTier } = await loadAccountPlan(auth, source, { signal });
  const userId = auth.appUserId ?? user?.appUserId ?? auth.userId;
  const displayName = user?.displayName ?? auth.displayName ?? auth.email?.split('@')[0] ?? 'Creator';
  const email = user?.email ?? auth.email ?? null;
  const handle = (email ?? displayName).split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32) || 'creator';
  return { userId, displayName, handle, email, plan: planTier, avatarUrl: user?.avatarUrl ?? null, signedIn: true };
}
