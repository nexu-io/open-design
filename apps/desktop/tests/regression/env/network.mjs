// Chromium talks only to a local proxy. The client update reader receives its real events.
import { app, session } from "electron";
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { readUpdate } from "../../../dist/update-network.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const mode = process.env.OD_NETWORK;
const trace = process.env.OD_PROXY_TRACE;
const start = performance.now();
function note(event, details = {}) {
  if (trace) appendFileSync(trace, JSON.stringify({ event, ms: Math.round(performance.now() - start), ...details }) + "\n");
}
note("startup");
app.whenReady().then(async () => {
  note("ready");
  let recovery = false;
  let hit = false, pac = false;
  const url = "http://env.invalid/update";
  const server = createServer((req, res) => {
    if (req.url === "/proxy.pac") {
      note("request", { recovery, method: req.method, target: "pac", status: 200 });
      pac = true;
      res.setHeader("Content-Type", "application/x-ns-proxy-autoconfig");
      return res.end('function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:' + server.address().port + '"; }');
    }
    hit = req.url === url && !req.headers.cookie && !req.headers.authorization;
    const target = req.url === url ? "update" : req.url === "http://portal.invalid/" ? "portal" : "other";
    note("request", { recovery, target, method: req.method, clean: !req.headers.cookie && !req.headers.authorization,
      status: recovery ? 200 : mode === "portal" ? 302 : mode === "auth" ? 407 : 200,
      redirect: !recovery && mode === "portal" ? "portal" : undefined });
    if (recovery) return res.end("local");
    if (mode === "auth") res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="fixture"' });
    if (mode === "portal") res.writeHead(302, { Location: "http://portal.invalid/" });
    res.end("local");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  note("listening");
  const address = "127.0.0.1:" + server.address().port;
  const profile = session.fromPartition("desktop-update", { cache: false });
  // Separate diagnostic arm: initialize Chromium's system proxy service before
  // overriding it, and measure the selected route. No sleeps or request retries.
  const routeProbe = trace && process.env.OD_PROXY_ROUTE_PROBE === "1";
  if (routeProbe) {
    await profile.resolveProxy("http://127.0.0.1/");
    note("initialized");
  }
  await profile.setProxy(mode === "pac" ? { mode: "pac_script", pacScript: "http://" + address + "/proxy.pac" }
    : { mode: "fixed_servers", proxyRules: address });
  note("configured");
  if (routeProbe) {
    const route = await profile.resolveProxy(url);
    note("route", { fixture: route === "PROXY " + address, direct: route === "DIRECT" });
  }
  let body = "", failure;
  const deadline = AbortSignal.timeout(8000);
  try { await readUpdate(url, deadline, async chunk => { body += Buffer.from(chunk).toString(); }); }
  catch (error) { failure = error.kind ?? "unexpected"; }
  note("result", { hit, pac, failure: failure ?? null, timeout: deadline.aborted,
    bytes: Buffer.byteLength(body), fixtureBody: body === "local" });
  try {
    assert.ok(hit && (mode !== "pac" || pac));
    assert.equal(failure, { auth: "proxy", portal: "redirect" }[mode]);
    assert.equal(body, failure ? "" : "local");
    note("asserted");
  } finally {
    // A separate positive control after the verdict. It cannot replace the first result.
    if (trace && process.env.OD_PROXY_RECOVERY === "1") {
      recovery = true;
      let received = "", error;
      try {
        await profile.setProxy({ mode: "fixed_servers", proxyRules: address });
        await readUpdate(url, AbortSignal.timeout(8000), async chunk => { received += Buffer.from(chunk).toString(); });
      } catch (e) { error = e.kind ?? "unexpected"; }
      note("recheck", { success: !error && received === "local", error });
    }
  }
  server.close();
  console.log("PASS NETWORK_OK");
  app.exit(0);
}).catch(error => {
  note("error", { name: error.name, code: error.code, operator: error.operator,
    network: error.message?.match(/net::ERR_[A-Z_]+/)?.[0] });
  app.exit(1);
});
