/**
 * Menu and ContextMenu Studio adapter over `open-design-ui/dropdown` and
 * `open-design-ui/context-menu`. Preserves Studio's portal isolation
 * (`useStudioPortalContainer` and `container={null}` inline portals), Tooltip
 * trigger composition, `presentation="panel"` (`MenuPanel`), shared detached
 * handles, and compact Studio item contracts.
 */

import { Button } from "open-design-ui/button";
import {
  ContextMenu as OduiContextMenu,
  ContextMenuCheckboxItem as OduiContextMenuCheckboxItem,
  ContextMenuContent as OduiContextMenuContent,
  ContextMenuGroup as OduiContextMenuGroup,
  ContextMenuGroupLabel as OduiContextMenuGroupLabel,
  ContextMenuItem as OduiContextMenuItem,
  ContextMenuRadioGroup as OduiContextMenuRadioGroup,
  ContextMenuRadioItem as OduiContextMenuRadioItem,
  ContextMenuSeparator as OduiContextMenuSeparator,
  ContextMenuShortcut as OduiContextMenuShortcut,
  ContextMenuSub as OduiContextMenuSub,
  ContextMenuSubTrigger as OduiContextMenuSubTrigger,
  ContextMenuTrigger as OduiContextMenuTrigger,
  type ContextMenuProps as OduiContextMenuProps,
} from "open-design-ui/context-menu";
import {
  createDropdownHandle,
  Dropdown as OduiDropdown,
  DropdownCheckboxItem as OduiDropdownCheckboxItem,
  DropdownContent as OduiDropdownContent,
  DropdownGroup as OduiDropdownGroup,
  DropdownGroupLabel as OduiDropdownGroupLabel,
  DropdownItem as OduiDropdownItem,
  DropdownRadioGroup as OduiDropdownRadioGroup,
  DropdownRadioItem as OduiDropdownRadioItem,
  DropdownSeparator as OduiDropdownSeparator,
  DropdownShortcut as OduiDropdownShortcut,
  DropdownSub as OduiDropdownSub,
  DropdownSubTrigger as OduiDropdownSubTrigger,
  DropdownTrigger as OduiDropdownTrigger,
  type DropdownCheckboxItemProps,
  type DropdownContentProps,
  type DropdownGroupLabelProps,
  type DropdownGroupProps,
  type DropdownHandle,
  type DropdownItemProps,
  type DropdownItemTone,
  type DropdownProps,
  type DropdownRadioGroupProps,
  type DropdownRadioItemProps,
  type DropdownSeparatorProps,
} from "open-design-ui/dropdown";
import { IconButton } from "open-design-ui/icon-button";
import { createContext, useContext, useRef } from "react";
import type { ComponentPropsWithoutRef, ElementType, ReactElement, ReactNode } from "react";
import { cn } from "./cn";
import { floatingMotion, POPUP_LAYER, popupSurface } from "./floatingSurface";
export { floatingMotion, POPUP_LAYER, popupSurface } from "./floatingSurface";
import { MenuPanel } from "./MenuPanel";
import { useStudioPortalContainer } from "./PortalContainer";
import { Tooltip } from "./Tooltip";

/**
 * Base UI lets `className` be a function of the part's state. Studio's parts
 * merge a string with `cn`, so the string form is the one they accept.
 */
type StyledProps<T extends ElementType> = Omit<ComponentPropsWithoutRef<T>, "className"> & {
  className?: string;
};

/** Forces the settled open look for a gallery shot; CSS-only, open state stays controlled. */
export type PopupPreviewState = "open";

/** Where the portal puts the popup. `null` keeps it inline, next to its trigger. */
export type PortalContainer = DropdownContentProps["container"];

const CONTENTS = { display: "contents" } as const;

/** Base UI reads a `null` container as "not resolved yet" and renders nothing, so give `null` a host by the trigger. */
export function useInlinePortal(container: PortalContainer) {
  const defaultPortal = useStudioPortalContainer();
  const host = useRef<HTMLSpanElement>(null);
  if (container !== null) return { host: null, portal: { container: container ?? defaultPortal } };
  return {
    host: <span ref={host} style={CONTENTS} />,
    portal: { container: host, style: CONTENTS },
  };
}

/** Tracks whether menu primitives are rendered inside a Dropdown `Menu` or a pointer `ContextMenu`. */
const MenuKindContext = createContext<"dropdown" | "context">("dropdown");

/**
 * Preserve the caller's trigger `data-slot` when composing shared ODUI buttons
 * via Base UI `render={trigger}` so button selectors keep matching the button.
 */
function resolveTriggerSlot(trigger: ReactElement): string | undefined {
  const explicit = (trigger.props as Record<string, unknown>)["data-slot"];
  if (typeof explicit === "string") return explicit;
  if (trigger.type === Button) return "button";
  if (trigger.type === IconButton) return "icon-button";
  return undefined;
}

