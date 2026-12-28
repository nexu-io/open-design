// Development-only macOS smoke. Kill only our disposable test host, while
// the real CLI is waiting for a response from a loopback model fixture.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

async function host(root: string, origin: string) {
  const code = `import {spawn as run} from "node:child_process";
    export function spawn(file,args,options) {
      const child=run(file,[...args,"-c",'openai_base_url="' + ${JSON.stringify(origin)} + '/v1"'],options);
      process.send(child.pid);
      return child;
    }`;
  registerHooks({
    resolve(name, context, next) {
      if (name === "node:child_process" && context.parentURL?.endsWith("/codex-worker.js"))
        return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
      return next(name, context);
    },
  });
  const { startCodexWorker } = await import("@open-design/desktop-adapters");
  const worker = await startCodexWorker(join(root, "draft"), AbortSignal.timeout(30000), () => {});
  await worker.request("initialize", {
    clientInfo: { name: "opendesign_desktop", version: "1.0.0" }, capabilities: { experimentalApi: true },
  });
  worker.send({ method: "initialized" });
  const { thread } = await worker.request("thread/start", {
    cwd: worker.cwd, environments: [], approvalPolicy: "never", sandbox: "read-only",
  });
  await worker.request("turn/start", { threadId: thread.id, input: [{ type: "text", text: "fixture" }] });
  await worker.closed;
}

async function exercise() {
  const { findAgent } = await import("@open-design/desktop-adapters");
  const cli = await findAgent("codex", homedir());
  assert.ok(cli);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "od-crash-fixture-")));
  const config = join(root, "isolated");
  mkdirSync(config);
  mkdirSync(join(root, "draft"));
  const started = Promise.withResolvers<void>();
  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url?.endsWith("/responses")) { started.resolve(); return; }
    res.writeHead(426).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const env = { HOME: homedir(), CODEX_HOME: config, TMPDIR: root, PATH: "/usr/bin:/bin" };
  execFileSync(cli.file, [...cli.script ? [cli.script] : [], "login", "--with-api-key"], {
    env: { ...env, HOME: root }, cwd: root, input: randomUUID(), stdio: ["pipe", "ignore", "ignore"],
  });
  const child = fork(new URL(import.meta.url), [root, "http://127.0.0.1:" + server.address().port], { env });
  const deadline = AbortSignal.timeout(20000);
  try {
    const [pid] = await once(child, "message", { signal: deadline });
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    await Promise.race([started.promise, wait(20000, undefined, { ref: false })]);
    deadline.throwIfAborted();
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    for (let n = 0; n < 100; n++) {
      try { process.kill(pid, 0); }
      catch (error) {
        if (error.code !== "ESRCH") throw error;
        console.log("PASS app-server exited after test host SIGKILL during an active model request", n * 100, "ms");
        return;
      }
      await wait(100);
    }
    assert.fail("Codex still running after host crash");
  } finally {
    if (!child.killed) child.kill("SIGTERM");
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.send) await host(process.argv[2], process.argv[3]);
else await exercise();
