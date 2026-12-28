import { Fragment, use, useMemo, useRef, useState, type ReactElement } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import { Button } from 'open-design-ui/button';
import { PortalContainer } from '../../productRoot';
import { useI18n } from '../../store/useI18n';
import type { SelectDropdownOption, SelectDropdownProps } from './SelectDropdown';

interface ModelPickerProps extends SelectDropdownProps {
  trigger: ReactElement;
  defaultId: string;
  historyKey: string;
  collapseUnavailable?: boolean;
}

// Each mount owns a fresh portal. Keep history across page changes without
// persisting account-specific choices or sharing them with another mount.
const hostedHistory = new WeakMap<HTMLElement, Map<string, string[]>>();

function readRecent(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string').slice(0, 3) : [];
  } catch {
    return [];
  }
}

export function ModelPicker({
  trigger, options, value, onValueChange, placement, ariaLabel, testId, disabled, defaultId, historyKey, collapseUnavailable,
}: ModelPickerProps) {
  const t = useI18n().home;
  const portal = use(PortalContainer);
  const input = useRef<HTMLInputElement>(null);
  const [recent, setRecent] = useState<string[]>(() => portal
    ? hostedHistory.get(portal)?.get(historyKey) ?? []
    : readRecent(historyKey));
  const [provider, setProvider] = useState<string>();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const selected = options.find(item => item.value === value) ?? null;
  const defaultModel = options.find(item => item.value === defaultId && !item.disabled);
  const shortcuts = [defaultModel, ...recent.filter(id => id !== defaultId)
    .map(id => options.find(item => item.value === id && !item.disabled))]
    .filter((item): item is SelectDropdownOption => !!item);
  const overview = !term && !provider;
  const groups = useMemo(() => {
    const byProvider = new Map<string, SelectDropdownOption[]>();
    for (const item of options) {
      if (collapseUnavailable && !item.disabled) continue;
      const name = collapseUnavailable ? t.unavailableModels : item.provider || t.allModels;
      const group = byProvider.get(name);
      if (group) group.push(item);
      else byProvider.set(name, [item]);
    }
    return byProvider;
  }, [options, collapseUnavailable, t.allModels, t.unavailableModels]);

  // A single provider would just put the entire catalog behind one more click.
  const grouped = !collapseUnavailable && options.length > 6 && groups.size > 1;
  const collapsed = collapseUnavailable && groups.size > 0;

  // Search always covers the entire catalog, even when browsing one provider.
  const items = term
    ? options.filter(item => item.label.toLowerCase().includes(term) || item.value.toLowerCase().includes(term)
      || item.provider?.toLowerCase().includes(term))
    : provider ? groups.get(provider) ?? []
    : grouped ? shortcuts
    : [...shortcuts, ...options.filter(item => !(collapsed && item.disabled) && !shortcuts.includes(item))];

  function browse(name?: string) {
    setProvider(name);
    input.current?.focus();
  }

  function select(item: SelectDropdownOption | null) {
    if (!item || item.disabled || item.value === value) return;
    if (item.value !== defaultId) {
      const next = [item.value, ...recent.filter(id => id !== item.value)].slice(0, 3);
      setRecent(next);
      if (portal) {
        const history = hostedHistory.get(portal) ?? new Map<string, string[]>();
        history.set(historyKey, next);
        hostedHistory.set(portal, history);
      } else {
        try { localStorage.setItem(historyKey, JSON.stringify(next)); } catch { /* Session only. */ }
      }
    }
    onValueChange(item.value);
  }

  return (
    <Combobox.Root<SelectDropdownOption>
      items={items}
      value={selected}
      disabled={disabled}
      filter={null}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={open => {
        if (!open) {
          setProvider(undefined);
          setQuery('');
        }
      }}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={item => item.label}
      itemToStringValue={item => item.value}
      onValueChange={select}
    >
      <Combobox.Trigger render={trigger} />
      <Combobox.Portal container={portal}>
        <Combobox.Positioner
          className="otv-od-positioner" sideOffset={6} collisionPadding={8}
          align={placement === 'bottom-end' ? 'end' : 'start'}
        >
          <Combobox.Popup
            className="otv-model-picker nowheel nodrag nopan"
            initialFocus={input}
            aria-label={ariaLabel}
            onWheel={event => event.stopPropagation()}
          >
            <div className="otv-search-wrap">
              <RiSearchLine size={15} aria-hidden="true" />
              <Combobox.Input ref={input} placeholder={t.searchModels} aria-label={t.searchModels} />
              <Combobox.Clear render={
                <Button type="button" variant="ghost" size="xs"
                  aria-label={t.clearSearch} icon={<RiCloseLine size={14} aria-hidden="true" />} />
              } />
            </div>
            {provider && !term && (
              <Button type="button" variant="ghost" size="sm" className="otv-model-provider"
                onClick={() => browse()} aria-label={t.backToModels}>
                <RiArrowLeftSLine size={14} aria-hidden="true" />{provider}
              </Button>
            )}
            <div className="otv-model-scroll" key={term ? 'search' : provider ?? 'overview'}>
              {!(overview && collapsed) && <Combobox.Empty className="otv-model-empty">{t.noModelsFound}</Combobox.Empty>}
              <Combobox.List className="otv-model-results" aria-label={ariaLabel}>
                {(item: SelectDropdownOption, index) => (
                  <Fragment key={item.value}>
                    {overview && index === 1 && shortcuts.length > 1 && <div className="otv-model-heading">{t.recentModels}</div>}
                    {overview && index === shortcuts.length && <div className="otv-model-heading">{t.allModels}</div>}
                    <Combobox.Item
                      value={item} index={index} disabled={item.disabled}
                      className="otv-model-option"
                      data-testid={testId ? `${testId}-option-${item.value}` : undefined}
                      title={item.label}
                    >
                      {item.icon && (
                        <span className="otv-select-option-icon" aria-hidden="true">
                          {item.icon}
                        </span>
                      )}
                      <span className="otv-select-option-label">{item.label}</span>
                      {overview && item === defaultModel && <span className="otv-model-default">{t.defaultModel}</span>}
                      {term && groups.size > 1 && (
                        <span className="otv-model-source">{item.provider}</span>
                      )}
                      <Combobox.ItemIndicator>
                        <RiCheckLine size={13} aria-hidden="true" className="otv-select-option-check" />
                      </Combobox.ItemIndicator>
                    </Combobox.Item>
                  </Fragment>
                )}
              </Combobox.List>
              {overview && (grouped || collapsed) && (
                <>
                  {grouped && <div className="otv-model-heading">{t.allModels} · {options.length}</div>}
                  {Array.from(groups, ([name, models]) => (
                    <Button type="button" key={name} variant="ghost" size="sm" className="otv-model-provider"
                      data-testid={collapsed && testId ? `${testId}-unavailable` : undefined}
                      onClick={() => browse(name)}>
                      <span className="otv-select-option-label">{name}</span>
                      <span className="otv-model-count">{models.length}</span>
                      <RiArrowRightSLine size={14} aria-hidden="true" />
                    </Button>
                  ))}
                </>
              )}
            </div>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
