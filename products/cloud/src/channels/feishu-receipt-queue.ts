import { Queue, Worker } from 'bullmq';
import { createRedisClient } from '../infra/redis.ts';
import { deliverReceipt, type ReceiptJob } from './feishu-usage.ts';
import type { ChannelRouterDeps } from './router-helpers.ts';

const name = 'odi-feishu-receipts';
const delays = [15_000, 45_000, 120_000, 420_000];

export function createReceiptQueue(redisUrl: string, consumer?: ChannelRouterDeps) {
  // Blocking workers require unlimited Redis retries. Producers use a finite command budget.
  const redis = createRedisClient(redisUrl, 'command');
  const workerRedis = consumer ? createRedisClient(redisUrl, 'bullmq') : undefined;
  const queue = new Queue<ReceiptJob>(name, { connection: redis });
  const worker = consumer && workerRedis ? new Worker<ReceiptJob>(name, job => deliverReceipt(consumer, job.data), {
    connection: workerRedis,
    concurrency: 3,
    settings: { backoffStrategy: attempts => delays[attempts - 1] ?? -1 },
  }) : undefined;
  worker?.on('error', error => console.warn('Feishu receipt worker error', error.name));
  queue.on('error', error => console.warn('Feishu receipt queue error', error.name));
  return {
    async enqueue(data: ReceiptJob) {
      await queue.add('receipt', data, {
        jobId: data.receiptId, attempts: delays.length + 1, backoff: { type: 'usage' },
        removeOnComplete: { age: 86400 }, removeOnFail: { age: 86400 },
      });
    },
    async close() {
      try {
        await worker?.close();
      } finally {
        try { await queue.close(); } finally {
          workerRedis?.disconnect();
          redis.disconnect();
        }
      }
    },
  };
}
