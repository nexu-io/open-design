import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { Suspense, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { FieldInput } from '../components/ui/FormField';
import { POPUP_LAYER, popupSurface } from '../components/ui/Menu';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { WORKSPACE_LOCATION_CHANGED } from '../utils/workspaceHistory';
import { reportCommandPaletteOpened } from './pageTracking';
import { CloudWorkspaceSearchResults, WorkspaceSearchResults } from './workspaceFeatureImports';
import type { WorkspaceSearchProps } from './WorkspaceSearch';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';

export type SidebarSearchOptions = {
  visible: boolean;
  onOpen: () => void;
  onAfterNavigate?: () => void;
};

export function SidebarSearch({ sidebar, close, initialOpenMethod, ...props }: WorkspaceSearchProps & {
  sidebar: SidebarSearchOptions;
  close: (restoreFocus?: boolean) => void;
}) {
  const { t } = useI18n();
  const cloud = useCloudDisklessMode();
  const resultsId = useId();
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    reportCommandPaletteOpened(initialOpenMethod ?? 'pointer');
  }, [initialOpenMethod]);

  useEffect(() => {
    const dismiss = () => close();
    const outside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || fieldRef.current?.contains(target) || resultsRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('popstate', dismiss);
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('popstate', dismiss);
      window.removeEventListener(WORKSPACE_LOCATION_CHANGED, dismiss);
    };
  }, [close]);

  const search = (value: string) => {
    setQuery(value.trim());
    setOffset(0);
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  };
  const choose = () => {
    close();
    sidebar.onAfterNavigate?.();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || composing.current) return;
    if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    const rows = resultsRef.current?.querySelectorAll<HTMLButtonElement>('section button:not(:disabled)');
    if (!rows?.length) return;
    if (event.key === 'Enter') {
      if (event.target !== inputRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      rows[0].click();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const index = Array.from(rows).indexOf(event.target as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index === -1 ? rows.length - 1 : index - 1;
    (rows[next] ?? inputRef.current)?.focus();
  };

  return (
    <Popover.Root open={Boolean(query)} modal={false}>
      <div
        ref={fieldRef}
        className="om-sidebar-search"
        role="search"
        aria-label={t('Search workspace')}
        data-form-field="regular"
        onKeyDown={handleKeyDown}
      >
        <RiSearchLine size={16} />
        <FieldInput
          ref={inputRef}
          autoFocus
          appearance="embedded"
          type="search"
          maxLength={180}
          role="combobox"
          aria-controls={query ? resultsId : undefined}
          aria-haspopup="dialog"
          aria-expanded={Boolean(query)}
          placeholder={t('Search workspace')}
          aria-label={t('Search workspace')}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={event => { composing.current = false; search(event.currentTarget.value); }}
          onChange={event => { if (!composing.current) search(event.currentTarget.value); }}
        />
        <Button
          type="button"
          size="xs" className="size-ctl-sm"
          variant="ghost"
          aria-label={t('Close')}
          onClick={() => close(true)}
          icon={<RiCloseLine size={15} />}
        />
      </div>
      {query && (
        <Popover.Portal>
          <Popover.Positioner anchor={fieldRef} side="bottom" align="start" sideOffset={6}
            collisionPadding={8} className={POPUP_LAYER}>
            <Popover.Popup id={resultsId} ref={resultsRef} initialFocus={false} finalFocus={false} onKeyDown={handleKeyDown}
              aria-label={t('Search workspace')} className={`${popupSurface} om-sidebar-search-results shadow-popover`}>
              <Suspense fallback={<Skeleton className="om-creative-model-skeleton" />}>
                {cloud
                  ? <CloudWorkspaceSearchResults {...props} inline query={query.toLocaleLowerCase()} offset={offset} setOffset={setOffset} onChoose={choose} />
                  : <WorkspaceSearchResults {...props} open sidebarQuery={query} setOpen={() => close()} onChoose={sidebar.onAfterNavigate} />}
              </Suspense>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}
