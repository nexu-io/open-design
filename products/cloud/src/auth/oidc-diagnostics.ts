import { createHmac, randomUUID } from 'node:crypto';
import { isUuid } from '../../shared/project-validation.ts';
import type { AppConfig } from '../infra/config.ts';
import { createLogger } from '../infra/logger.ts';
import { clearCookie, isHttpsOrigin, resolveTrackingAttestationSecret, serializeCookie } from './session.ts';
import { timingSafeStringEqual } from './store.ts';

type Mode = 'interactive' | 'silent';
type FailureReason =
  | 'start_failed'
  | 'transaction_missing_or_expired'
  | 'transaction_store_failed'
  | 'state_failed'
  | 'binding_failed'
  | 'authorization_failed'
  | 'discovery_failed'
  | 'exchange_failed'
  | 'id_token_failed'
  | 'identity_failed'
  | 'session_write_failed'
  | 'return_probe_failed';

// AMR alone emits signin_finished. Keep operational failures out of the login denominator
// and out of request loggers that enrich records with request or session identifiers.
const log = createLogger();
function report(mode: Mode, attemptId: string, reason: FailureReason) {
  log.warn('oidc_client_failure', { mode, attempt_id: attemptId, reason });
}

export const OIDC_PROBE_COOKIE = 'om_oidc_probe';
const PROBE_TTL_SEC = 60;

function signature(config: AppConfig, value: string) {
  return createHmac('sha256', resolveTrackingAttestationSecret(config))
    .update('oidc-return-probe:' + value).digest('base64url');
}

export class OidcAttempt {
  id: string = randomUUID();
  readonly mode: Mode;
  reason: FailureReason = 'state_failed';

  constructor(silent: boolean) {
    this.mode = silent ? 'silent' : 'interactive';
  }

  failed(reason = this.reason) {
    report(this.mode, this.id, reason);
  }

  // This short-lived marker carries no authority. It distinguishes a failed return
  // from an ordinary signed-out visitor, even when the session cookie is missing.
  probeCookie(config: AppConfig) {
    const value = [this.mode, this.id, Date.now() + PROBE_TTL_SEC * 1000].join('.');
    return serializeCookie(OIDC_PROBE_COOKIE, value + '.' + signature(config, value), {
      secure: isHttpsOrigin(config.APP_PUBLIC_ORIGIN), maxAgeSec: PROBE_TTL_SEC,
    });
  }
}

/** Observe an existing Studio session check. Never accept a caller-supplied log identifier. */
export function finishOidcProbe(config: AppConfig, cookies: Record<string, string>, authenticated: boolean) {
  const marker = cookies[OIDC_PROBE_COOKIE];
  if (!marker) return;
  const [mode, id, expires, mac, extra] = marker.split('.');
  if (!authenticated && (mode === 'interactive' || mode === 'silent') && isUuid(id) && mac && extra === undefined &&
      Number(expires) > Date.now() && timingSafeStringEqual(mac, signature(config, [mode, id, expires].join('.')))) {
    report(mode, id, 'return_probe_failed');
  }
  return clearCookie(OIDC_PROBE_COOKIE, isHttpsOrigin(config.APP_PUBLIC_ORIGIN));
}
