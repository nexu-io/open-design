// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AssetsTab } from "./AssetsTab";
import { usePlayerStore } from "../../player/store/playerStore";
import { setCachedCloudDisklessMode } from "../../utils/cloudRuntime";

vi.mock("../../utils/studioApiFetch", () => ({ studioApiFetch: vi.fn(async () => ({ ok: false })) }));
vi.mock("./AudioRow", () => ({
  AudioRow: ({ asset, voiceover }: { asset: string; voiceover: boolean }) => (
    <div data-asset data-voiceover={voiceover || undefined}>{asset}</div>
  ),
}));
vi.mock("./AssetCard", () => ({
  AssetCard: ({ asset }: { asset: string }) => <div data-asset>{asset}</div>,
  FontRow: ({ asset }: { asset: string }) => <div data-asset>{asset}</div>,
}));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(() => { act(() => root?.unmount()); setCachedCloudDisklessMode(null); usePlayerStore.getState().reset(); document.body.innerHTML = ""; });

it.each([true, false])("uses a single mixed grid in the cloud and keeps local groups (cloud=%s)", async cloud => {
  setCachedCloudDisklessMode(cloud);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const assets = ["assets/logo.png", "assets/clip.mp4", "assets/music.wav", "assets/title.ttf"];
  await act(async () => root.render(<AssetsTab projectId="test" assets={assets} />));
  expect(host.querySelectorAll("[data-assets-category] h3")).toHaveLength(cloud ? 0 : 4);
  if (cloud) {
    expect(host.querySelectorAll(".hf-media-card-grid")).toHaveLength(1);
    expect([...host.querySelectorAll(".hf-media-card-grid.grid > [data-asset]")].map(node => node.textContent))
      .toEqual(["assets/clip.mp4", "assets/logo.png", "assets/music.wav", "assets/title.ttf"]);
    return;
  }
  for (const category of ["images", "video"]) {
    const grid = host.querySelector(`[data-assets-category="${category}"] .hf-media-card-grid`)!;
    expect(grid.classList.contains("grid")).toBe(cloud);
  }
  for (const category of ["audio", "fonts"]) {
    const group = host.querySelector(`[data-assets-category="${category}"]`)!;
    expect(group.querySelector(".hf-media-card-grid")).toBeNull();
  }
});

