import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';
import { useI18n } from '../../i18n/I18n';
import { Tooltip } from './Tooltip';

/** Keep the original input mounted through pinning while typing or composing. */
export function StageFilterSearch({ pinned, label, value, onClear, children }: {
  pinned: boolean;
  label: string;
  value: string;
  onClear: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const collapsed = pinned && !open && !value;

  useLayoutEffect(() => {
    if (open) field.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [open]);

  function close() {
    if (value) onClear();
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  if (collapsed) return (
    <Tooltip label={label} side="bottom">
      <Button ref={trigger} type="button" size="sm" variant="ghost" aria-label={label}
        icon={<RiSearchLine size={17} />} onClick={() => setOpen(true)} />
    </Tooltip>
  );

  return (
    <div ref={field} className={pinned ? 'om-stage-search-field' : 'contents'}
      onFocus={() => setOpen(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (!pinned || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        close();
      }}>
      {children}
      {pinned && (
        <Tooltip label={t('Close')} side="bottom">
          <Button type="button" size="xs" variant="ghost" className="om-stage-search-close" aria-label={t('Close')}
            icon={<RiCloseLine size={14} />} onClick={close} />
        </Tooltip>
      )}
    </div>
  );
}
