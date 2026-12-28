import { PortalContainer } from '../../productRoot';
import { use, type CSSProperties, type ReactNode } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import { Button, type ButtonSize } from 'open-design-ui/button';
import { ModelPicker } from './ModelPicker';
import { cn } from 'open-design-ui/cn';
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  type DropdownPlacement,
} from 'open-design-ui/dropdown';

export interface SelectDropdownOption {
  value: string;
  label: string;
  shortLabel?: string;
  provider?: string;
  disabled?: boolean;
  icon?: ReactNode;
}

export interface SelectDropdownProps {
  searchableModel?: { defaultId: string; historyKey: string; collapseUnavailable?: boolean };
  onOpen?: () => void;
  value: string;
  options: ReadonlyArray<SelectDropdownOption>;
  onValueChange: (value: string) => void;
  placeholder?: string;
  icon?: ReactNode;
  disabled?: boolean;
  size?: ButtonSize;
  variant?: 'secondary' | 'outline' | 'ghost';
  placement?: DropdownPlacement;
  className?: string;
  style?: CSSProperties;
  menuStyle?: CSSProperties;
  ariaLabel?: string;
  testId?: string;
}

export function SelectDropdown(props: SelectDropdownProps) {
  const {
    value,
    options,
    onValueChange,
    placeholder,
    icon,
    disabled,
    size = 'sm',
    variant = 'secondary',
    placement = 'bottom-start',
    className,
    style,
    menuStyle,
    ariaLabel,
    testId,
  } = props;
  const selected = options.find((opt) => opt.value === value);
  const displayLabel = selected?.label ?? placeholder ?? (value || '—');

  const trigger = (
    <Button
      type="button"
      icon={selected?.icon ?? icon}
      variant={variant}
      size={size}
      disabled={disabled}
      className={cn('otv-select-trigger', className)}
      style={style}
      aria-label={ariaLabel}
      title={displayLabel}
      data-testid={testId}
      data-value={value}
    >
      <span className="otv-select-trigger-label">{selected?.shortLabel ?? displayLabel}</span>
      <RiArrowDownSLine size={13} className="otv-select-trigger-chevron" aria-hidden="true" />
    </Button>
  );

  if (props.searchableModel) return <ModelPicker key={props.searchableModel.historyKey} {...props} {...props.searchableModel} trigger={trigger} />;

  return (
    <Dropdown onOpenChange={open => { if (open) props.onOpen?.(); }}>
      <DropdownTrigger render={trigger} />
      <DropdownContent
        container={use(PortalContainer)}
        placement={placement}
        sideOffset={4}
        positionerClassName="otv-od-positioner"
        className="otv-select-menu"
        style={{ maxHeight: 320, overflowY: 'auto', ...menuStyle }}
      >
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <DropdownItem
              key={opt.value}
              disabled={opt.disabled}
              className="otv-select-option"
              data-selected={isSelected ? 'true' : undefined}
              data-testid={testId ? `${testId}-option-${opt.value}` : undefined}
              title={opt.label}
              onClick={() => {
                if (opt.disabled) return;
                if (opt.value !== value) {
                  onValueChange(opt.value);
                }
              }}
            >
              {opt.icon && (
                <span className="otv-select-option-icon" aria-hidden="true">
                  {opt.icon}
                </span>
              )}
              <span className="otv-select-option-label">{opt.label}</span>
              <RiCheckLine
                size={13}
                aria-hidden="true"
                className="otv-select-option-check"
                style={{ opacity: isSelected ? 1 : 0 }}
              />
            </DropdownItem>
          );
        })}
      </DropdownContent>
    </Dropdown>
  );
}