it("colors only explicit voiceovers from the current project", async () => {
  setCachedCloudDisklessMode(true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const assets = ["assets/mic.wav", "assets/voiceover.wav"];
  usePlayerStore.setState({
    timelineProjectId: "test",
    elements: [{ id: "mic", tag: "audio", src: assets[0], start: 0, duration: 3, track: 0, timelineRole: "voiceover" }],
  });
  await act(async () => root.render(<AssetsTab projectId="test" assets={assets} />));
  expect([...host.querySelectorAll("[data-voiceover]")].map(row => row.textContent)).toEqual(["assets/mic.wav"]);
  act(() => usePlayerStore.setState({ timelineProjectId: "other" }));
  expect(host.querySelector("[data-voiceover]")).toBeNull();
});

it("filters cloud assets in their default order without a sort control", async () => {
  setCachedCloudDisklessMode(true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const assets = ["assets/b.png", "assets/track.wav", "assets/a.png", "assets/title.ttf"];
  await act(async () => root.render(<AssetsTab projectId="test" assets={assets} />));
  const open = async (label: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  };
  const option = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    .find(row => row.textContent?.startsWith(name))!;
  const results = () => [...host.querySelectorAll("[data-asset]")].map(row => row.textContent);
  const input = host.querySelector<HTMLInputElement>("[data-panel-search-input]")!;
  const search = (query: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await open("Filter");
  expect([...document.querySelectorAll('[role="menuitemradio"]')].map(row => row.textContent?.replace(/\d+$/, "")))
    .toEqual(["All", "Video", "Images", "Audio", "Fonts"]);
  expect(option("All").getAttribute("aria-checked")).toBe("true");
  expect(option("Video").getAttribute("aria-disabled")).toBe("true");
  expect(option("Fonts").textContent).toContain("1");
  await act(async () => option("Images").click());
  expect(results()).toEqual(["assets/b.png", "assets/a.png"]);
  expect(host.querySelector('button[aria-label="Sort"]')).toBeNull();
  search("track.wav");
  expect(results()).toEqual([]);
  expect(host.textContent).toContain("No matching assets");
  await open("Filter");
  expect(option("Images").getAttribute("aria-checked")).toBe("true");
  await act(async () => option("All").click());
  expect(results()).toEqual(["assets/track.wav"]);
  expect(input.value).toBe("track.wav");
});

it("keeps type filters and search without usage filters", async () => {
  usePlayerStore.setState({ elements: [{ id: "image", tag: "img", src: "assets/logo.png", start: 0, duration: 3, track: 0 }] });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AssetsTab projectId="test" assets={["assets/logo.png", "assets/audit-tone.wav", "assets/unused.png"]} />));
  const chip = (label: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === label)!;
  const search = (value: string) => act(() => {
    const input = host.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(chip("All 3")).toBeTruthy();
  expect(chip("In use 1")).toBeUndefined();
  expect(chip("Unused 2")).toBeUndefined();
  act(() => chip("Images 2").click());
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(2);
  expect(host.querySelector("[data-asset]")?.textContent).toBe("assets/logo.png");
  search("audit-tone");
  expect(chip("All 1")).toBeTruthy();
  expect(chip("Images 0").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(0);
  act(() => chip("Audio 1").click());
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(1);
  search("");
  act(() => chip("All 3").click());
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(3);
});

it("collapses media groups independently and reveals results after filtering or searching", async () => {
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const assets = ["assets/tone-1.wav", "assets/tone-2.wav", "assets/tone-3.wav", "assets/logo.png", "assets/other.png", "assets/clip.mp4"];
  const onDelete = vi.fn(), onRename = vi.fn();
  await act(async () => root.render(<AssetsTab projectId="test" assets={assets} onDelete={onDelete} onRename={onRename} />));
  const group = (category: string) => host.querySelector(`[data-assets-category="${category}"]`)!;
  const toggle = (category: string) => group(category).querySelector<HTMLButtonElement>("h3 button")!;
  const chip = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(node => node.textContent?.trim() === label)!;
  expect(toggle("audio").getAttribute("aria-expanded")).toBe("true");
  expect(group("audio").querySelectorAll("[data-asset]")).toHaveLength(3);
  act(() => toggle("audio").click());
  expect(toggle("audio").getAttribute("aria-expanded")).toBe("false");
  expect(group("audio").querySelectorAll("[data-asset]")).toHaveLength(0);
  expect(toggle("audio").textContent).toContain("3");
  expect(group("images").querySelectorAll("[data-asset]")).toHaveLength(2);
  act(() => toggle("images").click());
  act(() => toggle("audio").click());
  expect(group("audio").querySelectorAll("[data-asset]")).toHaveLength(3);
  expect(group("images").querySelectorAll("[data-asset]")).toHaveLength(0);
  expect(group("video").querySelectorAll("[data-asset]")).toHaveLength(1);
  act(() => toggle("audio").click());
  act(() => chip("Audio 3").click());
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(3);
  act(() => chip("All 6").click());
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(6);
  act(() => toggle("audio").click());
  act(() => {
    const input = host.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "tone");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(3);
  expect(toggle("audio").getAttribute("aria-expanded")).toBe("true");
  expect(onDelete).not.toHaveBeenCalled(); expect(onRename).not.toHaveBeenCalled();
});

it("finds a renamed image by its full filename, including extension and case-insensitively", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AssetsTab projectId="test" assets={["assets/original.png", "assets/other.png"]} />));
  await act(async () => root.render(<AssetsTab projectId="test" assets={["assets/QA.png", "assets/other.png"]} />));

  const search = (value: string) => act(() => {
    const input = host.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  search("QA.png");
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(1);
  expect(host.querySelector("[data-asset]")?.textContent).toBe("assets/QA.png");

  search("qa.PNG");
  expect(host.querySelectorAll("[data-asset]")).toHaveLength(1);
  expect(host.querySelector("[data-asset]")?.textContent).toBe("assets/QA.png");
});
