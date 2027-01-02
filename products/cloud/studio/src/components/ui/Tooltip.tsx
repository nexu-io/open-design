/**
 * Tooltip: Studio wrapper over `open-design-ui/tooltip` with a Base UI rich-content
 * fallback for structured multi-line hints.
 *
 * Delegation matrix:
 * - Root & trigger: always `open-design-ui/tooltip` (`Tooltip`, `TooltipTrigger`), so
 *   toggling `description` / `preview` dynamically never unmounts or remounts `children`.
 * - Standard label popups (single-line, `wrap`, `lines`, including `<dialog>` top-layer
 *   via `withinDialog`, fullscreen top-layer, `portalContainer`, and `useStudioPortalContainer()`):
 *   delegated to `open-design-ui/tooltip` (`TooltipContent`), which supports custom
 *   `container` and `anchor` props natively.
 * - Rich content popups (`description` or `preview`):
 *   retained on Base UI's `Tooltip.Portal` / `Positioner` / `Popup` so heading + multi-line
 *   body and preview artwork preserve their existing structured layout.
 *
 * Both paths wrap the trigger in a box-less `display: contents` span so disabled controls
 * still receive hover, wire `aria-describedby`, defer portal mounting until first open,
 * and auto-flip to `side="bottom"` inside `.om-app-header`.
 */

