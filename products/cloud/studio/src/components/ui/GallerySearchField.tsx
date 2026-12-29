import { Button } from 'open-design-ui/button';
import { Input as OduiInput } from 'open-design-ui/input';
import { useRef } from 'react';
import { useI18n } from '../../i18n/I18n';
import { cn } from './cn';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';

export function GallerySearchField({ label, value, onChange, className = '' }: { label: string; value: string; onChange: (value: string) => void; className?: string }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const hasValue = Boolean(value);
  return (
    <OduiInput
      ref={input}
      size="default"
      type="search"
      aria-label={label}
      placeholder={label}
      value={value}
      maxLength={200}
      data-has-value={hasValue ? 'true' : undefined}
      onValueChange={onChange}
      prefix={<RiSearchLine size={16} className="text-text-muted" onClick={() => input.current?.focus()} />}
      suffix={hasValue ? (
        <Button
          variant="plain"
          type="button"
          className="om-nav-item om-search-clear"
          aria-label={t('Clear search')}
          title={t('Clear search')}
          onClick={event => { event.stopPropagation(); onChange(''); input.current?.focus(); }}
        >
          <RiCloseLine size={14} />
        </Button>
      ) : undefined}
      className={cn('om-search-field gap-2', !hasValue && 'pr-3', className)}
    />
  );
}
