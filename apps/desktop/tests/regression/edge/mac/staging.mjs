import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stageUpdate, cleanUpdateStaging, exportDiagnosticBundle, updateFailureKind } from "@open-design/desktop-adapters";
import { loopback } from "../../../update-source.mjs";
import messages from "../../../../src/update-messages.json" with { type: "json" };

export const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.2" };
export const next = "1.0.0-beta.3";
export function copyCheck(kind, root) {
  for (const text of Object.values(messages[kind])) {
    assert(!text.includes(root) && /请|重试|try|check|install|free/i.test(text));
  }
}
export async function staging(action, box) {
  const { data, collision, downloads, root, verify } = box;
  const bytes = Buffer.from("内部包 💻 " + action);
  const server = await loopback(bytes, next);
  const signal = AbortSignal.timeout(12000);
  const stage = (parent = data, read) => stageUpdate(server.source, target, parent, signal, () => true, read);
  try {
    await cleanUpdateStaging(data);
    const initial = readdirSync(data);
    if (action === "collision" || action === "link") {
      const dest = action === "link" ? join(downloads, "alias/report.zip") : collision;
      await assert.rejects(exportDiagnosticBundle(dest, {}, {}), action === "link" ? /Symlink rejected/ : { code: "EEXIST" });
      assert(!existsSync(join(box.outside, "report.zip")));
    } else if (["missing", "file", "denied"].includes(action)) {
      const path = join(data, "unavailable");
      if (action === "file") writeFileSync(path, "owned by user");
      if (action === "denied") chmodSync(data, 0o500);
      try {
        await assert.rejects(stage(action === "denied" ? data : path), {
          code: { missing: "ENOENT", file: "ENOTDIR", denied: "EACCES" }[action],
        });
      } finally { if (action === "denied") chmodSync(data, 0o700); }
      if (action === "file") assert.equal(readFileSync(path, "utf8"), "owned by user");
      copyCheck("other", root);
    } else if (["download", "verify"].includes(action)) {
      const read = async (url, abort, consume) => {
        const body = Buffer.from(await (await fetch(url, { signal: abort, redirect: "error" })).arrayBuffer());
        if (url.endsWith(".json")) return consume(body);
        if (action === "download") {
          await consume(body.subarray(0, 3));
          throw Object.assign(Error("Interrupted"), { code: "ECONNRESET" });
        }
        body[0] ^= 1;
        await consume(body);
      };
      const kind = action === "download" ? "network" : "verification";
      await assert.rejects(stage(data, read), error => updateFailureKind(error) === kind && !error.message.includes(root));
      copyCheck(kind, root);
      assert.deepEqual(readdirSync(data), initial);
    }
    verify();
    const before = readdirSync(data);
    const staged = await stage();
    assert.equal(dirname(dirname(staged.file)), data);
    assert.deepEqual(readFileSync(staged.file), bytes);
    await staged.dispose();
    assert.deepEqual(readdirSync(data), before);
    return "本地更新包逐字节一致，暂存清理后目录恢复，草稿、重名文件、链接目标和旧版哨兵未变。";
  } finally { server.close(); }
}
