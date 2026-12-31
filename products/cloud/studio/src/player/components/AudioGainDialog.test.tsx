// @vitest-environment happy-dom
import { mediaJobProgressUrl } from "../../components/studioMediaJobs";
import { whileScriptWrites } from "../previewReloading";
import { setCachedCloudDisklessMode } from "../../utils/cloudRuntime";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audioGainToDb } from "@hyperframes/core/audio-gain";
import { createHappyDomRootHarness } from "./testRootHarness";
import { AudioGainDialog } from "./AudioGainDialog";
import { usePlayerStore } from "../store/playerStore";
import type { TimelineElement } from "../store/timelineElement";

const onNotice = vi.fn();
const setQuiet = vi.fn(async () => {});
const setMany = vi.fn(
  async (_edits: ReadonlyArray<{ value: string | null }>, _attr: string, _label: string) => {},
);

vi.mock("../../contexts/StudioContext", () => ({
  useStudioShellContextOptional: () => null,
}));
vi.mock("../../contexts/TimelineEditContext", () => ({
  useTimelineEditContextOptional: () => ({
    onSetElementAttributeQuiet: setQuiet,
    onSetElementsAttributeQuiet: setMany,
    onNotice,
  }),
}));

const harness = createHappyDomRootHarness();
const clip = (id: string, extra: Partial<TimelineElement> = {}): TimelineElement => ({
  id,
  tag: "audio",
  start: 0,
  duration: 2,
  track: 0,
  src: `${id}.wav`,
  ...extra,
});

function stubPeaks(peaks: Record<string, number[]>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const name = Object.keys(peaks).find((key) => String(url).includes(`/peaks/${key}.wav`));
      return name
        ? Response.json({ binSeconds: 1, bins: peaks[name] })
        : new Response("", { status: 404 });
    }),
  );
}

function open(elements: TimelineElement[]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  act(() => harness.mount(host).render(<AudioGainDialog elements={elements} onClose={() => {}} />));
}

const row = (text: string) =>
  [...document.querySelectorAll("label")].find((label) => label.textContent?.startsWith(text));
const choose = (text: string) =>
  act(() => row(text)?.querySelector<HTMLInputElement>("input[type=radio]")?.click());
