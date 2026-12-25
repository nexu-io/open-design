// Linux Electron smoke. Supply an empty disposable HOME, REAL_CODEX and REAL_CLAUDE.
import { app, BrowserWindow, dialog, Menu } from "electron";
import http from "node:http";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { subscribe } from "node:diagnostics_channel";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const home = homedir();
assert.ok(
  home.startsWith(tmpdir() + "/") &&
    process.env.CODEX_HOME === join(home, ".codex") &&
    process.env.CLAUDE_CONFIG_DIR === join(home, ".claude"),
);
app.setPath("userData", home);
mkdirSync(process.env.CODEX_HOME, { recursive: true });
mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
const bin = join(home, ".local/bin");
mkdirSync(bin, { recursive: true });
for (const name of ["codex", "claude"]) {
  const file = process.env["REAL_" + name.toUpperCase()];
  assert.ok(file);
  // Exercise npm's hoisted optional package with no Node interpreter on the CLI PATH.
  const native = name === "codex" ? join(home, ".local/lib/node_modules/@openai/codex-linux-" + process.arch,
    "vendor", (process.arch === "arm64" ? "aarch64" : "x86_64") + "-unknown-linux-musl", "bin") : bin;
  mkdirSync(native, { recursive: true });
  copyFileSync(file, join(native, name));
}

