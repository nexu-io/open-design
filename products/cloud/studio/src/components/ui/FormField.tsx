import { Button } from "open-design-ui/button";
import { Input as OduiInput } from "open-design-ui/input";
import type { ComponentPropsWithRef } from "react";
import { cn } from "./cn";

type FieldDensity = "compact" | "regular" | "intrinsic";

interface FieldAppearance {
  density?: FieldDensity;
  /** The surrounding field owns the surface, or the value is edited in place. */
  appearance?: "boxed" | "embedded" | "inline";
}

// Some editors already own a draft or stream changes as the user types.
// These primitives keep the native event, form and ref contracts for those callers.
export function FieldInput({
  appearance = "boxed",
  density = "regular",
  className,
  style,
  size: _nativeSize,
  prefix: _nativePrefix,
  ...props
}: ComponentPropsWithRef<"input"> & FieldAppearance) {
  return (
    <OduiInput
      {...props}
      size={density === "compact" ? "small" : "default"}
      style={style}
      className={appearance === "embedded"
        ? "h-auto min-w-0 flex-1 overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
        : "contents"}
      inputClassName={cn("h-auto flex-initial px-0", className)}
      data-form-control={appearance}
      data-form-density={density}
    />
  );
}

export function FieldTextarea({ appearance = "boxed", density = "regular", ...props }:
  ComponentPropsWithRef<"textarea"> & FieldAppearance) {
  return <textarea {...props} data-form-control={appearance} data-form-density={density} />;
}

export function NativeSelect({ appearance = "boxed", density = "regular", ...props }:
  ComponentPropsWithRef<"select"> & FieldAppearance) {
  return <select {...props} data-form-control={appearance} data-form-density={density} />;
}

export function FieldTrigger({ appearance = "boxed", density = "regular", ...props }:
  ComponentPropsWithRef<"button"> & FieldAppearance) {
  return <Button variant="plain" type="button" {...props} data-form-control={appearance} data-form-density={density} />;
}
