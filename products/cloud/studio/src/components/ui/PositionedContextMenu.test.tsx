// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubTrigger,
} from "open-design-ui/context-menu";
import { I18nProvider } from "../../i18n/I18n";
import { shouldIgnorePlaybackShortcutTarget } from "../../player/lib/playbackShortcuts";
import { ContextMenu as FileTreeContextMenu } from "../editor/FileTreeNodes";
import { PositionedContextMenu } from "./PositionedContextMenu";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
});

function mount(node: React.JSX.Element) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe("PositionedContextMenu", () => {
  it("positions at exact viewport coordinates on open-design-ui/context-menu compact surface", () => {
    mount(
      <PositionedContextMenu left={120} top={240} onClose={vi.fn()} aria-label="Canvas actions">
        <ContextMenuItem closeOnClick={false}>First</ContextMenuItem>
      </PositionedContextMenu>,
    );

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.getAttribute("data-odui-component")).toBe("context-menu");
    expect(menu.getAttribute("data-density")).toBe("compact");
    expect(menu.className).toContain("hf-od-floating-surface");
    expect(menu.style.left).toBe("120px");
    expect(menu.style.top).toBe("240px");
    const positioner = menu.closest<HTMLElement>('[data-slot="context-menu-positioner"]');
    expect(positioner?.className).toContain("hf-positioned-context-menu-positioner");
    expect(positioner?.className).toContain("z-200");
    expect(positioner?.className).toContain("transform-none!");
  });

  it("ignores Escape while IME composition is active and blocks playback shortcuts on menuitemcheckbox", () => {
    const onClose = vi.fn();
    mount(
      <PositionedContextMenu left={10} top={10} onClose={onClose} aria-label="Actions">
        <ContextMenuItem closeOnClick={false}>Run</ContextMenuItem>
      </PositionedContextMenu>,
    );

    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
      );
    });
    expect(onClose).not.toHaveBeenCalled();

    const checkboxItem = document.createElement("div");
    checkboxItem.setAttribute("role", "menuitemcheckbox");
    document.body.append(checkboxItem);
    expect(shouldIgnorePlaybackShortcutTarget(checkboxItem)).toBe(true);
  });

  it("dismisses immediately on outside pointerdown even when a bubble listener stops propagation", () => {
    const onClose = vi.fn();
    const overlay = document.createElement("div");
    overlay.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.body.append(overlay);

    mount(
      <PositionedContextMenu left={10} top={10} onClose={onClose} aria-label="Actions">
        <ContextMenuItem closeOnClick={false}>Run</ContextMenuItem>
      </PositionedContextMenu>,
    );

    act(() => {
      overlay.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("treats clicks inside a portaled submenu as belonging to the menu tree", () => {
    const onClose = vi.fn();
    const onSubPick = vi.fn();

    function SubmenuHarness() {
      const [subOpen, setSubOpen] = useState(true);
      return (
        <PositionedContextMenu left={10} top={10} onClose={onClose} aria-label="Root">
          <ContextMenuSub open={subOpen} onOpenChange={setSubOpen}>
            <ContextMenuSubTrigger>More</ContextMenuSubTrigger>
            <ContextMenuContent density="compact" aria-label="More">
              <ContextMenuItem closeOnClick={false} onClick={onSubPick}>
                Nested item
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenuSub>
        </PositionedContextMenu>
      );
    }

    mount(<SubmenuHarness />);
    const nested = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (item) => item.textContent === "Nested item",
    )!;
    expect(nested).toBeTruthy();

    act(() => {
      nested.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      nested.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(onSubPick).toHaveBeenCalledOnce();
  });

  it("intercepts Escape when interceptEscape is true without closing, then closes on next Escape", () => {
    const onClose = vi.fn();
    const onEscape = vi.fn();

    function EscapeHarness() {
      const [subMode, setSubMode] = useState(true);
      return (
        <PositionedContextMenu
          left={10}
          top={10}
          onClose={onClose}
          interceptEscape={subMode}
          onEscape={() => {
            onEscape();
            setSubMode(false);
          }}
          aria-label="Multi-mode"
        >
          <ContextMenuItem closeOnClick={false}>Action</ContextMenuItem>
        </PositionedContextMenu>
      );
    }

    mount(<EscapeHarness />);
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onEscape).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders FileTreeNodes ContextMenu on open-design-ui/context-menu with zero native buttons", () => {
    const onClose = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();

    mount(
      <I18nProvider initialLocale="en">
        <FileTreeContextMenu
          state={{ x: 40, y: 60, targetPath: "src/index.html", targetIsFolder: false }}
          onClose={onClose}
          onNewFile={vi.fn()}
          onNewFolder={vi.fn()}
          onRename={onRename}
          onDuplicate={vi.fn()}
          onDelete={onDelete}
        />
      </I18nProvider>,
    );

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.getAttribute("data-odui-component")).toBe("context-menu");
    expect(menu.querySelectorAll("button")).toHaveLength(0);
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent)).toEqual([
      "New File",
      "Rename",
      "Duplicate",
      "Delete",
    ]);

    act(() => items[1]!.click());
    expect(onRename).toHaveBeenCalledExactlyOnceWith("src/index.html");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
