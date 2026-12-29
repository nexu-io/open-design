import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { preloadWorkspacePage } from '../router/lazyPages';
import { assetKinds, useAssetSourceOptions, type AssetKind, type useAssetBrowser } from './AssetBrowser';
import {
  DESIGN_SCENARIO_FILTERS,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
} from './StudioProjectsSection';
import { RiArrowDownSLine, RiCalendarLine, RiCheckLine, RiCheckboxCircleLine, RiDeleteBinLine, RiLayoutGridLine, RiMenuLine, RiMore2Line, RiSearchLine } from 'open-design-ui/icons';

export type AssetToolbarTabCounts = Partial<
  Record<'all' | 'design' | 'motion' | 'games' | 'tv' | 'image' | 'video' | 'audio' | 'trash', number>
>;

/**
 * Library toolbar (strictly backend-backed controls):
 * 1. Left: Primary Category Tabs (All | Design | Motion | Games | Short Drama | Images | Video | Audio) + live counts
 * 2. Right (Context-aware secondary filters):
 *    - Design tab: Design sub-type dropdown (+ visibility scope in team workspace)
 *    - Motion / Games / Short Drama tabs: visibility scope in team workspace
 *    - Image / Video / Audio tabs: Source dropdown (All / AI generated / Local upload / Rendered export)
 * 3. Far Right: Utility controls (Select, Sort + View + Card size + Group-by-date menu, Trash)
 */
