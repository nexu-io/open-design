import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogModel } from '../../../../shared/model-catalog';
import { sanitizeSnakeEnum } from '../../../../tracking/v2/contract.ts';
import { useI18n } from '../../i18n/I18n';
import { Skeleton } from '../../components/ui/Skeleton';
import { motionApi } from '../useWorkspace';
import { newTrackingId, send, slugField } from '../reporting';
import { trackV2ElementClicked, trackV2SearchFinished } from '../trackingV2';
import { isReportableGameSearchQuery } from './gameTracking';
import './gameAssets3D.css';
import { ChipRail } from './ChipRail';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';

/** Built-in 3D props from the model catalog (`opengame-kits:<category>/<name>`), with their category. */
export interface GameAsset { id: string; title: string; thumbnailUrl: string; category: string }

/** Category labels in the order the chips show them; unknown categories follow, unlabelled. */
const CATEGORY_LABELS: Record<string, string> = {
  characters: 'Characters',
  vehicles: 'Vehicles',
  weapons: 'Weapons',
  environment: 'Environment',
  nature: 'Nature',
  obstacles: 'Obstacles',
  pickups: 'Pickups',
  mechanisms: 'Mechanisms',
  towers: 'Towers',
};
const KIT_ID = /^opengame-kits:([a-z0-9_-]+)\/[a-z0-9_-]+$/;
const track = { page_name: 'creative_studio', studio_id: 'game', area: 'game_market' } as const;

