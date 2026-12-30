import { setEditorFullScreen } from "./editor-visibility.js";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { app, powerMonitor, screen, type BrowserWindow, type Rectangle } from "electron";
import { join } from "node:path";
import { z } from "zod";

const schema = z.strictObject({
  bounds: z.strictObject({ x: z.int(), y: z.int(), width: z.int(), height: z.int() }),
  maximized: z.boolean(), fullscreen: z.boolean(),
});
type State = z.infer<typeof schema>;

// Work in DIP. Keep a reachable title strip, including across adjacent displays.
// A snapped Windows frame can extend a few pixels beyond the work area.
function visibleBounds(frame: Rectangle): Rectangle {
  const { x, y, width, height } = frame;
  if (width < (process.platform === "darwin" ? 720 : 480) || height < 480) return centered();
  const areas = screen.getAllDisplays().map(display => display.workArea);
  const overlap = (area: Rectangle) => Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
  const candidates = areas.filter(area => overlap(area) >= 160 && y >= area.y - 8 && y + 36 <= area.y + area.height);
  const area = candidates.sort((a, b) => overlap(b) - overlap(a))[0];
  if (!area) return centered();

  const covered = candidates.reduce((sum, part) => sum + overlap(part), 0);
  if (width <= covered + 16 && y + height <= area.y + area.height + 16) return frame;
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - h)),
    width: w, height: h,
  };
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

// Leave part of the opener visible even when its frame fills the work area.
function cascade(frame: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(frame).workArea;
  const step = 32;
  function axis(position: number, size: number, start: number, span: number) {
    const length = Math.min(size, span, Math.max(480, span - step));
    const end = start + span - length;
    const offset = position + step <= end || position - start < end - position ? step : -step;
    return [Math.max(start, Math.min(end, position + offset)), length] as const;
  }
  const [x, width] = axis(frame.x, frame.width, area.x, area.width);
  const [y, height] = axis(frame.y, frame.height, area.y, area.height);
  return { x, y, width, height };
}

export function createWindowState(root: string) {
  const file = new SafeJsonFile({
    filePath: join(root, "window-state.json"), schema, currentReaderVersion: 1, currentWriterVersion: 1,
    lockTimeoutMs: 0, maxRenameAttempts: 2, replaceMalformedHeader: true,
  });
  function read(): State | undefined {
    try { return file.read()?.data; }
    catch { return undefined; }
  }

  // Account switches construct the replacement before destroying the outgoing window.
  let current: (() => State) | undefined;
  return function attachWindowState(win: BrowserWindow, opener?: BrowserWindow): void {
    const saved = opener
      ? { bounds: cascade(opener.getBounds()), maximized: false, fullscreen: false }
      : current?.() ?? read();
    let bounds = saved ? visibleBounds(saved.bounds) : centered();
    let stable = bounds;
    let maximized = saved?.maximized ?? false;
    let inFullscreen = saved?.fullscreen ?? false;
    let timer: NodeJS.Timeout | undefined;
    let settle: NodeJS.Timeout | undefined;
    // X11 can apply the window decorations twice when initially mapping a
    // zoomed window. Restore its saved normal frame once, after the WM settles.
    let initialFrame = process.platform === "linux" && (maximized || inFullscreen) ? bounds : undefined;
    let lastWrite = current ? undefined : JSON.stringify(saved);

    win.setBounds(bounds);
    win.once("show", () => {
      if (inFullscreen) setEditorFullScreen(win, true);
      else if (maximized) win.maximize();
    });
    // AppKit clears isFullScreen before it finishes restoring the normal
    // frame. Keep the saved zoom through that transition.
    win.on("enter-full-screen", () => { inFullscreen = true; });
    win.on("leave-full-screen", () => {
      inFullscreen = false;
      if (!maximized) return;
      const restore = () => {
        if (!win.isDestroyed() && !win.isFullScreen() && !win.isMaximized()) win.maximize();
      };
      if (process.platform === "darwin") setImmediate(restore);
      else restore();
    });

    function snapshot(): State {
      const fullscreen = inFullscreen || win.isFullScreen();
      if (!fullscreen && !win.isMinimized()) {
        maximized = win.isMaximized();
        if (!maximized) bounds = win.getBounds();
      }
      return { bounds, maximized, fullscreen };
    }
    current = snapshot;
    win.on("focus", () => { current = snapshot; });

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
    function settleFrame(): void {
      clearTimeout(settle);
      settle = setTimeout(() => {
        stable = bounds;
        // Leaving fullscreen may still be restoring the saved maximized state.
        if (!initialFrame || maximized || inFullscreen || win.isDestroyed() ||
            win.isFullScreen() || win.isMaximized() || win.isMinimized()) return;
        const initial = initialFrame;
        initialFrame = undefined;
        const frame = win.getBounds();
        if (initial.width === frame.width && initial.height === frame.height &&
            (initial.x !== frame.x || initial.y !== frame.y) &&
            Math.abs(initial.x - frame.x) <= 32 && Math.abs(initial.y - frame.y) <= 32) {
          win.setBounds(visibleBounds(initial));
        }
      }, 40);
    }
    function geometryChanged(): void {
      if (!inFullscreen && !win.isFullScreen() && !win.isMaximized() && !win.isMinimized()) {
        bounds = win.getBounds();
        settleFrame();
      }
      schedule();
    }
    function modeChanged(): void {
      clearTimeout(settle);
      if (win.isMaximized() && !win.isFullScreen()) maximized = true;
      // X11 may deliver the entire maximized frame as ordinary move/resize
      // events just before maximize. Discard that transient frame only.
      const frame = win.getBounds();
      if (process.platform === "linux" && bounds.width === frame.width && bounds.height === frame.height &&
          screen.getAllDisplays().some(({ workArea }) =>
            Math.abs(frame.x - workArea.x) <= 32 && Math.abs(frame.y - workArea.y) <= 32 &&
            Math.abs(frame.width - workArea.width) <= 32 && Math.abs(frame.height - workArea.height) <= 32)) {
        bounds = stable;
      }
      schedule();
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
      const frame = win.getBounds();
      const repaired = visibleBounds(frame);
      if (frame !== repaired) win.setBounds(repaired);
    }

    win.on("restore", repair);
    win.on("unmaximize", repair);
    win.on("leave-full-screen", repair);
    win.on("move", geometryChanged);
    win.on("resize", geometryChanged);
    win.on("maximize", modeChanged);
    win.on("unmaximize", () => {
      if (!inFullscreen && !win.isFullScreen()) maximized = false;
      if (initialFrame) settleFrame();
      schedule();
    });
    win.on("enter-full-screen", modeChanged);
    win.on("leave-full-screen", () => {
      if (initialFrame) settleFrame();
      schedule();
    });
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
      clearTimeout(settle);
      if (current === snapshot) current = undefined;
      app.off("before-quit", flush);
      powerMonitor.off("shutdown", flush);
      screen.off("display-added", displayChange);
      screen.off("display-removed", displayChange);
      screen.off("display-metrics-changed", displayChange);
    });
  };
}
