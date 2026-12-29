import type { RedisClient } from 'bullmq';

type PriorityClient = Pick<RedisClient, 'defineCommand' | 'runCommand' | 'hget'>;

export interface BullMqQueueCollectorTarget {
  readonly name: string;
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
  getWaiting(start?: number, end?: number): Promise<Array<{ timestamp?: number } | undefined>>;
  readonly client?: Promise<PriorityClient>;
  toKey?(type: string): string;
}

const TRACKED_STATES = ['waiting', 'active', 'delayed', 'failed', 'prioritized'] as const;
// BullMQ v5 commands/includes/getPriorityScore.lua encodes priority * 2^32 + counter % 2^32.
const PRIORITY_STRIDE = 2 ** 32;
// Retries retain their creation time but rejoin at the tail. A larger band's
// unsampled middle can still contain an older job, so the gauge is a lower bound.
const SAMPLE_PER_END = 16;
const SAMPLE_COMMAND = 'bullMqMetricsPrioritySample';
const initializedClients = new WeakSet<PriorityClient>();

async function priorityTimestamps(queue: BullMqQueueCollectorTarget, deadline: number): Promise<number[]> {
  if (!queue.client || !queue.toKey) return [];
  const toKey = queue.toKey.bind(queue);
  const client = await queue.client;
  if (!initializedClients.has(client)) {
    client.defineCommand(SAMPLE_COMMAND, {
      numberOfKeys: 1,
      readOnly: true,
      lua: `
        local head = redis.call('ZRANGEBYSCORE', KEYS[1], ARGV[1], '+inf', 'WITHSCORES', 'LIMIT', 0, 1)
        if #head == 0 then return {} end
        local stride = tonumber(ARGV[2])
        local limit = tonumber(ARGV[3])
        local nextBand = (math.floor(tonumber(head[2]) / stride) + 1) * stride
        local upper = '(' .. string.format('%.0f', nextBand)
        local ids = redis.call('ZRANGEBYSCORE', KEYS[1], ARGV[1], upper, 'LIMIT', 0, limit)
        if #ids == limit then
          local tail = redis.call('ZREVRANGEBYSCORE', KEYS[1], upper, ARGV[1], 'LIMIT', 0, limit)
          for _, id in ipairs(tail) do table.insert(ids, id) end
        end
        return {nextBand, ids}
      `,
    });
    initializedClients.add(client);
  }

  const key = queue.toKey('prioritized');
  const timestamps: number[] = [];
  let min = 0;
  while (Date.now() < deadline) {
    const [nextBand, ids]: [] | [number, string[]] = await client.runCommand(
      SAMPLE_COMMAND, [key, min, PRIORITY_STRIDE, SAMPLE_PER_END],
    );
    if (nextBand === undefined || !ids) return timestamps;
    min = nextBand;
    const values = await Promise.all([...new Set(ids)].map((id) => client.hget(toKey(id), 'timestamp')));
    for (const value of values) {
      if (value !== null) timestamps.push(Number(value));
    }
  }
  throw new Error('Priority lookup timed out');
}

export async function collectBullMqQueueDepth(
  queues: readonly BullMqQueueCollectorTarget[],
  options: { nowMs?: number; timeoutMs?: number; normalizeQueue: (name: string) => string; setCount: (queue: string, state: string, value: number) => void; setOldest: (queue: string, value: number) => void },
): Promise<void> {
  const nowMs = options.nowMs ?? Date.now();
  const timeoutMs = options.timeoutMs ?? 2_000;
  const withTimeout = <T>(promise: Promise<T>) => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
    timer.unref?.();
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
  await Promise.all(queues.map(async (queue) => {
    const label = options.normalizeQueue(queue.name);
    try {
      const [counts, waiting, prioritized] = await withTimeout(Promise.all([
        queue.getJobCounts(...TRACKED_STATES),
        queue.getWaiting(0, 0),
        priorityTimestamps(queue, Date.now() + timeoutMs),
      ]));
      for (const state of TRACKED_STATES) {
        const count = counts[state];
        options.setCount(label, state, typeof count === 'number' && Number.isFinite(count) ? count : 0);
      }
      const oldest = [waiting[0]?.timestamp, ...prioritized]
        .filter((timestamp): timestamp is number => typeof timestamp === 'number' && Number.isFinite(timestamp))
        .reduce<number | undefined>((value, timestamp) => value === undefined ? timestamp : Math.min(value, timestamp), undefined);
      options.setOldest(label, oldest === undefined ? 0 : Math.max(0, (nowMs - oldest) / 1000));
    } catch { // fail-open: keep /metrics available on Redis errors.
    }
  }));
}
