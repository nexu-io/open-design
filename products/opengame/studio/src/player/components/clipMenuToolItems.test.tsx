// @vitest-environment happy-dom

import { ContextMenu, ContextMenuContent } from "open-design-ui/context-menu";
import { I18nProvider } from "../../i18n/I18n";
import type { Locale } from "../../i18n/messages";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimelineElement } from "../store/playerStore";
import { TimelineEditProvider } from "../../contexts/TimelineEditContext";
import { useCropPresetBarStore } from "../../components/editor/cropPresetStore";
import { ClipMenuToolItems, type ClipMenuToolGroup } from "./clipMenuToolItems";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
});

let root: Root | null = null;

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  useCropPresetBarStore.getState().close();
});

const video: TimelineElement = {
  id: "talk",
  tag: "video",
  start: 0,
  duration: 6,
  track: 0,
  hasAudio: true,
};

function renderItems(
  group: ClipMenuToolGroup,
  element: TimelineElement,
  currentTime = 2,
  withLive = true,
  locale: Locale = "en",
) {
  const setLive = vi.fn((_el: TimelineElement, _attr: string, _value: string | null) => undefined);
  const revertLive = vi.fn((_el: TimelineElement, _attr: string) => undefined);
  const setQuiet = vi.fn(
    async (_el: TimelineElement, _attr: string, _value: string | null, _label: string) => undefined,
  );
  const onClose = vi.fn();
  const freeze = vi.fn((_el: TimelineElement, _time: number) => undefined);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <I18nProvider initialLocale={locale}>
        <TimelineEditProvider
          value={{
            onSetElementAttributeQuiet: setQuiet,
            onFreezeFrame: freeze,
            ...(withLive
              ? { onSetElementAttributeLive: setLive, onRevertElementAttributeLive: revertLive }
              : {}),
          }}
        >
          <ContextMenu open>
            <ContextMenuContent portal={false} density="compact">
              <ClipMenuToolItems
                group={group}
                element={element}
                currentTime={currentTime}
                onClose={onClose}
              />
            </ContextMenuContent>
          </ContextMenu>
        </TimelineEditProvider>
      </I18nProvider>,
    );
  });
  return { setQuiet, onClose, freeze, setLive, revertLive };
}

function openSubmenu(label: string) {
  const row = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (item) => item.textContent?.startsWith(label),
  );
  act(() => row?.click());
}

function pick(text: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ).find((candidate) => candidate.textContent?.endsWith(text));
  act(() => item?.click());
}

