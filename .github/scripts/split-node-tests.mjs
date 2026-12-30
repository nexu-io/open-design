// node --import: divides the test files in SPLIT_TESTS among all shards. SHARD is "<shard>/<shards>".
// Such a file has to be passed to every shard. Its top-level tests are dealt out in turn, and a test that is not
// this shard's is never registered, so each one is reported once.
import nodeTest from 'node:test';
import { registerHooks } from 'node:module';

const split = (process.env.SPLIT_TESTS ?? '').split(' ').filter(Boolean);
const [shard, shards] = (process.env.SHARD ?? '1/1').split('/').map(Number);

if (process.env.NODE_TEST_CONTEXT && split.some(file => process.argv[1]?.endsWith(`/${file}`))) {
  let index = 0;
  globalThis.splitNodeTest = (...args) => { if (index++ % shards === shard - 1) return nodeTest(...args); };
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      // Also covers the files with test cases that it imports.
      if (!/\/tests\/[^/]+\.ts$/.test(url)) return loaded;
      const source = String(loaded.source);
      const patched = source.replace(/^import test(?=[ ,].*from ['"]node:test['"];?$)/m, 'const test = globalThis.splitNodeTest;\nimport nodeTest');
      if (patched === source && url.endsWith(process.argv[1])) throw new Error(`Cannot split ${url}`);
      return { ...loaded, source: patched };
    },
  });
}
