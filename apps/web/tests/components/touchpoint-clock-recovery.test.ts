// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTouchpointLifecycle, type TouchpointLifecycleLoad } from "../../src/components/touchpoint-lifecycle";

const epoch = Date.parse("2030-01-01T00:00:00Z");
const value = { campaign: "bounded" };
type Answer = TouchpointLifecycleLoad<typeof value>;
const grant = (): Extract<Answer, { kind: "decision" }> => ({ kind: "decision", key: "same", value, validForMs: 60_000 });
const step = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const event = () => act(() => { window.dispatchEvent(new Event("focus")); });
const pending = () => {
  let resolve!: (answer: Answer) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Answer>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(epoch);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("OPEND-3378 wall-clock correction", () => {
  it("restores a wall-fenced grant when focus follows correction during a pending revalidation", async () => {
    const load = vi.fn().mockResolvedValueOnce(grant()).mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", offlineFallback: true, load }));
    await step();
    expect(result.current.current).toBe(value);
    vi.setSystemTime(epoch + 3_600_000);
    event();
    expect(result.current.current).toBeNull();
    vi.setSystemTime(epoch);
    event();
    await step(1_000);
    expect(result.current.current).toBe(value);
  });

  it("a failure during a forward jump preserves the recoverable grant", async () => {
    const request = pending();
    const load = vi.fn().mockResolvedValueOnce(grant()).mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
    await step();
    vi.setSystemTime(epoch + 3_600_000); event();
    expect(result.current.current).toBeNull(); // Conservative sleep/clock uncertainty fence.
    await act(async () => { request.reject(new Error("transport")); });
    vi.setSystemTime(epoch); event(); await step();
    expect(result.current.current).toBe(value);
  });

  it("a valid response during a forward jump mounts after correction without another grant", async () => {
    const request = pending();
    const load = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
    vi.setSystemTime(epoch + 3_600_000);
    await act(async () => { request.resolve(grant()); });
    expect(result.current.current).toBeNull();
    vi.setSystemTime(epoch); await step(1_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.current).toBe(value);
    expect(result.current.isCurrent(result.current.generation)).toBe(true);
  });

  it("an expiry callback delivered during a forward jump restores after correction", async () => {
    // Model a queued timer delivered while only wall time is ahead. Advancing
    // fake time by 60s would expire BOTH clocks and test a different condition.
    let expiry!: () => void;
    const timeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms?: number) => {
      if (ms === 60_000) expiry = callback;
      return timeout(callback, ms);
    }) as typeof setTimeout);
    const load = vi.fn().mockResolvedValueOnce(grant()).mockResolvedValue({ kind: "retain" });
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
    await step(); expect(expiry).toBeTypeOf("function");
    vi.setSystemTime(epoch + 3_600_000); act(() => { expiry(); });
    expect(result.current.current).toBeNull();
    vi.setSystemTime(epoch); await step(1_000);
    expect(result.current.current).toBe(value);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

it.each(["clear", "withdrawal", "identity", "disabled", "monotonic expiry"] as const)(
  "clock correction cannot undo %s while a response is suspended", async reason => {
    const request = pending();
    const load = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
    const { result, rerender } = renderHook(({ identity, enabled }) => useTouchpointLifecycle({ enabled, identity, load }),
      { initialProps: { identity: "A", enabled: true } });
    vi.setSystemTime(epoch + 3_600_000);
    await act(async () => { request.resolve(grant()); });
    expect(result.current.current).toBeNull();
    if (reason === "clear") act(() => result.current.clear());
    if (reason === "withdrawal") {
      load.mockRejectedValue(Object.assign(new Error("withdrawal"), { touchpointWithdrawal: true }));
      event(); await step();
    }
    if (reason === "identity") rerender({ identity: "B", enabled: true });
    if (reason === "disabled") rerender({ identity: "A", enabled: false });
    if (reason === "monotonic expiry") await step(60_000);
    vi.setSystemTime(epoch); await step(1_000);
    expect(result.current.current).toBeNull();
  },
);

it("unmount cancels the correction watcher and all lifecycle timers", async () => {
  const request = pending();
  const load = vi.fn().mockReturnValue(request.promise);
  const { unmount } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { request.resolve(grant()); });
  unmount(); expect(vi.getTimerCount()).toBe(0);
});

it("a backward jump cannot extend real authorization lifetime", async () => {
  const load = vi.fn().mockResolvedValueOnce(grant()).mockResolvedValue({ kind: "retain" });
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  await step(); vi.setSystemTime(epoch - 3_600_000);
  await step(59_999); expect(result.current.current).toBe(value);
  await step(1); expect(result.current.current).toBeNull();
  vi.setSystemTime(epoch); await step(1_000); expect(result.current.current).toBeNull();
});

it("a forward jump cannot spend the fast retry budget", async () => {
  const request = pending();
  const load = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
  renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { request.reject(new Error("transport")); });
  await step(999); expect(load).toHaveBeenCalledTimes(1);
  await step(1); expect(load).toHaveBeenCalledTimes(2);
});