const token = randomUUID();
let called = false;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, base),
    p = u.pathname;
  let body = "";
  for await (const chunk of req) body += chunk;
  function json(data, status = 200) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  }

  if (p.startsWith("/.well-known/oauth-protected-resource"))
    return json({ resource: base + "/mcp", authorization_servers: [base] });
  if (p.startsWith("/.well-known/"))
    return json({
      issuer: base,
      authorization_endpoint: base + "/authorize",
      token_endpoint: base + "/token",
      registration_endpoint: base + "/register",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  if (p === "/register")
    return json({ ...JSON.parse(body), client_id: "fixture", token_endpoint_auth_method: "none" }, 201);
  if (p === "/authorize") {
    const dest = new URL(u.searchParams.get("redirect_uri"));
    if (!["localhost", "127.0.0.1"].includes(dest.hostname)) throw Error("nonlocal");
    dest.searchParams.set("code", "fixture");
    dest.searchParams.set("state", u.searchParams.get("state"));
    res.writeHead(302, { Location: dest.href });
    return res.end();
  }
  if (p === "/token") return json({ token_type: "Bearer", access_token: token, expires_in: 3600 });
  if (p != "/mcp") return json({}, 404);
  if (req.headers.authorization !== "Bearer " + token) {
    res.setHeader(
      "WWW-Authenticate",
      'Bearer resource_metadata="' + base + '/.well-known/oauth-protected-resource/mcp"',
    );
    return json({}, 401);
  }
  if (req.method !== "POST") return json({}, 405);
  const { id, method, params } = JSON.parse(body);
  console.log("mcp", method);
  if (id === undefined) {
    res.writeHead(202);
    return res.end();
  }
  let result = {};
  if (method === "initialize")
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1" },
    };
  if (method === "tools/list")
    result = {
      tools: [
        { name: "opendesign_project_read", description: "Fixture", inputSchema: { type: "object", properties: {} } },
      ],
    };
  if (method === "tools/call" && params.name === "opendesign_project_read") {
    called = true;
    result = { content: [{ type: "text", text: "fixture-ok" }] };
  }
  json({ jsonrpc: "2.0", id, result });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;

// Simulate a browser only for the real CLI's loopback authorization URL.
subscribe("child_process", ({ process: child }) => {
  child.once("spawn", () => {
    if (!child.spawnargs.includes("add")) return;
    let opened = false;
    for (const stream of [child.stdout, child.stderr])
      createInterface({ input: stream }).on("line", (line) => {
        const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/authorize\?[^\s]+/)?.[0];
        if (!opened && url?.startsWith(base + "/authorize?")) {
          opened = true;
          fetch(url).catch(() => {});
        }
      });
  });
});
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith("/agent-cli.js"))
      return {
        shortCircuit: true,
        format: "module",
        source: readFileSync(new URL(url), "utf8").replace("https://apps.open-design.ai/mcp", base + "/mcp"),
      };
    return next(url, context);
  },
});
const { attachLocalAgents } = await import("../dist/agent-connect.js");
hooks.deregister();
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({ show: false });
    const runtime = {
      dataRootDir: join(home, "desktop"),
      getState: () => ({ session: { phase: "Active", activeAccountId: "test" }, boot: {}, quit: { phase: "Idle" } }),
    };
    const menu = Menu.buildFromTemplate(attachLocalAgents(win, false, runtime, () => true));
    Menu.setApplicationMenu(menu);
    const files = [join(home, ".claude/.claude.json"), join(home, ".codex/config.toml")];
    const originals = [
      '{ "migrationVersion":14, "numStartups":42, "mcpServers": { "local": { "type": "http", "url":"http://127.0.0.1:1" } } }\n',
      '# preserved\nmcp_oauth_credentials_store = "file"\n',
    ];
    for (const i of [1, 0]) {
      const file = files[i];
      writeFileSync(file, originals[i], { flag: "wx" });
      for (const action of [1, 2]) {
        const result = Promise.withResolvers();
        let count = 0;
        dialog.showMessageBox = async (_, options) => {
          count++;
          assert.equal(options.defaultId, 0);
          assert.equal(options.cancelId, 0);

          if (count === 3 || options.buttons.length === 1) result.resolve(options.detail);
          return { response: count === 1 ? i + 1 : count === 2 ? (i ? action : 1) : 0 };
        };
        menu.items[0].click();
        const detail = await result.promise;
        assert.ok(
          detail ===
            (action === 1
              ? i
                ? "Connected."
                : "Enter /mcp in Claude Code to sign in."
              : "Local entry removed."),
        );
        await new Promise((resolve) => setImmediate(resolve));
        if (action === 1 && i === 1) {
          const env = { HOME: home, CODEX_HOME: process.env.CODEX_HOME, PATH: "/usr/bin:/bin" };
          const cx = process.env.REAL_CODEX;
          const proc = spawn(cx, ["app-server"], { env, cwd: env.HOME });
          proc.stderr.resume();
          const pending = new Map();
          createInterface({ input: proc.stdout }).on("line", (line) => {
            const msg = JSON.parse(line);
            pending.get(msg.id)?.(msg);
          });
          let seq = 0;
          async function call(method, params) {
            const id = ++seq;
            const response = new Promise((r) => pending.set(id, r));
            proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
            const { result, error } = await response;
            console.log(method, error?.code ?? "ok");
            if (error) throw Error("rpc failed");
            return result;
          }
          await call("initialize", {
            clientInfo: { name: "fixture", version: "1" },
            capabilities: { experimentalApi: true },
          });
          proc.stdin.write('{"method":"initialized"}\n');
          const { thread } = await call("thread/start", { cwd: env.HOME, ephemeral: true });
          await call("mcpServer/tool/call", {
            threadId: thread.id,
            server: "opendesign",
            tool: "opendesign_project_read",
            arguments: { studio: "game", action: "list" },
          });
          proc.kill();
          if (!called) throw Error("No call");
        }
        const text = readFileSync(file, "utf8");
        assert.equal(text.includes(base + "/mcp"), action === 1);
        assert.deepEqual(readdirSync(join(runtime.dataRootDir, "agent-backups")), []);
        if (i === 1) {
          assert.match(text, /mcp_oauth_credentials_store = "file"/);
          if (action === 1) appendFileSync(file, '\n[projects."/project"]\ntrust_level = "trusted"\n');
          else assert.match(text, /trust_level = "trusted"/);
        } else {
          const value = JSON.parse(text);
          assert.equal(value.mcpServers.local.url, "http://127.0.0.1:1");
          if (action === 1) writeFileSync(file, JSON.stringify({ ...value, numStartups: 43 }));
          else assert.equal(value.numStartups, 43);
        }
      }
    }
    win.destroy();
    server.close();
    console.log("PASS native connect and restore");
    app.exit(0);
  })
  .catch((error) => {
    console.error("Agent smoke failed", error.name, error.stack?.match(/local-agents-smoke.mjs:(\d+)/)?.[1]);
    app.exit(1);
  });
