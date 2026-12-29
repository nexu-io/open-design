// @vitest-environment happy-dom
import { createServer } from "node:http";
import { EventSource as HttpEvents } from "undici";
import { describe, expect, it, vi } from "vitest";
import {
  clipHasSound,
  normalizeRequestBody,
  normalizeToastText,
  requestNormalizePlan,
} from "./clipMenuNormalize";
import type { TimelineElement } from "../store/timelineElement";

const clip = (over: Partial<TimelineElement>): TimelineElement => ({
  id: "vo",
  tag: "audio",
  start: 0,
  duration: 4,
  track: 0,
  ...over,
});

describe("clipHasSound", () => {
  it("is true for audio and for a video with sound, false for silent or muted video", () => {
    expect(clipHasSound(clip({}))).toBe(true);
    expect(clipHasSound(clip({ tag: "video", hasAudio: true }))).toBe(true);
    expect(clipHasSound(clip({ tag: "video", hasAudio: false }))).toBe(false);
    expect(clipHasSound(clip({ tag: "video", hasAudio: true, muted: true }))).toBe(false);
    expect(clipHasSound(clip({ tag: "img" }))).toBe(false);
  });
});

describe("normalizeRequestBody", () => {
  it("sends the played source window and the current gain", () => {
    const body = normalizeRequestBody(
      clip({ domId: "a-roll", playbackStart: 2, playbackRate: 2, volume: 0.5, duration: 3 }),
      "talk.mp4",
    );
    expect(body).toEqual({
      id: "a-roll",
      src: "talk.mp4",
      mediaStart: 2,
      duration: 3,
      playbackRate: 2,
      volume: 0.5,
    });
  });
});

describe("normalizeToastText", () => {
  it("names the target and the change", () => {
    expect(
      normalizeToastText({
        targetLufs: -16,
        projectedLufs: -16,
        volume: 1.44,
        changeDb: 3.2,
        limitedBy: null,
      }),
    ).toBe("Estimated loudness: −16 LUFS (+3.2 dB).");
  });

  it("says so when a limit held it back", () => {
    expect(
      normalizeToastText({
        targetLufs: -16,
        projectedLufs: -18.4,
        volume: 4,
        changeDb: 12,
        limitedBy: "gain-ceiling",
      }),
    ).toBe("Estimated loudness: −18.4 LUFS (+12.0 dB); gain limit prevents reaching target.");
  });

  it("does not call a reduction a raise or mistake a rounded value for reaching target", () => {
    expect(normalizeToastText({ targetLufs: -16, projectedLufs: -16.04, volume: 0.5, changeDb: -6, limitedBy: "true-peak" }))
      .toBe("Estimated loudness: −16 LUFS (−6.0 dB); peak protection prevents reaching target.");
  });
});

describe("requestNormalizePlan", () => {
  it("rejects an invalid measurement rather than producing a success result", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ plan: {
      targetLufs: -16, projectedLufs: null, volume: 2, changeDb: 6, limitedBy: null,
    } }));
    await expect(requestNormalizePlan("p1", clip({ src: "assets/vo.wav" }), fetchImpl)).rejects.toThrow("Could not measure this clip");
  });
  it("posts the project-relative source and returns the plan", async () => {
    const plan = { targetLufs: -16, projectedLufs: -16, volume: 2, changeDb: 6, limitedBy: null };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ plan }));
    const origin = window.location.origin;
    const el = clip({ src: `${origin}/api/projects/p1/preview/assets/vo.wav` });
    await expect(requestNormalizePlan("p1", el, fetchImpl)).resolves.toEqual(plan);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("/api/projects/p1/loudness/normalize");
    expect(JSON.parse(String(init?.body))).toEqual(
      expect.objectContaining({ src: "assets/vo.wav" }),
    );
  });

  it("surfaces the server's reason", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "#vo is silent" }, { status: 422 }),
    );
    await expect(
      requestNormalizePlan("p1", clip({ src: "assets/vo.wav" }), fetchImpl),
    ).rejects.toThrow(/silent/);
  });
});

it("pauses loudness snapshot reads while hidden and resumes only until aborted", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const setHidden = (value: boolean) => {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const opened = vi.fn();
  vi.stubGlobal("EventSource", class extends EventTarget {
    constructor() { super(); opened(); }
    close() {}
  });
  const controller = new AbortController();
  const pending = Promise.allSettled([requestNormalizePlan("p1", clip({ src: "a.wav" }),
    async () => Response.json({ jobId: "j" }, { status: 202 }), controller.signal)]);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toHaveBeenCalledTimes(1);
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveBeenCalledTimes(1);
    setHidden(false);
    expect(opened).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(15_000);
    expect(opened).toHaveBeenCalledTimes(3);
    setHidden(true);
    vi.advanceTimersByTime(43_000); // Includes the final snapshot at 117 seconds.
    expect(opened).toHaveBeenCalledTimes(3);
    controller.abort();
    expect(await pending).toMatchObject([{ status: "rejected" }]);
    setHidden(false);
    vi.advanceTimersByTime(15_000);
    expect(opened).toHaveBeenCalledTimes(3);
  } finally {
    controller.abort();
    hidden.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("recovers a missed completion snapshot and reconnects after a real SSE disconnect", async () => {
  let connections = 0;
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (++connections === 1) return res.end('retry: 20\nevent: progress\ndata: {"state":"running"}\n\n');
    const measured = { mediaStart: 0, duration: 4, playbackRate: 1, volume: 1 };
    const result = { clip: measured, targetLufs: -16, projectedLufs: -16, changeDb: 6, volume: 1, limitedBy: null };
    res.write(`event: progress\ndata: ${JSON.stringify({ state: connections === 2 ? "running" : "completed", result })}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  vi.stubGlobal("EventSource", class extends HttpEvents {
    constructor(url: string) { super(`http://127.0.0.1:${address.port}${url}`); }
  });
  const controller = new AbortController();
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pending = Promise.allSettled([requestNormalizePlan("p1", clip({ src: "a.wav" }),
      async () => Response.json({ jobId: "j" }, { status: 202 }), controller.signal)]);
    await vi.waitFor(() => expect(connections).toBe(2), { timeout: 3000 });
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => expect(connections).toBe(3));
    expect(await pending).toMatchObject([{ status: "fulfilled", value: { volume: 1 } }]);
  } finally {
    controller.abort();
    server.closeAllConnections();
    server.close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
