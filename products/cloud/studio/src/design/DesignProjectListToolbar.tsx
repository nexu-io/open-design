import { useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { RemixIcon } from '../../../packages/design-system/react/RemixIcons';
import {
  designScenarios,
  findDesignScenario,
  type DesignProject,
  type DesignScenarioId,
} from '../../../shared/design-project';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { MenuPanel } from '../components/ui/MenuPanel';
import { useI18n } from '../i18n/I18n';
import type { V2FilterCategory } from '../../../tracking/v2/enums.ts';
import './designProjectListToolbar.css';

export type DesignProjectSortKey = 'updated_desc' | 'created_desc' | 'updated_asc' | 'title_asc' | 'title_desc';
export type DesignProjectSourceFilter = 'all' | DesignProject['source'];

const DESIGN_SORT_OPTIONS: ReadonlyArray<{ id: DesignProjectSortKey; label: string }> = [
  { id: 'updated_desc', label: 'Recently updated' },
  { id: 'created_desc', label: 'Newest created' },
  { id: 'updated_asc', label: 'Oldest updated' },
  { id: 'title_asc', label: 'Name A–Z' },
  { id: 'title_desc', label: 'Name Z–A' },
];

const DESIGN_SOURCE_OPTIONS: ReadonlyArray<{ id: DesignProjectSourceFilter; label: string }> = [
  { id: 'all', label: 'All sources' },
  { id: 'template', label: 'From template' },
  { id: 'blank', label: 'Blank' },
  { id: 'import', label: 'Imported' },
  { id: 'duplicate', label: 'Duplicated' },
];

export function mapDesignScenarioToV2FilterCategory(value: string): V2FilterCategory {
  if (value === 'all') return 'all';
  if (value === 'deck') return 'ppt';
  if (value === 'prototype' || value === 'mobile-app' || value === 'live-artifact') return 'prototype';
  if (value === 'web-clone') return 'website';
  return 'design';
}

export function filterAndSortDesignProjects(
  projects: readonly DesignProject[],
  options: {
    query: string;
    scenario?: DesignScenarioId;
    filterScenario: string;
    filterSource: DesignProjectSourceFilter;
    sortBy: DesignProjectSortKey;
    sortExplicit?: boolean;
    compact?: boolean;
    labelForScenario?: (scenarioId: DesignScenarioId) => string;
  },
): DesignProject[] {
  const {
    query,
    scenario,
    filterScenario,
    filterSource,
    sortBy,
    sortExplicit = false,
    compact = false,
    labelForScenario,
  } = options;
  const scoped = projects.filter(p => (
    (scenario || filterScenario === 'all' || p.scenario === filterScenario)
    && (filterSource === 'all' || p.source === filterSource)
  ));
  const trimmed = query.trim();
  const matched = trimmed
    ? rankSearchResults(scoped, trimmed, p => {
        const scenarioDef = findDesignScenario(p.scenario);
        const localizedLabel = labelForScenario && scenarioDef ? labelForScenario(scenarioDef.id) : (scenarioDef?.label ?? p.scenario);
        return {
          id: p.id,
          title: p.title,
          subtitle: localizedLabel,
          aliases: [p.scenario, scenarioDef?.label ?? '', p.source],
        };
      }).map(r => r.item)
    : [...scoped];

  if (!trimmed || sortExplicit || sortBy !== 'updated_desc') {
    matched.sort((a, b) => {
      switch (sortBy) {
        case 'created_desc':
          return (b.createdAt - a.createdAt) || (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id);
        case 'updated_asc':
          return (a.updatedAt - b.updatedAt) || (a.createdAt - b.createdAt) || a.id.localeCompare(b.id);
        case 'title_asc':
          return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
            || (b.updatedAt - a.updatedAt)
            || a.id.localeCompare(b.id);
        case 'title_desc':
          return b.title.localeCompare(a.title, undefined, { numeric: true, sensitivity: 'base' })
            || (b.updatedAt - a.updatedAt)
            || a.id.localeCompare(b.id);
        case 'updated_desc':
        default:
          return (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt) || a.id.localeCompare(b.id);
      }
    });
  }

  return matched.slice(0, compact ? 6 : 200);
}

export function DesignProjectListToolbar({
  scenario,
  query,
  filterScenario,
  filterSource,
  sortBy,
  hasActiveFilters,
  shownCount,
  totalCount,
  trashed,
  deferred,
  importing,
  onQueryChange,
  onSelectScenario,
  onSelectSource,
  onSelectSort,
  onClearFilters,
  onToggleTrashed,
  onImportFile,
  onCreateScenario,
}: {
  scenario?: DesignScenarioId;
  query: string;
  filterScenario: string;
  filterSource: DesignProjectSourceFilter;
  sortBy: DesignProjectSortKey;
  hasActiveFilters: boolean;
  shownCount: number;
  totalCount: number;
  trashed: boolean;
  deferred: boolean;
  importing: boolean;
  onQueryChange: (value: string) => void;
  onSelectScenario: (value: string) => void;
  onSelectSource: (value: DesignProjectSourceFilter) => void;
  onSelectSort: (value: DesignProjectSortKey) => void;
  onClearFilters: () => void;
  onToggleTrashed: () => void;
  onImportFile: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onCreateScenario: (scenarioId: DesignScenarioId) => void;
}) {
  const { t } = useI18n();
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeSourceLabel = DESIGN_SOURCE_OPTIONS.find(opt => opt.id === filterSource)?.label ?? 'All sources';
  const activeSortLabel = DESIGN_SORT_OPTIONS.find(opt => opt.id === sortBy)?.label ?? 'Recently updated';

  return (
    <div className="om-design-list-toolbar">
      <div className="om-design-section-head">
        <div className="om-design-header-group">
          <div className="om-design-search-wrap">
            <RemixIcon name="search-line" size={14} className="om-design-search-icon" />
            <input
              type="search"
              className="om-design-input om-design-search-input"
              placeholder={t('Search design projects…')}
              aria-label={t('Search design projects…')}
              value={query}
              onChange={e => onQueryChange(e.target.value)}
            />
            {query && (
              <IconButton
                variant="plain"
                size="sm"
                className="om-design-search-clear"
                aria-label={t('Clear search')}
                icon={<RemixIcon name="close-line" size={13} />}
                onClick={() => onQueryChange('')}
              />
            )}
          </div>

          <Popover.Root modal={false} open={sourceMenuOpen} onOpenChange={setSourceMenuOpen}>
            <Popover.Trigger render={
              <Button
                type="button"
                size="sm"
                variant={filterSource !== 'all' ? 'secondary' : 'ghost'}
                aria-label={t('Filter by source')}
                icon={<RemixIcon name="filter-3-line" size={14} />}
              >
                <span>{t(activeSourceLabel)}</span>
                <RemixIcon name="arrow-down-s-line" size={14} />
              </Button>
            } />
            <Popover.Portal>
              <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-150">
                <Popover.Popup render={<MenuPanel />} initialFocus={false} className="om-design-filter-popover" role="menu" aria-label={t('Filter by source')}>
                  {DESIGN_SOURCE_OPTIONS.map(opt => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={filterSource === opt.id ? 'secondary' : 'ghost'}
                      className="om-design-popover-option"
                      role="menuitemradio"
                      aria-checked={filterSource === opt.id}
                      onClick={() => {
                        setSourceMenuOpen(false);
                        onSelectSource(opt.id);
                      }}
                    >
                      <span>{t(opt.label)}</span>
                      {filterSource === opt.id && <RemixIcon name="check-line" size={14} />}
                    </Button>
                  ))}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>

          <Popover.Root modal={false} open={sortMenuOpen} onOpenChange={setSortMenuOpen}>
            <Popover.Trigger render={
              <Button
                type="button"
                size="sm"
                variant={sortBy !== 'updated_desc' ? 'secondary' : 'ghost'}
                aria-label={t('Sort projects')}
                icon={<RemixIcon name="sort-desc" size={14} />}
              >
                <span>{t(activeSortLabel)}</span>
                <RemixIcon name="arrow-down-s-line" size={14} />
              </Button>
            } />
            <Popover.Portal>
              <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-150">
                <Popover.Popup render={<MenuPanel />} initialFocus={false} className="om-design-filter-popover" role="menu" aria-label={t('Sort projects')}>
                  {DESIGN_SORT_OPTIONS.map(opt => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={sortBy === opt.id ? 'secondary' : 'ghost'}
                      className="om-design-popover-option"
                      role="menuitemradio"
                      aria-checked={sortBy === opt.id}
                      onClick={() => {
                        setSortMenuOpen(false);
                        onSelectSort(opt.id);
                      }}
                    >
                      <span>{t(opt.label)}</span>
                      {sortBy === opt.id && <RemixIcon name="check-line" size={14} />}
                    </Button>
                  ))}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        </div>

        <div className="om-design-header-group">
          <Button type="button" size="sm" variant={trashed ? 'secondary' : 'ghost'} disabled={deferred} icon={<RemixIcon name="delete-bin-line" size={14} />} onClick={onToggleTrashed}>
            {trashed ? t('Viewing Trash') : t('Trash')}
          </Button>
          <input ref={fileInputRef} type="file" accept=".zip" style={{ display: 'none' }} onChange={onImportFile} />
          <Button type="button" size="sm" variant="secondary" loading={importing} disabled={deferred} icon={<RemixIcon name="upload-2-line" size={14} />} onClick={() => fileInputRef.current?.click()}>
            {t('Import ZIP')}
          </Button>
          <Popover.Root modal={false} open={!deferred && newMenuOpen} onOpenChange={open => { if (!deferred) setNewMenuOpen(open); }}>
            <Popover.Trigger render={
              <Button type="button" size="sm" variant="primary" disabled={deferred} icon={<RemixIcon name="add-line" size={14} />}>
                {t('New project')}
              </Button>
            } />
            <Popover.Portal>
              <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
                <Popover.Popup className="om-design-popover">
                  {designScenarios.map(s => (
                    <Button
                      key={s.id}
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon={<RemixIcon name={s.icon} size={14} />}
                      style={{ justifyContent: 'flex-start' }}
                      onClick={() => {
                        setNewMenuOpen(false);
                        onCreateScenario(s.id);
                      }}
                    >
                      {t(s.label)}
                    </Button>
                  ))}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      {(!scenario || hasActiveFilters) && (
        <div className="om-design-filter-row">
          {!scenario && (
            <div className="om-design-segmented om-design-scenario-segmented" role="group" aria-label={t('Filter by type')}>
              <Button type="button" size="sm" variant={filterScenario === 'all' ? 'secondary' : 'ghost'} onClick={() => onSelectScenario('all')}>{t('All')}</Button>
              {designScenarios.map(s => (
                <Button key={s.id} type="button" size="sm" variant={filterScenario === s.id ? 'secondary' : 'ghost'} onClick={() => onSelectScenario(s.id)}>
                  {t(s.label)}
                </Button>
              ))}
            </div>
          )}
          {hasActiveFilters && (
            <div className="om-design-list-meta">
              <span className="om-design-list-count">
                {t('{shown} of {total}', { shown: shownCount, total: totalCount })}
              </span>
              <Button type="button" size="sm" variant="ghost" icon={<RemixIcon name="close-line" size={13} />} onClick={onClearFilters}>
                {t('Clear filters')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
