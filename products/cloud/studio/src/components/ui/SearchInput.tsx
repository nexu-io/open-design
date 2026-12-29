import { Input as OduiInput } from "open-design-ui/input";
import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "./cn";
import { RiSearchLine } from "open-design-ui/icons";

interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size" | "prefix"> {
  /** Accessible name — placeholder alone is not one. */
  "aria-label": string;
}

/**
 * Shared search input backed by `open-design-ui/input` with a required accessible name.
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { className = "", ...props },
  ref,
) {
  return (
    <OduiInput
      ref={ref}
      size="small"
      type="text"
      data-panel-search-input="true"
      prefix={<RiSearchLine size={14} className="shrink-0 text-panel-text-5" />}
      className={cn("bg-panel-bg-soft border-outline-border", className)}
      inputClassName="text-step-12 text-panel-text-1 placeholder:text-panel-text-5"
      {...props}
    />
  );
});
