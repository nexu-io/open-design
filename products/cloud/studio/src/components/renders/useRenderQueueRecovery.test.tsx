// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiUrl } from "../../../../shared/api-paths";
import { setCachedCloudDisklessMode } from "../../utils/cloudRuntime";
import { mountRenderQueue } from "./renderQueueTestHarness";

vi.mock("./useFfmpegStatus", () => ({
  useFfmpegStatus: () => ({ status: { ok: true }, checking: false, recheck: vi.fn() }),
  ffmpegInstallMessage: () => "FFmpeg is unavailable",
}));
vi.mock("../../telemetry/events", () => ({ trackStudioRenderStart: vi.fn() }));
vi.mock("../feedback/feedbackTrigger", () => ({ requestStudioFeedback: vi.fn() }));
vi.mock("../../telemetry/ioRecovery", () => ({ beginStudioIo: vi.fn(() => vi.fn()) }));

const { useRenderQueue } = await import("./useRenderQueue");
const { requestStudioFeedback } = await import("../feedback/feedbackTrigger");
const { beginStudioIo } = await import("../../telemetry/ioRecovery");
type ServerJob = { id: string; nativeJobId: string; filename: string; status: string; progress: number; createdAt: number; requestId?: string; workerActive?: boolean };

class ProgressStream {
  static instances: ProgressStream[] = [];
  onerror: (() => void) | null = null;
  listeners = new Map<string, (event: { data: string }) => void>();
  closed = false;
  constructor(readonly url: string) { ProgressStream.instances.push(this); }
  addEventListener(type: string, listener: (event: { data: string }) => void) { this.listeners.set(type, listener); }
  close() { this.closed = true; }
  progress(value: object) { this.listeners.get("progress")?.({ data: JSON.stringify(value) }); }
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
let queue: ReturnType<typeof mountRenderQueue> | null = null;
let history: ServerJob[];
let cancelResponse: Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  history = [];
  ProgressStream.instances = [];
  cancelResponse = Promise.resolve(json({ status: "cancelling" }));
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("EventSource", ProgressStream);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const pathname = new URL(url, "http://localhost").pathname;
    if (pathname.endsWith("/renders")) return json({ renders: history });
    if (pathname.endsWith("/cancel")) return cancelResponse;
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      history = [{ id: "native-1", nativeJobId: "native-1", filename: "Same title.mp4", createdAt: 100, status: "rendering", progress: 10, requestId: body.requestId }];
      return json({ jobId: "native-1", filename: "Same title.mp4", createdAt: 100 });
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  queue?.unmount();
  queue = null;
  document.body.innerHTML = "";
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const latest = () => ProgressStream.instances.at(-1)!;
async function disconnect() {
  await act(async () => { latest().onerror?.(); });
}

async function start() {
  queue = mountRenderQueue(useRenderQueue);
  await act(async () => { await queue!.api().startRender({}); });
  return queue;
}

describe("export attempt recovery", () => {
  it("keeps the accepted native attempt ID instead of using its output filename", async () => {
    const mounted = await start();
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", nativeJobId: "native-1", filename: "Same title.mp4" });
  });

  it("keeps a disconnected task active until history finds its completed result without exporting again", async () => {
    const mounted = await start();
    act(() => { ProgressStream.instances.at(-1)!.onerror?.(); });
    expect(mounted.api().jobs[0].status).toBe("rendering");
    expect(requestStudioFeedback).not.toHaveBeenCalledWith(expect.objectContaining({ reason: "render_failed" }));
    history[0] = { ...history[0], status: "complete", progress: 100 };
    await act(async () => { await mounted.api().reloadRenders(); });
    expect(mounted.api().jobs).toHaveLength(1);
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "complete" });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each(["truncated receipt", "server error", "missing identity"])("retains an accepted request after %s", async mode => {
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const response = await real(url, init);
      if (init?.method !== "POST") return response;
      history[0] = { ...history[0], status: "complete", progress: 100 };
      return mode === "server error" ? json({ error: "Persistence failed" }, 500)
        : mode === "missing identity" ? json({}) : new Response('{"jobId":');
    });
    const mounted = await start();
    expect(mounted.api().jobs[0]).toMatchObject({ status: "unknown", requestId: expect.any(String) });
    await act(async () => { await mounted.api().reloadRenders(); });
    expect(mounted.api().jobs).toHaveLength(1);
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "complete" });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("merges a late acceptance receipt into history without duplicating or reverting a completed task", async () => {
    let acknowledge!: (response: Response) => void;
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const response = await real(url, init);
      if (init?.method !== "POST") return response;
      history[0] = { ...history[0], status: "complete", progress: 100 };
      return new Promise<Response>(resolve => { acknowledge = resolve; });
    });
    queue = mountRenderQueue(useRenderQueue);
    let pending!: Promise<string | void>;
    await act(async () => { pending = queue!.api().startRender({}); });
    await act(async () => { await queue!.api().reloadRenders(); });
    await act(async () => { acknowledge(json({ jobId: "native-1", filename: "Same title.mp4" })); await pending; });
    expect(queue.api().jobs).toHaveLength(1);
    expect(queue.api().jobs[0]).toMatchObject({ id: "native-1", status: "complete" });
  });

  it("restores cancelled and running attempts after remount, even when their filenames match", async () => {
    history = [
      { id: "old", nativeJobId: "old", filename: "Same title.mp4", createdAt: 1, status: "cancelled", progress: 9 },
      { id: "new", nativeJobId: "new", filename: "Same title.mp4", createdAt: 2, status: "rendering", progress: 30 },
    ];
    queue = mountRenderQueue(useRenderQueue);
    await act(async () => {});
    expect(queue.api().jobs.map(job => [job.id, job.status])).toEqual([["old", "cancelled"], ["new", "rendering"]]);
    expect(queue.api().isRendering).toBe(true);
    expect(ProgressStream.instances.some(stream => stream.url.includes("new"))).toBe(true);
  });

  it("releases the editor lock after an access failure while rechecking before a new export", async () => {
    const mounted = await start();
    fetchMock.mockResolvedValueOnce(json({}, 403));
    await disconnect();
    expect(mounted.api().jobs[0].status).toBe("unknown");
    expect(mounted.api().isRendering).toBe(false);
    // Starting another export rechecks server history first and refuses a duplicate while the worker is still active.
    await act(async () => { await mounted.api().startRender({}); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(mounted.api().isRendering).toBe(true);
    // Once the server confirms no active worker, the editor stays unlocked and a separate export proceeds cleanly.
    history[0] = { ...history[0], status: "unknown", workerActive: false };
    await act(async () => { await mounted.api().recheckRender("native-1"); });
    expect(mounted.api().isRendering).toBe(false);
    expect(mounted.api().jobs[0].status).toBe("unknown");
    fetchMock.mockResolvedValueOnce(json({ renders: history })).mockResolvedValueOnce(json({ jobId: "native-2", filename: "Another.mp4" }));
    await act(async () => { await mounted.api().startRender({}); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
    expect(mounted.api().jobs).toHaveLength(2);
    expect(mounted.api().jobs.find(job => job.id === "native-1")?.status).toBe("unknown");
  });

  it("marks a 404/missing native task as requestNotFound on recheck and allows removing it or exporting again", async () => {
    const mounted = await start();
    fetchMock.mockResolvedValueOnce(json({}, 401));
    await disconnect();
    expect(mounted.api().isRendering).toBe(false);
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", nativeJobId: "native-1", status: "unknown" });
    history = [];
    await act(async () => { await mounted.api().recheckRender("native-1"); });
    expect(mounted.api().isRendering).toBe(false);
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "unknown", workerActive: false, requestNotFound: true });
    // Removing a confirmed-missing unknown task clears it locally without failing on DELETE.
    await act(async () => { await mounted.api().deleteRender("native-1"); });
    expect(mounted.api().jobs).toHaveLength(0);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
  });

  it("cancels a disconnected task via /cancel and converges cleanly when /cancel returns cancelled", async () => {
    const mounted = await start();
    await disconnect();
    expect(mounted.api().isRendering).toBe(true);
    cancelResponse = Promise.resolve(json({ status: "cancelled", workerActive: false }));
    await act(async () => { await mounted.api().cancelRender("native-1"); });
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "cancelled", workerActive: false });
    expect(mounted.api().isRendering).toBe(false);
  });

  it("marks a disconnected task as requestNotFound without locking the editor when /cancel returns 404", async () => {
    const mounted = await start();
    await disconnect();
    expect(mounted.api().isRendering).toBe(true);
    cancelResponse = Promise.resolve(new Response(null, { status: 404 }));
    await act(async () => { await mounted.api().cancelRender("native-1"); });
    expect(mounted.api().jobs[0]).toMatchObject({
      id: "native-1",
      status: "unknown",
      workerActive: false,
      requestNotFound: true,
    });
    expect(mounted.api().isRendering).toBe(false);
  });

  it("rechecks an inactive unknown and refuses a separate export if the original worker is now active", async () => {
    history = [{ id: "old", nativeJobId: "old", filename: "old.mp4", createdAt: 1, status: "unknown", progress: 10, workerActive: false }];
    queue = mountRenderQueue(useRenderQueue); await act(async () => {});
    expect(queue.api().isRendering).toBe(false);
    history[0] = { ...history[0], status: "rendering", workerActive: true };
    await act(async () => { await queue!.api().startRender({}); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(queue.api().isRendering).toBe(true);
  });

  it("does not submit a separate export when the original task cannot be checked", async () => {
    history = [{ id: "old", nativeJobId: "old", filename: "old.mp4", createdAt: 1, status: "unknown", progress: 10, workerActive: false }];
    queue = mountRenderQueue(useRenderQueue); await act(async () => {});
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await act(async () => { await queue!.api().startRender({}); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(queue.api().jobs[0].status).toBe("unknown");
  });

  it("provides reload guidance after a client-only receipt cannot be found while keeping the editor unlocked", async () => {
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => init?.method === "POST" ? Promise.reject(new TypeError("lost")) : real(url, init));
    const mounted = await start();
    expect(mounted.api().jobs[0].requestNotFound).toBeUndefined();
    expect(mounted.api().isRendering).toBe(false);
    await act(async () => { await mounted.api().recheckRender(mounted.api().jobs[0].id); });
    expect(mounted.api().jobs[0]).toMatchObject({ status: "unknown", workerActive: false, requestNotFound: true });
    expect(mounted.api().isRendering).toBe(false);
  });

  it("shows cancelling until the renderer confirms a terminal state", async () => {
    const mounted = await start();
    let finish!: (response: Response) => void;
    cancelResponse = new Promise(resolve => { finish = resolve; });
    let cancel!: Promise<void>;
    await act(async () => { cancel = mounted.api().cancelRender("native-1"); });
    expect(mounted.api().jobs[0].status).toBe("cancelling");
    await act(async () => { finish(json({ status: "cancelling" })); await cancel; });
    act(() => { ProgressStream.instances.at(-1)!.progress({ status: "cancelled", progress: 10 }); });
    expect(mounted.api().jobs[0].status).toBe("cancelled");
  });

  it("does not let a late cancel acknowledgement undo a completed result", async () => {
    const mounted = await start();
    let finish!: (response: Response) => void;
    cancelResponse = new Promise(resolve => { finish = resolve; });
    let cancel!: Promise<void>;
    await act(async () => { cancel = mounted.api().cancelRender("native-1"); });
    act(() => { ProgressStream.instances.at(-1)!.progress({ status: "complete", progress: 100 }); });
    await act(async () => { finish(json({ status: "cancelling" })); await cancel; });
    expect(mounted.api().jobs[0].status).toBe("complete");
  });

  it("recovers a lost response by request identity without resubmitting", async () => {
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        await real(url, init);
        history[0] = { ...history[0], status: "complete", progress: 100 };
        throw new TypeError("Response lost");
      }
      return real(url, init);
    });
    const mounted = await start();
    expect(mounted.api().jobs[0].status).toBe("unknown");
    await act(async () => { await mounted.api().reloadRenders(); });
    expect(mounted.api().jobs).toHaveLength(1);
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "complete" });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("counts only manual rechecks and treats a known failed task as a successful lookup", async () => {
    const mounted = await start();
    expect(beginStudioIo).not.toHaveBeenCalled();
    history[0] = { ...history[0], status: "failed" };
    await act(async () => { await mounted.api().recheckRender("native-1"); });
    expect(beginStudioIo).toHaveBeenCalledExactlyOnceWith("recheck_render");
    expect(vi.mocked(beginStudioIo).mock.results[0].value).toHaveBeenCalledWith({ outcome: "success", state_after: "failed" });
  });

  it("accepts rapid repeat clicks only once", async () => {
    queue = mountRenderQueue(useRenderQueue);
    await act(async () => { await Promise.all([queue!.api().startRender({}), queue!.api().startRender({})]); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(queue.api().jobs).toHaveLength(1);
  });
});

