import * as React from "react";
import { Button } from "open-design-ui/button";

/**
 * Single owning component for the viewer's 24/26px icon-only chrome
 * controls (V3: rail header collapse toggle, floating collapse toggle,
 * share trigger). Wraps `open-design-ui/button` in `plain` mode so call
 * sites keep supplying their responsive CSS module classes (`styles.iconControl`).
 */
export type IconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ type = "button", children, ...props }, ref) => (
    <Button ref={ref} type={type} variant="plain" {...props}>
      {children}
    </Button>
  ),
);
IconButton.displayName = "IconButton";
