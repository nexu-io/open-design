/**
 * Popover: Studio wrapper over `open-design-ui/popover` preserving Studio's
 * `useStudioPortalContainer()` isolation, tooltip trigger composition, and
 * `renderPanel` escape hatch.
 */

import { Popover as BasePopover } from "@base-ui/react/popover";
import {
  Popover as OduiPopover,
  PopoverContent as OduiPopoverContent,
  PopoverTrigger as OduiPopoverTrigger,
} from "open-design-ui/popover";
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cn } from "./cn";
import { Tooltip } from "./Tooltip";
import {
  floatingMotion,
  POPUP_LAYER,
  popupSurface,
  useInlinePortal,
  type PopupPreviewState,
  type PortalContainer,
} from "./Menu";

/** Matches Menu's gap from its trigger, and its viewport margin. */
const SIDE_OFFSET = 6;
const VIEWPORT_MARGIN = 8;
const ARROW_PX = 7;
const ARROW_CORNER_CLEARANCE = 10;

interface PopoverProps extends Omit<ComponentPropsWithoutRef<typeof BasePopover.Root>, "children"> {
  /** A single element. It becomes the trigger; no wrapper is added around it. */
  trigger: ReactElement;
  /** Standard hover/focus hint for the popover trigger. */
  tooltip?: string;
  /** Also reveal a hoverable help panel; activation still pins it open. */
  openOnHover?: boolean;
  /** Arbitrary content. The popover owns none of its keys. */
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: ComponentPropsWithoutRef<typeof BasePopover.Positioner>["sideOffset"];
  collisionBoundary?: ComponentPropsWithoutRef<typeof BasePopover.Positioner>["collisionBoundary"];
  /** Position against a larger surface while keeping the button as the trigger. */
  anchor?: ComponentPropsWithoutRef<typeof BasePopover.Positioner>["anchor"];
  collisionAvoidance?: ComponentPropsWithoutRef<
    typeof BasePopover.Positioner
  >["collisionAvoidance"];
  /** Points the popup at its trigger. Off by default; the default gap from the trigger grows by the arrow's height. */
  arrow?: boolean;
  /** Portal target. Pass the shadow root when the trigger lives in one; `null` keeps it inline. */
  container?: PortalContainer;
  /** Names the popup for assistive tech. */
  "aria-label"?: string;
  "aria-describedby"?: string;
  /**
   * What to focus on open. Defaults to Base UI's behaviour (the first tabbable
   * element), which is what a rename field wants.
   */
  initialFocus?: ComponentPropsWithoutRef<typeof BasePopover.Popup>["initialFocus"];
  /** Preserve form choices while closed; Base UI keeps the popup hidden and inert. */
  keepMounted?: boolean;
  finalFocus?: ComponentPropsWithoutRef<typeof BasePopover.Popup>["finalFocus"];
  className?: string;
  /** Custom surface for a picker whose text input needs standard Popover focus handling. */
  renderPanel?: ReactElement;
  "data-preview-state"?: PopupPreviewState;
}

export function Popover({
  trigger,
  tooltip,
  openOnHover = false,
  children,
  side = "bottom",
  align = "center",
  arrow = false,
  sideOffset = arrow ? SIDE_OFFSET + ARROW_PX : SIDE_OFFSET,
  collisionBoundary,
  anchor,
  collisionAvoidance,
  container,
  className,
  renderPanel,
  initialFocus,
  keepMounted,
  finalFocus,
  modal,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "data-preview-state": previewState,
  ...root
}: PopoverProps) {
  const inline = useInlinePortal(container);
  const menuTrigger = (
    <OduiPopoverTrigger
      render={trigger}
      openOnHover={openOnHover}
      aria-describedby={describedBy}
    />
  );

  return (
    <OduiPopover {...root} modal={modal} triggerMode={openOnHover ? "hover" : "click"}>
      {tooltip === undefined ? menuTrigger : <Tooltip label={tooltip} wrap>{menuTrigger}</Tooltip>}
      {inline.host}
      {modal === true && (
        <BasePopover.Portal {...inline.portal} keepMounted={keepMounted}>
          <BasePopover.Backdrop className={cn("fixed inset-0 data-[closed]:pointer-events-none", POPUP_LAYER)} />
        </BasePopover.Portal>
      )}
      <OduiPopoverContent
        container={inline.portal.container}
        keepMounted={keepMounted}
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={VIEWPORT_MARGIN}
        collisionBoundary={collisionBoundary}
        collisionAvoidance={collisionAvoidance}
        arrow={arrow}
        arrowPadding={ARROW_CORNER_CLEARANCE}
        positionerClassName={POPUP_LAYER}
        render={renderPanel}
        aria-label={ariaLabel}
        initialFocus={initialFocus}
        finalFocus={finalFocus}
        data-preview-state={previewState}
        className={cn(
          renderPanel
            ? cn("max-w-none bg-transparent p-0 shadow-none", floatingMotion("duration-open"))
            : cn(popupSurface, "p-3 text-step-11 text-text-1 shadow-popover-v33"),
          className,
        )}
      >
        {children}
      </OduiPopoverContent>
    </OduiPopover>
  );
}