describe("render progress reconnection", () => {
  beforeEach(() => {
    setCachedCloudDisklessMode(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  const snapshot = { status: "rendering", progress: 37, stage: "encoding" };

  it.each(["stream", "poll", "history", "receipt"])("stops an invalid GIF once via %s and throttles repeated clicks", async via => {
    queue = mountRenderQueue(useRenderQueue);
    await act(async () => {});
    const submit = () => act(async () => { await queue!.api().startRender({ format: "gif" }); });
    const failure = { status: "failed", errorCode: "INVALID_PROJECT" };
    if (via === "receipt") fetchMock.mockResolvedValueOnce(json({ jobId: "native-1", ...failure }));
    await submit();
    await submit();
    if (via !== "receipt") {
      await advance(2_000);
      if (via === "poll") {
        fetchMock.mockResolvedValueOnce(json({ job: { id: "native-1", state: "failed", errorCode: "INVALID_PROJECT" } }));
        await disconnect();
      } else if (via === "history") {
        fetchMock.mockResolvedValueOnce(json({ renders: [{ ...history[0], ...failure }] }));
        await act(async () => { await queue!.api().reloadRenders(); });
      } else {
        act(() => latest().progress({ errorCode: failure.errorCode }));
      }
      expect(latest().closed).toBe(true);
      act(() => latest().progress(failure));
      await disconnect();
    }
    await submit();
    await advance(60_000);
    expect(queue.api().jobs).toMatchObject([failure]);
    expect(requestStudioFeedback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: "render_failed" }));
    expect(ProgressStream.instances).toHaveLength(via === "receipt" ? 0 : 1);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("/exports/"))).toHaveLength(via === "poll" ? 1 : 0);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("shows a rejected invalid GIF without adding an attempt and allows a different composition", async () => {
    queue = mountRenderQueue(useRenderQueue);
    await act(async () => {});
    fetchMock.mockResolvedValueOnce(json({ code: "INVALID_PROJECT", applied: false }, 422));
    await act(async () => { await queue!.api().startRender({ format: "gif" }); });
    expect(queue.api().actionError).toContain("Fix the composition");
    expect(queue.api().jobs).toEqual([]);
    await act(async () => { await queue!.api().startRender({ format: "gif" }); });
    expect(ProgressStream.instances).toHaveLength(0);
    await act(async () => { await queue!.api().startRender({ format: "gif", composition: "other.html" }); });
    expect(ProgressStream.instances).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
    await advance(5_000);
    await act(async () => { await queue!.api().startRender({ format: "gif" }); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(3);
  });

  it.each(["no event", "unchanged replay", "local snapshots every 500 ms"])("backs off for five retries with %s, then lets Recheck resume the original job", async mode => {
    const local = mode === "local snapshots every 500 ms";
    if (local) setCachedCloudDisklessMode(false);
    const mounted = await start();
    const original = latest();
    act(() => original.progress(snapshot));
    for (const delay of [1_000, 2_000, 4_000, 8_000, 15_000]) {
      const previous = latest();
      if (!local) fetchMock.mockResolvedValueOnce(json({ job: { id: "native-1", state: "running" } }));
      await disconnect();
      expect(previous.closed).toBe(true);
      expect(mounted.api().jobs[0]).toMatchObject({ status: "rendering", progress: 37 });
      await advance(delay + 124);
      expect(latest()).toBe(previous);
      await advance(1);
      expect(latest()).not.toBe(previous);
      expect(latest().url).toBe(original.url);
      if (mode !== "no event") act(() => latest().progress(snapshot));
      if (local) {
        for (let i = 0; i < 3; i++) {
          await advance(500);
          act(() => latest().progress(snapshot));
        }
      }
    }
    await advance(100);
    await disconnect();
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "unknown", progressPaused: true, progress: 37, lastCheckedAt: Date.now() });
    await act(async () => { await mounted.api().reloadRenders({ silent: true }); });
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(6);
    await act(async () => { await mounted.api().recheckRender("native-1"); });
    expect(mounted.api().jobs[0].status).toBe("rendering");
    expect(ProgressStream.instances).toHaveLength(7);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([{ progress: 38 }, { stage: "saving" }])("resets backoff and updates the replay baseline on %o", async change => {
    await start();
    act(() => latest().progress(snapshot));
    await disconnect();
    await advance(1_125);
    act(() => latest().progress(snapshot));
    await advance(500);
    const changed = { ...snapshot, ...change };
    act(() => latest().progress(changed));
    await disconnect();
    await advance(1_125);
    expect(ProgressStream.instances).toHaveLength(3);
    act(() => latest().progress(changed));
    await disconnect();
    await advance(2_124);
    expect(ProgressStream.instances).toHaveLength(3);
    await advance(1);
    expect(ProgressStream.instances).toHaveLength(4);
  });

  it.each([19_999, 20_000, 20_001])("measures stability from the first replay after %i ms", async elapsed => {
    await start();
    act(() => latest().progress(snapshot));
    await disconnect();
    await advance(1_125);
    act(() => latest().progress(snapshot));
    await advance(19_500);
    act(() => latest().progress(snapshot));
    await advance(elapsed - 19_500);
    await disconnect();
    await advance(1_125);
    expect(ProgressStream.instances).toHaveLength(elapsed < 20_000 ? 2 : 3);
  });

  it("resets the delay on progress and ignores late callbacks from the previous source", async () => {
    await start();
    const stale = latest();
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await disconnect();
    await advance(1_125);
    act(() => {
      stale.progress({ status: "complete" });
      stale.onerror?.();
      latest().progress({ progress: 40 });
    });
    expect(queue!.api().jobs[0]).toMatchObject({ status: "rendering", progress: 40 });
    fetchMock.mockResolvedValueOnce(json({}, 503));
    await disconnect();
    await advance(1_125);
    expect(ProgressStream.instances).toHaveLength(3);
  });

  it.each(["complete", "failed", "cancelled"])("finishes on a first replayed %s snapshot and never reconnects", async status => {
    const mounted = await start();
    await disconnect();
    await advance(1_125);
    expect(ProgressStream.instances).toHaveLength(2);
    act(() => latest().progress({ status, progress: 100, durationMs: 500 }));
    expect(latest().closed).toBe(true);
    expect(mounted.api().jobs[0]).toMatchObject({ status, progress: 100 });
    await disconnect();
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("/exports/"))).toHaveLength(1);
  });

  it.each([401, 403, 404])("stops after HTTP %i and keeps the attempt for manual checking", async code => {
    const mounted = await start();
    fetchMock.mockResolvedValueOnce(json({}, code));
    await disconnect();
    expect(fetchMock).toHaveBeenCalledWith(apiUrl("exports/native-1"), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(mounted.api().jobs[0]).toMatchObject({ id: "native-1", status: "unknown", lastCheckedAt: Date.now(), requestNotFound: code === 404 });
    expect(mounted.api().isRendering).toBe(false);
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(1);
  });

  it("uses a completed cloud status response immediately, including the file and archive", async () => {
    const mounted = await start();
    const archive = { state: "completed", assetId: "asset", updatedAt: 100 };
    fetchMock.mockResolvedValueOnce(json({ job: {
      id: "native-1", state: "completed", progress: 100, outputName: "finished.mp4", durationMs: 321, s3Key: "result", archive,
    } }));
    await disconnect();
    expect(mounted.api().jobs[0]).toMatchObject({
      status: "complete", filename: "finished.mp4", progress: 100, fileAvailable: true, durationMs: 321, archive,
    });
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(1);
  });

  it("uses local history to recover a terminal result by task ID", async () => {
    setCachedCloudDisklessMode(false);
    const mounted = await start();
    history[0].status = "failed";
    await disconnect();
    expect(mounted.api().jobs[0].status).toBe("failed");
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(1);
  });

  it.each(["unmount", "switch project", "cancel"])("cleans up the retry and pending lookup on %s", async action => {
    const mounted = await start();
    let finish!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
    await disconnect();
    const signal = fetchMock.mock.calls.at(-1)![1].signal;
    if (action === "unmount") {
      mounted.unmount();
      queue = null;
    } else if (action === "switch project") {
      history = [];
      await act(async () => { mounted.switchProject("next"); });
    } else {
      cancelResponse = Promise.resolve(json({ status: "cancelled" }));
      await act(async () => { await mounted.api().cancelRender("native-1"); });
    }
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    finish(json({ job: { id: "native-1", state: "completed" } }));
    await advance(60_000);
    expect(ProgressStream.instances).toHaveLength(1);
    if (action === "switch project") expect(mounted.api().jobs).toEqual([]);
    if (action === "cancel") expect(mounted.api().jobs[0].status).toBe("cancelled");
  });
});
