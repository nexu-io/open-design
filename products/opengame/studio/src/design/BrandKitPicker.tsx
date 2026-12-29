import { useEffect, useMemo, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { brandCatalogFile, type BrandCatalog, type BrandCatalogEntry } from '../../../shared/brand-catalog';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useI18n } from '../i18n/I18n';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { BrandKitLivePreview } from '../motion/BrandKitLivePreview';
import { brandFile, brandRequest, loadBrandKits, type BrandKit } from '../motion/brandKitClient';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import './design.css';
import { RiEyeLine, RiPaletteLine } from 'open-design-ui/icons';

export type SelectedBrandKit = {
  id: string;
  catalogId?: string;
  name: string;
  category: string;
  appearance?: string;
  description: string;
  posterUrl?: string;
  swatches: string[];
  tags: string[];
  websiteUrl?: string;
  isCustom?: boolean;
};

function fromUserKit(kit: BrandKit): SelectedBrandKit {
  const style = kit.sample?.style;
  const swatches = [
    style?.background,
    style?.surface,
    style?.primary,
    style?.foreground,
  ].filter((c): c is string => Boolean(c && c.startsWith('#')));
  return {
    id: kit.catalogId || kit.id,
    catalogId: kit.catalogId,
    name: kit.name,
    category: kit.catalogId ? 'Brand Kit' : 'My Brand Kit',
    description: kit.sample?.title || kit.websiteUrl || kit.url || '',
    posterUrl: kit.poster ? brandFile(kit, 'poster.png') : kit.catalogId ? brandCatalogFile(kit.catalogId, 'style-cover.svg') : undefined,
    swatches,
    tags: [],
    websiteUrl: kit.websiteUrl || kit.url || undefined,
    isCustom: !kit.catalogId,
  };
}

function fromCatalogEntry(entry: BrandCatalogEntry): SelectedBrandKit {
  return {
    id: entry.id,
    catalogId: entry.id,
    name: entry.name,
    category: entry.category,
    appearance: entry.appearance,
    description: entry.description,
    posterUrl: brandCatalogFile(entry.id, 'style-cover.svg'),
    swatches: [],
    tags: entry.tags || [],
    websiteUrl: entry.websiteUrl || entry.sourceUrl || undefined,
  };
}

/**
 * Brand Kit selector for Design Studio backed by OpenMotion's Brand Kit library.
 * Supports search, hover live cover preview, selection, and clicking to inspect full Brand Kit details.
 */
