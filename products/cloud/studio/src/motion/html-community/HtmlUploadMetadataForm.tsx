import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { RiArrowDropDownLine, RiCheckLine, RiFileCodeLine, RiSparklingLine } from 'open-design-ui/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  HTML_COMMUNITY_BRAND_NAME,
  HTML_COMMUNITY_CANONICAL_BASE,
  HTML_COMMUNITY_CATEGORY_META,
  type HtmlCommunityCategory,
} from '../../../../shared/html-community';
import { Checkbox } from '../../components/ui/Checkbox';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { campaignPricingUrl, newCampaignEntryId, studioFreeGateSource } from '../campaignAttribution';
import { startDirectAccountSignIn } from '../directSignIn';
import { CATEGORY_VISUAL_META } from './htmlCommunityVisuals';
import { formatByteSize, relativePathOf, type PreparedClientUploadBundle } from './htmlDropIngestion';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

export type CoverPreviewTab = 'desktop' | 'mobile' | 'card';

export type UploadDraftState = {
  title: string;
  description: string;
  category: HtmlCommunityCategory;
  tagsInput: string;
  allowRemix: boolean;
  showShareShell: boolean;
  submitToCommunity: boolean;
  privateRequested: boolean;
};

const SHARE_SHELL_LABEL_KEY = 'htmlCommunity.upload.shareShellLabel';
const SHARE_SHELL_HINT_KEY = 'htmlCommunity.upload.shareShellHint';
const SHARE_SHELL_LABEL_FALLBACK = 'Enable colleague review shell';
const SHARE_SHELL_HINT_FALLBACK =
  'Off by default for clean full-screen viewing; turn on to add a lightweight review bar linking to pin comments';

