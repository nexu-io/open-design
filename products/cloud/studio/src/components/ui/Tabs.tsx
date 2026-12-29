/**
 * Tabs — Studio wrapper over `open-design-ui/tabs` preserving Studio's
 * `activateOnFocus` default and `data-tab-id` focus-restore hook.
 */

import {
  Tabs as OduiTabs,
  TabsIndicator as OduiTabsIndicator,
  TabsList as OduiTabsList,
  TabsPanel as OduiTabsPanel,
  TabsTrigger as OduiTabsTrigger,
  type TabsIndicatorProps,
  type TabsListProps,
  type TabsPanelProps,
  type TabsProps,
  type TabsTriggerProps,
} from "open-design-ui/tabs";
import { cn } from "./cn";

/**
 * Groups a tab list with its panels. Uncontrolled by default; pass `value` and
 * `onValueChange` for a strip whose selection lives in a store.
 */
export function Tabs({
  variant = "capsule",
  size = "sm",
  className,
  ...props
}: TabsProps) {
  return (
    <OduiTabs
      variant={variant}
      size={size}
      className={cn("gap-0", className)}
      {...props}
    />
  );
}

/** The strip. Give it an `aria-label`: a tablist with no name is unlabelled. */
export function TabsList({
  activateOnFocus = true,
  className,
  ...props
}: TabsListProps) {
  return (
    <OduiTabsList
      activateOnFocus={activateOnFocus}
      className={className}
      {...props}
    />
  );
}

export function TabsIndicator(props: TabsIndicatorProps) {
  return <OduiTabsIndicator {...props} />;
}

interface TabProps extends Omit<TabsTriggerProps, "value"> {
  value: string;
}

/**
 * `aria-selected` drives the selected look (Base UI sets it) so assistive tech
 * and sighted users match. `data-tab-id` supports programmatic focus restore.
 */
export function Tab({ value, className, ...props }: TabProps) {
  return (
    <OduiTabsTrigger
      value={value}
      data-tab-id={value}
      className={className}
      {...props}
    />
  );
}

/** The panel for one tab. Base UI wires `aria-labelledby` back to its tab. */
export function TabPanel({ className, ...props }: TabsPanelProps) {
  return <OduiTabsPanel className={cn("outline-hidden", className)} {...props} />;
}
