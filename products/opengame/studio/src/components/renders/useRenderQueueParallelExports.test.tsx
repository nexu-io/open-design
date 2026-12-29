// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCachedCloudDisklessMode } from "../../utils/cloudRuntime";
import { blocksNewExport } from "./renderQueueState";
import { mountRenderQueue } from "./renderQueueTestHarness";

vi.mock("./useFfmpegStatus", () => ({
  useFfmpegStatus: () => ({ status: { ok: true }, checking: false, recheck: vi.fn() }),
  ffmpegInstallMessage: () => "FFmpeg is unavailable",
}));
vi.mock("../../telemetry/events", () => ({ trackStudioRenderStart: vi.fn() }));
vi.mock("../feedback/feedbackTrigger", () => ({ requestStudioFeedback: vi.fn() }));
vi.mock("../../telemetry/ioRecovery", () => ({ beginStudioIo: vi.fn(() => vi.fn()) }));

const { useRenderQueue } = await import("./useRenderQueue");
type ServerJob = { id: string; nativeJobId: string; filename: string; status: string; progress: number; createdAt: number; requestId?: string; workerActive?: boolean };

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
let queue: ReturnType<typeof mountRenderQueue> | null = null;
let history: ServerJob[];
let fetchMock: ReturnType<typeof vi.fn>;
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");

beforeEach(() => {
  history = [];
  localStorage.clear();
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} });
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const pathname = new URL(url, "http://localhost").pathname;
    if (pathname.endsWith("/renders")) return json({ renders: history });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const id = `native-${history.length + 1}`;
      history = [...history, { id, nativeJobId: id, filename: `${id}.mp4`, createdAt: 100 + history.length, status: "rendering", progress: 0, requestId: body.requestId }];
      return json({ jobId: id, filename: `${id}.mp4`, createdAt: 100 + history.length });
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  queue?.unmount();
  queue = null;
  setCachedCloudDisklessMode(null);
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("parallel cloud exports (OPEND-6731)", () => {
  it("submits a second explicit export while the first is still rendering in the cloud", async () => {
    setCachedCloudDisklessMode(true);
    history = [{ id: "first", nativeJobId: "first", filename: "first.mp4", createdAt: 1, status: "rendering", progress: 40, workerActive: true }];
    queue = mountRenderQueue(useRenderQueue); await act(async () => {});
    expect(queue.api().isRendering).toBe(true);
    expect(queue.api().exportBusy).toBe(false);

    await act(async () => { await queue!.api().startRender({}); });

    expect(posts()).toHaveLength(1);
    expect(queue.api().actionError).toBeNull();
    expect(queue.api().jobs.map(job => job.id).sort()).toEqual(["first", "native-2"]);
  });

  it("starts a separate cloud export past an unresolved record without rechecking it", async () => {
    setCachedCloudDisklessMode(true);
    history = [{ id: "old", nativeJobId: "old", filename: "old.mp4", createdAt: 1, status: "unknown", progress: 10, workerActive: false }];
    queue = mountRenderQueue(useRenderQueue); await act(async () => {});
    const historyReads = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/renders")).length;
    const readsBefore = historyReads();

    await act(async () => { await queue!.api().startRender({}); });

    expect(posts()).toHaveLength(1);
    expect(historyReads()).toBe(readsBefore);
  });

  it("still refuses a second export on a host that renders one at a time", async () => {
    setCachedCloudDisklessMode(false);
    history = [{ id: "first", nativeJobId: "first", filename: "first.mp4", createdAt: 1, status: "rendering", progress: 40, workerActive: true }];
    queue = mountRenderQueue(useRenderQueue); await act(async () => {});
    expect(queue.api().exportBusy).toBe(true);

    await act(async () => { await queue!.api().startRender({}); });

    expect(posts()).toHaveLength(0);
    expect(queue.api().actionError).toBe("An export is already in progress. Check the original task.");
  });
});

describe("blocksNewExport", () => {
  it("lets cloud server exports run side by side but keeps an in-tab browser render exclusive", () => {
    expect(blocksNewExport({ status: "rendering" }, true)).toBe(false);
    expect(blocksNewExport({ status: "cancelling" }, true)).toBe(false);
    expect(blocksNewExport({ status: "rendering", browserLocal: true }, true)).toBe(true);
    expect(blocksNewExport({ status: "rendering" }, false)).toBe(true);
    expect(blocksNewExport({ status: "unknown" }, false)).toBe(false);
    expect(blocksNewExport({ status: "complete", browserLocal: true }, true)).toBe(false);
  });
});