const COVER_TABS: ReadonlyArray<{ id: CoverPreviewTab; label: string }> = [
  { id: 'desktop', label: 'Desktop Cover' },
  { id: 'mobile', label: 'Mobile View' },
  { id: 'card', label: 'Community Card' },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{
  mode: 'public' | 'unlisted' | 'private';
  title: string;
  badge: string;
  tone?: 'plus';
  desc: string;
}> = [
  { mode: 'public', title: 'Public · Community', badge: 'FREE', desc: 'Direct link works right away; listed in the public gallery after review.' },
  { mode: 'unlisted', title: 'Unlisted · Direct link', badge: 'FREE', desc: 'Only people with the link can open and review; hidden from community feed.' },
  { mode: 'private', title: 'Private · Only you', badge: 'Plus', tone: 'plus', desc: 'Only you can view this creation.' },
];

export function LiveCoverFrame({
  src,
  srcDoc,
  title,
  category,
  variant,
  staticOnly,
}: {
  staticOnly?: boolean;
  src?: string | null;
  srcDoc?: string | null;
  title: string;
  category: HtmlCommunityCategory;
  variant: 'mini' | 'desktop' | 'mobile';
}) {
  const [loaded, setLoaded] = useState(false);
  const visual = CATEGORY_VISUAL_META[category];

  useEffect(() => {
    setLoaded(false);
  }, [src, srcDoc]);

  if (!srcDoc && !src) {
    return (
      <div className="om-html-cover-fallback" data-category={category} data-variant={variant}>
        <span className="om-html-cover-fallback-icon">
          <RemixIcon name={visual.fillIcon} size={variant === 'mini' ? 16 : 24} />
        </span>
        {variant !== 'mini' && <span className="om-html-cover-fallback-title">{title}</span>}
      </div>
    );
  }

  return (
    <div className="om-html-cover-frame-root" data-loaded={loaded || undefined} data-variant={variant}>
      {!loaded && (
        <div className="om-html-cover-skeleton" aria-hidden="true">
          <RemixIcon name={visual.fillIcon} size={variant === 'mini' ? 14 : 22} />
        </div>
      )}
      <iframe
        className="om-html-cover-iframe"
        data-variant={variant}
        {...(srcDoc ? { srcDoc } : { src: src! })}
        title={title}
        sandbox={staticOnly ? '' : 'allow-scripts'}
        tabIndex={-1}
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}

export function CoverPreviewShowcase({
  coverTab: controlledCoverTab,
  onSelectTab,
  src,
  srcDoc,
  title,
  description,
  category,
  displayUrl,
  showSheen = false,
  revealIndex,
}: {
  coverTab?: CoverPreviewTab;
  onSelectTab?: (next: CoverPreviewTab) => void;
  src?: string | null;
  srcDoc?: string | null;
  title: string;
  description?: string;
  category: HtmlCommunityCategory;
  displayUrl?: string;
  showSheen?: boolean;
  revealIndex?: number;
}) {
  const { t } = useI18n();
  const [internalCoverTab, setInternalCoverTab] = useState<CoverPreviewTab>('desktop');
  const coverTab = controlledCoverTab ?? internalCoverTab;
  const handleSelectTab = (next: CoverPreviewTab) => {
    setInternalCoverTab(next);
    onSelectTab?.(next);
  };
  const visual = CATEGORY_VISUAL_META[category];
  const resolvedTitle = title.trim() || HTML_COMMUNITY_BRAND_NAME;
  const addressLabel = displayUrl || `${HTML_COMMUNITY_BRAND_NAME} · ${HTML_COMMUNITY_CANONICAL_BASE}`;

  return (
    <div className="om-html-cover-showcase" data-reveal={revealIndex}>
      {showSheen && <span className="om-html-cover-sheen" aria-hidden="true" />}
      <Tabs
        variant="text"
        size="mini"
        value={coverTab}
        onValueChange={next => handleSelectTab(next as CoverPreviewTab)}
        className="contents"
      >
        <TabsList className="om-html-cover-tabs" aria-label={t('Live cover preview')} activateOnFocus>
          {COVER_TABS.map(tab => (
            <TabsTrigger
              key={tab.id}
              value={tab.id}
              className="om-html-cover-tab"
              data-active={coverTab === tab.id ? 'true' : undefined}
            >
              {t(tab.label)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {coverTab === 'desktop' && (
        <div className="om-html-cover-browser">
          <div className="om-html-cover-browser-bar">
            <span className="om-html-cover-browser-dots" aria-hidden="true"><i /><i /><i /></span>
            <span className="min-w-0 flex-1 truncate text-xs text-text-muted">{addressLabel}</span>
          </div>
          <div className="om-html-cover-viewport-desktop">
            <LiveCoverFrame src={src} srcDoc={srcDoc} title={resolvedTitle} category={category} variant="desktop" />
          </div>
        </div>
      )}

      {coverTab === 'mobile' && (
        <div className="om-html-cover-mobile-stage">
          <div className="om-html-cover-phone">
            <span className="om-html-cover-phone-notch" aria-hidden="true" />
            <div className="om-html-cover-viewport-mobile">
              <LiveCoverFrame src={src} srcDoc={srcDoc} title={resolvedTitle} category={category} variant="mobile" />
            </div>
          </div>
          <span className="text-xs text-text-muted">{t('Mobile preview')}</span>
        </div>
      )}

      {coverTab === 'card' && (
        <div className="om-html-cover-community-card">
          <div className="om-html-cover-viewport-card">
            <LiveCoverFrame src={src} srcDoc={srcDoc} title={resolvedTitle} category={category} variant="desktop" />
          </div>
          <div className="om-html-cover-card-meta">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="om-html-status-pill" data-tone="neutral">
                <RemixIcon name={visual.fillIcon} size={12} />
                <span>{t(visual.label)}</span>
              </span>
              <span className="text-xs text-text-muted">{t('Community gallery card preview')}</span>
            </div>
            <strong className="truncate text-sm font-bold text-text-0">{resolvedTitle}</strong>
            {description && <span className="truncate text-xs text-text-muted">{description}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function HtmlUploadMetadataForm({
  isFileSource,
  preparedBundle,
  error,
  needsSignInPrompt,
  selectedFiles = [],
  sourceSummaryLabel,
  draftPreview,
  coverTab,
  onSelectCoverTab,
  draft,
  onPatchDraft,
  analyzingBundle = false,
  onReuploadFiles,
  onSwitchSource,
}: {
  isFileSource: boolean;
  preparedBundle: PreparedClientUploadBundle | null;
  error: string | null;
  needsSignInPrompt: boolean;
  selectedFiles?: readonly File[];
  sourceSummaryLabel: string;
  draftPreview: { src: string | null; srcDoc: string | null };
  coverTab?: CoverPreviewTab;
  onSelectCoverTab?: (next: CoverPreviewTab) => void;
  draft: UploadDraftState;
  onPatchDraft: (patch: Partial<UploadDraftState>) => void;
  analyzingBundle?: boolean;
  onReuploadFiles?: (files: File[]) => void;
  onSwitchSource: () => void;
}) {
  const layout = useHtmlCommunityLayout();
  const { t, locale } = useI18n();
  const [entryId] = useState(newCampaignEntryId);
  const [draftCoverTab, setDraftCoverTab] = useState<CoverPreviewTab>('desktop');
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const reuploadFileInputRef = useRef<HTMLInputElement>(null);
  const reuploadFolderInputRef = useRef<HTMLInputElement>(null);
  const formScrollRef = useRef<HTMLDivElement>(null);
  const [formOverflow, setFormOverflow] = useState({ top: false, bottom: false });

  const syncFormOverflow = useCallback(() => {
    const el = formScrollRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 2;
    setFormOverflow(prev => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useEffect(() => {
    const el = formScrollRef.current;
    if (!el) return;
    syncFormOverflow();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncFormOverflow) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [draft.privateRequested, syncFormOverflow]);

  const isFolderSelection = selectedFiles.some(file => relativePathOf(file).includes('/'));
  const handleReuploadClick = () => {
    if (isFileSource && onReuploadFiles) {
      if (isFolderSelection) reuploadFolderInputRef.current?.click();
      else reuploadFileInputRef.current?.click();
      return;
    }
    onSwitchSource();
  };
  const handleReuploadInputChange = (files: FileList | null, input: HTMLInputElement) => {
    if (files && files.length > 0 && onReuploadFiles) {
      onReuploadFiles(Array.from(files));
    }
    input.value = '';
  };

  const rawShellLabel = t(SHARE_SHELL_LABEL_KEY);
  const shareShellLabel = rawShellLabel === SHARE_SHELL_LABEL_KEY ? SHARE_SHELL_LABEL_FALLBACK : rawShellLabel;
  const rawShellHint = t(SHARE_SHELL_HINT_KEY);
  const shareShellHint = rawShellHint === SHARE_SHELL_HINT_KEY ? SHARE_SHELL_HINT_FALLBACK : rawShellHint;

  const activeVisibility: 'public' | 'unlisted' | 'private' =
    draft.privateRequested ? 'private' : draft.submitToCommunity ? 'public' : 'unlisted';

  const setVisibility = (mode: 'public' | 'unlisted' | 'private') => {
    onPatchDraft({ privateRequested: mode === 'private', submitToCommunity: mode === 'public' });
  };

  const hasNonIndexEntry = Boolean(
    preparedBundle?.entryFile && !/^index\.html?$/i.test(preparedBundle.entryFile) && preparedBundle.keptFileCount > 1,
  );
  const showPreflight = Boolean(
    isFileSource && preparedBundle?.ok && (
      preparedBundle.removedFileCount > 0
      || preparedBundle.missingLocalRefs.length > 0
      || preparedBundle.warnings.length > 0
      || hasNonIndexEntry
    ),
  );

  if (layout === 'standalone') {
    return (
      <div key="step-2" className="grid min-w-0 grid-cols-1 gap-3 om-html-stage-enter">
        <div className="om-html-ready-banner">
          <div className="flex min-w-0 items-center gap-3">
            <div className="om-html-cover-mini-thumb">
              <LiveCoverFrame src={draftPreview.src} srcDoc={draftPreview.srcDoc} title={draft.title || sourceSummaryLabel} category={draft.category} variant="mini" />
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="om-html-ready-dot" aria-hidden="true"><RiCheckLine size={13} /></span>
              <span className="min-w-0 truncate text-xs font-semibold text-text-0">{sourceSummaryLabel}</span>
            </div>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={onSwitchSource}>{t('Switch file')}</Button>
        </div>

        {showPreflight && preparedBundle && (
          <div className="om-html-preflight-bar">
            {(hasNonIndexEntry || preparedBundle.warnings.length > 0) && (
              <div className="om-html-preflight-head">
                {hasNonIndexEntry && (
                  <span className="om-html-preflight-entry">
                    <RiFileCodeLine size={13} />
                    <span>{t('Entry page')}: {preparedBundle.entryFile}</span>
                  </span>
                )}
                {preparedBundle.warnings.map(warn => (
                  <span key={warn} className="om-html-preflight-warn">{t(warn)}</span>
                ))}
              </div>
            )}

            {preparedBundle.removedFileCount > 0 && (
              <>
                <div className="om-html-preflight-opt">
                  <RiSparklingLine size={14} className="om-html-preflight-opt-icon" />
                  <span>
                    {t('Smart package: kept {kept} of {total} files · skipped {removed} unused ({saved} saved)', {
                      kept: preparedBundle.keptFileCount,
                      total: preparedBundle.originalFileCount,
                      removed: preparedBundle.removedFileCount,
                      saved: formatByteSize(preparedBundle.removedBytes),
                    })}
                  </span>
                </div>
                <details className="om-html-preflight-details">
                  <summary>{t('View skipped files ({count})', { count: preparedBundle.removedFileCount })}</summary>
                  <ul className="om-html-preflight-list">
                    {preparedBundle.removedFiles.slice(0, 12).map(rel => (
                      <li key={rel} className="om-html-preflight-item" title={rel}>{rel}</li>
                    ))}
                    {preparedBundle.removedFileCount > 12 && (
                      <li className="om-html-preflight-item">
                        {t('+{count} more files', { count: preparedBundle.removedFileCount - 12 })}
                      </li>
                    )}
                  </ul>
                </details>
              </>
            )}

            {preparedBundle.missingLocalRefs.length > 0 && (
              <span className="om-html-preflight-warn">
                {t('Some local files referenced by HTML were not included: {refs}', {
                  refs: preparedBundle.missingLocalRefs.slice(0, 3).join(', '),
                })}
              </span>
            )}
          </div>
        )}

        <label className="om-html-field-group">
          <span className="om-html-field-label">{t('Name your creation')}</span>
          <input
            className="om-html-warm-input"
            value={draft.title}
            onChange={e => onPatchDraft({ title: e.target.value })}
            placeholder={t('Give your page a friendly title')}
          />
        </label>

        <div className="om-html-field-group">
          <span className="om-html-field-label">{t('Pick a category')}</span>
          <div className="om-html-cat-grid" role="radiogroup" aria-label={t('Pick a category')}>
            {HTML_COMMUNITY_CATEGORY_META.map(cat => {
              const active = draft.category === cat.id;
              const visual = CATEGORY_VISUAL_META[cat.id];
              return (
                <Button
                  key={cat.id}
                  type="button"
                  variant="plain"
                  className="om-html-cat-chip"
                  data-category={cat.id}
                  data-active={active || undefined}
                  aria-pressed={active}
                  onClick={() => onPatchDraft({ category: cat.id })}
                >
                  <span className="om-html-cat-icon" aria-hidden="true">
                    <RemixIcon name={active ? visual.fillIcon : visual.lineIcon} size={14} />
                  </span>
                  <span className="truncate">{t(cat.label)}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="om-html-share-toggle">
          <span className="om-html-field-label">{t('Visibility & hosting')}</span>
          <div className="om-html-visibility-grid" role="radiogroup" aria-label={t('Visibility & hosting')}>
            {VISIBILITY_OPTIONS.map(opt => {
              const active = activeVisibility === opt.mode;
              return (
                <Button
                  key={opt.mode}
                  type="button"
                  variant="plain"
                  className="om-html-visibility-option"
                  data-active={active || undefined}
                  aria-pressed={active}
                  onClick={() => setVisibility(opt.mode)}
                >
                  <span className="om-html-visibility-head">
                    <strong>{t(opt.title)}</strong>
                    <span className="om-html-visibility-badge" data-tone={opt.tone}>
                      {opt.tone === 'plus' ? opt.badge : t(opt.badge)}
                    </span>
                  </span>
                  <span className="om-html-visibility-desc">{t(opt.desc)}</span>
                </Button>
              );
            })}
          </div>
          {activeVisibility === 'public' && typeof document !== 'undefined' &&
            document.head.querySelector('meta[name="html-community-seo"][content="enabled"]') && (
            <span className="text-xs text-text-muted">{t('After approval, text from public submissions may be sent to an AI service to generate search descriptions. Generated content may appear on the work page.')}</span>
          )}

          {draft.privateRequested && (
            <div className="om-html-private-gate" role="note">
              <span>{t('Private hosting is included in Plus.')}</span>
              <a
                href={campaignPricingUrl(locale, studioFreeGateSource, entryId, { placementId: 'html_community_private_gate' })}
                target="_blank"
                rel="noopener noreferrer"
                className="om-html-private-upgrade-link"
              >
                {t('Upgrade to Plus')}
              </a>
            </div>
          )}

          <label className="sr-only">
            <Checkbox
              aria-label={t('Feature in HTML Community')}
              checked={!draft.privateRequested && draft.submitToCommunity}
              onCheckedChange={v => setVisibility(v ? 'public' : 'unlisted')}
            />
          </label>
        </div>

        <label
          data-testid="upload-share-shell-toggle"
          className="om-html-share-toggle flex cursor-pointer items-start gap-2.5"
        >
          <Checkbox
            aria-label={shareShellLabel}
            checked={draft.showShareShell}
            onCheckedChange={v => onPatchDraft({ showShareShell: Boolean(v) })}
          />
          <span className="grid min-w-0 gap-0.5">
            <span className="text-xs font-semibold text-text-0">{shareShellLabel}</span>
            <span className="text-xs text-text-muted">{shareShellHint}</span>
          </span>
        </label>

        <details className="om-html-upload-more">
          <summary>{t('More options (description, tags, remix)')}</summary>
          <div className="grid gap-3 pt-3">
            <label className="om-html-field-group">
              <span className="om-html-field-label">{t('Description')}</span>
              <input
                className="om-html-warm-input"
                value={draft.description}
                onChange={e => onPatchDraft({ description: e.target.value })}
                placeholder={t('What does this HTML creation do?')}
              />
            </label>
            <label className="om-html-field-group">
              <span className="om-html-field-label">{t('Tags (comma separated)')}</span>
              <input
                className="om-html-warm-input"
                value={draft.tagsInput}
                onChange={e => onPatchDraft({ tagsInput: e.target.value })}
                placeholder={t('e.g. dashboard, canvas, visualization')}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
              <Checkbox
                aria-label={t('Allow others to remix and customize')}
                checked={draft.allowRemix}
                onCheckedChange={v => onPatchDraft({ allowRemix: Boolean(v) })}
              />
              <span>{t('Allow community members to clone & customize this creation')}</span>
            </label>
          </div>
        </details>

        {(draftPreview.srcDoc || draftPreview.src) && (
          <details className="om-html-upload-more" onToggle={e => setPreviewExpanded(e.currentTarget.open)}>
            <summary>{t('Live cover preview')}</summary>
            {previewExpanded && (
              <div className="pt-3">
                <CoverPreviewShowcase
                  coverTab={draftCoverTab}
                  onSelectTab={setDraftCoverTab}
                  src={draftPreview.src}
                  srcDoc={draftPreview.srcDoc}
                  title={draft.title || sourceSummaryLabel}
                  description={draft.description}
                  category={draft.category}
                />
              </div>
            )}
          </details>
        )}

        {error && (
          <div className="om-html-warm-alert" role="alert">
            <span>{error}</span>
            {needsSignInPrompt && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="plain" className="om-html-warm-cta" onClick={() => void startDirectAccountSignIn('other_hook')}>
                  {t('Sign in to Cloud')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div key="step-2" className="om-html-step2-grid om-html-stage-enter">
      <div className="om-html-step2-source">
        <CoverPreviewShowcase
          coverTab={coverTab}
          onSelectTab={onSelectCoverTab}
          src={draftPreview.src}
          srcDoc={draftPreview.srcDoc}
          title={draft.title || sourceSummaryLabel}
          description={draft.description}
          category={draft.category}
        />

        <input
          ref={reuploadFileInputRef}
          type="file"
          accept=".html,.htm,.zip,text/html,application/zip"
          multiple
          hidden
          onChange={e => handleReuploadInputChange(e.target.files, e.currentTarget)}
        />
        <input
          ref={reuploadFolderInputRef}
          type="file"
          multiple
          hidden
          // @ts-expect-error webkitdirectory is supported by Chromium/Safari for folder selection
          webkitdirectory=""
          onChange={e => handleReuploadInputChange(e.target.files, e.currentTarget)}
        />

        {isFileSource && selectedFiles.length > 0 ? (
          <div className="om-html-ready-list">
            {selectedFiles.map((file, idx) => {
              const displayName = file.webkitRelativePath || file.name;
              const label = `${displayName} (${formatByteSize(file.size)})`;
              return (
                <div key={`${displayName}-${file.size}-${idx}`} className="om-html-ready-banner">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="om-html-ready-dot" aria-hidden="true"><RiCheckLine size={13} /></span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-text-0" title={label}>
                      {label}
                    </span>
                  </div>
                  <Button type="button" size="sm" variant="ghost" className="shrink-0" disabled={analyzingBundle} onClick={handleReuploadClick}>
                    {t('Re-upload')}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="om-html-ready-banner">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="om-html-ready-dot" aria-hidden="true"><RiCheckLine size={13} /></span>
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-text-0" title={sourceSummaryLabel}>
                {sourceSummaryLabel}
              </span>
            </div>
            <Button type="button" size="sm" variant="ghost" className="shrink-0" disabled={analyzingBundle} onClick={handleReuploadClick}>
              {t('Re-upload')}
            </Button>
          </div>
        )}

        {showPreflight && preparedBundle && (
          <div className="om-html-preflight-bar">
            {(hasNonIndexEntry || preparedBundle.warnings.length > 0) && (
              <div className="om-html-preflight-head">
                {hasNonIndexEntry && (
                  <span className="om-html-preflight-entry">
                    <RiFileCodeLine size={13} />
                    <span>{t('Entry page')}: {preparedBundle.entryFile}</span>
                  </span>
                )}
                {preparedBundle.warnings.map(warn => (
                  <span key={warn} className="om-html-preflight-warn">{t(warn)}</span>
                ))}
              </div>
            )}

            {preparedBundle.removedFileCount > 0 && (
              <>
                <div className="om-html-preflight-opt">
                  <RiSparklingLine size={14} className="om-html-preflight-opt-icon" />
                  <span>
                    {t('Smart package: kept {kept} of {total} files · skipped {removed} unused ({saved} saved)', {
                      kept: preparedBundle.keptFileCount,
                      total: preparedBundle.originalFileCount,
                      removed: preparedBundle.removedFileCount,
                      saved: formatByteSize(preparedBundle.removedBytes),
                    })}
                  </span>
                </div>
                <details className="om-html-preflight-details">
                  <summary>{t('View skipped files ({count})', { count: preparedBundle.removedFileCount })}</summary>
                  <ul className="om-html-preflight-list">
                    {preparedBundle.removedFiles.slice(0, 12).map(rel => (
                      <li key={rel} className="om-html-preflight-item" title={rel}>{rel}</li>
                    ))}
                    {preparedBundle.removedFileCount > 12 && (
                      <li className="om-html-preflight-item">
                        {t('+{count} more files', { count: preparedBundle.removedFileCount - 12 })}
                      </li>
                    )}
                  </ul>
                </details>
              </>
            )}

            {preparedBundle.missingLocalRefs.length > 0 && (
              <span className="om-html-preflight-warn">
                {t('Some local files referenced by HTML were not included: {refs}', {
                  refs: preparedBundle.missingLocalRefs.slice(0, 3).join(', '),
                })}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="om-html-step2-form-wrap">
        <div ref={formScrollRef} className="om-html-step2-form" onScroll={syncFormOverflow}>
        <label className="om-html-field-group">
          <span className="om-html-field-label">{t('Name your creation')}</span>
          <input
            className="om-html-warm-input"
            value={draft.title}
            onChange={e => onPatchDraft({ title: e.target.value })}
            placeholder={t('Give your page a friendly title')}
          />
        </label>

        <div className="om-html-share-toggle">
          <div className="om-html-cat-grid" role="radiogroup" aria-label={t('Pick a category')}>
            {HTML_COMMUNITY_CATEGORY_META.map(cat => {
              const active = draft.category === cat.id;
              const visual = CATEGORY_VISUAL_META[cat.id];
              return (
                <Button
                  key={cat.id}
                  type="button"
                  variant="plain"
                  className="om-html-cat-chip"
                  data-category={cat.id}
                  data-active={active || undefined}
                  aria-pressed={active}
                  onClick={() => onPatchDraft({ category: cat.id })}
                >
                  <span className="om-html-cat-icon" aria-hidden="true">
                    <RemixIcon name={active ? visual.fillIcon : visual.lineIcon} size={14} />
                  </span>
                  <span className="truncate">{t(cat.label)}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="om-html-share-toggle">
          <span className="om-html-field-label">{t('Visibility & hosting')}</span>
          <div className="om-html-visibility-grid" role="radiogroup" aria-label={t('Visibility & hosting')}>
            {VISIBILITY_OPTIONS.map(opt => {
              const active = activeVisibility === opt.mode;
              return (
                <Button
                  key={opt.mode}
                  type="button"
                  variant="plain"
                  className="om-html-visibility-option"
                  data-active={active || undefined}
                  aria-pressed={active}
                  onClick={() => setVisibility(opt.mode)}
                >
                  <span className="om-html-visibility-check" aria-hidden="true">
                    {active && <RiCheckLine size={12} />}
                  </span>
                  <span className="om-html-visibility-body">
                    <strong className="om-html-visibility-title">{t(opt.title)}</strong>
                    <span className="om-html-visibility-desc">{t(opt.desc)}</span>
                  </span>
                  <span className="om-html-visibility-badge" data-tone={opt.tone}>
                    {opt.tone === 'plus' ? opt.badge : t(opt.badge)}
                  </span>
                </Button>
              );
            })}
          </div>
          {activeVisibility === 'public' && typeof document !== 'undefined' &&
            document.head.querySelector('meta[name="html-community-seo"][content="enabled"]') && (
            <span className="text-xs text-text-muted">{t('After approval, text from public submissions may be sent to an AI service to generate search descriptions. Generated content may appear on the work page.')}</span>
          )}

          {draft.privateRequested && (
            <div className="om-html-private-gate" role="note">
              <span>{t('Private hosting is included in Plus.')}</span>
              <a
                href={campaignPricingUrl(locale, studioFreeGateSource, entryId, { placementId: 'html_community_private_gate' })}
                target="_blank"
                rel="noopener noreferrer"
                className="om-html-private-upgrade-link"
              >
                {t('Upgrade to Plus')}
              </a>
            </div>
          )}

          <label className="sr-only">
            <Checkbox
              aria-label={t('Feature in HTML Community')}
              checked={!draft.privateRequested && draft.submitToCommunity}
              onCheckedChange={v => setVisibility(v ? 'public' : 'unlisted')}
            />
          </label>
        </div>

        <label
          data-testid="upload-share-shell-toggle"
          className="om-html-share-toggle flex cursor-pointer items-start gap-2.5"
        >
          <Checkbox
            aria-label={shareShellLabel}
            checked={draft.showShareShell}
            onCheckedChange={v => onPatchDraft({ showShareShell: Boolean(v) })}
          />
          <span className="grid min-w-0 gap-0.5">
            <span className="text-xs font-semibold text-text-0">{shareShellLabel}</span>
            <span className="text-xs text-text-muted">{shareShellHint}</span>
          </span>
        </label>

        <details className="om-html-upload-more" onToggle={syncFormOverflow}>
          <summary className="om-html-upload-more-summary">
            <span>{t('More options (description, tags, remix)')}</span>
            <RiArrowDropDownLine size={18} className="om-html-upload-more-chevron" aria-hidden />
          </summary>
          <div className="grid gap-3 pt-3">
            <label className="om-html-field-group">
              <span className="om-html-field-label">{t('Description')}</span>
              <input
                className="om-html-warm-input"
                value={draft.description}
                onChange={e => onPatchDraft({ description: e.target.value })}
                placeholder={t('What does this HTML creation do?')}
              />
            </label>
            <label className="om-html-field-group">
              <span className="om-html-field-label">{t('Tags (comma separated)')}</span>
              <input
                className="om-html-warm-input"
                value={draft.tagsInput}
                onChange={e => onPatchDraft({ tagsInput: e.target.value })}
                placeholder={t('e.g. dashboard, canvas, visualization')}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
              <Checkbox
                aria-label={t('Allow others to remix and customize')}
                checked={draft.allowRemix}
                onCheckedChange={v => onPatchDraft({ allowRemix: Boolean(v) })}
              />
              <span>{t('Allow community members to clone & customize this creation')}</span>
            </label>
          </div>
        </details>
        </div>
        <div
          className="om-html-step2-form-fade"
          data-edge="top"
          data-visible={formOverflow.top || undefined}
          aria-hidden="true"
        />
        <div
          className="om-html-step2-form-fade"
          data-edge="bottom"
          data-visible={formOverflow.bottom || undefined}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
