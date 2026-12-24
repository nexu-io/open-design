import { SafeJsonFile } from "@open-design/desktop-adapters";
import { app, powerMonitor, screen, type BrowserWindow, type Rectangle } from "electron";
import { join } from "node:path";
import { z } from "zod";

const schema = z.strictObject({
  bounds: z.strictObject({ x: z.int(), y: z.int(), width: z.int(), height: z.int() }),
  maximized: z.boolean(), fullscreen: z.boolean(),
});
type State = z.infer<typeof schema>;

function fits({ x, y, width, height }: Rectangle): boolean {
  return width >= (process.platform === "darwin" ? 720 : 480) && height >= 480 &&
    screen.getAllDisplays().some(({ workArea: area }) =>
      x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height);
}

function centered(): Rectangle {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(area.width, 1200);
  const height = Math.min(area.height, 800);
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width, height,
  };
}

export function createWindowState(root: string) {
  const file = new SafeJsonFile({
    filePath: join(root, "window-state.json"), schema, currentReaderVersion: 1, currentWriterVersion: 1,
    lockTimeoutMs: 0, maxRenameAttempts: 1,
  });
  function read(): State | undefined {
    try { return file.read()?.data; }
    catch { return undefined; }
  }

  // Account switches construct the replacement before destroying the outgoing window.
  let current: (() => State) | undefined;
  return function attachWindowState(win: BrowserWindow): void {
    const saved = current?.() ?? read();
    const restored = saved && (current || fits(saved.bounds)) ? saved : undefined;
    let bounds = restored?.bounds ?? centered();
    win.setBounds(bounds);
    win.once("show", () => {
      if (restored?.maximized) win.maximize();
      if (restored?.fullscreen) win.setFullScreen(true);
    });

    let timer: NodeJS.Timeout | undefined;
    let lastWrite: string | undefined;
    let maximized = restored?.maximized ?? false;
    function snapshot(): State {
      const fullscreen = win.isFullScreen();
      // Some window managers return the maximized frame even from getNormalBounds().
      if (!fullscreen && !win.isMinimized()) {
        maximized = win.isMaximized();
        if (!maximized) bounds = win.getBounds();
      }
      if ((maximized || fullscreen) && !win.isMinimized()) {
        const normal = win.getNormalBounds();
        const frame = win.getBounds();
        if (normal.width !== frame.width || normal.height !== frame.height) bounds = normal;
      }
      return { bounds, maximized, fullscreen };
    }
    current = snapshot;

    function flush(): void {
      clearTimeout(timer);
      if (current !== snapshot || win.isDestroyed()) return;
      const state = snapshot();
      const key = JSON.stringify(state);
      if (key === lastWrite) return;
      try {
        file.write(state);
        lastWrite = key;
      } catch { /* A busy or damaged preference file must never block quit. */ }
    }
    function schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    }
    let displayChanged = false;
    function displayChange(): void {
      displayChanged = true;
      repair();
    }
    function repair(): void {
      if (!displayChanged) return;
      if (win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
      displayChanged = false;
      if (!fits(win.getBounds())) win.setBounds(centered());
    }

    win.on("restore", repair);
    win.on("unmaximize", repair);
    win.on("leave-full-screen", repair);
    win.on("move", schedule);
    win.on("resize", schedule);
    win.on("maximize", schedule);
    win.on("unmaximize", schedule);
    win.on("enter-full-screen", schedule);
    win.on("leave-full-screen", schedule);
    win.on("close", flush);
    win.on("query-session-end", flush);
    win.on("session-end", flush);
    app.on("before-quit", flush);
    powerMonitor.on("shutdown", flush);
    screen.on("display-added", displayChange);
    screen.on("display-removed", displayChange);
    screen.on("display-metrics-changed", displayChange);
    win.once("closed", () => {
      clearTimeout(timer);
      if (current === snapshot) current = undefined;
      app.off("before-quit", flush);
      powerMonitor.off("shutdown", flush);
      screen.off("display-added", displayChange);
      screen.off("display-removed", displayChange);
      screen.off("display-metrics-changed", displayChange);
    });
  };
}
