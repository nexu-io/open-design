import { useMemo, type ReactNode } from 'react';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { CloudToolbarProvider, type CloudToolbarPopoverProps } from '../../../packages/opendesign-studio/src/components/cloud/CloudToolbarButton';
import { ColorField } from '../components/editor/propertyPanelColor';
import { FieldInput, FieldTextarea } from '../components/ui/FormField';
import { Menu, MenuItem } from '../components/ui/Menu';
import { MenuPanel } from '../components/ui/MenuPanel';
import { Popover } from '../components/ui/Popover';
import { Select } from '../components/ui/Select';
import { Toggle } from '../components/ui/Toggle';
import { CompactTooltipContext, Tooltip } from '../components/ui/Tooltip';
import { CloudCodeEditor } from './CloudCodeEditor';

// Form controls need normal Tab navigation inside the shared menu surface.
function PanelPopover({ label, tooltip, ...props }: CloudToolbarPopoverProps) {
  return <Popover {...props} aria-label={label} tooltip={tooltip} side="bottom" align="end" modal={false}
    initialFocus={false} renderPanel={<MenuPanel data-menu-layout="custom" className="motion-positioned-menu" />} />;
}

export function OpenDesignToolbarProvider({ children }: { children: ReactNode }) {
  const { showToast, toasts, dismissToast } = useToast();
  const controls = useMemo(() => ({
    CodeEditor: CloudCodeEditor, ColorField, FieldInput, FieldTextarea, Menu, MenuItem, PanelPopover, Select, Toggle, Tooltip, showToast,
  }), [showToast]);
  return (
    <CloudToolbarProvider value={controls}>
      <CompactTooltipContext.Provider value>{children}</CompactTooltipContext.Provider>
      <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />
    </CloudToolbarProvider>
  );
}
