// Load one change per child. Neither tracked sources nor generated dist files are rewritten.
import { registerHooks } from "node:module";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const partModule = new URL("./transfer/download-part.js", import.meta.resolve("@open-design/desktop-adapters")).href;
const nameModule = new URL("./policy/download-name.js", import.meta.resolve("@open-design/desktop-core")).href;
const changes = {
  identity: ["if (!await ownsPart(part))", "if (false)", /sentinel changed/],
  owner: [
    "await rmdir(dirname(path));",
    "await rm(dirname(path), {recursive:true,force:true});",
    /sentinel changed/,
  ],
  encoding: ['? "download" : name;', '? "download" : name.normalize("NFD");', /encoding changed/],
  duplicate: [
    "await link(part.path, destination);",
    'await (await import("node:fs/promises")).copyFile(part.path, destination);',
    /sentinel changed/,
  ],
};
const key = process.argv[2];
if (!key) {
  for (const id of Object.keys(changes)) {
    const r = spawnSync(process.execPath, [import.meta.filename, id], { timeout: 15000, encoding: "utf8" });
    assert.equal(r.status, 0, id + " mutation did not produce expected failure");
    console.log("caught", id);
  }
  const { audit } = await import("./audit.mjs");
  const { default: owners } = await import("./ownership.json", { with: { type: "json" } });
  const cases = new Set(Object.values(owners).map((rule) => rule.test));
  audit(cases);
  assert.throws(
    () =>
      audit(cases, (path, text) =>
        path.endsWith("/downloads.ts")
          ? text + "\nimport {unlink as discard} from 'node:fs/promises';\nawait discard(file);\n"
          : text,
      ),
    /downloads.ts/,
  );
  console.log("caught unregistered deletion");
} else {
  const [before, after, expected] = changes[key];
  let injected = false;
  const hook = registerHooks({
    load(url, ctx, next) {
      const result = next(url, ctx);
      if (url !== (key === "encoding" ? nameModule : partModule)) return result;
      const source = String(result.source);
      assert.ok(source.includes(before));
      injected = true;
      return { ...result, source: source.replace(before, after) };
    },
  });
  const { sandbox, race, collision } = await import("./probes.mjs");
  const { property } = await import("./generate.mjs");
  hook.deregister();
  assert.ok(injected);
  if (key === "encoding") assert.throws(() => property("é"), expected);
  else if (key === "identity") {
    for (const kind of ["swap-parent", "swap-file"])
      await assert.rejects(sandbox((s) => race(kind, s)), expected);
  } else
    await assert.rejects(
      sandbox((s) => (key === "owner" ? race("saved", s) : collision(s, "same", "same"))),
      expected,
    );
}
