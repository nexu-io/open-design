import { cloneElement, type ReactElement } from 'react';
import { useCloudToolbar } from './CloudToolbarButton';

interface CloudTooltipProps {
  label?: string;
  children: ReactElement<{ title?: string; 'aria-describedby'?: string }>;
}

/** Use the host tooltip, including its portal and keyboard handling, for native title hints. */
export function CloudTooltip({ label, children }: CloudTooltipProps) {
  const Tooltip = useCloudToolbar()?.Tooltip;
  if (!Tooltip) return label ? cloneElement(children, { title: label }) : children;
  return (
    <Tooltip label={label ?? ''} side="bottom" disabled={!label} wrap>
      {children}
    </Tooltip>
  );
}
