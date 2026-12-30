import { apiPath } from '../../../shared/public-base';
import { Button } from 'open-design-ui/button';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { isDesignSystemsFresh, peekCachedDesignSystems } from '../../../packages/opendesign-studio/src/providers/design-cloud-cache';
import type {
  DesignCloudClient,
  DesignSystemDetail as CloudDesignSystemDetail,
  DesignSystemPreviewPage,
  DesignSystemSummary as CloudDesignSystemSummary,
} from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { GallerySearchField } from '../components/ui/GallerySearchField';
import { Popover } from '../components/ui/Popover';
import { designClient } from '../design/designClient';
import { useI18n } from '../i18n/I18n';
import { warmModule } from '../utils/chunkLoadRecovery';
import { lazyWithChunkReload } from '../utils/chunkReload';
import styles from './DesignSystemPalettePopover.module.css';
import { RiArrowDownSLine, RiCheckLine, RiCloseLine, RiPaletteLine } from 'open-design-ui/icons';

const loadPanels = () => import('./DesignSystemPalettePanels');
const DesignSystemPreviewPane = lazyWithChunkReload(async () => ({ default: (await loadPanels()).DesignSystemPreviewPane }));
const PaletteGallery = lazyWithChunkReload(async () => ({ default: (await loadPanels()).PaletteGallery }));

function warmPanels() {
  void warmModule(loadPanels);
}

export interface PaletteDesignSystemItem {
  id: string;
  name: string;
  category: string;
  description: string;
  swatches: readonly string[];
  previewPages?: readonly DesignSystemPreviewPage[];
}

type RawCatalogSystem = {
  id?: unknown;
  name?: unknown;
  title?: unknown;
  category?: unknown;
  description?: unknown;
  swatches?: unknown;
  previewPages?: unknown;
};

function normalizePaletteSystem(raw: RawCatalogSystem): PaletteDesignSystemItem | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const label = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim()
    : (typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : raw.id);
  const previewPages = Array.isArray(raw.previewPages)
    ? (raw.previewPages.filter(
        (page): page is DesignSystemPreviewPage =>
          Boolean(page && typeof page === 'object' && typeof (page as DesignSystemPreviewPage).path === 'string'),
      ))
    : [];
  return {
    id: raw.id,
    name: label,
    category: typeof raw.category === 'string' ? raw.category : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    swatches: Array.isArray(raw.swatches) ? raw.swatches.filter((c): c is string => typeof c === 'string') : [],
    previewPages,
  };
}

let cachedDesignSystems: PaletteDesignSystemItem[] | null = null;
let inflightDesignSystems: Promise<PaletteDesignSystemItem[]> | null = null;

export function resetDesignSystemsPaletteCache(): void {
  cachedDesignSystems = null;
  inflightDesignSystems = null;
}

async function loadCloudDesignSystems(): Promise<PaletteDesignSystemItem[]> {
  try {
    const cached = isDesignSystemsFresh() ? peekCachedDesignSystems() : undefined;
    if (cached?.length) return cached;
    const res = await fetch(apiPath('/api/design/design-systems'), { credentials: 'same-origin' });
    if (!res.ok) return [];
    const data = await res.json();
    const rawRows: unknown[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.designSystems)
        ? data.designSystems
        : Array.isArray(data?.systems)
          ? data.systems
          : [];
    return rawRows
      .map(item => normalizePaletteSystem(item as RawCatalogSystem))
      .filter((item): item is PaletteDesignSystemItem => item !== null);
  } catch {
    return [];
  }
}

async function loadPublicDesignSystems(): Promise<PaletteDesignSystemItem[]> {
  if (cachedDesignSystems) return cachedDesignSystems;
  if (!inflightDesignSystems) {
    inflightDesignSystems = (async () => {
      try {
        const res = await designClient.listSystems();
        const normalized = (res?.systems ?? [])
          .map(item => normalizePaletteSystem(item as unknown as RawCatalogSystem))
          .filter((item): item is PaletteDesignSystemItem => item !== null);
        if (normalized.length > 0) {
          // The Studio catalog can supply swatches and DESIGN.md without the visual page manifest.
          if (normalized.some(item => !item.previewPages?.length)) {
            const cloud = await loadCloudDesignSystems();
            const pages = new Map(cloud.map(item => [item.id, item.previewPages]));
            for (const item of normalized) {
              if (!item.previewPages?.length) item.previewPages = pages.get(item.id) ?? [];
            }
          }
          cachedDesignSystems = normalized;
          return normalized;
        }
      } catch {
        // Fall through to standalone cloud endpoint when Studio catalog route is unavailable.
      }
      const fallback = await loadCloudDesignSystems();
      if (fallback.length > 0) cachedDesignSystems = fallback;
      return fallback;
    })().finally(() => { inflightDesignSystems = null; });
  }
  return inflightDesignSystems;
}

