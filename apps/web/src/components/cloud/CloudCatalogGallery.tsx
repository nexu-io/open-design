import { Dialog, DialogTitle, Input } from '@open-design/components';
import {
  ArrowLeft, Check, Copy, ExternalLink, Monitor, Palette, Smartphone, X,
} from 'lucide-react';
import { Button } from 'open-design-ui';
import { useEffect, useId, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { hostedPreviewUrl } from '../../platform/hosted-runtime';
import type {
  DesignCloudClient,
  DesignSystemDetail,
  DesignSystemSummary,
  DesignTemplate,
} from '../../providers/design-cloud-client';
import { catalogCopy } from './catalog-copy';
import styles from './CloudCatalogGallery.module.css';

export function CloudTemplateGalleryModal({
  client,
  templates,
  initialTemplateId,
  creating,
  workspaceReadOnly,
  onAttachTemplate,
  onSelectTemplate,
  onClose,
}: {
  client: DesignCloudClient;
  templates: readonly DesignTemplate[];
  initialTemplateId?: string;
  creating?: string;
  workspaceReadOnly?: boolean;
  onAttachTemplate?: (item: DesignTemplate) => void;
  onSelectTemplate: (templateId: string) => void;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const copy = catalogCopy(locale);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('__all__');
  const [selectedId, setSelectedId] = useState<string | null>(initialTemplateId ?? null);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of templates) {
      const cat = item.category || 'General';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [templates]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter(item => {
      if (category !== '__all__' && (item.category || 'General') !== category) return false;
      if (!q) return true;
      return item.title.toLowerCase().includes(q)
        || item.templateId.toLowerCase().includes(q)
        || (item.description ?? '').toLowerCase().includes(q)
        || (item.tags ?? []).some(tag => tag.toLowerCase().includes(q));
    });
  }, [templates, query, category]);

  const selected = useMemo(
    () => (selectedId ? templates.find(item => item.templateId === selectedId) ?? null : null),
    [templates, selectedId],
  );
  const previewUrl = selected ? hostedPreviewUrl(client.buildTemplatePreviewUrl(selected.templateId)) : undefined;

  return (
    <Dialog className={styles.modal} ariaLabelledBy={titleId} inertBackground closeOnEscape onClose={onClose}>
      <div className={styles.modalHeader}>
        <div className={styles.modalHeaderLeft}>
          {selected && (
            <Button size="sm" variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => setSelectedId(null)}>
              {copy.backToGrid}
            </Button>
          )}
          <DialogTitle id={titleId}>
            {selected ? selected.title : copy.officialTemplatesTitle}
          </DialogTitle>
          {!selected && <span className={styles.countBadge}>{templates.length}</span>}
          {selected?.category && <span className={styles.pill}>{selected.category}</span>}
        </div>
        <div className={styles.modalHeaderRight}>
          {selected && onAttachTemplate && (
            <Button size="sm" variant="secondary" disabled={!!creating || workspaceReadOnly}
              onClick={() => onAttachTemplate(selected)}>
              {locale.startsWith('zh') ? "附加到输入框" : "Attach to prompt"}
            </Button>
          )}
          {selected && (
            <Button
              size="sm"
              variant="primary"
              disabled={!!creating || workspaceReadOnly}
              loading={creating === selected.templateId}
              onClick={() => onSelectTemplate(selected.templateId)}
            >
              {copy.useTemplate}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<X size={16} />} aria-label={t('common.close')} onClick={onClose} />
        </div>
      </div>

      {!selected ? (
        <>
          <div className={styles.toolbar}>
            <div className={styles.searchRow}>
              <Input
                autoFocus
                value={query}
                placeholder={copy.searchTemplates}
                aria-label={copy.searchTemplates}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            <div className={styles.categories}>
              <button
                type="button"
                className={styles.catBtn}
                data-active={category === '__all__'}
                onClick={() => setCategory('__all__')}
              >
                {copy.allCategories} ({templates.length})
              </button>
              {categories.map(cat => (
                <button
                  key={cat}
                  type="button"
                  className={styles.catBtn}
                  data-active={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.galleryGrid} data-testid="cloud-template-gallery-grid">
            {filtered.map(item => (
              <button
                key={item.templateId}
                type="button"
                className={styles.galleryCard}
                onClick={() => setSelectedId(item.templateId)}
              >
                <span className={styles.galleryCardTitle}>{item.title}</span>
                {item.description && <span className={styles.galleryCardDesc}>{item.description}</span>}
                <span className={styles.galleryCardFoot}>
                  <span className={styles.pill}>{item.category || 'General'}</span>
                </span>
              </button>
            ))}
            {filtered.length === 0 && <div className={styles.emptyState}>{copy.noMatches}</div>}
          </div>
        </>
      ) : (
        <div className={styles.detailBody}>
          <div className={styles.detailBar}>
            <div className={styles.detailTabs}>
              <Button
                size="xs"
                variant={viewport === 'desktop' ? 'secondary' : 'ghost'}
                icon={<Monitor size={14} />}
                onClick={() => setViewport('desktop')}
              >
                {copy.desktopViewport}
              </Button>
              <Button
                size="xs"
                variant={viewport === 'mobile' ? 'secondary' : 'ghost'}
                icon={<Smartphone size={14} />}
                onClick={() => setViewport('mobile')}
              >
                {copy.mobileViewport}
              </Button>
            </div>
            <div className={styles.modalHeaderRight}>
              <span className={styles.note}>{copy.currentWorkspaceNote}</span>
              <a
                className={styles.pill}
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={12} /> {copy.openPreviewTab}
              </a>
            </div>
          </div>
          {selected.description && <div className={styles.note}>{selected.description}</div>}
          <div className={styles.stage}>
            <iframe
              key={selected.templateId}
              className={styles.previewFrame}
              data-viewport={viewport}
              sandbox="allow-scripts"
              title={selected.title}
              src={previewUrl}
            />
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function CloudDesignSystemsModal({
  client,
  systems,
  initialSystemId,
  creating,
  workspaceReadOnly,
  onAttachSystem,
  onCreateWithSystem,
  onClose,
}: {
  client: DesignCloudClient;
  systems: readonly DesignSystemSummary[];
  initialSystemId?: string;
  creating?: string;
  workspaceReadOnly?: boolean;
  onAttachSystem?: (item: DesignSystemSummary) => void;
  onCreateWithSystem: (system: DesignSystemSummary) => void;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const copy = catalogCopy(locale);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('__all__');
  const [selectedId, setSelectedId] = useState<string | null>(initialSystemId ?? null);
  const [activeTab, setActiveTab] = useState<string>('colors.html');
  const [detail, setDetail] = useState<DesignSystemDetail | null>(null);
  const [copied, setCopied] = useState(false);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of systems) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [systems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return systems.filter(item => {
      if (category !== '__all__' && item.category !== category) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q)
        || item.id.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
        || item.description.toLowerCase().includes(q);
    });
  }, [systems, query, category]);

  const selected = useMemo(
    () => (selectedId ? systems.find(item => item.id === selectedId) ?? null : null),
    [systems, selectedId],
  );

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    const defaultTab = selected.previewPages[0]?.path ?? '__guide__';
    setActiveTab(defaultTab);
    setDetail(null);
    setCopied(false);
    const controller = new AbortController();
    void client.getDesignSystem(selected.id, controller.signal).then(res => {
      if (!controller.signal.aborted) setDetail(res);
    }).catch(() => {
      // Preview iframe still works even if detail text fetch fails.
    });
    return () => controller.abort();
  }, [client, selected]);

  async function copyTokens() {
    if (!detail?.tokensCss) return;
    try {
      await navigator.clipboard.writeText(detail.tokensCss);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard denials.
    }
  }

  return (
    <Dialog className={styles.modal} ariaLabelledBy={titleId} inertBackground closeOnEscape onClose={onClose}>
      <div className={styles.modalHeader}>
        <div className={styles.modalHeaderLeft}>
          {selected && (
            <Button size="sm" variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => setSelectedId(null)}>
              {copy.backToGrid}
            </Button>
          )}
          <DialogTitle id={titleId}>
            {selected ? selected.name : copy.designSystemsHeading}
          </DialogTitle>
          {!selected && <span className={styles.countBadge}>{systems.length}</span>}
          <span className={styles.pill}>{copy.readOnlyBadge}</span>
        </div>
        <div className={styles.modalHeaderRight}>
          {selected && onAttachSystem && (
            <Button size="sm" variant="secondary" disabled={!!creating || workspaceReadOnly}
              onClick={() => onAttachSystem(selected)}>
              {locale.startsWith('zh') ? "设为风格与主题" : "Set as style & theme"}
            </Button>
          )}
          {selected && (
            <Button
              size="sm"
              variant="primary"
              disabled={!!creating || workspaceReadOnly}
              loading={creating === `ds:${selected.id}`}
              onClick={() => onCreateWithSystem(selected)}
            >
              {copy.createWithSystem}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<X size={16} />} aria-label={t('common.close')} onClick={onClose} />
        </div>
      </div>

      {!selected ? (
        <>
          <div className={styles.toolbar}>
            <div className={styles.searchRow}>
              <Input
                autoFocus
                value={query}
                placeholder={copy.searchSystems}
                aria-label={copy.searchSystems}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            <div className={styles.categories}>
              <button
                type="button"
                className={styles.catBtn}
                data-active={category === '__all__'}
                onClick={() => setCategory('__all__')}
              >
                {copy.allCategories} ({systems.length})
              </button>
              {categories.map(cat => (
                <button
                  key={cat}
                  type="button"
                  className={styles.catBtn}
                  data-active={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.galleryGrid} data-testid="cloud-design-systems-grid">
            {filtered.map(item => (
              <button
                key={item.id}
                type="button"
                className={styles.galleryCard}
                onClick={() => setSelectedId(item.id)}
              >
                <span className={styles.swatchBar} aria-hidden="true">
                  {(item.swatches.length ? item.swatches : ['#18181b', '#f4f4f5', '#3b82f6']).map(hex => (
                    <span key={hex} style={{ backgroundColor: hex }} />
                  ))}
                </span>
                <span className={styles.galleryCardTitle}>{item.name}</span>
                {item.description && <span className={styles.galleryCardDesc}>{item.description}</span>}
                <span className={styles.galleryCardFoot}>
                  <span className={styles.pill}>{item.category}</span>
                </span>
              </button>
            ))}
            {filtered.length === 0 && <div className={styles.emptyState}>{copy.noMatches}</div>}
          </div>
        </>
      ) : (
        <div className={styles.detailBody}>
          <div className={styles.detailBar}>
            <div className={styles.detailTabs}>
              {selected.previewPages.map(page => (
                <Button
                  key={page.path}
                  size="xs"
                  variant={activeTab === page.path ? 'secondary' : 'ghost'}
                  onClick={() => setActiveTab(page.path)}
                >
                  {page.title}
                </Button>
              ))}
              <Button
                size="xs"
                variant={activeTab === '__guide__' ? 'secondary' : 'ghost'}
                onClick={() => setActiveTab('__guide__')}
              >
                {copy.tabDesignGuide}
              </Button>
            </div>
            <div className={styles.swatchesInline}>
              {selected.swatches.map(hex => (
                <span key={hex} className={styles.swatchChip}>
                  <i style={{ backgroundColor: hex }} />
                  {hex}
                </span>
              ))}
            </div>
          </div>
          {activeTab !== '__guide__' ? (
            <div className={styles.stage}>
              <iframe
                key={`${selected.id}:${activeTab}`}
                className={styles.previewFrame}
                sandbox="allow-scripts"
                title={`${selected.name} — ${activeTab}`}
                src={hostedPreviewUrl(client.buildDesignSystemPreviewUrl(selected.id, activeTab))}
              />
            </div>
          ) : (
            <div className={styles.codeBox}>
              {detail?.tokensCss && (
                <div>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={copied ? <Check size={14} /> : <Copy size={14} />}
                    onClick={() => void copyTokens()}
                  >
                    {copied ? copy.copied : copy.copyTokens}
                  </Button>
                </div>
              )}
              <pre>{detail ? detail.designMd : t('common.loading')}</pre>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function CloudDesignSystemsStrip({
  systems,
  onOpenGallery,
  onSelectSystem,
}: {
  systems: readonly DesignSystemSummary[];
  onOpenGallery: () => void;
  onSelectSystem: (systemId: string) => void;
}) {
  const { locale } = useI18n();
  const copy = catalogCopy(locale);
  const featured = useMemo(() => {
    const preferred = ['airbnb', 'apple', 'linear', 'stripe'];
    const picked: DesignSystemSummary[] = [];
    for (const id of preferred) {
      const found = systems.find(item => item.id === id);
      if (found) picked.push(found);
    }
    for (const item of systems) {
      if (picked.length >= 4) break;
      if (!picked.some(existing => existing.id === item.id)) picked.push(item);
    }
    return picked;
  }, [systems]);

  if (!systems.length) return null;

  return (
    <section data-testid="cloud-design-systems-section">
      <div className={styles.sectionHead}>
        <h2>
          <Palette size={18} aria-hidden="true" />
          {copy.designSystemsHeading}
          <span className={styles.countBadge}>{systems.length}</span>
          <span className={styles.pill}>{copy.readOnlyBadge}</span>
        </h2>
        <Button size="sm" variant="ghost" data-testid="browse-all-design-systems-button" onClick={onOpenGallery}>
          {copy.browseAllSystems} ({systems.length})
        </Button>
      </div>
      <div className={styles.systemsStrip}>
        {featured.map(item => (
          <button
            key={item.id}
            type="button"
            className={styles.systemCard}
            onClick={() => onSelectSystem(item.id)}
          >
            <span className={styles.swatchBar} aria-hidden="true">
              {(item.swatches.length ? item.swatches : ['#18181b', '#f4f4f5', '#3b82f6']).map(hex => (
                <span key={hex} style={{ backgroundColor: hex }} />
              ))}
            </span>
            <span className={styles.systemMeta}>
              <strong>{item.name}</strong>
              <small>{item.category}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
