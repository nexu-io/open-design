import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { LocalStart } from "@open-design/bridge-contract";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "node:https" && context.parentURL?.endsWith("/local-http.js")) {
      const code = `import {request as send} from "node:http";
        export function request(url, options) {
          if (!url.startsWith("https://open-design.ai/studio/")) throw Error("Unexpected origin");
          return send(url.replace("https://open-design.ai", globalThis.fixtureOrigin), options);
        }`;
      return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
    }
    return next(name, context);
  },
});
const { localCloud } = await import("../dist/local-cloud.js");
hooks.deregister();

const device = { deviceId: "11111111-1111-4111-8111-111111111111", deviceName: "OpenDesign 111111" };
const sample = {
  requestId: "req-1", attemptId: "12345678-1234-4321-8321-123456789abc", engine: "codex",
  prompt: "Write index.html", model: "gpt-5.4", reasoning: "high",
  attachments: [{ kind: "motion-project", id: "p1", title: "Demo", versionId: "v1" }],
};
const { attemptId, ...fields } = sample;
const input = LocalStart.parse({ ...fields, chatId: "chat" });

it("requires the full user request and rejects client-supplied attempts or resume IDs", () => {
  for (const change of [{ prompt: "" }, { prompt: "  " }, { prompt: undefined }, { engine: undefined },
    { attemptId }, device, { resume: "someone-else" }]) assert.equal(LocalStart.safeParse({ ...input, ...change }).success, false);
});

it("binds start retries, saves, renewal and finish to one attempt, excluding every other instance", async t => {
  const mcp = { url: "https://open-design.ai/studio/mcp", token: randomUUID(), expiresAt: Date.now() + 60000 };
  const attempts = [], seen = [];
  const detail = { code: "VERSION_CONFLICT", revision: "rev2" };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const reply = value => res.end(JSON.stringify(value));
    const path = req.url.split("/").at(-1);
    if (path === "mcp") {
      assert.ok(req.headers.authorization === "Bearer " + mcp.token && !req.headers.cookie);
      if (body.params.name === "rpc") return reply({ id: body.id, error: detail });
      return reply({ id: body.id, result: { isError: true, content: [], structuredContent: detail } });
    }
    assert.ok(req.headers.cookie && !req.headers.authorization);
    if (path === "me") return reply({ authenticated: true, user: { id: "a" }, activeWorkspaceId: "w" });
    if (path === "local-turns") {
      assert.deepEqual({ ...body, attemptId }, { ...sample, ...device });
      assert.match(body.attemptId, /^[a-f0-9-]{36}$/);
      attempts.push(body.attemptId);
      if (attempts.length === 1) return req.socket.destroy();
      if (body.attemptId !== attempts[0]) return res.writeHead(409).end();
      return reply({ turnId: "turn", instructions: "", mcp, historyCursor: "before" });
    }
    assert.equal(body.attemptId, attempts[0]);
    seen.push(path);
    if (path === "events") return reply({ ackSeq: body.events.at(-1).seq });
    if (path === "renew") return reply({ mcp });
    assert.deepEqual(body, { status: "completed", localFilesChanged: true, attemptId: attempts[0] });
    return reply({ historyCursor: "after" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  globalThis.fixtureOrigin = "http://127.0.0.1:" + server.address().port;
  t.after(() => { server.close(); delete globalThis.fixtureOrigin; });
  const instance = () => localCloud("a", "w", "fixture");
  const first = instance();
  const [grant] = await Promise.all([first.create(input, device), assert.rejects(instance().create(input, device), { code: "CONFLICT" })]);
  assert.equal(grant.historyCursor, "before");
  await assert.rejects(instance().create(input, device), { code: "CONFLICT" });
  assert.equal(new Set(attempts).size, 3);
  assert.equal(attempts.length, 4);
  const signal = AbortSignal.timeout(5000);
  for (const name of ["project", "rpc"]) {
    const result = await first.call(name, {}, signal);
    assert.equal(result.success, false);
    assert.deepEqual(JSON.parse(result.contentItems[0].text), detail);
  }
  await first.save([{ turnId: "turn", seq: 1, event: { type: "turn.completed" } }], signal);
  await first.renew(signal);
  assert.equal(await first.finish("completed", signal, true), "after");
  assert.deepEqual(seen, ["events", "renew", "finish"]);
});

it("uses the system proxy route and rejects unsupported or credential-bearing directives", async () => {
  const { systemProxy } = await import("../dist/local-proxy.js");
  const parse = response => systemProxy(async () => response, "https://example.org/");
  assert.equal(await parse("DIRECT"), undefined);
  assert.equal(await parse("PROXY localhost:8080; DIRECT"), "http://localhost:8080");
  assert.equal(await parse("HTTPS proxy.example:443"), "https://proxy.example:443");
  await assert.rejects(parse("SOCKS localhost:4444"), { code: "TRANSIENT_IO" });
  await assert.rejects(parse("HTTPS user@localhost:443"), { code: "TRANSIENT_IO" });
});
