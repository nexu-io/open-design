/**
 * Content-addressed store for OpenDesign's code-bundled Pilot Skills package (OPEND-6926).
 *
 * - Builds and serializes the active `SkillPackage` once at API startup (`skills-v2/` + L1/L2 instructions).
 * - Persists `om:pilot:skill-bundle:<sha256>` in Redis (30-day TTL) so all API replicas can serve both
 *   previous and newly deployed digests seamlessly during rolling deployments.
 * - Retries transient Redis persistence failures on an `.unref()` background timer stopped cleanly on shutdown.
 */
import type { Redis } from 'ioredis';
import { Gauge } from 'prom-client';
import { setBundledPilotSkills } from '../../shared/pilot-bundled-skills.ts';
import {
  buildSkillPackage,
  CLOUD_SKILLS,
  DEFAULT_SKILLS_ROOT,
  serializeSkillPackage,
  type BuildSkillPackageOptions,
  type SerializedSkillPackage,
} from '../../shared/pilot-skill-bundle.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { METRIC_NAME_PREFIX, metricsRegistry } from '../observability/metrics.ts';

const pilotSkillsOverrideActive = new Gauge({
  name: `${METRIC_NAME_PREFIX}pilot_skills_override_active`,
  help: '1 when APP_PILOT_SKILLS_VERSION overrides code-bundled Pilot skills with a pinned Prism version, 0 otherwise.',
  registers: [metricsRegistry],
});

export const PILOT_SKILL_BUNDLE_TTL_SEC = 30 * 24 * 60 * 60;
export const DEFAULT_REDIS_RETRY_INTERVAL_MS = 60_000;
const VALID_SHA256_RE = /^[0-9a-f]{64}$/;

export class PilotSkillBundleStoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PilotSkillBundleStoreError';
  }
}

export function pilotSkillBundleRedisKey(sha256: string): string {
  return `om:pilot:skill-bundle:${sha256}`;
}

export interface PilotSkillBundleRedisPort {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'EX', ttlSeconds: number): Promise<unknown>;
  expire?(key: string, ttlSeconds: number): Promise<unknown>;
}

export interface PilotSkillBundleStoreLogger {
  info?(message: string, meta?: Record<string, unknown>): void;
  warn?(message: string, meta?: Record<string, unknown>): void;
}

export interface PilotSkillBundleStoreOptions {
  readonly skillsRoot?: string;
  readonly skillNames?: readonly string[];
  readonly packageOptions?: BuildSkillPackageOptions;
  readonly redis?: PilotSkillBundleRedisPort;
  readonly ttlSec?: number;
  readonly retryIntervalMs?: number;
  readonly logger?: PilotSkillBundleStoreLogger;
}

export class PilotSkillBundleStore {
  readonly active: SerializedSkillPackage;
  readonly #redis?: PilotSkillBundleRedisPort;
  readonly #ttlSec: number;
  readonly #retryIntervalMs: number;
  readonly #logger?: PilotSkillBundleStoreLogger;
  #retryTimer?: ReturnType<typeof setInterval>;
  #persistedToRedis = false;

  constructor(
    active: SerializedSkillPackage,
    options: Pick<PilotSkillBundleStoreOptions, 'redis' | 'ttlSec' | 'retryIntervalMs' | 'logger'> = {},
  ) {
    this.active = active;
    this.#redis = options.redis;
    this.#ttlSec = options.ttlSec ?? PILOT_SKILL_BUNDLE_TTL_SEC;
    this.#retryIntervalMs = options.retryIntervalMs ?? DEFAULT_REDIS_RETRY_INTERVAL_MS;
    this.#logger = options.logger;
  }

  get sha256(): string {
    return this.active.sha256;
  }

  get persistedToRedis(): boolean {
    return this.#persistedToRedis;
  }

