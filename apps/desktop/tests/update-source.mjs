import { createServer } from "node:http";
import { once } from "node:events";
import { createHash, generateKeyPairSync } from "node:crypto";
import { signPolicyEnvelope } from "@open-design/desktop-core";

export async function loopback(bytes, version, status = () => 200) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const item = {
    product: "opendesign-next-test", version, platform: "darwin", arch: process.arch,
    size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    notBeforeMs: Date.now() - 1000, notAfterMs: Date.now() + 1800000,
  };
  const signed = signPolicyEnvelope(item, privateKey.export({ type: "pkcs8", format: "pem" }), "primary");
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    const response = status(requests);
    if (response !== 200) return res.writeHead(response).end();
    if (req.url === "/darwin-" + item.arch + ".json") res.end(JSON.stringify(signed));
    else if (req.url === "/" + item.sha256 + ".zip") res.end(bytes);
    else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    source: {
      url: "http://127.0.0.1:" + server.address().port + "/",
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
    },
    requests: () => requests,
    close: () => server.close(),
  };
}
