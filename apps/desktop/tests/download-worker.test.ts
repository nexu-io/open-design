import { createDownloadPart } from "@open-design/desktop-adapters";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

const native = "data:text/javascript,export const net = {}";
const { net } = await import(native);

for (const [kind, headers, total] of [
  ["known", { "content-length": "4" }, 4],
  ["chunked", {}, 0],
  ["encoded", { "content-length": "20", "content-encoding": "gzip" }, 0],
  ["negative", { "content-length": "-1" }, 0],
] as const) {
  it("reports " + kind + " worker bytes at 100 ms intervals and on known completion", async t => {
    const root = mkdtempSync(join(tmpdir(), "worker-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const part = await createDownloadPart(join(root, "fixture"));
    const { path } = part;
    const messages: unknown[] = [];
    const port = Object.assign(new EventEmitter(), { postMessage: (data: unknown) => messages.push(data) });
    Object.assign(process, { parentPort: port });
    t.after(() => Reflect.deleteProperty(process, "parentPort"));
    const exited = Promise.withResolvers<number>();
    t.mock.method(process, "exit", exited.resolve);
    let now = 0;
    t.mock.method(performance, "now", () => now);
    net.fetch = async () => ({
      status: 200, headers: new Headers(headers),
      async *body() {
        for (now of [0, 99, 100, 101]) yield Buffer.from("x");
      },
    });
    const hooks = registerHooks({
      resolve(name, context, next) {
        return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
      },
    });
    try { await import("../dist/download-worker.js?" + kind); }
    finally { hooks.deregister(); }
    port.emit("message", { data: { url: "https://assets.invalid/file", ...part } });
    assert.equal(await exited.promise, 0);
    assert.equal(readFileSync(path, "utf8"), "xxxx");
    assert.deepEqual(messages.pop(), { result: "completed" });
    assert.deepEqual(messages, (total ? [1, 3, 4] : [1, 3]).map(received => ({ received, total })));
  });
}

for (const [kind, expected] of [
  ["full", "failed"], ["offline", "interrupted"], ["ignored range", "interrupted"], ["missing", "failed"], ["replaced", "failed"],
]) it("returns a clean worker outcome for " + kind + " without changing partial bytes", async t => {
  const root = mkdtempSync(join(tmpdir(), "worker-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ref = await createDownloadPart(join(root, "fixture"));
  const { path } = ref;
  writeFileSync(path, "ab");
  const partial = { etag: '"v1"', total: 4, offset: 2 };
  const messages: unknown[] = [];
  const port = Object.assign(new EventEmitter(), { postMessage: (data: unknown) => messages.push(data) });
  Object.assign(process, { parentPort: port });
  t.after(() => Reflect.deleteProperty(process, "parentPort"));
  const exited = Promise.withResolvers<number>();
  t.mock.method(process, "exit", exited.resolve);
  net.fetch = async () => {
    if (kind === "full") return { status: 200, headers: new Headers({ "content-length": String(Number.MAX_SAFE_INTEGER) }), body: [] };
    if (kind === "offline") throw Error("offline");
    if (kind === "replaced") {
      renameSync(path, path + ".old");
      writeFileSync(path, "ab");
      const headers = new Headers({ etag: partial.etag, "content-range": "bytes 2-3/4" });
      return { status: 206, headers, body: [Buffer.from("cd")] };
    }
    return { status: kind === "missing" ? 404 : 200, headers: new Headers() };
  };
  const hooks = registerHooks({
    resolve(name, context, next) {
      return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
    },
  });
  try { await import("../dist/download-worker.js?" + kind); }
  finally { hooks.deregister(); }
  port.emit("message", { data: { url: "https://assets.invalid/file", ...ref, partial: kind === "full" ? undefined : partial } });
  assert.equal(await exited.promise, 0);
  assert.deepEqual(messages, [kind === "full" ? { result: "failed", reason: "full" } : kind === "offline" ? { result: "interrupted", partial } : { result: expected }]);
  assert.equal(readFileSync(path, "utf8"), "ab");
});
