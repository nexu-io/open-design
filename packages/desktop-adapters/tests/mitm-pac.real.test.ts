import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  fetchHttpText,
  httpsGetWithCustomCa,
  parsePacProxyDirective,
} from "@open-design/desktop-adapters";

/**
 * Dockerless loopback MitM + PAC + Custom PEM CI oracle (~35 lines of core test logic).
 * Zero mocks: spins real local HTTP PAC server + real ephemeral CA-signed TLS server on 127.0.0.1.
 */
describe("Dockerless loopback MitM + PAC + Custom PEM CI oracle", () => {
  it("resolves PAC route, rejects untrusted MitM CA by default, and succeeds with custom PEM CA", async () => {
    const dir = mkdtempSync(join(tmpdir(), "od-next-mitm-"));
    const keyPath = join(dir, "mitm.key");
    const certPath = join(dir, "mitm.pem");

    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", keyPath, "-out", certPath,
    ], { stdio: "ignore" });

    const mitmServer = createHttpsServer(
      { key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") },
      (_req, res) => { res.writeHead(200); res.end("mitm-ok"); },
    );
    await new Promise<void>((r) => mitmServer.listen(0, "127.0.0.1", r));
    const mitmPort = (mitmServer.address() as AddressInfo).port;

    const pacServer = createHttpServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ns-proxy-autoconfig" });
      res.end(`function FindProxyForURL() { return "PROXY 127.0.0.1:${String(mitmPort)}"; }`);
    });
    await new Promise<void>((r) => pacServer.listen(0, "127.0.0.1", r));
    const pacPort = (pacServer.address() as AddressInfo).port;

    try {
      const pacResp = await fetchHttpText(`http://127.0.0.1:${String(pacPort)}/proxy.pac`);
      assert.equal(pacResp.statusCode, 200);
      const route = parsePacProxyDirective(pacResp.body);
      assert.deepEqual(route, { kind: "PROXY", host: "127.0.0.1", port: mitmPort });

      const targetUrl = `https://${route.host!}:${String(route.port!)}/ping`;
      // Default TLS store MUST reject untrusted custom PEM CA fail-closed.
      await assert.rejects(() => httpsGetWithCustomCa(targetUrl));

      // Supplying explicit enterprise custom PEM CA MUST verify and succeed.
      const okResp = await httpsGetWithCustomCa(targetUrl, readFileSync(certPath, "utf8"));
      assert.equal(okResp.statusCode, 200);
      assert.equal(okResp.body, "mitm-ok");
    } finally {
      pacServer.close();
      mitmServer.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
