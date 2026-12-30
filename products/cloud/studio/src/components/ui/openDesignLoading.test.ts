// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brandPlayerLoading, mountOpenDesignLoading } from "./openDesignLoading";

const disposers: (() => void)[] = [];
afterEach(() => {
  disposers.splice(0).forEach(stop => stop());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mark() {
  const host = document.createElement("span");
  document.body.append(host);
  return host;
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe("OpenDesign loading", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
  });

  it.each([
    ["Windows", "Linux x86_64", "", false],
    ["", "Win32", "", false],
    ["", "", "Mozilla/5.0 (Windows NT 10.0)", false],
    ["", "Unknown", "", false],
    ["Unknown", "MacIntel", "", false],
    ["macOS", "Win32", "", true],
    ["", "darwin", "", true],
    ["", "Linux x86_64", "", true],
    ["", "", "Mozilla/5.0 (Macintosh; Intel Mac OS X)", true],
    ["iOS", "", "", true],
    ["Android", "", "", true],
    ["Chrome OS", "", "", true],
  ])("decides whether to animate on %s / %s / %s", (hint, platform, userAgent, animate) => {
    vi.stubGlobal("navigator", { userAgentData: { platform: hint }, platform, userAgent });
    const host = mark();
    const media = vi.spyOn(window, "matchMedia");
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const stop = mountOpenDesignLoading(host);
    const mounted = host.querySelector("img")!;
    expect(mounted.src).toContain("loading-wordmark.svg");
    Object.defineProperties(mounted, { complete: { value: true }, naturalWidth: { value: 1705 } });
    mounted.dispatchEvent(new Event("load"));
    if (animate) expect(getContext).toHaveBeenCalledWith("webgl", expect.any(Object));
    else {
      expect(getContext).not.toHaveBeenCalled();
      expect(media).not.toHaveBeenCalled();
    }
    expect(mounted.hidden).toBe(false);
    stop();
    expect(host.childElementCount).toBe(0);
  });

  it.each(["Win32", "MacIntel"])("reuses the first paint image on %s", platform => {
    vi.stubGlobal("navigator", { platform });
    const host = mark();
    const image = document.createElement("img");
    const src = "data:image/svg+xml,<svg/>";
    image.src = src;
    host.append(image);
    disposers.push(mountOpenDesignLoading(host));
    expect(host.querySelector("img")).toBe(image);
    expect(image.getAttribute("src")).toBe(src);
  });

  it("keeps an independent static wordmark per instance when reduced motion is requested", () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const first = mark();
    const second = mark();
    disposers.push(mountOpenDesignLoading(first), mountOpenDesignLoading(second));
    for (const host of [first, second]) {
      expect(host.querySelector("img")?.hidden).toBe(false);
      expect(host.querySelector("canvas")?.hidden).toBe(true);
      expect(host.querySelector("img")?.src).toContain("loading-wordmark.svg");
    }
    expect(getContext).not.toHaveBeenCalled();
  });

  it("keeps the fallback visible when WebGL is unavailable and cleans up on disposal", () => {
    const host = mark();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const stop = mountOpenDesignLoading(host);
    disposers.push(stop);
    const image = host.querySelector("img")!;
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1705 } });
    image.dispatchEvent(new Event("load"));
    expect(getContext).toHaveBeenCalledWith("webgl", expect.any(Object));
    expect(image.hidden).toBe(false);
    expect(host.querySelector("canvas")?.hidden).toBe(true);
    stop();
    expect(host.childElementCount).toBe(0);
    getContext.mockClear();
    image.dispatchEvent(new Event("load"));
    expect(getContext).not.toHaveBeenCalled();
  });

  it("rebrands the player's shared asset/buffering/transition mark and stops it while hidden", async () => {
    const player = document.createElement("div");
    const shadow = player.attachShadow({ mode: "open" });
    shadow.innerHTML = '<div class="hfp-shader-loader"><div class="hfp-shader-loader-mark"><svg><path /></svg></div><div role="status">Preparing scene transitions</div><div class="hfp-shader-loader-fill" style="transform:scaleX(.4)"></div></div>';
    const overlay = shadow.querySelector<HTMLElement>(".hfp-shader-loader")!;
    const host = shadow.querySelector<HTMLElement>(".hfp-shader-loader-mark")!;
    const stop = brandPlayerLoading(player);
    disposers.push(stop);
    expect(shadow.querySelector("svg")).toBeNull();
    expect(host.childElementCount).toBe(0);
    overlay.classList.add("hfp-visible");
    await flush();
    expect(host.querySelector("img")).not.toBeNull();
    expect(shadow.querySelector('[role="status"]')?.textContent).toBe("Preparing scene transitions");
    expect(shadow.querySelector<HTMLElement>(".hfp-shader-loader-fill")?.style.transform).toBe("scaleX(.4)");
    overlay.classList.replace("hfp-visible", "hfp-hiding");
    await flush();
    expect(host.querySelector("canvas")).not.toBeNull();
    overlay.classList.remove("hfp-hiding");
    await flush();
    expect(host.childElementCount).toBe(0);
    stop();
    overlay.classList.add("hfp-visible");
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  it("keeps unused pointer uniforms out of the startup shader", () => {
    const source = readFileSync(path.resolve(__dirname, "../../../../packages/design-system/loading.ts"), "utf8");
    const uniforms = Array.from(source.matchAll(/\buniform\s+\w+\s+(\w+)/g), match => match[1]);
    // ANGLE can unroll the pointer trail for every cell on Windows even with zero weights.
    expect(uniforms).toContain("enterTime");
    expect(uniforms).not.toContainEqual(expect.stringMatching(/^(mouse|hover|spot|trail|trailW)$/));
  });

  it("uses the OpenDesign loading-wordmark geometry without spaces", () => {
    const svgPath = path.resolve(
      __dirname,
      "../../../../packages/design-system/brand/loading-wordmark.svg",
    );
    const svg = readFileSync(svgPath, "utf8");
    expect(svg).toContain('viewBox="0 0 1705 291"');
    expect(svg).toContain("OpenDesign");
    expect(svg).not.toContain("141.625");
    expect(svg).not.toContain("OpenMotion");
  });
});
