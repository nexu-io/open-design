import type { AccountStatus } from '../../../../../../packages/opentv-shared/types.ts';

type Identity = Pick<AccountStatus, 'signedIn' | 'userId' | 'workspaceId' | 'accountScope' | 'email' | 'loginPending' | 'error'>;

export class ProductionAccountError extends Error {}

function sameIdentity(a: Identity, b: Identity) {
  return a.signedIn === b.signedIn && a.userId === b.userId && a.workspaceId === b.workspaceId &&
    a.email?.toLowerCase() === b.email?.toLowerCase();
}

function sameSnapshot(a: Identity, b: Identity) {
  return sameIdentity(a, b) && a.accountScope === b.accountScope;
}

// A tab can outlive the local server that issued its opaque account scope.
// Reconcile before the first POST only. A rejected or uncertain POST is never replayed.
export async function productionScope(
  displayed: Identity | null, current: () => Identity | null, verify: () => Promise<Identity | null>,
): Promise<string> {
  const changed = () => new ProductionAccountError('账号或工作区已切换，本次未提交。请核对当前账号和工作区后再试。');
  const unknown = () => new ProductionAccountError('暂时无法确认账号和工作区，本次未提交。请稍后再试。');
  const before = current();
  if (displayed && before && !sameSnapshot(displayed, before)) throw changed();
  const prior = displayed ?? before;
  const fresh = await verify().catch(() => null);
  const latest = current();
  if (!fresh || !latest || fresh.error || latest.error || fresh.loginPending || latest.loginPending ||
      (fresh.signedIn && !fresh.accountScope)) throw unknown();
  if (!sameSnapshot(fresh, latest)) throw changed();
  if (prior) {
    if (!sameIdentity(prior, fresh)) throw changed();
    // Never infer equality from display names or two missing identifiers.
    if (prior.accountScope !== fresh.accountScope &&
        !(fresh.signedIn && fresh.userId && fresh.workspaceId && prior.accountScope)) throw unknown();
  }
  return fresh.signedIn ? fresh.accountScope! : 'local';
}
