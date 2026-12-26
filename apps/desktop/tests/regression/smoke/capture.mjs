// Sample only the fixture window. Reduce text to unreadable blocks before writing pixels.
import { app, BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

async function sample(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const image = await win.webContents.capturePage();
    if (!image.isEmpty()) writeFileSync(process.env.OD_FRAME,
      image.resize({ width: 32, quality: "best" }).resize({ width: 512 }).toPNG());
  } catch { /* Window closed during capture. */ }
}

// Avoid forcing a compositor frame in pre-paint and renderer deadline tests.
setTimeout(() => {
  if (app.isReady()) void sample(BrowserWindow.getAllWindows()[0]);
}, Number(process.env.OD_CAPTURE_AFTER)).unref();
// Once failure has been requested, preserve its exit code even if capture hangs.
const exit = app.exit.bind(app);
app.exit = code => {
  if (code !== 1 || !app.isReady()) return exit(code);
  const timer = setTimeout(() => exit(code), 500);
  void sample(BrowserWindow.getAllWindows()[0]).finally(() => {
    clearTimeout(timer);
    exit(code);
  });
};
await import(pathToFileURL(process.env.OD_FIXTURE).href);
