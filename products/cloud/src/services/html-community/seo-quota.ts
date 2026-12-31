import type { Redis } from 'ioredis';

export type SeoReservation = (author: string, id: string, hash: string, allowRepeat: boolean) => Promise<boolean>;

// All keys share a Redis cluster slot. Charge each dispatched attempt, including retries.
const reserve = `
if redis.call('exists', KEYS[4]) == 1 then return 0 end
if ARGV[4] == '0' and redis.call('exists', KEYS[3]) == 1 then return 0 end
local user = redis.call('incr', KEYS[1])
local site = redis.call('incr', KEYS[2])
if user > tonumber(ARGV[1]) or site > tonumber(ARGV[2]) then
  redis.call('decr', KEYS[1])
  redis.call('decr', KEYS[2])
  redis.call('expireat', KEYS[1], ARGV[3])
  redis.call('expireat', KEYS[2], ARGV[3])
  return 0
end
redis.call('expireat', KEYS[1], ARGV[3])
redis.call('expireat', KEYS[2], ARGV[3])
redis.call('set', KEYS[3], '1', 'EX', 86400)
return 1`;

export const SEO_USER_DAILY_LIMIT = 10;
export const SEO_SITE_DAILY_LIMIT = 1000;

const prefix = '{html-seo}:';
export function createSeoQuota(redis: Pick<Redis, 'eval'>, userLimit = SEO_USER_DAILY_LIMIT, siteLimit = SEO_SITE_DAILY_LIMIT) {
  const reserveAttempt: SeoReservation = async (author, id, hash, allowRepeat) => {
    const day = Math.floor(Date.now() / 86_400_000);
    return await redis.eval(reserve, 4,
      prefix + day + ':user:' + author, prefix + day + ':site', prefix + 'content:' + id + ':' + hash,
      prefix + 'pause', userLimit, siteLimit, (day + 1) * 86400, allowRepeat ? 1 : 0) === 1;
  };
  return {
    reserve: reserveAttempt,
    async pause(ms: number) {
      await redis.eval(`
        if redis.call('pttl', KEYS[1]) < tonumber(ARGV[1]) then
          redis.call('set', KEYS[1], '1', 'PX', ARGV[1])
        end`, 1, prefix + 'pause', ms);
    },
  };
}