function typeDb(text: string, value: string) {
  const input = row(text)?.querySelector<HTMLInputElement>('[data-slot="input-number-group"] input');
  if (!input) throw new Error(`no field for ${text}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const ok = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "OK");
const peakText = () => document.querySelector("[data-testid='audio-gain-peak']")?.textContent;

beforeEach(() => {
  usePlayerStore.getState().beginTimelineSession("p1");
  vi.clearAllMocks();
});
afterEach(() => { setCachedCloudDisklessMode(null); vi.unstubAllGlobals(); });

describe("AudioGainDialog", () => {
  it.each(["completed", "failed", "no reading", "cancel", "edit", "selection", "undo", "project", "closed", "timeout", "old API", "old worker", "wrong window"] as const)(
    "handles cloud loudness measurement (%s)", async (outcome) => {
      setCachedCloudDisklessMode(true);
      const deadline = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
      const streams: EventTarget[] = [];
      const close = vi.fn();
      vi.stubGlobal("EventSource", class extends EventTarget {
        static CLOSED = 2;
        readyState = 0;
        set onerror(handler: EventListener) { this.addEventListener("error", handler); }
        close = close;
        constructor(public url: string) { super(); streams.push(this); }
      });
      const post = vi.fn(async (_url: string, init: RequestInit) =>
        Response.json({ jobId: JSON.parse(String(init.body)).sourcePath }, { status: 202 }));
      vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
        url.includes("/peaks/") ? Response.json({ bins: [1], binSeconds: 1 }) : post(url, init));
      const a = clip("a", { volume: 0.5, playbackStart: 3, playbackRate: 2 }), b = clip("b");
      const root = harness.mount(document.createElement("div"));
      const render = (elements: TimelineElement[]) =>
        root.render(<AudioGainDialog elements={elements} onClose={() => root.render(null)} />);
      act(() => render([a, b]));
      choose("Normalize loudness");
      const button = ok()!;
      await act(async () => { button.click(); button.click(); });
      expect(timeout).toHaveBeenCalledWith(120_000);
      timeout.mockRestore();
      expect(button.disabled).toBe(true);
      expect(button.textContent).toContain("measuring");
      expect(post).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(post.mock.calls[0]?.[1].body))).toEqual({
        sourcePath: "a.wav", clip: { mediaStart: 3, duration: 2, playbackRate: 2, volume: 0.5 },
      });
      expect(streams[0]).toMatchObject({ url: mediaJobProgressUrl("a.wav", "p1") });
      const measured = post.mock.calls.map(([, init]) => JSON.parse(String(init.body)).clip);
      if (outcome === "old API") measured[1] = undefined;
      if (outcome === "wrong window") measured[1].mediaStart++;
      const noReading = "FFmpeg did not report integrated loudness for this audio stream";
      const error = outcome === "no reading" ? noReading : "FFmpeg failed at /private/file.wav";
      const complete = (stream: EventTarget, state: string) => stream.dispatchEvent(
        new MessageEvent("progress", { data: JSON.stringify({ state, error, result: {
          clip: outcome === "old worker" ? undefined : measured[streams.indexOf(stream)],
          targetLufs: -16, projectedLufs: -16, volume: 2, changeDb: 6, limitedBy: null,
        } }) }));
      await act(async () => {
        streams[0]!.dispatchEvent(new Event("error"));
        complete(streams[0]!, "completed");
      });
      expect(setMany).not.toHaveBeenCalled();
      if (outcome === "project") act(() => usePlayerStore.getState().beginTimelineSession("p2"));
      if (outcome === "timeout") await act(async () => deadline.abort());
      if (outcome === "closed") await act(async () => {
        Object.assign(streams[1]!, { readyState: 2 }).dispatchEvent(new Event("error"));
      });
      if (outcome === "cancel") act(() => { button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      if (outcome === "edit") act(() => render([{ ...a, volume: 1 }, b]));
      if (outcome === "undo") await act(async () => whileScriptWrites(async () => {}));
      if (outcome === "selection") act(() => usePlayerStore.setState({ selectedElementId: "other" }));
      await act(async () => { complete(streams[1]!, ["failed", "no reading"].includes(outcome) ? "failed" : "completed"); });
      expect(close).toHaveBeenCalledTimes(2);
      expect(setQuiet).not.toHaveBeenCalled();
      if (outcome === "completed") {
        expect(setMany).toHaveBeenCalledOnce();
        expect(setMany).toHaveBeenCalledWith([{ element: a, value: "2" }, { element: b, value: "2" }],
          "data-volume", "Normalize loudness");
      } else expect(setMany).not.toHaveBeenCalled();
      if (outcome === "no reading") expect(onNotice).toHaveBeenCalledExactlyOnceWith(noReading, "error");
      if (["failed", "old API", "old worker", "wrong window"].includes(outcome)) {
        expect(onNotice).toHaveBeenCalledExactlyOnceWith("Could not measure this clip", "error");
      }
      if (["failed", "closed", "timeout"].includes(outcome)) expect(ok()?.disabled).toBe(false);
    },
  );

  it("shows the selection's peak amplitude at the clips' current gain", async () => {
    stubPeaks({ pk1: [0.25, 0.5] });
    open([clip("pk1", { volume: 2 })]);
    await vi.waitFor(() => expect(peakText()).toBe("Peak Amplitude: 0.0 dB"));
  });

  it("reflects remote gain in an open dialog until the user edits that field", () => {
    stubPeaks({});
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = harness.mount(host);
    const update = (volume: number) => act(() => root.render(<AudioGainDialog elements={[clip("remote", { volume })]} onClose={() => {}} />));
    const value = () => row("Set Gain to")?.querySelector<HTMLInputElement>('[data-slot="input-number-group"] input')?.value;
    update(1);
    update(0.5);
    expect(value()).toBe("-6");
    choose("Set Gain to");
    typeDb("Set Gain to", "");
    expect(value()).toBe("");
    typeDb("Set Gain to", "-3");
    update(0.25);
    expect(value()).toBe("-3");
  });

  it("Set Gain writes every selected clip in one undo step", async () => {
    stubPeaks({});
    const a = clip("set-a");
    const b = clip("set-b", { volume: 0.5 });
    open([a, b]);
    choose("Set Gain to");
    typeDb("Set Gain to", "-6");
    await act(async () => ok()?.click());
    expect(setMany).toHaveBeenCalledTimes(1);
    const [edits, attr, label] = setMany.mock.calls[0] ?? [];
    expect(attr).toBe("data-volume");
    expect(label).toBe("Audio Gain");
    expect(edits?.map((e) => audioGainToDb(Number(e.value)))).toEqual([
      expect.closeTo(-6, 3),
      expect.closeTo(-6, 3),
    ]);
    expect(setQuiet).not.toHaveBeenCalled();
  });

  it("Normalize All Peaks brings each clip's own peak to the target", async () => {
    stubPeaks({ na1: [0.5], na2: [0.25] });
    open([clip("na1"), clip("na2")]);
    await vi.waitFor(() => expect(peakText()).not.toContain("measuring"));
    choose("Normalize All Peaks to");
    typeDb("Normalize All Peaks to", "-3");
    await act(async () => ok()?.click());
    const [edits] = setMany.mock.calls[0] ?? [];
    const gains = edits?.map((e) => Number(e.value)) ?? [];
    expect(audioGainToDb(0.5 * (gains[0] ?? 0))).toBeCloseTo(-3, 3);
    expect(audioGainToDb(0.25 * (gains[1] ?? 0))).toBeCloseTo(-3, 3);
  });

  it("refuses a peak target above 0 dB", async () => {
    stubPeaks({ over: [0.5] });
    open([clip("over")]);
    await vi.waitFor(() => expect(peakText()).not.toContain("measuring"));
    choose("Normalize Max Peak to");
    typeDb("Normalize Max Peak to", "2");
    expect(ok()?.disabled).toBe(true);
  });

  it("disables the peak options when the clip cannot be measured", async () => {
    stubPeaks({});
    open([clip("unmeasured")]);
    await vi.waitFor(() => expect(peakText()).toBe("Peak Amplitude: Unavailable"));
    expect(row("Normalize Max Peak to")?.querySelector("input")?.disabled).toBe(true);
    expect(row("Adjust Gain by")?.querySelector("input")?.disabled).toBe(false);
  });
});
