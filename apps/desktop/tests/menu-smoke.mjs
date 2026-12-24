import { app, dialog, Menu } from "electron";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { once } from "node:events";

// Run in the combined shell + adapters build. Stub only the native dialogs.
export async function menuFixture(root) {
  const bytes = randomBytes(32);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const version = "1.0.1";
  const server = createServer((req, res) => {
    if (req.url === "/latest.json") res.end(JSON.stringify({ version, sha256, size: bytes.length }));
    else if (req.url === "/package.bin") res.end(bytes);
    else { res.writeHead(404); res.end(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  app.commandLine.appendSwitch("od-update-fixture", [server.address().port, version, sha256].join(","));
  return async () => {
    const menu = Menu.getApplicationMenu();
    const filePath = join(root, "diagnostics.zip");
    rmSync(filePath, { force: true });
    const originals = { showSaveDialog: dialog.showSaveDialog, showMessageBox: dialog.showMessageBox, showErrorBox: dialog.showErrorBox };
    try {
      let canceled = true;
      let calls = 0;
      const staged = Promise.withResolvers();
      dialog.showSaveDialog = async (_, options) => {
        assert.equal(options.defaultPath, "diagnostics.zip");
        calls++;
        return { canceled, filePath };
      };
      dialog.showErrorBox = () => staged.reject(new Error("Native action failed"));
      dialog.showMessageBox = async (_, options) => { staged.resolve(options.message); };
      const diagnostics = menu.getMenuItemById("diagnostics");
      diagnostics.click();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls, 1);
      assert.equal(existsSync(filePath), false);
      canceled = false;
      diagnostics.click();
      menu.getMenuItemById("fixture").click();
      assert.equal(await staged.promise, "awaiting-install");
      const stagedFile = join(app.getPath("userData"), version + "-" + sha256.slice(0, 12), "package.bin");
      assert.deepEqual(readFileSync(stagedFile), bytes);
      assert.equal(calls, 2);
      assert.equal(readFileSync(filePath).readUInt32LE(), 0x04034b50);
      console.log("PASS diagnostics cancel and ZIP, local update awaiting-install");
    } finally {
      Object.assign(dialog, originals);
      server.close();
    }
  };
}