import { useStudioPortalContainer } from "./PortalContainer";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import {
  Tooltip as OduiTooltip,
  TooltipContent as OduiTooltipContent,
  TooltipTrigger as OduiTooltipTrigger,
} from "open-design-ui/tooltip";
import {
  cloneElement,
  createContext,
  useContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "./cn";
import { floatingMotion, POPUP_LAYER } from "./floatingSurface";

// A scope follows React portals, including nested menus rendered outside the editor DOM.
export const CompactTooltipContext = createContext(false);

interface TooltipProps {
  label?: string;
  /** Optional plain-language explanation below the feature name. */
  description?: string;
  /** Decorative, non-interactive example. The label describes it for assistive technology. */
  preview?: ReactNode;
  /** A single element, wrapped in a box-less span so a disabled one still gets hover. */
  children: ReactElement<{ "aria-describedby"?: string }>;
  /** Hover delay in ms. */
  delay?: number;
  disabled?: boolean;
  side?: "top" | "bottom" | "left" | "right";
  /** Wraps a long label at a reading width and cuts it at this many lines with an ellipsis. Unset, one line. */
  lines?: number;
  /** Wrap the complete label without clamping it. */
  wrap?: boolean;
  /** Keep this tooltip in its trigger's native dialog top layer. Enabled by default. */
  withinDialog?: boolean;
  /** Portal into an explicit overlay when its stacking layer is not a native dialog. */
  portalContainer?: ComponentProps<typeof BaseTooltip.Portal>["container"];
}

/** Matches the old bubble's gap from its trigger, and its viewport margin. */
const SIDE_OFFSET = 6;
const VIEWPORT_MARGIN = 8;
const POSITIONER_CLASS = cn(POPUP_LAYER, "pointer-events-none");
const POPUP_BASE_CLASS = cn(
  "studio-tooltip pointer-events-none rounded-md border border-border-input bg-surface px-2 py-1 text-step-10 font-medium text-text-1 shadow-menu",
  floatingMotion("duration-tooltip"),
);
const POPUP_WRAP_CLASS = "max-w-[min(300px,calc(100vw-16px))] whitespace-normal break-words";
const POPUP_SINGLE_LINE_CLASS = "whitespace-nowrap";

export function Tooltip({
  label,
  description,
  preview,
  children,
  delay = 150,
  side,
  disabled = false,
  lines,
  wrap = false,
  withinDialog = true,
  portalContainer,
}: TooltipProps) {
  const compact = useContext(CompactTooltipContext);
  const defaultPortal = useStudioPortalContainer();
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);
  const boxRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();
  const unavailable = disabled || !label;
  const isOpen = open && !unavailable;
  const mountPortal = everOpened && !unavailable;
  const isRich = Boolean(description || preview);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) setEverOpened(true);
    setOpen(nextOpen);
  }, []);

  const resolveAnchor = useCallback(() => boxRef.current?.firstElementChild ?? null, []);
  useEffect(() => { if (unavailable) setOpen(false); }, [unavailable]);

  const triggerChild = isOpen
    ? cloneElement(children, {
        "aria-describedby": [children.props["aria-describedby"], tooltipId].filter(Boolean).join(" "),
      })
    : children;

  const labelContent = lines ? (
    <span
      className="line-clamp-(--tooltip-lines)"
      style={{ "--tooltip-lines": lines } as CSSProperties}
    >
      {label}
    </span>
  ) : (
    label
  );

  let portal: ReactNode = null;
  if (mountPortal) {
    const toolbar = compact || Boolean(boxRef.current?.closest("[data-studio-toolbar]"));
    const resolvedSide = side ?? (toolbar || boxRef.current?.closest(".om-app-header") ? "bottom" : "top");
    const container = portalContainer
      ?? (withinDialog ? boxRef.current?.closest("dialog") : null)
      ?? (document.fullscreenElement?.contains(boxRef.current) ? document.fullscreenElement as HTMLElement : defaultPortal);

    if (isRich) {
      portal = (
        <BaseTooltip.Portal container={container}>
          <BaseTooltip.Positioner
            anchor={resolveAnchor}
            side={resolvedSide}
            sideOffset={SIDE_OFFSET}
            collisionPadding={VIEWPORT_MARGIN}
            className={POSITIONER_CLASS}
          >
            <BaseTooltip.Popup
              id={tooltipId}
              role="tooltip"
              className={cn(
                POPUP_BASE_CLASS,
                POPUP_WRAP_CLASS,
                description && "px-3 py-2",
                preview && "w-56 max-w-[calc(100vw-16px)] whitespace-normal p-2",
              )}
            >
              {preview && <div aria-hidden="true" className="mb-2">{preview}</div>}
              {description ? (
                <>
                  <span className="block font-semibold">{label}</span>
                  <span className="mt-1 block whitespace-pre-line font-normal leading-normal">{description}</span>
                </>
              ) : (
                labelContent
              )}
            </BaseTooltip.Popup>
          </BaseTooltip.Positioner>
        </BaseTooltip.Portal>
      );
    } else {
      portal = (
        <OduiTooltipContent
          id={tooltipId}
          container={container}
          anchor={resolveAnchor}
          side={resolvedSide}
          sideOffset={SIDE_OFFSET}
          collisionPadding={VIEWPORT_MARGIN}
          arrow={false}
          positionerClassName={POSITIONER_CLASS}
          className={cn(
            "studio-tooltip",
            toolbar && "studio-toolbar-tooltip",
            lines || wrap
              ? cn(POPUP_WRAP_CLASS, "min-h-0 rounded-md py-1 leading-normal")
              : POPUP_SINGLE_LINE_CLASS,
          )}
        >
          {labelContent}
        </OduiTooltipContent>
      );
    }
  }

  return (
    // Match Base UI's initial store value (`disableHoverablePopup: false`) so mounting a
    // closed tooltip does not trigger an extra layout sync re-render; popups stay
    // non-interactive via `pointer-events-none`.
    <OduiTooltip
      open={isOpen}
      onOpenChange={handleOpenChange}
      disabled={unavailable}
      disableHoverablePopup={false}
    >
      <OduiTooltipTrigger delay={delay} render={<span ref={boxRef} className="contents" />}>
        {triggerChild}
      </OduiTooltipTrigger>
      {/* Dialogs and fullscreen paint above ordinary body portals. */}
      {portal}
    </OduiTooltip>
  );
}
