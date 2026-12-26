import { createServer } from "node:https";
import { request } from "node:http";
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { app } from "electron";
import { studio } from "../../../dist/project-route.js";
import { state } from "./fixture.mjs";

// A one-process loopback certificate. Nothing is installed in the OS trust store.
export function relay(port) {
  const host = new URL(studio).hostname;
  const pem = execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      "-",
      "-out",
      "-",
      "-days",
      "1",
      "-subj",
      "/CN=" + host,
      "-addext",
      "subjectAltName=DNS:" + host,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  ).toString();
  const cert = pem.slice(pem.indexOf("-----BEGIN CERTIFICATE"));
  const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  app.commandLine.appendSwitch(
    "ignore-certificate-errors-spki-list",
    createHash("sha256").update(spki).digest("base64"),
  );
  app.commandLine.appendSwitch(
    "host-resolver-rules",
    "MAP " + host + " 127.0.0.1:" + (port + 3) + ", MAP * ~NOTFOUND",
  );
  const server = createServer({ key: pem, cert }, (req, res) => {
    if (req.headers.host !== host || !req.url.startsWith("/")) return res.writeHead(403).end();
    if (state.offline) return req.socket.destroy();
    if (state.expired && req.url === new URL(studio).pathname)
      return res.writeHead(401, { "content-type": "text/html" }).end("Expired");
    const upstream = request(
      {
        hostname: "127.0.0.1",
        port: port + 2,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  server.listen(port + 3, "127.0.0.1");
  return once(server, "listening");
}
