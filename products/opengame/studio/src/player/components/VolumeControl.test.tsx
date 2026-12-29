// @vitest-environment happy-dom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VolumeControl } from "./VolumeControl";

vi.mock("../../utils/studioTelemetry", () => ({ trackStudioEvent: vi.fn() }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

async function renderVolumeControl(overrides: Partial<React.ComponentProps<typeof VolumeControl>> = {}) {
  const props = {
    audioMuted: false,
    audioVolume: 1,
    disabled: false,
    setAudioMuted: vi.fn(),
    setAudioVolume: vi.fn(),
    ...overrides,
  };
  act(() => root.render(<VolumeControl {...props} />));
  await act(async () => host.querySelector<HTMLButtonElement>("button")?.focus());
  return { host: document.body, props };
}

function setRangeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("expected native range value setter");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("VolumeControl", () => {
  it("opens on hover without muting and leaves the slider open when mute is clicked", async () => {
    const props = { audioMuted: false, audioVolume: 0.5, disabled: false, setAudioMuted: vi.fn(), setAudioVolume: vi.fn() };
    act(() => root.render(<VolumeControl {...props} />));
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Mute audio"]')!;
    expect(document.querySelector('input[aria-label="Preview volume"]')).toBeNull();
    await act(async () => {
      button.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 200));
    });
    expect(document.querySelector('input[aria-label="Preview volume"]')).not.toBeNull();
    expect(props.setAudioMuted).not.toHaveBeenCalled();
    act(() => button.click());
    expect(props.setAudioMuted).toHaveBeenCalledExactlyOnceWith(true);
    expect(document.querySelector('input[aria-label="Preview volume"]')).not.toBeNull();
  });

  it("keeps the accessible name without a native title over the hover popover", async () => {
    const { host } = await renderVolumeControl();
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Mute audio"]')!;

    expect(trigger.hasAttribute("title")).toBe(false);
    expect(host.querySelector('input[aria-label="Preview volume"]')).not.toBeNull();
  });

  it("exposes the current preview volume as an accessible range", async () => {
    const { host } = await renderVolumeControl({ audioVolume: 0.42 });
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]');

    expect(slider?.value).toBe("42");
    expect(slider?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(slider?.getAttribute("aria-valuenow")).toBe("42");
  });

  it("shows zero while muted and restores the saved level on unmute", async () => {
    const { host, props } = await renderVolumeControl({ audioMuted: true, audioVolume: 0.21 });
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]')!;
    expect(slider.value).toBe("0");
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("0%");

    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Unmute audio"]')!.click());
    expect(props.setAudioMuted).toHaveBeenCalledWith(false);
    expect(props.setAudioVolume).not.toHaveBeenCalled();
    act(() => root.render(<VolumeControl {...props} audioMuted={false} />));
    expect(slider.value).toBe("21");
    expect(slider.getAttribute("aria-valuenow")).toBe("21");
  });

  it("updates the preview volume while dragging", async () => {
    const { host, props } = await renderVolumeControl();
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]');
    if (!slider) throw new Error("preview volume slider did not render");

    act(() => setRangeValue(slider, "35"));

    expect(props.setAudioVolume).toHaveBeenCalledWith(0.35);
  });

  it("unmutes when a muted preview is given a positive volume", async () => {
    const { host, props } = await renderVolumeControl({ audioMuted: true });
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]');
    if (!slider) throw new Error("preview volume slider did not render");

    act(() => setRangeValue(slider, "60"));

    expect(props.setAudioVolume).toHaveBeenCalledWith(0.6);
    expect(props.setAudioMuted).toHaveBeenCalledWith(false);
  });

  it("restores an audible level when unmuting from zero", async () => {
    const { host, props } = await renderVolumeControl({ audioVolume: 0 });
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Unmute audio"]');
    if (!button) throw new Error("unmute button did not render");

    act(() => button.click());

    expect(props.setAudioVolume).toHaveBeenCalledWith(1);
    expect(props.setAudioMuted).toHaveBeenCalledWith(false);
  });

  async function renderStatefulVolumeControl(initialMuted: boolean, initialVolume: number) {
    const state = { audioMuted: initialMuted, audioVolume: initialVolume };
    const setAudioMutedSpy = vi.fn();
    const setAudioVolumeSpy = vi.fn();

    function Harness() {
      const [audioMuted, setAudioMuted] = useState(initialMuted);
      const [audioVolume, setAudioVolume] = useState(initialVolume);
      return (
        <VolumeControl
          audioMuted={audioMuted}
          audioVolume={audioVolume}
          disabled={false}
          setAudioMuted={(muted) => {
            state.audioMuted = muted;
            setAudioMutedSpy(muted);
            setAudioMuted(muted);
          }}
          setAudioVolume={(volume) => {
            state.audioVolume = volume;
            setAudioVolumeSpy(volume);
            setAudioVolume(volume);
          }}
        />
      );
    }

    act(() => root.render(<Harness />));
    await act(async () => host.querySelector<HTMLButtonElement>("button")?.focus());
    const control = document.querySelector<HTMLElement>("[data-slider-control]");
    if (!control) throw new Error("volume slider control did not render");
    control.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 24, width: 100, height: 24 }) as DOMRect;
    return { control, state, setAudioMutedSpy, setAudioVolumeSpy };
  }

  it("restores muted state and saved volume when a drag from muted is aborted with Escape", async () => {
    const { control, state, setAudioMutedSpy, setAudioVolumeSpy } = await renderStatefulVolumeControl(true, 0.42);
    const slider = document.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]')!;
    expect(slider.value).toBe("0");

    act(() => {
      control.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, button: 0 }));
      control.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 60, buttons: 1 }));
    });
    expect(state.audioMuted).toBe(false);
    expect(state.audioVolume).toBe(0.6);

    act(() => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      control.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 60, buttons: 0 }));
    });
    expect(state.audioMuted).toBe(true);
    expect(state.audioVolume).toBe(0.42);
    expect(slider.value).toBe("0");
    expect(setAudioVolumeSpy).not.toHaveBeenCalledWith(0);
    expect(setAudioMutedSpy).toHaveBeenLastCalledWith(true);

    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Unmute audio"]')!.click());
    expect(state.audioMuted).toBe(false);
    expect(state.audioVolume).toBe(0.42);
  });

  it("restores muted state and saved volume when a drag from muted is aborted with right-click", async () => {
    const { control, state, setAudioMutedSpy, setAudioVolumeSpy } = await renderStatefulVolumeControl(true, 0.35);
    const slider = document.querySelector<HTMLInputElement>('input[aria-label="Preview volume"]')!;

    act(() => {
      control.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, button: 0 }));
      control.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 70, buttons: 1 }));
    });
    expect(state.audioMuted).toBe(false);
    expect(state.audioVolume).toBe(0.7);

    act(() => {
      control.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 70, button: 2 }));
      control.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 70, button: 2 }));
      control.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 70, buttons: 0 }));
    });
    expect(state.audioMuted).toBe(true);
    expect(state.audioVolume).toBe(0.35);
    expect(slider.value).toBe("0");
    expect(setAudioVolumeSpy).not.toHaveBeenCalledWith(0);
    expect(setAudioMutedSpy).toHaveBeenLastCalledWith(true);
  });

  it("keeps zero volume when dragging from muted up and back to zero before releasing", async () => {
    const { control, state } = await renderStatefulVolumeControl(true, 0.42);

    act(() => {
      control.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, button: 0 }));
      control.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 50, buttons: 1 }));
    });
    expect(state.audioMuted).toBe(false);
    expect(state.audioVolume).toBe(0.5);

    act(() => {
      control.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 0, buttons: 1 }));
      control.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 0, buttons: 0 }));
    });
    expect(state.audioMuted).toBe(false);
    expect(state.audioVolume).toBe(0);
  });
});