export function BrandKitPicker({
  selected,
  onSelect,
}: {
  selected: SelectedBrandKit | null;
  onSelect: (kit: SelectedBrandKit | null) => void;
}) {
  const { t } = useI18n();
  const brandKitEnabled = useCloudFeatureEnabled('brandKit');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [kits, setKits] = useState<SelectedBrandKit[]>([]);
  const [hovered, setHovered] = useState<SelectedBrandKit | null>(null);
  const [detailKit, setDetailKit] = useState<SelectedBrandKit | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    Promise.all([
      brandKitEnabled ? loadBrandKits(controller.signal).catch(() => [] as BrandKit[]) : Promise.resolve([] as BrandKit[]),
      brandRequest<BrandCatalog>('/catalog').catch(() => null),
    ]).then(([userKits, catalog]) => {
      if (!active) return;
      const merged: SelectedBrandKit[] = [];
      const seen = new Set<string>();
      for (const uk of userKits) {
        if (uk.state !== 'ready') continue;
        const item = fromUserKit(uk);
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
      for (const entry of catalog?.entries ?? []) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        merged.push(fromCatalogEntry(entry));
      }
      setKits(merged);
    });
    return () => { active = false; controller.abort(); };
  }, [brandKitEnabled]);

  const filtered = useMemo(() => rankSearchResults(kits, query, k => ({
    id: k.id,
    title: k.name,
    subtitle: k.category,
    description: k.description,
    tags: k.tags,
    aliases: [k.appearance ?? '', t(k.category), k.websiteUrl ?? ''],
  })).slice(0, 60).map(r => r.item), [kits, query, t]);

  const previewKit = hovered ?? selected ?? filtered[0] ?? null;

  return (
    <>
      <Popover.Root modal={false} open={open} onOpenChange={next => { setOpen(next); if (!next) setHovered(null); }}>
        <Popover.Trigger render={
          <Button type="button" size="xs" variant={selected ? 'secondary' : 'ghost'} icon={<RiPaletteLine size={14} />}>
            <span>{selected ? selected.name : t('Brand Kit')}</span>
            {selected && selected.swatches.length > 0 && (
              <span className="om-design-swatches">
                {selected.swatches.slice(0, 3).map(hex => (
                  <span key={hex} className="om-design-swatch" style={{ backgroundColor: hex }} />
                ))}
              </span>
            )}
          </Button>
        } />
        <Popover.Portal>
          <Popover.Positioner side="top" align="start" sideOffset={8} className="z-150">
            <Popover.Popup className="om-design-popover om-design-bk-popover">
              <div className="om-design-bk-split">
                <div className="om-design-bk-list-col">
                  <Input
                    type="search"
                    size="default"
                    className="om-design-input"
                    inputClassName="px-0"
                    style={{ minWidth: 0, width: '100%' }}
                    aria-label={t('Search Brand Kits…')}
                    placeholder={t('Search Brand Kits…')}
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                  <div className="om-design-bk-list">
                    {selected && (
                      <Button type="button" size="xs" variant="ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { onSelect(null); setOpen(false); }}>
                        {t('Clear Brand Kit')}
                      </Button>
                    )}
                    {filtered.map(kit => (
                      <div
                        key={kit.id}
                        className="om-design-bk-row"
                        data-active={selected?.id === kit.id}
                        onMouseEnter={() => setHovered(kit)}
                      >
                        <Button
                          type="button"
                          size="xs"
                          variant={selected?.id === kit.id ? 'secondary' : 'ghost'}
                          className="om-design-bk-row-btn"
                          onClick={() => { onSelect(kit); setOpen(false); }}
                        >
                          <span className="om-design-bk-row-name">{kit.name}</span>
                          <span className="om-design-muted" style={{ fontSize: 11 }}>{kit.category}</span>
                        </Button>
                        <Button variant="ghost" size="xs"
                          aria-label={t('View Brand Kit details')}
                          icon={<RiEyeLine size={14} />}
                          onClick={() => { setDetailKit(kit); setOpen(false); }}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {previewKit && (
                  <div className="om-design-bk-preview-col">
                    <div className="om-design-bk-preview-cover" onClick={() => { setDetailKit(previewKit); setOpen(false); }}>
                      {previewKit.posterUrl ? (
                        <img src={previewKit.posterUrl} alt={previewKit.name} />
                      ) : (
                        <div className="om-design-muted">{previewKit.name}</div>
                      )}
                    </div>
                    <div className="om-design-bk-preview-meta">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 14 }}>{previewKit.name}</strong>
                        <span className="om-design-badge">{previewKit.appearance || previewKit.category}</span>
                      </div>
                      {previewKit.description && (
                        <p className="om-design-card-desc" style={{ margin: 0 }}>{previewKit.description}</p>
                      )}
                      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                        <Button type="button" size="xs" variant="primary" onClick={() => { onSelect(previewKit); setOpen(false); }}>
                          {t('Select')}
                        </Button>
                        <Button type="button" size="xs" variant="secondary" icon={<RiEyeLine size={13} />} onClick={() => { setDetailKit(previewKit); setOpen(false); }}>
                          {t('View details')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      {/* Full Brand Kit detail dialog with live animated preview */}
      {detailKit && (
        <Modal
          open
          size="lg"
          className="translate-none om-design-dialog-popup"
          title={
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{detailKit.name}</span>
              <span className="om-design-badge">{detailKit.category}</span>
              {detailKit.appearance && <span className="om-design-badge">{detailKit.appearance}</span>}
            </span>
          }
          labels={{ close: t('Close') }}
          onOpenChange={v => { if (!v) setDetailKit(null); }}
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              {detailKit.websiteUrl ? (
                <a href={detailKit.websiteUrl} target="_blank" rel="noopener noreferrer" className="om-design-muted underline">
                  {detailKit.websiteUrl}
                </a>
              ) : <span />}
              <div className="flex gap-2">
                <Button type="button" size="xs" variant="ghost" onClick={() => setDetailKit(null)}>{t('Close')}</Button>
                <Button type="button" size="xs" variant="primary" onClick={() => { onSelect(detailKit); setDetailKit(null); }}>
                  {t('Use Brand Kit')}
                </Button>
              </div>
            </div>
          }
        >
          <div className="om-design-bk-detail">
            <div className="om-design-bk-detail-stage">
              {detailKit.catalogId ? (
                <BrandKitLivePreview
                  id={detailKit.catalogId}
                  poster={brandCatalogFile(detailKit.catalogId, 'poster.svg')}
                  enabled={true}
                />
              ) : detailKit.posterUrl ? (
                <img src={detailKit.posterUrl} alt={detailKit.name} className="size-full object-cover" />
              ) : null}
            </div>

            {detailKit.description && (
              <p className="m-0 text-step-13/relaxed text-text-muted">{detailKit.description}</p>
            )}

            {detailKit.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {detailKit.tags.slice(0, 8).map(tag => (
                  <span key={tag} className="om-design-badge">{tag}</span>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
