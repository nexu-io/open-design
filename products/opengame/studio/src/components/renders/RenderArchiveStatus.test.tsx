// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RENDER_ARCHIVE_UPDATED_EVENT, RenderArchiveStatus } from "./RenderArchiveStatus";
import { readRenderArchive, serverRenderJobs, type RenderArchive } from "./renderQueueState";

const mode = vi.hoisted(() => ({ cloud: true }));
vi.mock("../../i18n/I18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("../../utils/cloudRuntime", async importOriginal => ({
  ...await importOriginal<typeof import("../../utils/cloudRuntime")>(),
  useCloudDisklessMode: () => mode.cloud,
}));
const chrome = vi.hoisted(() => ({ value: null as null | { openAssets: () => void; openAsset?: (assetId: string, assetVersion: string | null) => void } }));
vi.mock("../../motion/WorkspaceChromeContext", () => ({ useOptionalWorkspaceChrome: () => chrome.value }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;
const onError = vi.fn();
const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
const render = (archive?: RenderArchive, onNavigate?: () => void) => act(() => root.render(
  <RenderArchiveStatus jobId="export-1" archive={archive} onError={onError} onNavigate={onNavigate} />,
));

beforeEach(() => {
  mode.cloud = true;
  chrome.value = null;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  onError.mockReset();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("export library save status", () => {
  it("reads the save status from the render list and drops malformed values", () => {
    const [job] = serverRenderJobs([{ id: "export-1", filename: "a.mp4", status: "complete", archive: { state: "completed", assetId: "a1", versionId: "v1", updatedAt: 5 } }]);
    expect(job.archive).toEqual({ state: "completed", assetId: "a1", versionId: "v1", updatedAt: 5 });
    expect(readRenderArchive({ state: "unknown" })).toBeUndefined();
    expect(serverRenderJobs([{ id: "export-2", filename: "b.mp4" }])[0]).not.toHaveProperty("archive");
    expect(serverRenderJobs([{ id: "export-3", filename: "c.mp4", status: "complete", archive: null }])[0].archive).toBeNull();
  });

  it("opens the saved video itself from View in Assets", () => {
    const openAsset = vi.fn(), openAssets = vi.fn();
    chrome.value = { openAssets, openAsset };
    render({ state: "completed", assetId: "a1", versionId: "v1", updatedAt: Date.now() });
    act(() => button("View in Assets")!.click());
    expect(openAsset).toHaveBeenCalledWith("a1", "v1");
    expect(openAssets).not.toHaveBeenCalled();
  });

  it("closes the surrounding Export dialog after opening the saved video", () => {
    const openAsset = vi.fn(), onNavigate = vi.fn();
    chrome.value = { openAssets: vi.fn(), openAsset };
    render({ state: "completed", assetId: "a1", versionId: "v1", updatedAt: Date.now() }, onNavigate);
    act(() => button("View in Assets")!.click());
    expect(openAsset).toHaveBeenCalledWith("a1", "v1");
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(openAsset.mock.invocationCallOrder[0]).toBeLessThan(onNavigate.mock.invocationCallOrder[0]);
  });

  it("shows a completed save without offering to save again", () => {
    render({ state: "completed", assetId: "a1", versionId: "v1", updatedAt: Date.now() });
    expect(host.textContent).toContain("Saved to Assets");
    expect(button("Try again")).toBeUndefined();
    expect(button("Save to Assets")).toBeUndefined();
  });

  it("retries a failed save through the export API and shows the queued save", async () => {
    vi.useFakeTimers();
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ archive: { state: "queued", updatedAt: Date.now() } }), { status: 202 }));
    render({ state: "failed", errorCode: "STORAGE_ERROR", updatedAt: Date.now() });
    expect(host.textContent).toContain("Could not save to Assets");
    await act(async () => { button("Try again")!.click(); });
    expect(fetch).toHaveBeenCalledWith("/motion-api/exports/export-1/archive", expect.objectContaining({ method: "POST" }));
    expect(host.textContent).toContain("Saving to Assets…");
    expect(onError).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("does not poll per row and dispatches a list-level refresh event on manual retry", async () => {
    vi.useFakeTimers();
    const stuck = { state: "running", updatedAt: Date.now() - 71 * 60_000 };
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ archive: { state: "queued", updatedAt: Date.now() } }), { status: 202 }),
    );
    const events: unknown[] = [];
    const listener = (event: Event) => events.push((event as CustomEvent).detail);
    window.addEventListener(RENDER_ARCHIVE_UPDATED_EVENT, listener);
    try {
      render(stuck as RenderArchive);
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(fetch).not.toHaveBeenCalled();
      await act(async () => { button("Try again")!.click(); });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ jobId: "export-1", archive: { state: "queued" } });
    } finally {
      window.removeEventListener(RENDER_ARCHIVE_UPDATED_EVENT, listener);
      vi.useRealTimers();
    }
  });

  it("explains an oversized video and offers no retry", () => {
    render({ state: "failed", errorCode: "ASSET_TOO_LARGE", updatedAt: Date.now() });
    expect(host.textContent).toContain("Too large to save to Assets");
    expect(button("Try again")).toBeUndefined();
  });

  it("explains a save refused under the Assets storage limit and offers a manual retry (OPEND-6960)", () => {
    render({ state: "failed", errorCode: "LIBRARY_STORAGE_LIMIT", updatedAt: Date.now() });
    expect(host.textContent).toContain("Over the Assets storage limit, not saved");
    expect(button("Try again")).toBeDefined();
  });

  it("offers a manual retry only after the 70-minute automatic retry window elapses", () => {
    vi.useFakeTimers();
    render({ state: "queued", updatedAt: Date.now() - 65 * 60_000 });
    expect(button("Try again")).toBeUndefined();
    render({ state: "queued", updatedAt: Date.now() - 71 * 60_000 });
    expect(button("Try again")).toBeDefined();
    render({ state: "running", updatedAt: Date.now() - 71 * 60_000 });
    expect(button("Try again")).toBeDefined();
    render({ state: "running", updatedAt: Date.now() });
    expect(button("Try again")).toBeUndefined();
    vi.useRealTimers();
  });

  it("offers Save to Assets for a listed export that was never saved, without asking the server again", () => {
    vi.useFakeTimers();
    const fetch = vi.spyOn(globalThis, "fetch");
    render(null);
    vi.advanceTimersByTime(10_000);
    expect(button("Save to Assets")).toBeDefined();
    expect(fetch).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("renders nothing outside the cloud", () => {
    mode.cloud = false;
    render({ state: "completed", updatedAt: Date.now() });
    expect(host.textContent).toBe("");
  });
});