describe("ClipMenuToolItems", () => {
  it("Voice writes a single-choice data-fx-chain on a video with sound", () => {
    const { setQuiet, onClose } = renderItems("sound", video);
    openSubmenu("Voice");
    pick("Clean");
    const [element, attr, value] = setQuiet.mock.calls[0] ?? [];
    expect(element).toBe(video);
    expect(attr).toBe("data-fx-chain");
    expect(String(value)).toContain('"fromPreset":"voice-clean"');
    expect(onClose).toHaveBeenCalled();
  });

  it("opens its submenu via open-design-ui ContextMenuSub with fixed viewport collision positioning", () => {
    renderItems("sound", video);
    openSubmenu("Voice");
    const submenu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Voice"]');
    expect(submenu).not.toBeNull();
    expect(submenu?.getAttribute("data-odui-component")).toBe("context-menu");
    expect(submenu?.getAttribute("data-density")).toBe("compact");
    const positioner = submenu?.closest<HTMLElement>('[data-slot="context-menu-positioner"]');
    expect(positioner?.style.position).toBe("fixed");
  });

  it("Voice None drops the attribute", () => {
    const { setQuiet } = renderItems("sound", video);
    openSubmenu("Voice");
    pick("None");
    expect(setQuiet.mock.calls[0]?.slice(1, 3)).toEqual(["data-fx-chain", null]);
  });

  it("has no Voice on a video without sound", () => {
    renderItems("sound", { ...video, hasAudio: false });
    expect(document.body.textContent).toBe("");
  });

  it("Look writes the preset form and None removes it", () => {
    const { setQuiet } = renderItems("picture", video);
    openSubmenu("Look");
    pick("Warm daylight");
    openSubmenu("Look");
    pick("None");
    expect(setQuiet.mock.calls.map((call) => call.slice(1, 3))).toEqual([
      ["data-color-grading", '{"preset":"warm-daylight","intensity":1}'],
      ["data-color-grading", null],
    ]);
  });

  it("Crop opens the preset bar for this clip", () => {
    renderItems("picture", video);
    const crop = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (item) => item.textContent === "Crop",
    );
    act(() => crop?.click());
    expect(useCropPresetBarStore.getState().openFor).toEqual({ hfId: undefined, id: "talk" });
  });

  it("offers no picture tools on an audio clip", () => {
    renderItems("picture", { ...video, tag: "audio" });
    expect(document.body.textContent).toBe("");
  });

  it("Freeze frame calls the freeze mutation at the playhead on a video", () => {
    const { freeze } = renderItems("time", video, 3.2);
    const item = document.querySelector<HTMLElement>('[role="menuitem"]');
    expect(item?.textContent).toBe("Freeze frame");
    act(() => item?.click());
    expect(freeze).toHaveBeenCalledWith(video, 3.2);
  });

  it("Freeze frame is disabled outside the clip and absent on images", () => {
    renderItems("time", video, 9);
    const item = document.querySelector<HTMLElement>('[role="menuitem"]');
    expect(item?.getAttribute("aria-disabled")).toBe("true");
    expect(item?.hasAttribute("data-disabled")).toBe(true);
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    renderItems("time", { ...video, tag: "img" });
    expect(document.body.textContent).toBe("");
  });

  describe("Look hover preview", () => {
    function option(text: string) {
      const found = Array.from(
        document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
      ).find((item) => item.textContent?.endsWith(text));
      if (!found) throw new Error(`no option ${text}`);
      return found;
    }
    const enter = (text: string) =>
      option(text).dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const hover = (text: string) => {
      act(() => {
        enter(text);
        vi.advanceTimersByTime(100);
      });
    };
    const leave = () => {
      const submenu = document.querySelector('[role="menu"][aria-label="Look"]');
      act(() => {
        submenu?.dispatchEvent(
          new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
        );
      });
    };

    it("hover applies the look live after the debounce, without saving", () => {
      const { setLive, setQuiet } = renderItems("picture", video);
      openSubmenu("Look");
      act(() => {
        enter("Warm daylight");
        vi.advanceTimersByTime(40);
      });
      expect(setLive).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(60));
      expect(setLive).toHaveBeenCalledWith(
        video,
        "data-color-grading",
        '{"preset":"warm-daylight","intensity":1}',
      );
      expect(setQuiet).not.toHaveBeenCalled();
    });

    it("opening the submenu by click does not preview the auto-focused first option", () => {
      const { setLive } = renderItems("picture", video);
      openSubmenu("Look");
      act(() => vi.advanceTimersByTime(200));
      expect(setLive).not.toHaveBeenCalled();
    });

    it("keyboard focus previews and None previews no look", () => {
      const { setLive } = renderItems("picture", video);
      openSubmenu("Look");
      act(() => {
        option("None").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        vi.advanceTimersByTime(100);
      });
      expect(setLive).toHaveBeenCalledWith(video, "data-color-grading", null);
    });

    it("leaving the submenu reverts to the saved look", () => {
      const { revertLive } = renderItems("picture", video);
      openSubmenu("Look");
      hover("Warm daylight");
      leave();
      expect(revertLive).toHaveBeenCalledWith(video, "data-color-grading");
    });

    it("leaving before the debounce fires never previews or reverts", () => {
      const { setLive, revertLive } = renderItems("picture", video);
      openSubmenu("Look");
      act(() => enter("Warm daylight"));
      leave();
      act(() => vi.advanceTimersByTime(200));
      expect(setLive).not.toHaveBeenCalled();
      expect(revertLive).not.toHaveBeenCalled();
    });

    it("clicking commits once and does not revert afterwards", () => {
      const { setQuiet, revertLive } = renderItems("picture", video);
      openSubmenu("Look");
      hover("Warm daylight");
      act(() => option("Warm daylight").click());
      act(() => root?.unmount());
      root = null;
      expect(setQuiet).toHaveBeenCalledTimes(1);
      expect(revertLive).not.toHaveBeenCalled();
    });

    it("closing the menu while previewing reverts", () => {
      const { revertLive } = renderItems("picture", video);
      openSubmenu("Look");
      hover("Warm daylight");
      act(() => root?.unmount());
      root = null;
      expect(revertLive).toHaveBeenCalledWith(video, "data-color-grading");
    });

    it("does nothing when the host has no live callbacks", () => {
      const { setQuiet } = renderItems("picture", video, 2, false);
      openSubmenu("Look");
      expect(() => {
        hover("Warm daylight");
        leave();
      }).not.toThrow();
      expect(setQuiet).not.toHaveBeenCalled();
    });
  });
});

it("renders Chinese submenu choices while persisting the same preset ID", () => {
  const { setQuiet } = renderItems("sound", video, 2, true, "zh-CN");
  openSubmenu("人声");
  expect(document.body.textContent).toContain("清晰");
  expect(document.body.textContent).toContain("音色");
  expect(document.body.textContent).not.toContain("Character");
  pick("清晰");
  expect(String(setQuiet.mock.calls[0]?.[2])).toContain('"fromPreset":"voice-clean"');
});
