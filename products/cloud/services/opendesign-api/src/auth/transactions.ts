import { Redis } from 'ioredis';
import { required } from './common.js';

export const txTtl = 600;
interface Transaction {
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  txSecretHash: string;
  createdAt: number;
}

export function transactions(env: NodeJS.ProcessEnv) {
  if (!env.REDIS_URL && !env.REDIS_HOST && env.NODE_ENV === 'test') {
    const pending = new Map<string, Transaction>();
    return {
      async put(state: string, tx: Transaction) {
        pending.set(state, tx);
        setTimeout(() => pending.delete(state), txTtl * 1000).unref();
      },
      async take(state: string) {
        const tx = pending.get(state);
        pending.delete(state);
        return tx;
      },
      close() { pending.clear(); },
    };
  }
  const options = {
    lazyConnect: true, connectTimeout: 3000, commandTimeout: 4000, maxRetriesPerRequest: 1,
    ...(env.REDIS_PASSWORD && { password: env.REDIS_PASSWORD }),
  };
  const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, options)
    : new Redis({ ...options, host: required(env.REDIS_HOST, 'REDIS_URL or REDIS_HOST') });
  redis.on('error', () => console.error('OIDC transaction store connection failed'));
  return {
    async put(state: string, tx: Transaction) {
      await redis.set('od:oidc:tx:' + state, JSON.stringify(tx), 'EX', txTtl);
    },
    async take(state: string): Promise<Transaction | undefined> {
      const key = 'od:oidc:tx:' + state;
      let value;
      try {
        value = await redis.getdel(key);
      } catch (error) {
        if (!(error instanceof Error && /unknown command.*getdel/i.test(error.message))) throw error;
        // Older Redis versions still need atomic one-time consumption across pods.
        const replies = await redis.multi().get(key).del(key).exec();
        if (!replies || replies.some(([err]) => err)) throw new Error('Transaction consumption failed');
        value = replies[0]?.[1];
      }
      return typeof value === 'string' ? JSON.parse(value) : undefined;
    },
    close() { redis.disconnect(); },
  };
}
