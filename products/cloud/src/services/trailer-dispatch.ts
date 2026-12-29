import { z } from 'zod';
import { MAX_TRAILER_FILE, TRAILER_COVER_EXTENSIONS, type TrailerDelivery } from '../contracts/trailer-recording.ts';
import { gameTrailerRecordJobId, validateRenderExportPayload, type QueueService } from '../infra/queues.ts';
import { gameTrailerRecordChannel, type RedisEventBus } from '../infra/redis.ts';
import type { ShutdownCoordinator } from '../infra/shutdown.ts';
import type { createTrailerBroker } from './trailer-broker.ts';

const size = z.number().int().positive().max(MAX_TRAILER_FILE);
const layout = z.object({
  clips: z.array(z.object({ index: z.number().int().min(1).max(3), size }).strict()).min(1).max(3),
  cover: z.object({ extension: z.enum(TRAILER_COVER_EXTENSIONS), size }).strict(),
  hasAudio: z.boolean(),
}).strict();

function readLayout(request: Request) {
  try {
    return layout.parse(JSON.parse(request.headers.get('x-recording') ?? ''));
  } catch {
    return undefined;
  }
}

async function decode(request: Request, meta: z.infer<typeof layout>) {
  const length = meta.clips.reduce((sum, clip) => sum + clip.size, meta.cover.size);
  if (Number(request.headers.get('content-length')) !== length || !request.body) throw new Error('Invalid size');
  const reader = request.body.getReader();
  const bytes = Buffer.allocUnsafe(length);
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > length) throw new Error('Invalid size');
    bytes.set(value, total - value.byteLength);
  }
  if (total !== length) throw new Error('Incomplete upload');
  let offset = 0;
  const clips = meta.clips.map(({ index, size }) => {
    const clip = bytes.subarray(offset, offset + size);
    offset += size;
    return { index, bytes: clip };
  });
  return { clips, cover: { extension: meta.cover.extension, bytes: bytes.subarray(offset) }, hasAudio: meta.hasAudio };
}

type Queues = Pick<QueueService, 'renderExport' | 'enqueueRenderExport'>;
export function createTrailerDispatch(broker: ReturnType<typeof createTrailerBroker>, queues: Queues,
  events: Pick<RedisEventBus, 'publish'>, client: Pick<import('ioredis').Redis, 'eval'>) {
  async function dispatch(delivery: TrailerDelivery) {
    await queues.enqueueRenderExport('game_trailer_scoped', delivery);
  }
  async function handle(request: Request) {
    const headers = { 'cache-control': 'no-store' };
    const reject = () => new Response(null, { status: 403, headers });
    try {
      const action = z.enum(['claim', 'read', 'submit', 'fail']).parse(new URL(request.url).pathname.split('/').pop());
      const attempt = z.string().uuid().parse(request.headers.get('x-attempt'));
      const lease = /^Bearer ([^\s]{1,256})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!lease || request.method !== 'POST') return reject();
      const runId = z.string().uuid().parse(request.headers.get('x-run'));
      const id = gameTrailerRecordJobId(runId);
      const queue = queues.renderExport;
      const job = await queue.getJob(id);
      if (job?.name !== 'game_trailer_scoped') return reject();
      const delivery = validateRenderExportPayload(job.name, job.data);
      if (delivery.runId !== runId || delivery.workspaceId !== request.headers.get('x-workspace') ||
          delivery.dispatchId !== request.headers.get('x-dispatch')) return reject();
      // Compare inside Redis. Never return the active BullMQ lock or persist it in the job.
      const active = () => client.eval("return redis.call('get', KEYS[1]) == ARGV[1] and 1 or 0",
        1, queue.toKey(id + ':lock'), lease);
      if (await active() !== 1) return reject();
      const announce = async (state: 'completed' | 'failed') => {
        await events.publish(gameTrailerRecordChannel(runId), { state }).catch(() => {});
      };
      // Reject duplicate indices before consuming the claim. Other decode errors abort the submit.
      const meta = action === 'submit' ? readLayout(request) : undefined;
      if (meta && new Set(meta.clips.map(clip => clip.index)).size !== meta.clips.length) return reject();
      const task = await broker.channel(delivery, attempt, action, () => announce('failed'));
      if (action === 'claim') return Response.json({ gameId: task.gameId, mode: task.mode, files: task.files }, { headers });
      if (action === 'read') {
        const name = decodeURIComponent(request.headers.get('x-file') ?? '');
        return new Response(new Uint8Array(await task.read(name)), { headers });
      }
      if (action === 'submit') {
        await task.receive(async () => {
          if (!meta) throw new Error('Invalid recording layout');
          const output = await decode(request, meta);
          if (await active() !== 1) throw new Error('Delivery expired during upload');
          return output;
        });
      }
      await announce(action === 'submit' ? 'completed' : 'failed');
      return new Response(null, { status: 204, headers });
    } catch {
      return reject();
    }
  }
  return { scoped: { prepare: broker.prepare, dispatch }, handle };
}

export function startTrailerCleanup(broker: Pick<ReturnType<typeof createTrailerBroker>, 'sweep'>,
  shutdown: Pick<ShutdownCoordinator, 'register'>) {
  let cursor: string | undefined;
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (pending) return;
    pending = broker.sweep(cursor).then(page => {
      cursor = page.next;
      if (page.errors) console.warn('[game-trailers] Cleanup pending retry', { count: page.errors });
    }).catch(() => console.warn('[game-trailers] Cleanup scan failed')).finally(() => { pending = undefined; });
  }, 30_000);
  timer.unref();
  shutdown.register('trailer-cleanup', async () => { clearInterval(timer); await pending; });
}
