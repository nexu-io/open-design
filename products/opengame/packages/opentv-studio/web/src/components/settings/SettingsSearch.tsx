import type { RefObject } from 'react';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { settingsNav } from '../../i18n/settings-nav';
import { useAppStore } from '../../store/useAppStore';

interface SettingsSearchProps {
  inputRef: RefObject<HTMLInputElement | null>;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
  disabled?: boolean;
}

export function SettingsSearch({ inputRef, placeholder, value, onChange, testId, disabled }: SettingsSearchProps) {
  const clearLabel = useAppStore((s) => settingsNav[s.locale === 'zh-CN' ? 'zh-CN' : 'en-US'].clearSearch);
  return (
    <Input
      ref={inputRef}
      type="text"
      className="otv-sc-search-input-wrap"
      data-testid={`${testId}-input`}
      aria-label={placeholder}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && value) {
          e.preventDefault();
          e.stopPropagation();
          onChange('');
        }
      }}
      placeholder={placeholder}
      prefix={<RiSearchLine size={13} className="otv-sc-search-icon" aria-hidden="true" />}
      suffix={
        value ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="otv-sc-search-clear"
            data-testid={`${testId}-clear`}
            disabled={disabled}
            aria-label={clearLabel}
            title={clearLabel}
            icon={<RiCloseLine size={13} aria-hidden="true" />}
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
          />
        ) : undefined
      }
    />
  );
}
