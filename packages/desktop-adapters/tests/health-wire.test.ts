import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";
const ingestHost = "o1.ingest.invalid";
const projectId = "1";

it("uses the configured HTTPS route and honors multi-day rate limits", async () => {
  const local = "data:text/javascript," + encodeURIComponent(`
    import { EventEmitter } from "node:events";
    export const received = [];
    export function request(options, callback) {
      const capture = { host: options.hostname, path: options.path };
      received.push(capture);
      const req = new EventEmitter();
      req.end = body => {
        capture.body = body;
        callback({ statusCode: 429, headers: {
          "retry-after": "90000",
          "x-sentry-rate-limits": "10:error:organization,172800:log:organization"
        }, destroy() {} });
        req.emit("close");
      };
      return req;
    }
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      return name === "node:https" ? { url: local, shortCircuit: true } : next(name, context);
    },
  });
  const { sendEnvelope } = await import("../dist/telemetry/sentry.js?local").finally(() => hooks.deregister());
  const { received } = await import(local);
  const destination = { host: ingestHost, project: projectId, publicKey: "0".repeat(32), channel: "test" };
  const packet = { id: "00000000-0000-4000-8000-000000000001", kind: "gpu.oom", at: 1,
    session: { version: "1.0.0-beta.3", arch: "x64", chip: "x64" } };
  const signal = new AbortController().signal;
  const result = await sendEnvelope(destination, packet, signal);
  assert.deepEqual(result, { status: 429, retryAfterMs: 172800000 });
  assert.equal(received.length, 1);
  assert.equal(received[0].host, ingestHost);
  assert.equal(received[0].path, "/api/" + projectId + "/envelope/");
  const body = JSON.parse(received[0].body.split("\n")[2]);
  assert.deepEqual(body.tags, { product_domain: "design", surface: "desktop", version: packet.session.version, channel: "test" });
  assert.deepEqual(body.sdk, { name: "opendesign.desktop", version: "1", settings: { infer_ip: "never" } });
  assert.deepEqual(body.user, { geo: { region: "withheld" } });
  assert.deepEqual(body.fingerprint, ["desktop", packet.session.version, packet.kind]);
});