/** Every built-in kit, following the catalog's pages (two today). Stops after a few pages to stay bounded. */
export async function loadGameAssets(signal?: AbortSignal): Promise<GameAsset[]> {
  const assets: GameAsset[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < 5; page++) {
    const { models, nextCursor } = await motionApi<{ models: CatalogModel[]; nextCursor?: string | null }>(
      `/model-catalog/search?q=opengame-kits&dimension=3d${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal });
    for (const model of models) {
      const category = KIT_ID.exec(model.id)?.[1];
      if (category && model.thumbnailUrl) assets.push({ id: model.id, title: model.title, thumbnailUrl: model.thumbnailUrl, category });
    }
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return assets;
}

/**
 * The Game Studio's Free assets tab: the built-in 3D props with category chips and a grid of previews.
 * Choosing a prop hands back a brief that names it; the studio puts it in the composer without sending.
 */
type GameAssetProps = {
  onUse: (prompt: string, asset: GameAsset) => void;
  selectedIds?: ReadonlySet<string>;
  load?: typeof loadGameAssets;
};

export function GameAssets3D({ onUse, selectedIds, load = loadGameAssets }: GameAssetProps) {
  const { t } = useI18n();
  const useInChat = t('Use in chat');
  const [assets, setAssets] = useState<GameAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void load(controller.signal).then(list => {
      if (!controller.signal.aborted) setAssets(list);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [load, attempt]);
  const categories = useMemo(() => {
    const present = new Set((assets ?? []).map(asset => asset.category));
    return [...Object.keys(CATEGORY_LABELS).filter(id => present.has(id)), ...[...present].filter(id => !(id in CATEGORY_LABELS))];
  }, [assets]);
  const label = (id: string) => (CATEGORY_LABELS[id] ? t(CATEGORY_LABELS[id], undefined, '3D asset category') : id);
  const search = query.trim().toLowerCase();
  const matches = (assets ?? []).filter(asset => (category === 'all' || asset.category === category)
    && asset.title.toLowerCase().includes(search));
  const lastReportedSearchRef = useRef<string | null>(null);
  useEffect(() => {
    if (!assets) return;
    const trimmed = query.trim();
    if (!trimmed) {
      lastReportedSearchRef.current = null;
      return;
    }
    if (!isReportableGameSearchQuery(trimmed)) return;
    const key = `${category}:${trimmed.toLowerCase()}`;
    if (lastReportedSearchRef.current === key) return;
    const timer = window.setTimeout(() => {
      lastReportedSearchRef.current = key;
      const count = assets.filter(asset => (category === 'all' || asset.category === category)
        && asset.title.toLowerCase().includes(trimmed.toLowerCase())).length;
      trackV2SearchFinished(
        {
          search_id: newTrackingId(),
          search_scope: 'asset',
          query_text: trimmed,
          result_count: count,
          filter_category: category === 'all' ? 'all' : 'other',
          duration_ms: 0,
        },
        { studio: 'game', workType: 'game' },
      );
    }, 500);
    return () => window.clearTimeout(timer);
  }, [assets, category, query]);

  if (failed) {
    return <div className="om-game-assets-empty">
      <Alert variant="error" compact action={<Button size="xs" type="button" variant="secondary" onClick={() => setAttempt(n => n + 1)}>{t('Retry')}</Button>}>
        {t('Free assets could not be loaded.')}
      </Alert>
    </div>;
  }
  return (
    <section className="om-game-assets" aria-label={t('Free assets')}>
      <div className="om-game-assets-bar">
        <ChipRail className="om-game-assets-chips" role="group" aria-label={t('Free asset categories')}>
          {['all', ...categories].map(id => (
            <Button key={id} variant="plain" type="button" className="om-game-assets-chip" aria-pressed={category === id} onClick={() => {
              send('ui_click', { ...track, element: 'category_select', resource_id: 'opengame-kits', ...slugField('filter_value', id) });
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'game',
                  area: 'free_asset_library',
                  element: 'category_select',
                  option_value: sanitizeSnakeEnum(id),
                },
                { studio: 'game', workType: 'game' },
              );
              setCategory(id);
            }}>{id === 'all' ? t('All') : label(id)}</Button>
          ))}
        </ChipRail>
        <div className="om-game-assets-tools">
          <Input
            ref={searchInputRef}
            size="default"
            type="search"
            data-panel-search-input="true"
            data-has-value={query ? 'true' : undefined}
            className="om-game-assets-search"
            prefix={<RiSearchLine size={14} className="text-text-muted" onClick={() => searchInputRef.current?.focus()} />}
            suffix={query ? (
              <Button
                variant="plain"
                type="button"
                className="om-game-assets-search-clear"
                aria-label={t('Clear')}
                onMouseDown={event => event.preventDefault()}
                onClick={event => {
                  event.stopPropagation();
                  setQuery('');
                }}
              >
                <RiCloseLine size={12} />
              </Button>
            ) : undefined}
            value={query}
            onValueChange={setQuery}
            aria-label={t('Search assets')}
            placeholder={t('Search assets')}
          />
          {assets && <span className="sr-only" role="status">{t('{count} 3D props', { count: matches.length })}</span>}
        </div>
      </div>
      {assets && !matches.length ? <p className="om-muted">{t(assets.length ? 'No assets found' : 'No free assets yet.')}</p> : (
        <ul className="om-game-assets-grid">
          {!assets && Array.from({ length: 10 }, (_, index) => <li key={index}><Skeleton /></li>)}
          {matches.map((asset, index) => {
            const isSelected = Boolean(selectedIds?.has(asset.id));
            return (
            <li key={asset.id}>
              <Button variant="plain" type="button" className="om-game-asset" data-selected={isSelected || undefined} aria-pressed={selectedIds ? isSelected : undefined} title={asset.title} aria-label={`${useInChat} · ${asset.title}`} onClick={() => {
                // `environment/brazier_pillar` reports as `environment-brazier-pillar` (tracking slugs allow letters, digits and hyphens).
                send('ui_click', { ...track, element: 'open_asset', position: index + 1, ...slugField('resource_id', asset.id.replace(/^opengame-kits:/, '').replace(/[/_]/g, '-')) });
                trackV2ElementClicked(
                  {
                    page: 'studio',
                    scene: 'game',
                    area: 'free_asset_library',
                    element: 'use_in_chat',
                    position: index + 1,
                    option_value: sanitizeSnakeEnum(asset.category),
                  },
                  { studio: 'game', workType: 'game' },
                );
                onUse(t('Make a 3D game with the built-in prop “{title}” ({id}).', { title: asset.title, id: asset.id }), asset);
              }}>
                <span className="om-game-asset-preview">
                  <img src={asset.thumbnailUrl} alt="" loading="lazy" />
                  <span className="om-game-asset-action">{isSelected ? t('Selected') : useInChat}</span>
                </span>
                <span className="om-game-asset-details">
                  <strong>{asset.title}</strong>
                  <small className="om-muted">{label(asset.category)}</small>
                </span>
              </Button>
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
