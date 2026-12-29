import { createAmrSessionSyncRoutes, grantAmrSessionSyncQuota, type AmrSessionSyncRouteDeps } from './amr-session-sync.ts';
import { isSafeOpenDesignHandoffUrl } from './desktop-handoff.ts';
import { mountOneTapLifecycleRoutes, oneTapExplicitChallengeKey } from './one-tap-rate-limit.ts';
import type { AuthRoutesDeps } from './routes.ts';

type SessionRoutes = Pick<Parameters<typeof mountOneTapLifecycleRoutes>[0],
  'app' | 'expectedOrigin' | 'secureCookie' | 'sanitizeChallengeId' | 'revokeOneTapBinding' | 'isOneTapBindingRevoked'
> & Pick<AmrSessionSyncRouteDeps, 'amrIdentity' | 'readSessionProof' | 'deleteSessionProof' | 'hasUserLoggedOutSince'> & {
  deps: AuthRoutesDeps;
};

export function mountOneTapSessionRoutes(options: SessionRoutes): void {
  const { app, deps, amrIdentity, readSessionProof, deleteSessionProof, hasUserLoggedOutSince, ...lifecycle } = options;
  app.route('/', createAmrSessionSyncRoutes({
    config: deps.config,
    store: deps.store,
    cache: deps.cache,
    amrIdentity,
    readSessionProof,
    deleteSessionProof,
    isSafeHandoffUrl: (url) => isSafeOpenDesignHandoffUrl(url, deps.config),
    isOneTapBindingRevoked: lifecycle.isOneTapBindingRevoked,
    hasUserLoggedOutSince,
    explicitChallengeKey: oneTapExplicitChallengeKey,
  }));
  mountOneTapLifecycleRoutes({
    ...lifecycle,
    app,
    cache: deps.cache,
    authRateLimiter: deps.authRateLimiter,
    trustProxyHops: deps.config.TRUST_PROXY_HOPS,
    onConfirmed: (tokenHash) => grantAmrSessionSyncQuota(deps.config, deps.cache, tokenHash),
  });
}