  /** Persist the active bundle to Redis for multi-replica rolling-deploy continuity. */
  async persistActive(): Promise<boolean> {
    if (!this.#redis) return false;
    try {
      await this.#redis.set(
        pilotSkillBundleRedisKey(this.active.sha256),
        this.active.payloadJson,
        'EX',
        this.#ttlSec,
      );
      this.#persistedToRedis = true;
      this.stop();
      return true;
    } catch (error) {
      this.#logger?.warn?.('Failed to persist Pilot skill bundle to Redis; scheduling background retry', {
        sha256: this.active.sha256,
        error: error instanceof Error ? error.message : String(error),
      });
      this.#ensureRetryTimer();
      return false;
    }
  }

  #ensureRetryTimer(): void {
    if (this.#retryTimer || !this.#redis || this.#retryIntervalMs <= 0) return;
    const timer = setInterval(() => {
      void this.persistActive();
    }, this.#retryIntervalMs);
    timer.unref?.();
    this.#retryTimer = timer;
  }

  /** Stop any background Redis retry timer (call on server shutdown). */
  stop(): void {
    if (this.#retryTimer) {
      clearInterval(this.#retryTimer);
      this.#retryTimer = undefined;
    }
  }

  /** Retrieve an immutable UTF-8 JSON skill bundle payload by exact lowercase hex SHA-256. */
  async get(sha256: string): Promise<string | undefined> {
    if (!VALID_SHA256_RE.test(sha256)) return undefined;
    if (sha256 === this.active.sha256) {
      return this.active.payloadJson;
    }
    if (!this.#redis) return undefined;
    try {
      const key = pilotSkillBundleRedisKey(sha256);
      const cached = await this.#redis.get(key);
      if (typeof cached === 'string' && cached.length > 0) {
        if (this.#redis.expire) {
          void this.#redis.expire(key, this.#ttlSec).catch(() => {
            // fail-open: best-effort TTL refresh on cache read; payload already retrieved
          });
        }
        return cached;
      }
      return undefined;
    } catch (error) {
      this.#logger?.warn?.('Failed to read Pilot skill bundle from Redis', {
        sha256,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new PilotSkillBundleStoreError('Failed to read Pilot skill bundle from Redis', { cause: error });
    }
  }
}

export async function createPilotSkillBundleStore(
  options: PilotSkillBundleStoreOptions = {},
): Promise<PilotSkillBundleStore> {
  const skillPackage = await buildSkillPackage(
    options.skillsRoot ?? DEFAULT_SKILLS_ROOT,
    options.skillNames ?? CLOUD_SKILLS,
    options.packageOptions,
  );
  const serialized = serializeSkillPackage(skillPackage);
  const store = new PilotSkillBundleStore(serialized, {
    redis: options.redis,
    ttlSec: options.ttlSec,
    retryIntervalMs: options.retryIntervalMs,
    logger: options.logger,
  });
  await store.persistActive();
  return store;
}

export function createRedisPilotSkillBundlePort(redis: Redis): PilotSkillBundleRedisPort {
  return {
    get: (key) => redis.get(key),
    set: (key, value, mode, ttlSec) => redis.set(key, value, mode, ttlSec),
    expire: (key, ttlSec) => redis.expire(key, ttlSec),
  };
}

/** Builds, persists, registers, and monitors the code-bundled Pilot Skills runtime for the API server. */
export async function startPilotSkillBundleRuntime(deps: {
  readonly redis: Redis;
  readonly shutdown: { register(name: string, fn: () => void): void };
  readonly logger: PilotSkillBundleStoreLogger;
}): Promise<PilotSkillBundleStore> {
  const store = await createPilotSkillBundleStore({
    redis: createRedisPilotSkillBundlePort(deps.redis),
    logger: deps.logger,
  });
  deps.shutdown.register('pilot-skill-bundle-store', () => store.stop());
  setBundledPilotSkills({ sha256: store.sha256 });
  const pinnedPrismSkillsVersion = runtimeEnv.get('pilotSkillsVersion');
  if (pinnedPrismSkillsVersion && pinnedPrismSkillsVersion !== 'bundled') {
    pilotSkillsOverrideActive.set(1);
    deps.logger.warn?.('pilot_skills_prism_override_active', {
      overrideVersion: pinnedPrismSkillsVersion,
      bundledSha256: store.sha256,
    });
  } else {
    pilotSkillsOverrideActive.set(0);
    deps.logger.info?.('Pilot bundled skills active', {
      sha256: store.sha256,
      skillCount: store.active.skillCount,
      fileCount: store.active.fileCount,
      byteLength: store.active.byteLength,
    });
  }
  return store;
}
