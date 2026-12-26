// Child process only. Load one mutated compiled module in memory, never rewrite a checkout.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { sandbox } from "./sandbox.mjs";
const feed = "/updater/feed.js";
const variants = {
  ownership: [feed, "if (!entry.isDirectory() ||", 'if (entry.name === "od-update-Ab1234") await (await import("node:fs/promises")).unlink(join(parent, entry.name, "untouched.txt")); if (!entry.isDirectory() ||'],
  encoding: [feed, 'join(parent, "od-update-")', 'join(encodeURI(parent), "od-update-")'],
  collision: ["/telemetry/diagnostics.js", "if (targetExists) {", "if (targetExists) { await unlink(targetPath);"],
};
const variant = process.argv[2];
const [suffix, from, to] = variants[variant];
let applied = false;
const hook = registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith(suffix)) return result;
    const src = String(result.source);
    assert(src.includes(from));
    applied = true;
    return { ...result, source: src.replace(from, to) };
  },
});
const { staging } = await import("./staging.mjs");
hook.deregister();
assert(applied);
await assert.rejects(sandbox(["zh", "emoji"], box => staging("collision", box)),
  variant === "encoding" ? { code: "ENOENT" } : /sentinel changed/);
