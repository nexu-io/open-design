import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { deliverReceipt, type ReceiptJob } from './feishu-usage.ts';
import type { ChannelRouterDeps } from './router-helpers.ts';

const name = 'odi-feishu-receipts';
const delays = [15_000, 45_000, 120_000, 420_000];

export function createReceiptQueue(redis: Redis, consumer?: ChannelRouterDeps) {
  const queue = new Queue<ReceiptJob>(name, { connection: redis });
  const worker = consumer ? new Worker<ReceiptJob>(name, job => deliverReceipt(consumer, job.data), {
    connection: { ...redis.options, maxRetriesPerRequest: null },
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
      await worker?.close();
      await queue.close();
    },
  };
}
