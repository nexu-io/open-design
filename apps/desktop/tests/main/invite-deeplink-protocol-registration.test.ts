import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regression for OPEND-2352: a source/dev run used to claim the `opendesign://`
// scheme for whatever Electron binary happened to host it. On macOS that binds
// the scheme to `com.github.electron` in LaunchServices, so the cloud
// authorization page's `opendesign://workspace/open` hand-off later launched a
// bare Electron welcome window from a throwaway checkout instead of focusing
// the installed app. Only the packaged app — which owns a channel-distinct
// bundle id and declares the scheme in its Info.plist — may register it.
const electron = vi.hoisted(() => ({
  isPackaged: true,
  on: vi.fn(),
  setAsDefaultProtocolClient: vi.fn(),
}));

const events = new EventEmitter();
const realArgv = process.argv;
const launchOpenUrlsKey = Symbol.for("open-design.launch-open-urls");

vi.mock("electron", () => ({
  app: {
    get isPackaged() {
      return electron.isPackaged;
    },
    on: electron.on,
    setAsDefaultProtocolClient: electron.setAsDefaultProtocolClient,
    whenReady: async () => undefined,
  },
}));

const realPlatform = process.platform;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
}

async function registerOn(
  platform: NodeJS.Platform,
  isPackaged: boolean,
  protocolClientPath?: string,
): Promise<void> {
  setPlatform(platform);
  electron.isPackaged = isPackaged;
  vi.resetModules();
  const { registerInviteDeeplink } = await import("../../src/main/invite-deeplink.js");
  registerInviteDeeplink({
    resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
    protocolClientPath,
  });
}

beforeEach(() => {
  electron.on.mockReset().mockImplementation((event, listener) => events.on(event, listener));
  electron.setAsDefaultProtocolClient.mockClear();
});

afterEach(() => {
  Object.defineProperty(process, "platform", { configurable: true, value: realPlatform });
  process.argv = realArgv;
  events.removeAllListeners();
  Reflect.deleteProperty(globalThis, launchOpenUrlsKey);
});

describe("macOS workspace open handoff", () => {
  const url = "opendesign://workspace/open";

  it.each(["before ready", "before reveal", "running", "argv"])(
    "focuses exactly once for a link delivered %s",
    async (delivery) => {
      setPlatform("darwin");
      process.argv = delivery === "argv" ? ["Open Design", url] : ["Open Design"];
      vi.resetModules();
      if (delivery === "before ready") {
        // The synchronous CommonJS entry captured the Apple event before the
        // desktop import and before Electron or its window became ready.
        Reflect.set(globalThis, launchOpenUrlsKey, () => [url]);
      }
      const { registerInviteDeeplink } = await import("../../src/main/invite-deeplink.js");
      const focus = vi.fn();
      const onCompleted = vi.fn();
      const reveal = registerInviteDeeplink({ resolveDaemonBaseUrl: async () => "http://daemon", focus, onCompleted });
      const event = { preventDefault: vi.fn() };
      if (delivery === "before reveal") events.emit("open-url", event, url);
      expect(focus).not.toHaveBeenCalled();
      expect(onCompleted).not.toHaveBeenCalled();

      reveal();
      if (delivery === "running") events.emit("open-url", event, url);
      reveal();

      expect(focus).toHaveBeenCalledTimes(1);
      expect(onCompleted).toHaveBeenCalledExactlyOnceWith({ ok: true, reason: "workspace_open_focus" });
      if (delivery === "before reveal" || delivery === "running") {
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
      }
    },
  );
});

describe("registerInviteDeeplink protocol-client registration", () => {
  it("does not claim the scheme from a macOS source/dev run", async () => {
    await registerOn("darwin", false);
    expect(electron.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it("does not claim the scheme from a Windows source/dev run", async () => {
    await registerOn("win32", false, "C:\\Users\\qa\\AppData\\Local\\OpenDesign\\OpenDesign.exe");
    expect(electron.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it("does not claim the scheme from a Linux source/dev run", async () => {
    await registerOn("linux", false);
    expect(electron.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it("claims the scheme for a packaged macOS app", async () => {
    await registerOn("darwin", true);
    expect(electron.setAsDefaultProtocolClient).toHaveBeenCalledWith("opendesign");
  });

  it("claims the scheme for a packaged Windows app via the stable launcher path", async () => {
    const launcher = "C:\\Users\\qa\\AppData\\Local\\OpenDesign\\OpenDesign.exe";
    await registerOn("win32", true, launcher);
    expect(electron.setAsDefaultProtocolClient).toHaveBeenCalledWith("opendesign", launcher);
  });

  it("still wires the deeplink dispatcher on a source/dev run", async () => {
    await registerOn("darwin", false);
    expect(electron.on).toHaveBeenCalledWith("second-instance", expect.any(Function));
  });
});
