import { Counter } from 'prom-client';
import type { Logger } from '../infra/logger.ts';
import { metricsRegistry, METRIC_NAME_PREFIX } from '../observability/metrics.ts';
import type { Context } from 'hono';
import type { Redis } from 'ioredis';
import { createGithubStarsRelay, OPENDESIGN_STARS_REPOSITORY, type GithubStars, type StarsCache } from '../../shared/github-stars.ts';

const KEY = `github-stars:v1:${OPENDESIGN_STARS_REPOSITORY}`;

// Keep the last success independently of the refresh lease and cooldown.
// One atomic read/claim prevents a late reader from refreshing an already updated value.
const CLAIM = `
local fields = redis.call('HMGET', KEYS[1], 'stars', 'at', 'retryAt', 'until')
local now = tonumber(ARGV[1])
local mode = 'read'
if ARGV[4] == '1' and tonumber(fields[3] or '0') <= now
    and (not fields[2] or tonumber(fields[2]) <= now - tonumber(ARGV[2])) then
  if tonumber(fields[4] or '0') > now then
    mode = 'busy'
  else
    redis.call('HSET', KEYS[1], 'owner', ARGV[3], 'until', now + 10000)
    mode = 'refresh'
  end
end
return {mode, fields[1], fields[2], fields[3]}
`;

const FINISH = `
if redis.call('HGET', KEYS[1], 'owner') ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' then
  redis.call('HSET', KEYS[1], 'stars', ARGV[2], 'at', ARGV[3])
end
redis.call('HSET', KEYS[1], 'retryAt', ARGV[4])
redis.call('HDEL', KEYS[1], 'owner', 'until')
return 1
`;

export function redisStarsCache(redis: Pick<Redis, 'eval'>, warn: (operation: string) => void): StarsCache {
  async function run(script: string, ...args: (string | number)[]) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        redis.eval(script, 1, KEY, ...args),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Redis timeout')), 500);
        }),
      ]);
    } catch {
      warn(script === CLAIM ? 'claim' : 'finish');
      throw new Error('Stars cache unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  return async (now, refreshMs, allowRefresh) => {
    const owner = crypto.randomUUID();
    const [mode, count, timestamp, retry] = await run(CLAIM, now, refreshMs, owner, Number(allowRefresh)) as string[];
    const stars = Number(count);
    const at = Number(timestamp);
    return {
      value: count != null && Number.isSafeInteger(stars) && stars >= 0 && Number.isSafeInteger(at) && at >= 0 && at <= now + 60000
        ? { stars, at } : undefined,
      retryAt: Number(retry) || 0,
      busy: mode === 'busy',
      finish: mode === 'refresh' ? async (value, retryAt) => {
        await run(FINISH, owner, value?.stars ?? '', value?.at ?? '', retryAt);
      } : undefined,
    };
  };
}

export function githubStarsHandler(readGithubStars: () => Promise<GithubStars | null>) {
  return async (c: Context) => {
    const stars = await readGithubStars();
    if (!stars) return c.json({ error: 'GITHUB_STARS_UNAVAILABLE' }, 503);
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(stars, 200);
  };
}

const githubStarsFailuresTotal = new Counter({
  name: `${METRIC_NAME_PREFIX}github_stars_failures_total`,
  help: 'Failed GitHub stars fetches by cache phase and failure category.',
  labelNames: ['phase', 'category'] as const,
  registers: [metricsRegistry],
});

export function createStarsHandler(cache: StarsCache | undefined, logger: Logger) {
  const readGithubStars = createGithubStarsRelay({
    cache,
    onFailure(event) {
      githubStarsFailuresTotal.inc({ phase: event.phase, category: event.category });
      logger.warn('GitHub stars fetch failed', event);
    },
  });
  return githubStarsHandler(readGithubStars);
}
