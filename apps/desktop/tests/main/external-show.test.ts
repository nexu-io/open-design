import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { notifyDesktopExternalShow, registerDesktopActivation } from "../../src/main/external-show.js";

describe("notifyDesktopExternalShow", () => {
  it("starts the packaged compatibility callback immediately without awaiting it", () => {
    let finish: (() => void) | undefined;
    const callback = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));

    notifyDesktopExternalShow(callback);

    expect(callback).toHaveBeenCalledOnce();
    finish?.();
  });

  it("contains callback failures at the optional host boundary", async () => {
    const onError = vi.fn();

    notifyDesktopExternalShow(async () => {
      throw new Error("retirement failed");
    }, {
      onError,
    });

    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: "retirement failed",
    })));
  });

  it("contains synchronous callback failures", () => {
    const onError = vi.fn();

    notifyDesktopExternalShow(() => {
      throw new Error("retirement failed synchronously");
    }, { onError });

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: "retirement failed synchronously",
    }));
  });

  it("does nothing when the packaged host did not opt in", () => {
    const onError = vi.fn();

    notifyDesktopExternalShow(undefined, { onError });

    expect(onError).not.toHaveBeenCalled();
  });
});

describe("registerDesktopActivation", () => {
  it("leaves macOS activation to the packaged host's user-intent handler", () => {
    const app = new EventEmitter();
    const show = vi.fn();
    registerDesktopActivation(app, show, true);
    app.emit("activate");
    expect(show).not.toHaveBeenCalled();
    expect(app.listenerCount("activate")).toBe(0);
  });

  it("retains activation for desktop runtimes without a managing host", () => {
    const app = new EventEmitter();
    const show = vi.fn();
    registerDesktopActivation(app, show);
    app.emit("activate");
    expect(show).toHaveBeenCalledOnce();
  });
});
