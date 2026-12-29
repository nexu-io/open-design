// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FxParamRow } from "./propertyPanelFxControls";
import type { HfAudioFxNumberParam } from "@hyperframes/core/audio-fx";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

/** A frequency knob: wide range, so a clamp to the minimum is unmistakable. */
const FREQUENCY: HfAudioFxNumberParam = {
  kind: "number",
  key: "frequency",
  label: "Frequency",
  min: 20,
  max: 20000,
  step: 1,
  default: 1000,
  unit: "Hz",
};

/** React tracks its own value on the node, so a plain assignment is ignored. */
function setInputValue(input: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function mount(value: number) {
  const onChange = vi.fn();
  const onCommit = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  let root!: Root;
  act(() => {
    root = createRoot(host);
    root.render(
      <FxParamRow param={FREQUENCY} value={value} onChange={onChange} onCommit={onCommit} />,
    );
  });
  const number = () => host.querySelector<HTMLInputElement>(".hf-fx-number")!;
  const slider = () => host.querySelector<HTMLElement>(".hf-fx-slider [data-slider-control]")!;
  const type = (text: string) => {
    act(() => {
      number().focus();
      setInputValue(number(), text);
    });
  };
  /** A new value arrives through the prop — a carve, or an undo. */
  const receive = (next: number) => {
    act(() => {
      root.render(
        <FxParamRow param={FREQUENCY} value={next} onChange={onChange} onCommit={onCommit} />,
      );
    });
  };
  return { host, number, slider, onChange, onCommit, type, receive };
}

describe("FxParamRow number field", () => {
  it("shows what is being typed instead of snapping back to the stored value", () => {
    // Every keystroke is clamped and written live, and the live write does not
    // refresh the prop — so a field bound to the committed value put the old
    // number straight back. Typing 5000 wrote 20 on the first keystroke and the
    // knob could not be typed into at all, only dragged.
    const { number, type } = mount(1000);
    type("5");
    expect(number().value).toBe("5");
    type("5000");
    expect(number().value).toBe("5000");
  });

  it("does not write the parameter minimum while the field is empty", () => {
    // `Number("") === 0` passes Number.isFinite, so select-all + Delete before
    // retyping used to clamp to the minimum and live-write it — 20 Hz here.
    const { onChange, type } = mount(1000);
    type("");
    expect(onChange).not.toHaveBeenCalled();
    type("800");
    expect(onChange).toHaveBeenLastCalledWith("frequency", 800);
  });
});

describe("FxParamRow commit", () => {
  it("stays quiet when a gesture changed nothing", () => {
    // commit() hangs off blur for the number field and release for the slider.
    // Firing on a bare click or blur costs a source patch, a selection resync,
    // a preview reload and an audio restart for a gesture that moved nothing.
    const { host, slider, number, onCommit } = mount(1000);
    const control = slider();
    const thumb = host.querySelector<HTMLElement>('.hf-fx-slider input[type="range"]')!.parentElement!;
    control.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 24, width: 100, height: 24 }) as DOMRect;
    thumb.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 7, left: 0, right: 10, bottom: 17, width: 10, height: 10 }) as DOMRect;
    act(() => {
      thumb.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, button: 0 }));
      thumb.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 5, buttons: 0 }));
    });
    act(() => number().dispatchEvent(new Event("blur", { bubbles: true })));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not re-persist a stale value over a change that arrived meanwhile", () => {
    // The scenario: open an EQ row, run the carve (or press undo), which
    // rewrites the chain so this row's value becomes 400. Then click the slider
    // thumb and release without moving it. `latest` was seeded at mount and only
    // written by an edit, so it still held 1000 — and the release wrote it back,
    // undoing the carve with no gesture that looks like an edit.
    const { host, slider, number, onCommit, type, receive } = mount(1000);
    const control = slider();
    const thumb = host.querySelector<HTMLElement>('.hf-fx-slider input[type="range"]')!.parentElement!;
    control.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 24, width: 100, height: 24 }) as DOMRect;
    thumb.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 7, left: 0, right: 10, bottom: 17, width: 10, height: 10 }) as DOMRect;
    // An edit happened earlier in this row's life, so `latest` holds 1000.
    type("1000");
    act(() => number().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    onCommit.mockClear();

    receive(400);
    act(() => {
      thumb.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, button: 0 }));
      thumb.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 5, buttons: 0 }));
    });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not leak an aborted slider drag into a subsequent number-field blur", () => {
    const { slider, number, onCommit } = mount(1000);
    const control = slider();
    control.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 24, width: 100, height: 24 }) as DOMRect;
    act(() => {
      control.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, button: 0 }));
      control.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 50, buttons: 1 }));
      control.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 50, button: 2 }));
      control.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 50, buttons: 0 }));
    });
    act(() => {
      number().focus();
      number().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("FxParamRow label tooltip", () => {
  // The label column is a fixed 86px and truncates: "Gap between repeats" reads
  // as "Gap between re…", "How many repeats" as "How many repe…". The row
  // already carried a `title`, but that is the HINT — what the knob does — so a
  // truncated name had no way to be read in full.
  const LONG: HfAudioFxNumberParam = {
    kind: "number",
    key: "time",
    label: "Gap between repeats",
    min: 0,
    max: 1000,
    step: 1,
    default: 250,
    unit: "ms",
    hint: "How long before the echo comes back.",
  };

  it("truncates the name with the complete text available to its tooltip and keeps the row hint", () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => {
      createRoot(host).render(<FxParamRow param={LONG} value={250} onChange={vi.fn()} />);
    });
    const label = host.querySelector<HTMLElement>(".hf-fx-label");
    expect(label?.textContent).toBe("Gap between repeats");
    expect(label?.className).toContain("truncate");
    expect(label?.className).not.toContain("wrap-break-word");
    expect(label?.getAttribute("title")).toBeNull();
    // The hint stays where it was: the two are different questions, and the
    // name is not a substitute for the explanation either.
    expect(host.querySelector<HTMLElement>(".hf-fx-row")?.getAttribute("title")).toBe(
      "How long before the echo comes back.",
    );
  });

  it("wraps it the same way with no hint to fall back on", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const { hint: _hint, ...noHint } = LONG;
    act(() => {
      createRoot(host).render(<FxParamRow param={noHint} value={250} onChange={vi.fn()} />);
    });
    const label = host.querySelector<HTMLElement>(".hf-fx-label");
    expect(label?.textContent).toBe("Gap between repeats");
    expect(label?.getAttribute("title")).toBeNull();
  });
});