it("a waiting boundary survives a forward jump followed by correction", async () => {
  const request = pending();
  const load = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
  renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { request.resolve({ kind: "waiting", retryAfterMs: 6_000 }); });
  vi.setSystemTime(epoch); await step(5_999); expect(load).toHaveBeenCalledTimes(1);
  await step(1); expect(load).toHaveBeenCalledTimes(2);
});

it("an active offline grant asks for reclamation at elapsed expiry and cannot recover on correction", async () => {
  let expire!: () => void;
  const timeout = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms?: number) => {
    if (ms === 60_000) expire = callback;
    return timeout(callback, ms);
  }) as typeof setTimeout);
  const load = vi.fn().mockResolvedValueOnce({ ...grant(), offlineRecovery: "announced" }).mockResolvedValue({ kind: "retain" });
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load, offlineFallback: true }));
  await step();
  expect(result.current.current).toBe(value);
  vi.setSystemTime(epoch + 3_600_000);
  act(() => { expire(); });
  await step();
  expect(load).toHaveBeenCalledTimes(2);
  vi.setSystemTime(epoch);
  await step(1_000);
  expect(result.current.current).toBeNull();
});

it("an offline reply that arrives already wall-expired is never suspended for clock recovery", async () => {
  const response = pending();
  const load = vi.fn().mockReturnValueOnce(response.promise);
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load, offlineFallback: true }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { response.resolve({ ...grant(), kind: "decision", key: "same", value, validForMs: 60_000, offlineRecovery: "announced" }); });
  expect(result.current.current).toBeNull();
  vi.setSystemTime(epoch);
  await step(60_000);
  expect(result.current.current).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
});

it("C5: retain received during a wall-only expiry restores only after correction", async () => {
  const response = pending();
  const load = vi.fn().mockResolvedValueOnce(grant()).mockReturnValueOnce(response.promise);
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  await step();
  vi.setSystemTime(epoch + 3_600_000);
  event();
  expect(result.current.current).toBeNull();
  await act(async () => { response.resolve({ kind: "retain" }); });
  expect(result.current.current).toBeNull();
  vi.setSystemTime(epoch);
  await step(1_000);
  expect(result.current.current).toBe(value);
  expect(load).toHaveBeenCalledTimes(2);
});

it.each(["browser-offline", "offline-fallback"] as const)(
  "C9: a sleep-like wall expiry in %s cannot resurrect after clock correction",
  async mode => {
    const online = vi.spyOn(navigator, "onLine", "get");
    const load = vi.fn().mockResolvedValueOnce({
      ...grant(), ...(mode === "offline-fallback" ? { offlineRecovery: "announced" } : {}),
    }).mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", offlineFallback: true, load }));
    await step();
    expect(result.current.current).toBe(value);
    if (mode === "browser-offline") online.mockReturnValue(false);
    vi.setSystemTime(epoch + 3_600_000);
    event();
    expect(result.current.current).toBeNull();
    vi.setSystemTime(epoch);
    await step(1_000);
    expect(result.current.current).toBeNull();
    if (mode === "browser-offline") expect(load).toHaveBeenCalledTimes(1);
  },
);

it("a suspended online grant does not keep a 1Hz watcher running for its lifetime", async () => {
  const timer = vi.spyOn(globalThis, "setTimeout");
  const response = pending();
  const load = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue({ kind: "retain" });
  renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 172_800_000);
  await act(async () => { response.resolve({ ...grant(), validForMs: 86_400_000 }); });
  // Move beyond the actual grant without advancing the monotonic clock.
  // The first response expired on the wall clock, but not on monotonic time.
  await step(10_000);
  expect(timer.mock.calls.filter(([, delay]) => delay === 1_000).length).toBeLessThanOrEqual(1);
});

