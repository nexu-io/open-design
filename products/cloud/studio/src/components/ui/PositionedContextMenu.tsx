import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import {
  ContextMenu as OduiContextMenu,
  ContextMenuContent,
  type ContextMenuContentProps,
} from "open-design-ui/context-menu";
import { useStudioPortalContainer } from "./PortalContainer";
import { cn } from "./cn";

const MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not([data-disabled]):not([aria-disabled="true"]), ' +
  '[role="menuitemcheckbox"]:not([data-disabled]):not([aria-disabled="true"]), ' +
  '[role="menuitemradio"]:not([data-disabled]):not([aria-disabled="true"])';

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref && typeof ref === "object") {
    (ref as { current: T | null }).current = value;
  }
}

function belongsToMenuTree(popup: HTMLElement, target: EventTarget | null): boolean {
  if (target instanceof Node && popup.contains(target)) return true;
  const rootOwnerId = popup.getAttribute("data-rootownerid");
  if (!rootOwnerId || !(target instanceof Element)) return false;
  return (
    target.closest("[data-rootownerid]")?.getAttribute("data-rootownerid") === rootOwnerId
  );
}

export interface PositionedContextMenuProps
  extends Omit<ContextMenuContentProps, "density" | "positionerClassName" | "container" | "style"> {
  /** Viewport x coordinate (px) for the fixed popup. */
  left: number;
  /** Viewport y coordinate (px) for the fixed popup. */
  top: number;
  onClose: () => void;
  /**
   * Optional Escape override (for multi-mode menus such as AssetContextMenu
   * that step back to the root view before closing). When `interceptEscape`
   * is true, Escape invokes `onEscape` instead of closing the menu.
   */
  interceptEscape?: boolean;
  onEscape?: () => void;
  /** Focus the first enabled menu item on open (default: true). */
  autoFocusFirstItem?: boolean;
  /** Restore focus to the previously focused element on unmount unless an action moved it (default: true). */
  restoreFocus?: boolean;
  /** Forwarded ref to the `[role="menu"]` popup node (for measurement/clamping). */
  popupRef?: Ref<HTMLDivElement>;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * Shared adapter for Studio's imperative right-click `{ x, y }` context menus
 * built on `open-design-ui/context-menu` (`density="compact"`).
 *
 * Bridges three editor requirements that trigger-wrapped Base UI ContextMenus
 * do not provide when mounted imperatively from pointer coordinates:
 * 1. Exact viewport `(left, top)` placement without Floating UI positioner transform offsets.
 * 2. Capture-phase outside `pointerdown`/`mousedown` dismissal (survives both
 *    canvas overlay `stopPropagation` and Base UI's 500ms touch/contextmenu grace period)
 *    while recognizing portaled submenus via `data-rootownerid`.
 * 3. Immediate first-item focus on open and conditional focus restoration on unmount
 *    so host actions that deliberately move focus (e.g. Ask input) keep it.
 */
export function PositionedContextMenu({
  left,
  top,
  onClose,
  interceptEscape = false,
  onEscape,
  autoFocusFirstItem = true,
  restoreFocus = true,
  popupRef,
  className,
  style,
  children,
  ...contentProps
}: PositionedContextMenuProps) {
  const portalContainer = useStudioPortalContainer();
  const localPopupRef = useRef<HTMLDivElement | null>(null);
  const [popupNode, setPopupNode] = useState<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<Element | null>(null);
  const hasCapturedFocusRef = useRef(false);
  if (!hasCapturedFocusRef.current) {
    hasCapturedFocusRef.current = true;
    previouslyFocusedRef.current = typeof document !== "undefined" ? document.activeElement : null;
  }
  const closedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const interceptEscapeRef = useRef(interceptEscape);
  interceptEscapeRef.current = interceptEscape;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const closeOnce = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    onCloseRef.current();
  }, []);

  const mergedPopupRef = useCallback(
    (node: HTMLDivElement | null) => {
      localPopupRef.current = node;
      setPopupNode(node);
      assignRef(popupRef, node);
    },
    [popupRef],
  );

  // Capture-phase outside-press & Escape dismissal so canvas overlays that call
  // stopPropagation() in bubble phase never swallow dismissal, and programmatic
  // opens dismiss immediately without waiting out Base UI's 500ms grace timer.
  useEffect(() => {
    const onOutsidePointer = (event: PointerEvent | MouseEvent) => {
      const popup = localPopupRef.current;
      if (!popup || belongsToMenuTree(popup, event.target)) return;
      closeOnce();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      if (interceptEscapeRef.current && onEscapeRef.current) {
        event.stopPropagation();
        event.stopImmediatePropagation();
        onEscapeRef.current();
        return;
      }
      event.stopPropagation();
      closeOnce();
    };
    document.addEventListener("pointerdown", onOutsidePointer, true);
    document.addEventListener("mousedown", onOutsidePointer, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      document.removeEventListener("mousedown", onOutsidePointer, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeOnce]);

  // Focus the first enabled item once the portaled popup mounts and conditionally
  // return focus on unmount unless an item action deliberately moved it.
  useEffect(() => {
    if (!popupNode) return;
    const previouslyFocused = previouslyFocusedRef.current;
    if (autoFocusFirstItem) {
      popupNode.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus();
    }
    return () => {
      if (!restoreFocus) return;
      const active = document.activeElement;
      const focusLeftWithMenu =
        active === null || active === document.body || belongsToMenuTree(popupNode, active);
      if (
        focusLeftWithMenu &&
        previouslyFocused instanceof HTMLElement &&
        document.contains(previouslyFocused)
      ) {
        previouslyFocused.focus();
      }
    };
  }, [popupNode, autoFocusFirstItem, restoreFocus]);

  const resolvedContainer =
    portalContainer ?? (typeof document !== "undefined" ? document.body : undefined);

  return (
    <OduiContextMenu
      open
      onOpenChange={(next, details) => {
        if (next) return;
        const composingEscape =
          details?.reason === "escape-key" &&
          details.event instanceof KeyboardEvent &&
          (details.event.isComposing || details.event.keyCode === 229);
        if (details?.reason === "escape-key" && (interceptEscapeRef.current || composingEscape)) {
          details.cancel();
          return;
        }
        closeOnce();
      }}
    >
      <ContextMenuContent
        ref={mergedPopupRef}
        density="compact"
        container={resolvedContainer}
        finalFocus={false}
        positionerClassName="hf-positioned-context-menu-positioner z-200 fixed! top-0! left-0! transform-none!"
        className={cn("hf-od-floating-surface fixed min-w-44 shadow-dropdown", className)}
        style={{ left, top, ...style }}
        {...contentProps}
      >
        {children}
      </ContextMenuContent>
    </OduiContextMenu>
  );
}
