import { RuntimeEnv } from '../../shared/runtime-env.ts';
import deployment from './game-test.json' with { type: 'json' };
import { createPublicKey, type KeyObject } from 'node:crypto';
import { normalizeStrictHttpsCspOrigin } from './studio-csp.ts';
import type { AppConfig } from './config.ts';

export interface GameTestConfig {
  readonly gameOrigin: string;
  readonly shellOrigin: string;
  readonly key: KeyObject;
  readonly kid: string;
  readonly start: number;
  readonly end: number;
}

function httpsOrigin(value?: string) {
  if (!value || normalizeStrictHttpsCspOrigin(value) !== value) invalid();
  return value;
}

function invalid(): never {
  throw new Error('INVALID_CONFIG: invalid fixed Test Game verifier configuration.');
}

function seconds(value?: string) {
  if (!value || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) invalid();
  return Number(value);
}

export function gameTestConfig(env: NodeJS.ProcessEnv, config: AppConfig, production: boolean) {
  const settings = Object.keys(env).filter(name => name.startsWith('GAME_TEST_VERIFIER_'));
  if (!settings.length) return;
  const gameOrigin = httpsOrigin(config.APP_PUBLIC_ORIGIN);
  const shellOrigin = httpsOrigin(env.GAME_TEST_VERIFIER_SHELL_ORIGIN);
  const redis = URL.parse(config.REDIS_URL);
  if (!redis?.hostname || !['redis:', 'rediss:'].includes(redis.protocol)) invalid();
  if (settings.length !== 6 || env.GAME_TEST_VERIFIER_ENABLED !== 'true' || production ||
      config.APP_DEPLOYMENT_MODE !== 'cloud' || config.APP_TRACKING_ENV?.trim().toLowerCase() !== 'test' ||
      config.APP_PRODUCT !== deployment.product || new RuntimeEnv(env).raw('product') !== deployment.product || env.WORKER_ROLE !== 'api' ||
      config.AUTH_MODE !== 'oidc' || env.AUTH_MODE !== 'oidc' || gameOrigin === shellOrigin ||
      /^(prod|production|staging)$/i.test(config.SENTRY_ENVIRONMENT?.trim() ?? '') ||
      config.GAME_RUNTIME_TRACERT_ENVIRONMENT === 'prod' ||
      !(config.OPENDESIGN_INTERNAL_API_TOKEN ?? config.OPENDESIGN_S2S_API_KEY)?.trim()) invalid();
  const start = seconds(env.GAME_TEST_VERIFIER_START);
  const end = seconds(env.GAME_TEST_VERIFIER_END);
  const kid = env.GAME_TEST_VERIFIER_KID;
  const pem = env.GAME_TEST_VERIFIER_PUBLIC_KEY?.trim();
  if (!kid || !/^[A-Za-z0-9_-]{1,64}$/.test(kid) || end <= start || end - start > 86400 ||
      !pem || !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----$/.test(pem)) invalid();
  try {
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519' ||
        key.export({ type: 'spki', format: 'pem' }).toString().trim() !== pem.replaceAll('\r\n', '\n')) invalid();
    return Object.freeze({ key, kid, start, end, gameOrigin, shellOrigin });
  } catch {
    invalid();
  }
}