export function AssetGalleryToolbar({
  browser,
  onKindChange,
  tabCounts,
  design = false,
  onDesign,
  designScenarioFilter = null,
  onDesignScenarioFilterChange,
  motion = false,
  onMotion,
  games = false,
  onGames,
  tv = false,
  onTv,
  brandKits = false,
  onBrandKits,
  visibilityFilter = 'all',
  onVisibilityFilterChange,
  hideSearch = false,
  viewMode = 'grid',
  onViewModeChange,
  cardSize = 'md',
  onCardSizeChange,
  groupByDate = false,
  onGroupByDateChange,
  selecting = false,
  onToggleSelecting,
}: {
  browser: ReturnType<typeof useAssetBrowser>;
  onKindChange: (kind: AssetKind) => void;
  tabCounts?: AssetToolbarTabCounts;
  design?: boolean;
  onDesign?: () => void;
  designScenarioFilter?: string | null;
  onDesignScenarioFilterChange?: (next: string | null) => void;
  motion?: boolean;
  onMotion?: () => void;
  /** The Games category (games made in Game Studio) is shown when onGames is provided. */
  games?: boolean;
  onGames?: () => void;
  /** The TV category (projects and media made in TV Studio) is shown when onTv is provided. */
  tv?: boolean;
  onTv?: () => void;
  /** The Brand Kit category is shown when onBrandKits is provided. */
  brandKits?: boolean;
  onBrandKits?: () => void;
  visibilityFilter?: AssetVisibilityFilter;
  onVisibilityFilterChange?: (next: AssetVisibilityFilter) => void;
  hideSearch?: boolean;
  viewMode?: AssetLibraryViewMode;
  onViewModeChange?: (next: AssetLibraryViewMode) => void;
  cardSize?: AssetCardSize;
  onCardSizeChange?: (next: AssetCardSize) => void;
  groupByDate?: boolean;
  onGroupByDateChange?: (next: boolean) => void;
  selecting?: boolean;
  onToggleSelecting?: () => void;
}) {
  const { t } = useI18n();
  const { kind, query, setQuery, submitQuery, source, setSource, sort, setSort } = browser;
  const sources = useAssetSourceOptions().filter(item => item.value !== 'game');
  const sorts = [
    { value: 'newest', label: t('Newest') },
    { value: 'oldest', label: t('Oldest first') },
    { value: 'name', label: t('Name') },
  ];
  const inProjectTab = design || motion || games || tv;
  const inExternalSection = inProjectTab || brandKits;
  const isMediaKindTab = !inExternalSection && (kind === 'image' || kind === 'video' || kind === 'audio');
  const isAssetCollectionTab = !inExternalSection && kind !== 'trash';
  const allKindItem = assetKinds.find(item => item.id === 'all');
  const mediaKindItems = assetKinds.filter(item => item.id !== 'all');
  const matchedDesignScenario = designScenarioFilter
    ? DESIGN_SCENARIO_FILTERS.find(item => item.scenario === designScenarioFilter)
    : undefined;
  const activeDesignSubLabel = matchedDesignScenario ? t(matchedDesignScenario.labelKey) : t('All design');
  const searchAriaLabel = design
    ? t('Search design projects')
    : motion
      ? t('Search Motion projects')
      : games
        ? t('Search games')
        : tv
          ? t('Search Short Drama projects')
          : t('Search library assets');
  const searchPlaceholder = design || motion || games || tv
    ? searchAriaLabel
    : t('Search by name, prompt, or model…');
  const renderCount = (key: keyof AssetToolbarTabCounts) => {
    const value = tabCounts?.[key];
    return typeof value === 'number' && value > 0
      ? <span className="om-asset-tab-count" data-count={value} aria-hidden="true" />
      : null;
  };
  const hasActiveFilters = Boolean(
    query
    || (source !== 'all' && !inExternalSection)
    || (design && Boolean(designScenarioFilter))
    || (inProjectTab && visibilityFilter !== 'all' && Boolean(onVisibilityFilterChange)),
  );

  return <div className="om-asset-gallery-toolbar">
    <div className="om-asset-gallery-browse">
      <nav className="om-asset-tabs" aria-label={t('Asset types')}>
        {allKindItem && (
          <Button
            variant="plain"
            key={allKindItem.id}
            className="om-nav-item"
            aria-label={t('All')}
            aria-current={kind === 'all' && !inExternalSection ? 'page' : undefined}
            onClick={() => onKindChange('all')}
          >
            <span>{t('All')}</span>
            {renderCount('all')}
          </Button>
        )}
        {onDesign && (
          <Button
            variant="plain"
            className="om-nav-item"
            aria-label={t('Design', undefined, 'asset library')}
            aria-current={design ? 'page' : undefined}
            onClick={onDesign}
          >
            <span>{t('Design', undefined, 'asset library')}</span>
            {renderCount('design')}
          </Button>
        )}
        {onMotion && (
          <Button
            variant="plain"
            className="om-nav-item"
            aria-label="Motion"
            aria-current={motion ? 'page' : undefined}
            onClick={onMotion}
          >
            <span>Motion</span>
            {renderCount('motion')}
          </Button>
        )}
        {onGames && (
          <Button
            variant="plain"
            className="om-nav-item"
            aria-label={t('Games')}
            aria-current={games ? 'page' : undefined}
            onClick={onGames}
          >
            <span>{t('Games')}</span>
            {renderCount('games')}
          </Button>
        )}
        {onTv && (
          <Button
            variant="plain"
            className="om-nav-item"
            aria-label={t('Short Drama')}
            aria-current={tv ? 'page' : undefined}
            onClick={onTv}
          >
            <span>{t('Short Drama')}</span>
            {renderCount('tv')}
          </Button>
        )}
        {mediaKindItems.map(item => (
          <Button
            variant="plain"
            key={item.id}
            className="om-nav-item"
            aria-label={t(item.label)}
            aria-current={kind === item.id && !inExternalSection ? 'page' : undefined}
            onClick={() => onKindChange(item.id)}
          >
            <span>{t(item.label)}</span>
            {renderCount(item.id)}
          </Button>
        ))}
        {onBrandKits && (
          <Button
            variant="plain"
            className="om-nav-item"
            aria-current={brandKits ? 'page' : undefined}
            onPointerEnter={() => preloadWorkspacePage('brandKit')}
            onFocus={() => preloadWorkspacePage('brandKit')}
            onClick={onBrandKits}
          >
            {t('Brand Kit')}
          </Button>
        )}
      </nav>
    </div>
    <div className="om-asset-gallery-tools">
      {!hideSearch && (
        <Input
          size="default"
          type="search"
          className="om-asset-search"
          prefix={<RiSearchLine size={15} className="text-text-muted" />}
          aria-label={searchAriaLabel}
          placeholder={searchPlaceholder}
          value={query}
          onValueChange={setQuery}
          onBlur={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              if (inExternalSection) setQuery(event.currentTarget.value);
              else submitQuery(event.currentTarget.value);
            }
          }}
          maxLength={200}
        />
      )}
      {design && onDesignScenarioFilterChange && (
        <Menu
          modal={false}
          align="end"
          aria-label={t('Design type')}
          trigger={
            <Button variant="secondary" size="sm" className="om-asset-type-filter-btn">
              {activeDesignSubLabel}
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <MenuRadioGroup
            value={designScenarioFilter ?? 'all'}
            onValueChange={value => onDesignScenarioFilterChange(value === 'all' ? null : String(value))}
          >
            <MenuRadioItem value="all" closeOnClick>{t('All design')}</MenuRadioItem>
            {DESIGN_SCENARIO_FILTERS.map(item => (
              <MenuRadioItem key={item.value} value={item.scenario} closeOnClick>
                {t(item.labelKey)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </Menu>
      )}
      {isMediaKindTab && (
        <Menu
          modal={false}
          align="end"
          aria-label={t('Source')}
          trigger={
            <Button variant="secondary" size="sm" className="om-asset-type-filter-btn" aria-label={t('Source')}>
              {sources.find(item => item.value === source)?.label ?? sources[0]?.label}
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <MenuRadioGroup value={source} onValueChange={value => setSource(String(value))}>
            {sources.map(item => <MenuRadioItem key={item.value} value={item.value} closeOnClick>{item.label}</MenuRadioItem>)}
          </MenuRadioGroup>
        </Menu>
      )}
      {inProjectTab && onVisibilityFilterChange && (
        <Menu
          modal={false}
          align="end"
          aria-label={t('Visibility')}
          trigger={
            <Button
              variant={visibilityFilter !== 'all' ? 'secondary' : 'ghost'}
              size="sm"
              className="om-asset-type-filter-btn"
              aria-label={t('Visibility')}
            >
              {visibilityFilter === 'team'
                ? t('Team shared')
                : visibilityFilter === 'private'
                  ? t('Private')
                  : t('All scope')}
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <MenuRadioGroup value={visibilityFilter} onValueChange={value => onVisibilityFilterChange(value as AssetVisibilityFilter)}>
            <MenuRadioItem value="all" closeOnClick>{t('All scope')}</MenuRadioItem>
            <MenuRadioItem value="private" closeOnClick>{t('Private')}</MenuRadioItem>
            <MenuRadioItem value="team" closeOnClick>{t('Team shared')}</MenuRadioItem>
          </MenuRadioGroup>
        </Menu>
      )}
      {onToggleSelecting && !brandKits && (
        <Button
          size="sm"
          variant={selecting ? 'secondary' : 'ghost'}
          className="om-asset-toolbar-select-btn"
          aria-pressed={selecting}
          icon={<RiCheckboxCircleLine size={15} />}
          onClick={onToggleSelecting}
        >
          {t('Select')}
        </Button>
      )}
      {!brandKits && (
        <Menu
          modal={false}
          align="end"
          aria-label={t('Sort')}
          className="om-selection-panel om-menu-panel"
          trigger={
            <Button
              size="xs"
              variant="ghost"
              aria-label={t('Sort')}
              icon={<RiMore2Line size={16} />}
            />
          }
        >
          <MenuGroup>
            <MenuGroupLabel>{t('Sort')}</MenuGroupLabel>
            <MenuRadioGroup value={sort} onValueChange={value => setSort(String(value))}>
              {sorts.map(item => (
                <MenuRadioItem key={item.value} value={item.value} closeOnClick>
                  {item.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
          {onViewModeChange && (
            <>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>{t('View')}</MenuGroupLabel>
                <MenuRadioGroup value={viewMode} onValueChange={value => onViewModeChange(value as AssetLibraryViewMode)}>
                  <MenuRadioItem value="grid" closeOnClick>
                    <span className="om-menu-label"><RiLayoutGridLine size={15} />{t('Grid view')}</span>
                  </MenuRadioItem>
                  <MenuRadioItem value="list" closeOnClick>
                    <span className="om-menu-label"><RiMenuLine size={15} />{t('List view')}</span>
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuGroup>
            </>
          )}
          {onCardSizeChange && viewMode === 'grid' && (
            <>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>{t('Card size')}</MenuGroupLabel>
                <MenuRadioGroup value={cardSize} onValueChange={value => onCardSizeChange(value as AssetCardSize)}>
                  <MenuRadioItem value="sm" closeOnClick>{t('Small', undefined, 'card size')}</MenuRadioItem>
                  <MenuRadioItem value="md" closeOnClick>{t('Medium', undefined, 'card size')}</MenuRadioItem>
                  <MenuRadioItem value="lg" closeOnClick>{t('Large', undefined, 'card size')}</MenuRadioItem>
                </MenuRadioGroup>
              </MenuGroup>
            </>
          )}
          {isAssetCollectionTab && onGroupByDateChange && viewMode === 'grid' && (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => onGroupByDateChange(!groupByDate)}>
                <span className="om-menu-label">
                  <RiCalendarLine size={15} />
                  {t('Group by date')}
                  {groupByDate && <RiCheckLine size={14} className="om-visibility-menu-check" />}
                </span>
              </MenuItem>
            </>
          )}
        </Menu>
      )}
      <Button
        size="sm"
        variant={kind === 'trash' && !inExternalSection ? 'secondary' : 'ghost'}
        className="om-asset-trash-btn"
        aria-label={t('Trash')}
        aria-pressed={kind === 'trash' && !inExternalSection}
        icon={<RiDeleteBinLine size={15} />}
        onClick={() => onKindChange('trash')}
      >
        <span>{t('Trash')}</span>
        {renderCount('trash')}
      </Button>
    </div>
    {hasActiveFilters && (
      <div className="om-asset-gallery-clear">
        <Button
          variant="plain"
          className="om-nav-item"
          onClick={() => {
            setQuery('');
            setSource('all');
            onDesignScenarioFilterChange?.(null);
            onVisibilityFilterChange?.('all');
          }}
        >
          {t('Clear filters')}
        </Button>
      </div>
    )}
  </div>;
}
