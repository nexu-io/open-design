import { lazy, Suspense, useMemo, type ComponentProps, type ReactNode } from 'react';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { CloudToolbarProvider, type CloudToolbarPopoverProps } from '../../../packages/opendesign-studio/src/components/cloud/CloudToolbarButton';
import type { ColorField as PropertyPanelColorField } from '../components/editor/propertyPanelColor';
import { FieldInput, FieldTextarea } from '../components/ui/FormField';
import { Menu, MenuItem } from '../components/ui/Menu';
import { MenuPanel } from '../components/ui/MenuPanel';
import { Popover } from '../components/ui/Popover';
import { Select } from '../components/ui/Select';
import { Toggle } from '../components/ui/Toggle';
import { Tooltip } from '../components/ui/Tooltip';
import { CloudCodeEditor } from './CloudCodeEditor';

// Defer ColorField so catalog-only Design Studio routes do not eagerly download
// editor inspector color/hyperframes/linkedom chunks on initial load.
let resolvedColorField: typeof PropertyPanelColorField | null = null;
let colorFieldPromise: Promise<{ default: typeof PropertyPanelColorField }> | null = null;
function loadColorField() {
  colorFieldPromise ??= import('../components/editor/propertyPanelColor').then(module => {
    resolvedColorField = module.ColorField;
    return { default: module.ColorField };
  });
  return colorFieldPromise;
}
export function preloadOpenDesignColorField(): Promise<void> {
  return loadColorField().then(() => {});
}
const LazyColorField = lazy(loadColorField);

function CloudColorField(props: ComponentProps<typeof PropertyPanelColorField>) {
  const ColorFieldComponent = resolvedColorField ?? LazyColorField;
  return (
    <Suspense fallback={<FieldInput aria-label={props.label} value={props.value} disabled={props.disabled} readOnly />}>
      <ColorFieldComponent {...props} />
    </Suspense>
  );
}

// Form controls need normal Tab navigation inside the shared menu surface.
function PanelPopover({ label, tooltip, ...props }: CloudToolbarPopoverProps) {
  return <Popover {...props} aria-label={label} tooltip={tooltip} side="bottom" align="end" modal={false}
    initialFocus={false} renderPanel={<MenuPanel data-menu-layout="custom" className="motion-positioned-menu" />} />;
}

export function OpenDesignToolbarProvider({ children }: { children: ReactNode }) {
  const { showToast, toasts, dismissToast } = useToast();
  const controls = useMemo(() => ({
    CodeEditor: CloudCodeEditor, ColorField: CloudColorField, FieldInput, FieldTextarea, Menu, MenuItem, PanelPopover, Select, Toggle, Tooltip, showToast,
  }), [showToast]);
  return (
    <CloudToolbarProvider value={controls}>
      {children}
      <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />
    </CloudToolbarProvider>
  );
}
