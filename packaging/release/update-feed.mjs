import { createHash, createPrivateKey } from "node:crypto";
import { constants, createReadStream, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { signPolicyEnvelope, verifySignedEnvelope } from "../../packages/desktop-core/dist/index.js";
import { stageUpdate } from "../../packages/desktop-adapters/dist/index.js";

import { requiresProof } from "./beta.mjs";
import { checkFeedSource } from "./feed-evidence.mjs";
import { rehearsalVersions } from "../rehearsal/version.mjs";

async function main() {
  const [action, name, version, publicFile, ...args] = process.argv.slice(2);
  if (!["darwin-arm64", "darwin-x64", "win32-x64"].includes(name) ||
      !/^(?:(?:0|[1-9]\d{0,5})\.){2}(?:0|[1-9]\d{0,5})-beta\.(?:0|[1-9]\d{0,5})$/.test(version) ||
      rehearsalVersions.includes(version) || version === "0.0.0-beta.0") throw Error();
  const [platform, arch] = name.split("-");
  const checkOnly = action === "check";
  const publicKeyPem = checkOnly ? "" : readFileSync(publicFile, "utf8");
  if (!checkOnly && !publicKeyPem.startsWith("-----BEGIN PUBLIC KEY-----")) throw Error();
  if (action === "verify" && args.length === 2) {
    const [url, digest] = args;
    if (!/^https:\/\//.test(url) || !/^[a-f0-9]{64}$/.test(digest)) throw Error();
    const stage = await stageUpdate({ url, publicKeyPem }, { platform, arch, version: "0.0.0-beta.0" },
      tmpdir(), new AbortController().signal, item => item.version === version && item.sha256 === digest);
    if (!stage) throw Error();
    await stage.dispose();
    return;
  }
  if (!checkOnly && (action !== "sign" || process.stdin.isTTY)) throw Error();
  const [file, hours, out] = checkOnly ? [publicFile] : args.splice(0, 3);
  const proof = requiresProof(version);
  if (proof ? args.length !== 2 || args[0] !== "--run" : checkOnly || args.length !== 0) throw Error();
  const ext = platform === "darwin" ? ".zip" : ".exe";
  if (!file.endsWith(ext) || (!checkOnly && (!out || !/^[1-9]\d{0,2}$/.test(hours) || Number(hours) > 336))) throw Error();
  const input = await stat(file);
  if (!input.isFile() || !input.size || input.size > 1024 ** 3) throw Error();
  const work = await mkdtemp(join(checkOnly ? tmpdir() : dirname(out), ".feed-"));
  let key;
  try {
    const copy = join(work, "package" + ext);
    await copyFile(file, copy, constants.COPYFILE_EXCL);
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(copy)) {
      size += chunk.length;
      hash.update(chunk);
    }
    if (size !== input.size) throw Error();
    const sha256 = hash.digest("hex");
    if (proof) await checkFeedSource({ version, target: name, run: args[1], file, copy, sha256, size });
    if (checkOnly) return;
    key = readFileSync(0);
    if (!key.subarray(0, 27).equals(Buffer.from("-----BEGIN PRIVATE KEY-----")) || createPrivateKey(key).asymmetricKeyType !== "ed25519") throw Error();
    const notBeforeMs = Date.now() - 10 * 60000;
    const envelope = signPolicyEnvelope({
      product: "opendesign-next-test", platform, arch, version, size, sha256,
      notBeforeMs, notAfterMs: notBeforeMs + Number(hours) * 3600000,
    }, key.toString(), "primary", "generic");
    if (!verifySignedEnvelope(envelope, publicKeyPem, "generic")) throw Error();
    await mkdir(out, { mode: 0o700 });
    await rename(copy, join(out, sha256 + ext));
    await writeFile(join(out, name + ".json"), JSON.stringify(envelope), { flag: "wx" });
  } finally {
    key?.fill(0);
    await rm(work, { recursive: true, force: true });
  }
}

main().then(() => console.log("Update feed OK")).catch(() => {
  console.error("Update feed failed. Check inputs and release integrity.");
  process.exitCode = 1;
});
