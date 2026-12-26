// Chromium talks only to a local proxy. The client update reader receives its real events.
import { app, session } from "electron";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { readUpdate } from "../../../dist/update-network.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const mode = process.env.OD_NETWORK;
app.whenReady().then(async () => {
  let hit = false, pac = false;
  const url = "http://env.invalid/update";
  const server = createServer((req, res) => {
    if (req.url === "/proxy.pac") {
      pac = true;
      res.setHeader("Content-Type", "application/x-ns-proxy-autoconfig");
      return res.end('function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:' + server.address().port + '"; }');
    }
    hit = req.url === url && !req.headers.cookie && !req.headers.authorization;
    if (mode === "auth") res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="fixture"' });
    if (mode === "portal") res.writeHead(302, { Location: "http://portal.invalid/" });
    res.end("local");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = "127.0.0.1:" + server.address().port;
  const profile = session.fromPartition("desktop-update", { cache: false });
  await profile.setProxy(mode === "pac" ? { mode: "pac_script", pacScript: "http://" + address + "/proxy.pac" }
    : { mode: "fixed_servers", proxyRules: address });
  let body = "", failure;
  try { await readUpdate(url, AbortSignal.timeout(8000), async chunk => { body += Buffer.from(chunk).toString(); }); }
  catch (error) { failure = error.kind ?? "unexpected"; }
  assert.ok(hit && (mode !== "pac" || pac));
  assert.equal(failure, { auth: "proxy", portal: "redirect" }[mode]);
  assert.equal(body, failure ? "" : "local");
  server.close();
  console.log("PASS NETWORK_OK");
  app.exit(0);
}).catch(() => app.exit(1));