/** Matches Tooltip's gap from its trigger, and its viewport margin. */
const SIDE_OFFSET = 6;
const VIEWPORT_MARGIN = 8;

const menuPopup = cn(popupSurface, "min-w-36 p-1 shadow-dropdown");

/** Compact Studio item typography and flexible height over ODUI's compact menu rows. */
const itemBase = "h-auto cursor-default py-1.5 text-step-11";

/**
 * The one popup recipe every menu root renders: inline portal host, positioner, popup chrome,
 * panel presentation and preview state. `Menu` and `SharedMenuRoot` differ only in their
 * trigger, so the surface they show cannot drift.
 */
function MenuPopupSurface({
  anchor,
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  presentation = "standard",
  children,
}: Pick<MenuProps, "anchor" | "side" | "align" | "sideOffset" | "container" | "className" | "aria-label" | "data-preview-state"> & {
  presentation?: "standard" | "panel";
  children: ReactNode;
}) {
  const defaultPortal = useStudioPortalContainer();
  const inlinePortal = container === null;
  const resolvedContainer = inlinePortal ? undefined : (container ?? defaultPortal);
  return (
    <OduiDropdownContent
      density="compact"
      portal={!inlinePortal}
      container={resolvedContainer}
      anchor={anchor}
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={VIEWPORT_MARGIN}
      positionerClassName={POPUP_LAYER}
      render={presentation === "panel" ? <MenuPanel /> : undefined}
      aria-label={ariaLabel}
      data-preview-state={previewState}
      className={cn(
        presentation === "panel"
          ? cn("motion-positioned-menu", floatingMotion("duration-open"))
          : menuPopup,
        className,
      )}
    >
      {children}
    </OduiDropdownContent>
  );
}

export type MenuItemTone = DropdownItemTone;

interface PositionedProps {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  /** Portal target. Pass the shadow root when the trigger lives in one; `null` keeps it inline. */
  container?: PortalContainer;
  /** Names the popup for assistive tech. A menu with no name is unlabelled. */
  "aria-label"?: string;
  className?: string;
  "data-preview-state"?: PopupPreviewState;
}

interface MenuProps
  extends PositionedProps, Omit<DropdownProps, "children"> {
  /** Optional positioning target, e.g. a virtual point inside a large trigger. */
  anchor?: DropdownContentProps["anchor"];
  /** A single element. It becomes the trigger; no wrapper is added around it. */
  trigger: ReactElement;
  /** Standard hover/focus hint for the menu trigger. */
  tooltip?: string;
  presentation?: "standard" | "panel";
  /** The items: `MenuItem`, `MenuRadioGroup`, `MenuSeparator`. */
  children: ReactNode;
}

/**
 * A menu opened by its trigger. Uncontrolled by default; pass `open` and
 * `onOpenChange` for a menu whose state lives in a store.
 */
