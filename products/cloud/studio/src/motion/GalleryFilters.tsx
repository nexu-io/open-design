import { Button } from 'open-design-ui/button';
import type { ReactNode } from 'react';
import { GallerySearchField } from '../components/ui/GallerySearchField';
import { Popover } from '../components/ui/Popover';
import { Tabs, TabsList, Tab, TabPanel } from '../components/ui/Tabs';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../components/ui/Menu';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { matchesSearchDocument } from '../../../shared/fuzzy-search';
import '../../../packages/design-system/studio/discovery.css';
import { RiArrowDownSLine, RiArrowRightLine, RiCheckLine, RiCloseLine, RiEqualizerLine } from 'open-design-ui/icons';

export { GallerySearchField };

export type GalleryFilters = Partial<Record<string, string[]>>;
export type GalleryFacet = { key: string; label: string; values: string[] };
export const toggleGalleryFilter = (filters: GalleryFilters, key: string, value: string) => ({ ...filters, [key]: filters[key]?.includes(value) ? filters[key]!.filter(item => item !== value) : [...(filters[key] || []), value] });
export const matchesGalleryFilters = (filters: GalleryFilters, values: (key: string) => string[]) => Object.entries(filters).every(([key, selected]) => !selected?.length || selected.some(value => values(key).includes(value)));
export const matchesGallerySearch = (query: string, text: string) => !query.trim() || matchesSearchDocument({ title: text }, query);
export const formatGalleryFacetValue = (key: string, value: string, t: (text: string) => string) => (key === 'brand' ? value : t(value));

/** Shared template/Brand Kit draft filters. Dismissal never applies unfinished choices. */
export function GalleryFilterPopover({ groups, open, onOpenChange, draft, onChange, tab, onTabChange, query, onQueryChange, active, countLabel, onApply, onClear, hasDraft, extra, renderValue, formatValue }: {
  groups: GalleryFacet[]; open: boolean; onOpenChange: (open: boolean) => void;
  draft: GalleryFilters; onChange: (filters: GalleryFilters) => void; tab: string; onTabChange: (tab: string) => void;
  query: string; onQueryChange: (query: string) => void; active: boolean; countLabel: string;
  onApply: () => void; onClear: () => void; hasDraft: boolean;
  extra?: { label: string; checked: boolean; onChange: (value: boolean) => void };
  renderValue?: (key: string, value: string) => ReactNode;
  formatValue?: (key: string, value: string) => string;
}) {
  const { t } = useI18n();
  const labelForValue = (key: string, value: string) => (formatValue ? formatValue(key, value) : formatGalleryFacetValue(key, value, t));
  return <Popover tooltip={t('Filters')} modal={false} open={open} onOpenChange={onOpenChange} container={null} align="end" aria-label={t('Filters')} className="om-selection-panel om-gallery-filter"
    trigger={<Button variant="plain" className="om-button om-icon-button om-gallery-filter-trigger" aria-label={t('Filters')}><RiEqualizerLine size={16} className="motion-icon" />{active && <span className="om-status-dot" aria-hidden="true" />}</Button>}>
    <header className="om-gallery-filter-header"><strong>{t('Filters')}</strong>{extra && <Button variant="plain" role="checkbox" aria-checked={extra.checked} className="om-gallery-filter-extra" onClick={() => extra.onChange(!extra.checked)}>{t(extra.label)}<span className="om-gallery-choice-check" aria-hidden="true">{extra.checked && <RiCheckLine size={12} className="motion-icon" />}</span></Button>}<Tooltip label={t('Close filters')}><Button size="xs" variant="ghost" className="om-button om-icon-button" onClick={() => onOpenChange(false)} aria-label={t('Close filters')} icon={<RiCloseLine size={17} className="motion-icon" />} /></Tooltip></header>
    <Tabs value={tab} onValueChange={value => { onTabChange(String(value)); onQueryChange(''); }} orientation="vertical" className="om-gallery-filter-body">
      <TabsList className="om-gallery-filter-tabs" aria-label={t('Filter categories')}>
        {groups.map(group => <Tab key={group.key} value={group.key} className="om-gallery-filter-tab" aria-label={t(group.label)}><span>{t(group.label)}</span>{Boolean(draft[group.key]?.length) && <span>{draft[group.key]!.length}</span>}</Tab>)}
      </TabsList>
      {groups.map(group => <TabPanel key={group.key} value={group.key} className="om-gallery-filter-panel">
        <div className="om-gallery-facet-header"><strong>{t(group.label)}</strong><Button variant="plain" className="om-nav-item" disabled={!draft[group.key]?.length} onClick={() => onChange({ ...draft, [group.key]: [] })}>{t('Clear selection')}</Button></div>
        {group.values.length > 12 && <GallerySearchField label={t('Search options…')} value={query} onChange={onQueryChange} className="om-gallery-facet-search" />}
        <div className="om-gallery-facet-grid">{group.values.filter(value => !query.trim() || matchesSearchDocument({ title: labelForValue(group.key, value), aliases: [value] }, query)).map(value => {
          const checked = draft[group.key]?.includes(value) ?? false;
          const label = labelForValue(group.key, value);
          return <Button variant="plain" key={value} role="checkbox" aria-checked={checked} aria-label={label} className="om-gallery-facet-choice" onClick={() => onChange(toggleGalleryFilter(draft, group.key, value))}><span className="om-gallery-facet-option">{renderValue?.(group.key, value)}<span>{label}</span></span><span className="om-gallery-choice-check" aria-hidden="true">{checked && <RiCheckLine size={12} className="motion-icon" />}</span></Button>;
        })}</div>
        {query.trim() && !group.values.some(value => matchesSearchDocument({ title: labelForValue(group.key, value), aliases: [value] }, query)) && <p className="om-muted">{t('No matching options.')}</p>}
      </TabPanel>)}
    </Tabs>
    <footer className="om-gallery-filter-footer"><Button variant="plain" className="om-nav-item" disabled={!hasDraft} onClick={onClear}>{t('Clear filters')}</Button><span role="status" aria-live="polite" aria-atomic="true">{countLabel}</span><Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={onApply}>{t('Apply filters')}<RiArrowRightLine size={14} className="motion-icon" /></Button></footer>
  </Popover>;
}
export function GallerySortMenu({ value, options, onChange }: { value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return <Menu modal={false} container={null} align="end" aria-label={t('Sort')} className="om-selection-panel om-menu-panel" trigger={<Button variant="plain" className="om-button om-gallery-sort" aria-label={t('Sort')}><span>{t(options.find(([key]) => key === value)?.[1] || 'Sort')}</span><RiArrowDownSLine size={14} className="motion-icon" /></Button>}><MenuRadioGroup value={value} onValueChange={onChange}>{options.map(([key, label]) => <MenuRadioItem key={key} value={key}>{t(label)}</MenuRadioItem>)}</MenuRadioGroup></Menu>;
}
