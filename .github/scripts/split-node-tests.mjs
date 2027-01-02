// node --import: divides the test files in SPLIT_TESTS among all shards. SHARD is "<shard>/<shards>".
// Such a file has to be passed to every shard. Its top-level tests are dealt out in turn, and a test that is not
// this shard's is never registered, so each one is reported once.
import { registerHooks } from 'node:module';

const split = (process.env.SPLIT_TESTS ?? '').split(' ').filter(Boolean);
const [shard, shards] = (process.env.SHARD ?? '1/1').split('/').map(Number);

if (process.env.NODE_TEST_CONTEXT && split.some(file => process.argv[1]?.endsWith(`/${file}`))) {
  let index = 0;
  globalThis.isThisShard = () => index++ % shards === shard - 1;
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      // Also covers the files with test cases that it imports. The wrapper is part of the test file and adds no line,
      // so node:test still reports the right file and line.
      if (!/\/tests\/[^/]+\.ts$/.test(url)) return loaded;
      const source = String(loaded.source);
      const patched = source.replace(/^import test(?=[ ,].*from ['"]node:test['"];?$)/m, 'const test = (...args) => globalThis.isThisShard() ? nodeTest(...args) : undefined; import nodeTest');
      if (patched === source && url.endsWith(process.argv[1])) throw new Error(`Cannot split ${url}`);
      return { ...loaded, source: patched };
    },
  });
}
