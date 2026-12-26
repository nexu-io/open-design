// Only capture the fixture window. Reduce text to unreadable blocks before writing any pixels.
import { app } from "electron";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

app.on("browser-window-created", (_, win) => {
  let busy = false;
  async function sample() {
    if (busy || win.isDestroyed()) return;
    busy = true;
    try {
      const image = await win.webContents.capturePage();
      if (!image.isEmpty()) writeFileSync(process.env.OD_FRAME,
        image.resize({ width: 32, quality: "best" }).resize({ width: 512 }).toPNG());
    } catch { /* Window closed during capture. */ }
    finally { busy = false; }
  }
  win.webContents.on("did-finish-load", sample);
  const timer = setInterval(sample, 750);
  win.once("closed", () => clearInterval(timer));
});
await import(pathToFileURL(process.env.OD_FIXTURE).href);
