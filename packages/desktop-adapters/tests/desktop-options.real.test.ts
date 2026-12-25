import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { z } from "zod";
import { desktopOptions, SafeJsonFile, usableDownloadFolder } from "../dist/index.js";

function setup(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "options-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, path: join(root, "desktop-options.json"), file: desktopOptions(root) };
}

it("retains all four options across an older reader rewriting the two legacy preferences", t => {
  const { root, file, path } = setup(t);
  assert.deepEqual(file.read(), { language: "system", directory: null, automaticUpdates: true, confirmQuit: false });
  const chosen = { language: "zh", directory: root, automaticUpdates: false, confirmQuit: true };
  file.save(chosen);
  const bytes = readFileSync(path);
  const old = new SafeJsonFile({
    filePath: join(root, "preferences.json"), currentReaderVersion: 1, currentWriterVersion: 1,
    schema: z.object({ hardwareAcceleration: z.boolean().catch(true), downloadNotifications: z.boolean().catch(true) }),
  });
  old.write({ hardwareAcceleration: false, downloadNotifications: true });
  old.write({ ...old.read().data, downloadNotifications: false });
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(desktopOptions(root).read(), chosen);
  assert.deepEqual(old.read().data, { hardwareAcceleration: false, downloadNotifications: false });
});

it("quarantines corrupt options only on save, preserves unknown fields and never rewrites newer files", t => {
  const { root, path, file } = setup(t);
  writeFileSync(path, "{");
  assert.equal(file.read().confirmQuit, false);
  assert.equal(readFileSync(path, "utf8"), "{");
  file.save({ confirmQuit: true });
  const backup = readdirSync(root).find(name => name.startsWith("desktop-options.json.corrupt-"));
  assert.equal(readFileSync(join(root, backup), "utf8"), "{");
  const envelope = { minReaderVersion: 1, writerVersion: 1, data: { extra: true } };
  writeFileSync(path, JSON.stringify(envelope));
  file.save({ language: "en" });
  assert.equal(JSON.parse(readFileSync(path, "utf8")).data.extra, true);
  for (const change of [{ writerVersion: 2 }, { minReaderVersion: 2 }, { writerVersion: 2, data: null }]) {
    const text = JSON.stringify({ ...envelope, ...change });
    writeFileSync(path, text);
    assert.throws(() => file.save({ confirmQuit: false }));
    assert.equal(readFileSync(path, "utf8"), text);
  }
});

it("rejects missing, relative, network, linked and non-directory destinations", t => {
  const { root, path, file } = setup(t);
  file.save({});
  assert.ok(usableDownloadFolder(root));
  for (const name of ["", "relative", "//server/share", "\\\\server\\share", path, join(root, "missing")]) {
    assert.equal(usableDownloadFolder(name), false);
  }
  if (process.platform !== "win32") {
    const link = join(root, "linked");
    symlinkSync(root, link);
    assert.equal(usableDownloadFolder(link), false);
    assert.throws(() => desktopOptions(link).save({ language: "en" }));
  }
});
