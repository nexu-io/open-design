import { setTimeout as delay } from 'node:timers/promises';
import { check } from './next-store.mjs';

// One conditional object per channel. Only public Actions run IDs and priority
// enter it. Never evict a running holder on a local clock or an API failure.
export async function withWriter(store, run, pause, completed, execute, wait = delay, now = Date.now) {
  const path = 'next/writers.json';
  const limit = 16384;
  const deadline = now() + 15 * 60000;
  check(Number.isSafeInteger(run) && run > 0, 'Invalid writer');
  const read = () => store.get(path, limit);
  function change(edit) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const prior = read();
      const queue = prior ? JSON.parse(prior.bytes) : [];
      check(Array.isArray(queue) && queue.every(e => Number.isSafeInteger(e.run) && e.run > 0 &&
        typeof e.pause === 'boolean'), 'Invalid queue');
      if (!edit(queue)) return queue;
      const bytes = Buffer.from(JSON.stringify(queue));
      check(bytes.length <= limit, 'Writer queue full');
      try {
        store.put(path, bytes, prior?.etag ?? null, 'no-store');
        return queue;
      } catch (error) {
        const observed = read();
        if (observed?.bytes.equals(bytes)) return queue;
        if (observed?.etag === prior?.etag) throw error;
      }
    }
    throw Error('Writer contention');
  }
  const remove = id => change(queue => {
    const index = queue.findIndex(e => e.run === id);
    if (index < 0) return false;
    queue.splice(index, 1);
    return true;
  });
  try {
    let pending = change(queue => {
      if (queue.some(e => e.run === run)) return false;
      const index = pause ? queue.findIndex((e, i) => i > 0 && !e.pause) : -1;
      queue.splice(index < 0 ? queue.length : index, 0, { run, pause });
      return true;
    });
    for (;;) {
      check(now() < deadline && pending.some(e => e.run === run), 'Writer wait expired');
      const owner = pending[0].run;
      if (owner === run) return await execute();
      if (completed(owner)) pending = remove(owner);
      else {
        await wait(10000);
        pending = change(() => false);
      }
    }
  } finally {
    remove(run);
  }
}