it("a suspended online grant cannot recover after the browser goes offline", async () => {
  const response = pending();
  const load = vi.fn().mockReturnValueOnce(response.promise);
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load, offlineFallback: true }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { response.resolve(grant()); });
  expect(result.current.current).toBeNull();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  act(() => window.dispatchEvent(new Event("offline")));
  vi.setSystemTime(epoch);
  await step(1_000);
  expect(result.current.current).toBeNull();
});

it("a late correction recovers at the existing poll without a recurring fast watcher", async () => {
  const response = pending();
  const load = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue({ kind: "retain" });
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { response.resolve(grant()); });
  await step(5_000);
  expect(result.current.current).toBeNull();
  vi.setSystemTime(epoch + 5_000);
  await step(24_999);
  expect(result.current.current).toBeNull();
  await step(1);
  expect(result.current.current).toBe(value);
});

it("hiding suspends the quick clock watcher; returning observes a correction", async () => {
  const hidden = vi.spyOn(document, "hidden", "get");
  const response = pending();
  const load = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue({ kind: "retain" });
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { response.resolve(grant()); });
  hidden.mockReturnValue(true);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  vi.setSystemTime(epoch);
  await step(1_000);
  expect(result.current.current).toBeNull();
  hidden.mockReturnValue(false);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await step();
  expect(result.current.current).toBe(value);
});

it("a new valid decision replaces a suspended grant without carrying its recovery flag into offline fallback", async () => {
  const response = pending();
  const replacement = { campaign: "replacement" };
  const load = vi.fn().mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce({ ...grant(), key: "new", value: replacement, offlineValidForMs: 120_000 })
    .mockRejectedValueOnce(Object.assign(new Error("runtime unavailable"), { touchpointOfflineFallback: true, touchpointServerError: true }));
  const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", load, offlineFallback: true }));
  vi.setSystemTime(epoch + 3_600_000);
  await act(async () => { response.resolve(grant()); });
  expect(result.current.current).toBeNull();
  await step(30_000);
  expect(result.current.current).toBe(replacement);
  await step(30_000);
  expect(load).toHaveBeenCalledTimes(3);
  expect(result.current.current).toBe(replacement);
});

describe("clock recovery entering production offline fallback", () => {
  const offlineFailure = () => Object.assign(new Error("runtime unavailable"), { touchpointOfflineFallback: true });

  it("keeps a set-aside grant corrected before a failed revalidation for the next live retain", async () => {
    const request = pending();
    const load = vi.fn().mockResolvedValueOnce(grant()).mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", offlineFallback: true, load }));
    await step();
    vi.setSystemTime(epoch + 3_600_000);
    event();
    expect(result.current.current).toBeNull();
    vi.setSystemTime(epoch);
    await act(async () => { request.reject(offlineFailure()); });
    expect(result.current.current).toBeNull();
    event();
    await step();
    expect(load).toHaveBeenCalledTimes(3);
    expect(result.current.current).toBe(value);
  });

  it.each([false, true])("keeps a set-aside grant through its offline schedule only (expire before revalidation: %s)", async (expire) => {
    const request = pending();
    const load = vi.fn().mockResolvedValueOnce({ ...grant(), offlineValidForMs: 120_000 })
      .mockReturnValueOnce(request.promise).mockResolvedValue({ kind: "retain" });
    const { result } = renderHook(() => useTouchpointLifecycle({ enabled: true, identity: "A", offlineFallback: true, load }));
    await step();
    vi.setSystemTime(epoch + 70_000);
    event();
    expect(result.current.current).toBeNull();
    await act(async () => { request.reject(offlineFailure()); });
    expect(result.current.current).toBeNull();
    if (expire) {
      vi.setSystemTime(epoch + 120_000);
      // Observe expiry while the browser is offline, then correct the clock.
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      event();
      vi.setSystemTime(epoch + 70_000);
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    }
    event();
    await step();
    expect(load).toHaveBeenCalledTimes(3);
    expect(result.current.current).toBe(expire ? null : value);
  });
});
