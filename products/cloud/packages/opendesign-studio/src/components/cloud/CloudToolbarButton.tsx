import { createContext, useContext, type ComponentType, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from 'react';
import { Button, type ButtonProps } from 'open-design-ui/button';
import { Input as OduiInput } from 'open-design-ui/input';
import { Input } from '../../shims/components';

export interface CloudToolbarMenuProps {
  trigger: ReactElement;
  label: string;
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}

export interface CloudToolbarPopoverProps extends CloudToolbarMenuProps {
  open: boolean;
  keepMounted?: boolean;
  tooltip?: string;
}

type CloudFieldInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'size' | 'prefix' | 'children'> & {
  appearance?: 'boxed' | 'embedded';
};

export interface CloudCodeEditorProps {
  value: string;
  filePath: string;
  readOnly: boolean;
  ariaLabel: string;
  className?: string;
  onChange: (value: string) => void;
  onSave: () => void;
}

// The host owns floating layers, including their portal target and keyboard behavior.
const ToolbarControls = createContext<{
  showToast: (message: string, tone: 'error' | 'info', presentation?: 'feedback') => void;
  PanelPopover: ComponentType<CloudToolbarPopoverProps>;
  Toggle: ComponentType<{
    label: string;
    checked: boolean;
    disabled?: boolean;
    onCommit: (next: boolean) => void;
  }>;
  Select: ComponentType<{
    label: string;
    value: string;
    options: { label: string; value: string }[];
    appearance: 'boxed';
    disabled?: boolean;
    onCommit: (next: string) => void;
  }>;
  FieldInput: ComponentType<CloudFieldInputProps>;
  FieldTextarea: ComponentType<ComponentPropsWithoutRef<'textarea'>>;
  ColorField: ComponentType<{
    label: string;
    value: string;
    disabled?: boolean;
    allowCssValue?: boolean;
    layout?: 'row' | 'trigger';
    onPreview?: (value: string) => void;
    onCommit: (value: string) => void | Promise<unknown>;
  }>;
  Tooltip: ComponentType<{
    label: string;
    side: 'bottom' | 'left';
    disabled?: boolean;
    wrap?: boolean;
    children: ReactElement<{ 'aria-describedby'?: string }>;
  }>;
  Menu: ComponentType<Omit<CloudToolbarMenuProps, 'label'> & {
    'aria-label': string;
    presentation: 'panel';
    modal: false;
    side: 'bottom';
    align: 'end';
    tooltip: string;
  }>;
  MenuItem: ComponentType<{
    children: ReactNode;
    icon?: ReactNode;
    className?: string;
    disabled?: boolean;
    onClick?: () => void;
    'aria-describedby'?: string;
    'aria-label'?: string;
    'aria-current'?: boolean;
  }>;
  CodeEditor?: ComponentType<CloudCodeEditorProps>;
} | null>(null);
export const CloudToolbarProvider = ToolbarControls.Provider;

export function useCloudToolbar() {
  return useContext(ToolbarControls);
}

export function CloudFieldInput({ appearance, className, ...props }: CloudFieldInputProps) {
  const FieldInput = useCloudToolbar()?.FieldInput;
  if (FieldInput) return <FieldInput appearance={appearance} className={className} {...props} />;
  return appearance === 'embedded' ? (
    <OduiInput
      size="small"
      className={
        className
          ? `h-auto border-0 bg-transparent shadow-none ring-0 focus-within:ring-0 ${className}`
          : 'h-auto border-0 bg-transparent shadow-none ring-0 focus-within:ring-0'
      }
      inputClassName="px-0"
      {...props}
    />
  ) : (
    <Input className={className} {...props} />
  );
}

type ToolbarButtonProps = Omit<ButtonProps, 'title' | 'aria-label'> & { label: string };

export function CloudToolbarButton({ label, ...props }: ToolbarButtonProps) {
  const Tooltip = useCloudToolbar()?.Tooltip;
  const button = <Button size="xs" variant="ghost" aria-label={label} {...props} />;
  return Tooltip ? <Tooltip label={label} side="bottom">{button}</Tooltip> : button;
}

export function CloudToolbarMenu({ label, ...props }: CloudToolbarMenuProps) {
  const Menu = useCloudToolbar()?.Menu;
  return Menu ? (
    <Menu presentation="panel" modal={false} side="bottom" align="end"
      aria-label={label} tooltip={label} {...props} />
  ) : null;
}
