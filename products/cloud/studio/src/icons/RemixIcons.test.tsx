// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import * as icons from "./RemixIcons";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CUSTOM_EXPORTS = new Set([
  "RemixIcon",
  "Magnet",
  "MagnetStraight",
  "RiAdsStudioLine",
  "RiAdsStudioFill",
  "RiRemoveBackgroundLine",
  "RiSparklingSquareLine",
  "RiSparklingSquareFill",
]);

it("renders every exported Studio icon alias via open-design-ui/icons in both line and fill states", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const components = Object.entries(icons).filter(([name]) => !CUSTOM_EXPORTS.has(name));
  try {
    for (const weight of ["regular", "fill"] as const) {
      act(() => root.render(<>{components.map(([name, Component]) => {
        const IconComp = Component as icons.Icon;
        return <IconComp key={name} weight={weight} />;
      })}</>));
      const svgs = host.querySelectorAll("svg");
      expect(svgs).toHaveLength(components.length);
      expect(host.querySelector("use")).toBeNull();
      for (const svg of svgs) {
        expect(svg.getAttribute("data-odui-component")).toBe("icon");
        expect(svg.dataset.oduiIcon).toBeTruthy();
        expect(svg.querySelector("path")?.getAttribute("d")).toBeTruthy();
        expect(svg.getAttribute("fill")).toBe("currentColor");
      }
    }
  } finally { act(() => root.unmount()); }
});

it("keeps the custom snapping magnet as a stroked vector", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<icons.Magnet size={20} />));
    const svg = host.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("fill")).toBe("none");
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.querySelectorAll("path")).toHaveLength(2);
    expect(svg?.dataset.oduiIcon).toBeUndefined();
  } finally { act(() => root.unmount()); }
});

it("preserves refs, accessible labels, sizing, and distinct visibility states", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const ref = createRef<SVGSVGElement>();
  try {
    act(() => root.render(<icons.Eye ref={ref} size={20} alt="Show layer" />));
    expect(ref.current?.getAttribute("width")).toBe("20");
    expect(ref.current?.getAttribute("aria-label")).toBe("Show layer");
    expect(ref.current?.getAttribute("data-odui-icon")).toContain("eye-line");
    act(() => root.render(<icons.EyeSlash ref={ref} />));
    expect(ref.current?.getAttribute("aria-hidden")).toBe("true");
    expect(ref.current?.getAttribute("data-odui-icon")).toContain("eye-off-line");
  } finally { act(() => root.unmount()); }
});

it("renders every Motion alias through open-design-ui/icons without external SVG requests", async () => {
  const { MotionIcon, MOTION_ODUI_ICONS } = await import("../motion/icons");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    for (const name of Object.keys(MOTION_ODUI_ICONS)) {
      act(() => root.render(<MotionIcon name={name} size={20} />));
      const svg = host.querySelector("svg")!;
      expect(svg.getAttribute("data-odui-component")).toBe("icon");
      expect(svg.getAttribute("fill")).toBe("currentColor");
      expect(svg.querySelector("use")).toBeNull();
      expect(svg.querySelectorAll("path").length).toBeGreaterThan(0);
    }
  } finally { act(() => root.unmount()); }
});

it("renders multi-path stroked Remix symbols faithfully from precompiled glyphs", () => {
  const sprite = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../../packages/design-system/icons.svg"), "utf8"), "image/svg+xml");
  const expectedSymbol = sprite.getElementById("ri-remove-background-line")!;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<icons.RemixIcon name="remove-background-line" size={18} />));
    const svg = host.querySelector("svg")!;
    const expectedPaths = Array.from(expectedSymbol.querySelectorAll("path"), (el) => ({
      d: el.getAttribute("d"),
      fill: el.getAttribute("fill"),
      stroke: el.getAttribute("stroke"),
      strokeWidth: el.getAttribute("stroke-width"),
      strokeLinecap: el.getAttribute("stroke-linecap"),
      strokeLinejoin: el.getAttribute("stroke-linejoin"),
    }));
    const actualPaths = Array.from(svg.querySelectorAll("path"), (el) => ({
      d: el.getAttribute("d"),
      fill: el.getAttribute("fill"),
      stroke: el.getAttribute("stroke"),
      strokeWidth: el.getAttribute("stroke-width"),
      strokeLinecap: el.getAttribute("stroke-linecap"),
      strokeLinejoin: el.getAttribute("stroke-linejoin"),
    }));
    expect(actualPaths.length).toBeGreaterThan(1);
    expect(actualPaths.some((p) => p.stroke === "currentColor" && p.strokeWidth === "2")).toBe(true);
    expect(actualPaths).toEqual(expectedPaths);
  } finally { act(() => root.unmount()); }
});

it.each(["ads-studio-line", "ads-studio-fill", "drama-slate-line", "drama-slate-fill"])("renders %s through the open-design-ui createIcon contract", (name) => {
  const sprite = new DOMParser().parseFromString(
    readFileSync(path.resolve(import.meta.dirname, "../../../packages/design-system/icons.svg"), "utf8"),
    "image/svg+xml",
  );
  const expectedSymbol = sprite.getElementById(`ri-${name}`)!;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<icons.RemixIcon name={name} size={18} />));
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("data-odui-component")).toBe("icon");
    expect(svg.getAttribute("data-odui-icon")).toBe(name);
    const expectedPaths = Array.from(expectedSymbol.querySelectorAll("path"), (el) => el.getAttribute("d"));
    const actualPaths = Array.from(svg.querySelectorAll("path"), (el) => el.getAttribute("d"));
    expect(actualPaths).toEqual(expectedPaths);
  } finally { act(() => root.unmount()); }
});

it("backs Studio icon adapters with open-design-ui/icons instead of legacy generated path tables", () => {
  const files = [
    path.resolve(import.meta.dirname, "./RemixIcons.tsx"),
    path.resolve(import.meta.dirname, "./SystemIcons.tsx"),
    path.resolve(import.meta.dirname, "../motion/icons.tsx"),
  ];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    expect(content, file).toContain("open-design-ui/icons");
    expect(content, file).not.toContain("remixIconPaths.generated");
    expect(content, file).not.toContain("motionIconPaths.generated");
    expect(content, file).not.toContain("icons.svg?raw");
    expect(content, file).not.toContain("dangerouslySetInnerHTML");
    expect(content, file).not.toContain("@phosphor-icons/react");
  }
});

it("registers every Remix icon the HTML community names, so none falls back to the question mark", () => {
  const dir = path.resolve(import.meta.dirname, "../motion/html-community");
  const sprite = readFileSync(path.resolve(import.meta.dirname, "../../../packages/design-system/icons.svg"), "utf8");
  const names = readdirSync(dir)
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .flatMap((file) => [...readFileSync(path.join(dir, file), "utf8").matchAll(/<RemixIcon name="([a-z0-9-]+)"/g)].map((match) => match[1]));
  expect(names.length).toBeGreaterThan(0);
  expect([...new Set(names)].filter((name) => !sprite.includes(`id="ri-${name}"`))).toEqual([]);
});