export function Menu({
  trigger,
  anchor,
  tooltip,
  presentation = "standard",
  children,
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: MenuProps) {
  const triggerSlot = resolveTriggerSlot(trigger);
  const triggerNode = triggerSlot
    ? <OduiDropdownTrigger render={trigger} data-slot={triggerSlot} />
    : <OduiDropdownTrigger render={trigger} />;

  return (
    <OduiDropdown {...root}>
      {tooltip === undefined ? triggerNode : (
        <Tooltip label={tooltip} wrap>{triggerNode}</Tooltip>
      )}
      <MenuPopupSurface
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        container={container}
        className={className}
        aria-label={ariaLabel}
        data-preview-state={previewState}
        presentation={presentation}
      >
        {children}
      </MenuPopupSurface>
    </OduiDropdown>
  );
}

export const createMenuHandle = createDropdownHandle;

interface SharedMenuRootProps<Payload>
  extends PositionedProps, Omit<DropdownProps<Payload>, "children" | "handle"> {
  handle: DropdownHandle<Payload>;
  presentation?: "standard" | "panel";
  children: (payload: Payload | undefined) => ReactNode;
}

/**
 * A single shared menu root for list/grid cards. Triggers attach via
 * `SharedMenuTrigger` with the same handle and pass their row payload so
 * closed cards avoid mounting per-item menu roots and portals.
 */
export function SharedMenuRoot<Payload>({
  handle,
  presentation = "standard",
  children,
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: SharedMenuRootProps<Payload>) {
  return (
    <OduiDropdown {...root} handle={handle}>
      {({ payload }) => (
        <MenuPopupSurface
          side={side}
          align={align}
          sideOffset={sideOffset}
          container={container}
          className={className}
          aria-label={ariaLabel}
          data-preview-state={previewState}
          presentation={presentation}
        >
          {children(payload)}
        </MenuPopupSurface>
      )}
    </OduiDropdown>
  );
}

/** Detached trigger bound to a `SharedMenuRoot` via `createMenuHandle()`. */
export function SharedMenuTrigger<Payload>({
  handle,
  payload,
  trigger,
  tooltip,
}: {
  handle: DropdownHandle<Payload>;
  payload: Payload;
  trigger: ReactElement;
  tooltip?: string;
}) {
  const triggerSlot = resolveTriggerSlot(trigger);
  const node = triggerSlot
    ? <OduiDropdownTrigger handle={handle} payload={payload} render={trigger} data-slot={triggerSlot} />
    : <OduiDropdownTrigger handle={handle} payload={payload} render={trigger} />;
  return tooltip === undefined ? node : <Tooltip label={tooltip} wrap>{node}</Tooltip>;
}

/** Nested choices share the parent menu's keyboard navigation and collision handling. */
export function MenuSubmenu({
  label,
  detail,
  children,
  className,
  container,
  "aria-label": ariaLabel,
}: Pick<PositionedProps, "className" | "container" | "aria-label"> & {
  label: ReactNode;
  detail?: string;
  children: ReactNode;
}) {
  const kind = useContext(MenuKindContext);
  const defaultPortal = useStudioPortalContainer();
  const inlinePortal = container === null;
  const resolvedContainer = inlinePortal ? undefined : (container ?? defaultPortal);
  const triggerContent = (
    <>
      <span className={detail ? "shrink-0 whitespace-nowrap" : "min-w-0 flex-1 truncate"}>{label}</span>
      {detail ? (
        <span className="om-menu-detail min-w-0 flex-1 justify-end overflow-hidden">
          <span className="min-w-0 truncate">{detail}</span>
        </span>
      ) : null}
    </>
  );

  if (kind === "context") {
    return (
      <OduiContextMenuSub>
        <OduiContextMenuSubTrigger
          className={cn(itemBase, "justify-start gap-2 text-text-1")}
          label={ariaLabel}
        >
          {triggerContent}
        </OduiContextMenuSubTrigger>
        <OduiContextMenuContent
          density="compact"
          portal={!inlinePortal}
          container={resolvedContainer}
          sideOffset={SIDE_OFFSET}
          alignOffset={0}
          collisionPadding={VIEWPORT_MARGIN}
          positionerClassName={POPUP_LAYER}
          aria-label={ariaLabel}
          className={cn(menuPopup, className)}
        >
          {children}
        </OduiContextMenuContent>
      </OduiContextMenuSub>
    );
  }

  return (
    <OduiDropdownSub>
      <OduiDropdownSubTrigger
        className={cn(itemBase, "justify-start gap-2 text-text-1")}
        label={ariaLabel}
      >
        {triggerContent}
      </OduiDropdownSubTrigger>
      <OduiDropdownContent
        density="compact"
        portal={!inlinePortal}
        container={resolvedContainer}
        side="right"
        align="start"
        sideOffset={SIDE_OFFSET}
        alignOffset={0}
        collisionPadding={VIEWPORT_MARGIN}
        positionerClassName={POPUP_LAYER}
        aria-label={ariaLabel}
        className={cn(menuPopup, className)}
      >
        {children}
      </OduiDropdownContent>
    </OduiDropdownSub>
  );
}

interface ContextMenuProps
  extends PositionedProps, Omit<OduiContextMenuProps, "children"> {
  /**
   * The right-clickable area, as the caller's own element. Its children are
   * kept: the trigger renders that element rather than wrapping it.
   */
  trigger: ReactElement;
  children: ReactNode;
}

/** Opened by right click or long press at the pointer, so `side` and `align` are not offered. */
export function ContextMenu({
  trigger,
  children,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: Omit<ContextMenuProps, "side" | "align" | "sideOffset">) {
  const defaultPortal = useStudioPortalContainer();
  const inlinePortal = container === null;
  const resolvedContainer = inlinePortal ? undefined : (container ?? defaultPortal);
  const triggerSlot = resolveTriggerSlot(trigger);

  return (
    <MenuKindContext.Provider value="context">
      <OduiContextMenu {...root}>
        {triggerSlot
          ? <OduiContextMenuTrigger render={trigger} data-slot={triggerSlot} />
          : <OduiContextMenuTrigger render={trigger} />}
        <OduiContextMenuContent
          density="compact"
          portal={!inlinePortal}
          container={resolvedContainer}
          collisionPadding={VIEWPORT_MARGIN}
          positionerClassName={POPUP_LAYER}
          aria-label={ariaLabel}
          data-preview-state={previewState}
          className={cn(menuPopup, className)}
        >
          {children}
        </OduiContextMenuContent>
      </OduiContextMenu>
    </MenuKindContext.Provider>
  );
}

/** Keyboard shortcut hint, mono and tabular; exported for hints that are not a plain string. */
export function MenuShortcut({ className, ...props }: StyledProps<"span">) {
  const ShortcutComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuShortcut
    : OduiDropdownShortcut;
  return (
    <ShortcutComponent
      className={cn("ml-0 shrink-0 pl-0 font-mono text-step-10 tracking-normal tabular-nums text-text-4", className)}
      aria-hidden="true"
      {...props}
    />
  );
}

interface MenuItemProps
  extends Omit<DropdownItemProps, "className" | "shortcut" | "icon" | "tone" | "data-preview-state"> {
  className?: string;
  /** Rendered as a dim mono hint on the trailing edge. Decorative. */
  shortcut?: string;
  icon?: ReactNode;
  /** `danger` for a destructive action (Delete, Remove). */
  tone?: MenuItemTone;
  "data-preview-state"?: "hover";
}

/** One action. `disabled` items are skipped by the arrow keys, not just dimmed. */
export function MenuItem({ shortcut, icon, tone, className, children, ...props }: MenuItemProps) {
  const kind = useContext(MenuKindContext);
  const ItemComponent = kind === "context" ? OduiContextMenuItem : OduiDropdownItem;
  return (
    <ItemComponent
      tone={tone}
      className={cn(itemBase, "justify-start gap-2", tone !== "danger" && "text-text-1", className)}
      data-menu-tone={tone}
      {...props}
    >
      {icon && (
        <span
          data-slot={kind === "context" ? "context-menu-item-icon" : "dropdown-item-icon"}
          className="motion-menu-icon inline-flex shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-left">{children}</span>
      {shortcut ? <MenuShortcut className="ml-4">{shortcut}</MenuShortcut> : null}
    </ItemComponent>
  );
}

/** Semantic group of menu items paired with an optional `MenuGroupLabel`. */
export function MenuGroup({
  className,
  ...props
}: Omit<DropdownGroupProps, "className"> & { className?: string }) {
  const GroupComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuGroup
    : OduiDropdownGroup;
  return <GroupComponent className={className} {...props} />;
}

/** Non-interactive section label inside a `MenuGroup`. */
export function MenuGroupLabel({
  className,
  ...props
}: Omit<DropdownGroupLabelProps, "className"> & { className?: string }) {
  const GroupLabelComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuGroupLabel
    : OduiDropdownGroupLabel;
  return (
    <GroupLabelComponent
      className={cn("px-2 pt-1.5 pb-1 text-step-10 font-medium text-text-4 select-none", className)}
      {...props}
    />
  );
}

/** Single-choice group; selection is `aria-checked` on each item. */
export function MenuRadioGroup(props: DropdownRadioGroupProps) {
  const RadioGroupComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuRadioGroup
    : OduiDropdownRadioGroup;
  return <RadioGroupComponent {...props} />;
}

interface MenuRadioItemProps
  extends Omit<DropdownRadioItemProps, "className" | "icon" | "data-preview-state"> {
  className?: string;
  "data-preview-state"?: "hover";
}

/** One choice in a `MenuRadioGroup`. The check renders only while it is checked. */
export function MenuRadioItem({
  className,
  closeOnClick = false,
  children,
  ...props
}: MenuRadioItemProps) {
  const RadioItemComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuRadioItem
    : OduiDropdownRadioItem;
  return (
    <RadioItemComponent
      closeOnClick={closeOnClick}
      className={cn(itemBase, "justify-between gap-6 text-text-1", className)}
      {...props}
    >
      <span className="block truncate">{children}</span>
    </RadioItemComponent>
  );
}

/** An on/off row; the tick renders only while `checked`. */
export function MenuCheckboxItem({
  className,
  children,
  ...props
}: Omit<DropdownCheckboxItemProps, "className" | "icon" | "shortcut" | "data-preview-state"> & {
  className?: string;
}) {
  const CheckboxItemComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuCheckboxItem
    : OduiDropdownCheckboxItem;
  return (
    <CheckboxItemComponent
      className={cn(itemBase, "justify-between gap-6 text-text-1", className)}
      {...props}
    >
      <span className="block truncate">{children}</span>
    </CheckboxItemComponent>
  );
}

/** A hairline between two groups of items. */
export function MenuSeparator({
  className,
  ...props
}: Omit<DropdownSeparatorProps, "className"> & { className?: string }) {
  const SeparatorComponent = useContext(MenuKindContext) === "context"
    ? OduiContextMenuSeparator
    : OduiDropdownSeparator;
  return <SeparatorComponent className={cn("bg-hairline", className)} {...props} />;
}