export function DesignSystemPalettePopover({
  selectedId,
  selectedName,
  disabled = false,
  open,
  onOpenChange,
  onSelect,
  onPreviewAll,
}: {
  selectedId?: string | null;
  selectedName?: string | null;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onSelect: (system: { id: string; name: string } | null) => void;
  onPreviewAll?: (initialId?: string) => void;
}) {
  // The composer mounts this trigger only in design mode.
  useEffect(warmPanels, []);
  const { locale, t } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const useLabel = isZh ? '使用此体系' : 'Use system';
  const [systems, setSystems] = useState<PaletteDesignSystemItem[]>(() => cachedDesignSystems ?? []);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryInitialId, setGalleryInitialId] = useState<string | undefined>(undefined);
  const [workspace, setWorkspace] = useState<Element>();
  const captureWorkspace = useCallback((trigger: HTMLButtonElement | null) => {
    setWorkspace(trigger?.closest('.motion-workspace') ?? undefined);
  }, []);

  useEffect(() => {
    if (!open || systems.length > 0) return;
    let cancelled = false;
    setLoading(true);
    void loadPublicDesignSystems().then(rows => {
      if (!cancelled) {
        setSystems(rows);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [open, systems.length]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return systems;
    return systems.filter(item =>
      `${item.name} ${item.category} ${item.description}`.toLowerCase().includes(q),
    );
  }, [systems, query]);

  const selectedSystem = useMemo(
    () => (selectedId ? systems.find(item => item.id === selectedId) : undefined),
    [selectedId, systems],
  );

  const previewSystem = filtered.find(item => item.id === hoveredId)
    ?? filtered.find(item => item.id === selectedId)
    ?? filtered[0];

  const triggerLabel = selectedName || selectedSystem?.name || (isZh ? '设计体系' : 'Design system');

  const cloudSystems = useMemo<CloudDesignSystemSummary[]>(
    () => systems.map(item => ({
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      swatches: item.swatches,
      previewPages: item.previewPages ?? [],
      readOnly: true,
    })),
    [systems],
  );

  const paletteModalClient = useMemo(() => ({
    getDesignSystem: async (id: string, signal?: AbortSignal): Promise<CloudDesignSystemDetail> => {
      const match = systems.find(item => item.id === id);
      try {
        const res = await designClient.getSystem(id, signal);
        const sys = res?.system;
        if (sys && typeof sys.designMd === 'string') {
          return {
            id: sys.id,
            name: sys.title || match?.name || sys.id,
            category: sys.category || match?.category || '',
            description: sys.description || match?.description || '',
            swatches: Array.isArray(sys.swatches) ? sys.swatches : (match?.swatches ?? []),
            previewPages: match?.previewPages ?? [],
            readOnly: true,
            designMd: sys.designMd,
            tokensCss: typeof sys.tokensCss === 'string' ? sys.tokensCss : null,
          };
        }
      } catch {
        // Fall back to cloud endpoint if Studio catalog detail route is unavailable.
      }
      const cloudRes = await fetch(apiPath(`/api/design/design-systems/${encodeURIComponent(id)}`), { credentials: 'same-origin', signal });
      if (!cloudRes.ok) throw new Error(`HTTP ${cloudRes.status}`);
      return cloudRes.json() as Promise<CloudDesignSystemDetail>;
    },
    buildDesignSystemPreviewUrl: (id: string, page: string) =>
      apiPath(`/api/design/design-systems/${encodeURIComponent(id)}/preview/${encodeURIComponent(page)}`),
  }) as unknown as DesignCloudClient, [systems]);

  const handlePreviewAll = () => {
    const initialId = previewSystem?.id;
    onOpenChange(false);
    if (onPreviewAll) {
      onPreviewAll(initialId);
      return;
    }
    setGalleryInitialId(initialId);
    setGalleryOpen(true);
  };

  return (
    <>
    <Popover
      open={open}
      onOpenChange={next => { onOpenChange(next); if (!next) setHoveredId(null); }}
      side="top"
      align="start"
      collisionBoundary={workspace}
      collisionAvoidance={{ align: 'shift', fallbackAxisSide: 'none' }}
      initialFocus={false}
      aria-label={isZh ? '选择设计体系' : 'Choose design system'}
      className={`om-sa-mode-popover ${styles.popover}`}
      trigger={
        <Button
          ref={captureWorkspace}
          onMouseEnter={warmPanels}
          onFocus={warmPanels}
          variant="plain"
          type="button"
          className="om-sa-composer-top-pill"
          aria-label={isZh ? '调色板 · 选择设计体系' : 'Palette · Choose design system'}
          data-active={Boolean(selectedId) || open || undefined}
          data-open={open || undefined}
          disabled={disabled}
        >
          <RiPaletteLine size={13} />
          <span className="om-sa-composer-top-pill-label">{triggerLabel}</span>
          {selectedId ? (
            <span
              role="button"
              tabIndex={0}
              className={styles.clearChip}
              aria-label={isZh ? '移除设计体系' : 'Remove design system'}
              onClick={event => {
                event.stopPropagation();
                onSelect(null);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.stopPropagation();
                  event.preventDefault();
                  onSelect(null);
                }
              }}
            >
              <RiCloseLine size={12} />
            </span>
          ) : (
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          )}
        </Button>
      }
    >
      <div className={styles.shell}>
        <div className={styles.header}>
          <GallerySearchField
            label={isZh ? '搜索设计体系' : 'Search design systems'}
            value={query}
            onChange={setQuery}
          />
        </div>

        <div className={styles.body}>
          <div className={styles.listCol} role="listbox" aria-label={isZh ? '官方预设' : 'Official presets'}>
            <Button
              variant="plain"
              type="button"
              role="option"
              aria-selected={!selectedId}
              className={styles.listItem}
              data-active={!selectedId ? 'true' : undefined}
              onMouseEnter={() => setHoveredId(null)}
              onClick={() => { onSelect(null); onOpenChange(false); }}
            >
              <span className={styles.listName}>{isZh ? '不指定设计体系' : 'No design system'}</span>
              {!selectedId && <RiCheckLine size={14} />}
            </Button>

            <div className={styles.sectionLabel}>
              {loading
                ? (isZh ? '正在加载官方预设…' : 'Loading official presets…')
                : (isZh ? `官方预设 (${filtered.length})` : `Official presets (${filtered.length})`)}
            </div>

            {!loading && filtered.length === 0 ? (
              <p className={styles.empty}>{isZh ? '暂无匹配的设计体系' : 'No matching design systems'}</p>
            ) : (
              filtered.map(item => {
                const active = selectedId === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={styles.listItem}
                    data-active={active ? 'true' : undefined}
                    data-preview={item.id === previewSystem?.id || undefined}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onFocus={() => setHoveredId(item.id)}
                    onClick={() => { onSelect({ id: item.id, name: item.name }); onOpenChange(false); }}
                  >
                    <span className={styles.miniSwatches} aria-hidden="true">
                      {(item.swatches ?? []).slice(0, 4).map((color, idx) => (
                        <i key={idx} style={{ background: color }} />
                      ))}
                    </span>
                    <span className={styles.listName}>{item.name}</span>
                    {active && <RiCheckLine size={14} />}
                  </Button>
                );
              })
            )}
          </div>

          <Suspense fallback={<div className={styles.previewCol} role="status">{t('Loading…')}</div>}>
            <DesignSystemPreviewPane
              system={previewSystem && {
                ...previewSystem,
                category: t(previewSystem.category),
                description: previewSystem.description.startsWith('Bundled OpenDesign package for ')
                  ? '' : previewSystem.description,
              }}
              classes={styles}
              emptyLabel={loading ? '' : (isZh ? '试试其他关键词' : 'Try a different search')}
              action={previewSystem ? (
                <>
                  <Button className={styles.previewButton} variant="ghost" size="md" type="button" onClick={handlePreviewAll}>
                    {isZh ? '预览' : 'Preview'}
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    type="button"
                    onClick={() => { onSelect({ id: previewSystem.id, name: previewSystem.name }); onOpenChange(false); }}
                  >
                    {selectedId === previewSystem.id
                      ? (isZh ? '已选中当前体系' : 'Selected')
                      : useLabel}
                  </Button>
                </>
              ) : null}
            />
          </Suspense>
        </div>
      </div>
    </Popover>
    {galleryOpen && (
      <Suspense fallback={<span role="status">{t('Loading…')}</span>}>
        <PaletteGallery
          locale={locale}
          client={paletteModalClient}
          systems={cloudSystems}
          initialSystemId={galleryInitialId}
          onAttachSystem={sys => {
            onSelect({ id: sys.id, name: sys.name });
            setGalleryOpen(false);
          }}
          attachLabel={useLabel}
          onClose={() => setGalleryOpen(false)}
        />
      </Suspense>
    )}
    </>
  );
}
