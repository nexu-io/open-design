import { computeMotionExportVersionMeta, groupTurnMotionExports, type MotionExportVersionMeta } from './assetPresentation';
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionExportHistory } from './motionExportCardPresentation';
import { Button } from 'open-design-ui/button';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import type { V2WorkType } from '../../../tracking/v2/enums';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { handleMonetizationGateError } from '../motion/monetization/monetizationGateBus';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import {
  ArtifactDeliverableCard,
  artifactDeliverableMeta,
  safeFilenameSlug,
  triggerFetchDownload,
  type ArtifactDeliverableCardProps,
} from './ArtifactDeliverableCard';
import {
  downloadDeliverableKitZip,
  resolveDeliverableDownloadSpec,
} from './deliverableKitZip';
import { resolveArtifactMediaUrl } from './MediaPreviewLightbox';
import { SupportingAssetsSection } from './SupportingAssetsSection';
import './deliverableKitBundle.css';
import { RiArrowRightUpLine, RiDownload2Line, RiPlayFill } from 'open-design-ui/icons';

function isZipBundleArtifact(artifact: SuperAgentArtifact): boolean {
  if (artifact.kind !== 'workspace-file' || !artifact.downloadUrl) return false;
  const lower = (artifact.filePath ?? artifact.title).toLowerCase();
  return lower.endsWith('.zip');
}

function isScenarioBundleUrl(url: string): boolean {
  return /\/scenarios\/bundles\//.test(url);
}

function resolveArtifactWorkType(artifact: SuperAgentArtifact | undefined): V2WorkType {
  switch (artifact?.kind) {
    case 'design-project':
    case 'asset-image':
      return 'design';
    case 'web':
      return 'website';
    case 'motion-project':
    case 'motion-export':
    case 'asset-video':
      return 'motion';
    case 'game-project':
      return 'game';
    default:
      return 'other';
  }
}

const STANDALONE_MEDIA_KIT_KINDS = new Set<SuperAgentArtifact['kind']>([
  'asset-image',
  'asset-video',
  'asset-audio',
  'asset-3d',
]);

/**
 * Activates the unified 1-click Full-Kit Deliverable Sheet when a turn delivers
 * a multi-deliverable kit:
 * - a turn containing a pre-packaged `.zip` bundle alongside other deliverables,
 * - cross-modality primary projects (Design landing page + Motion film), or
 * - a standalone multi-asset media kit (mixed modalities like images + video/audio,
 *   or 3+ generated media deliverables in a single turn).
 */
export function shouldRenderDeliverableKitBundle(
  heroDeliverables: SuperAgentArtifact[],
  supportingAssets: SuperAgentArtifact[] = [],
  options: { preserveIndividualCards?: boolean } = {},
): boolean {
  if (options.preserveIndividualCards) return false;
  if (heroDeliverables.length < 2) return false;
  const hasZip = heroDeliverables.some(isZipBundleArtifact);
  const hasDesign = heroDeliverables.some(a => a.kind === 'design-project' || a.kind === 'web');
  const hasMotion = heroDeliverables.some(a => a.kind === 'motion-project' || a.kind === 'motion-export');
  const hasPrimary = hasDesign || hasMotion || heroDeliverables.some(a => a.kind === 'game-project');
  if (hasZip && (hasPrimary || heroDeliverables.length >= 2)) return true;
  if (hasDesign && hasMotion) return true;

  if (!hasPrimary) {
    const mediaItems = [...heroDeliverables, ...supportingAssets].filter(item =>
      STANDALONE_MEDIA_KIT_KINDS.has(item.kind),
    );
    if (mediaItems.length >= 2) {
      const distinctMediaKinds = new Set(mediaItems.map(item => item.kind));
      if (distinctMediaKinds.size >= 2 || mediaItems.length >= 3) {
        return true;
      }
    }
  }

  return false;
}

export type DeliverablesTurnGroupProps = Omit<
  ArtifactDeliverableCardProps,
  'artifact' | 'previewGallery' | 'layout' | 'isActiveInViewer' | 'motionExportMeta'
> & {
  deliverableArtifacts: SuperAgentArtifact[];
  heroDeliverables: SuperAgentArtifact[];
  supportingAssets: SuperAgentArtifact[];
  heroPreviewGallery: SuperAgentArtifact[];
  useHeroSingleLayout: boolean;
  motionExportMetaById?: ReadonlyMap<string, MotionExportVersionMeta>;
  preserveIndividualCards?: boolean;
  chatTitle?: string;
  activeViewerArtifactId?: string | null;
  onExpandToFullKit?: (heroArtifact: SuperAgentArtifact) => void;
  expandDisabled?: boolean;
};

function DeliverableKitBundleCard({
  heroDeliverables,
  cards,
  renderHistory,
  supportingAssets,
  chatTitle,
  activeViewerArtifactId,
  onOpenArtifactId,
  onNotify,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
}: {
  heroDeliverables: SuperAgentArtifact[];
  cards: SuperAgentArtifact[];
  renderHistory: (id: string) => ReactNode;
  supportingAssets: SuperAgentArtifact[];
  chatTitle?: string;
  activeViewerArtifactId?: string | null;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const cloud = useCloudDisklessMode();
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(null);

  const zipArtifact = useMemo(
    () => heroDeliverables.find(isZipBundleArtifact) ?? null,
    [heroDeliverables],
  );
  const listedDeliverables = useMemo(
    () => (zipArtifact ? heroDeliverables.filter(item => item.id !== zipArtifact.id) : heroDeliverables),
    [heroDeliverables, zipArtifact],
  );
  const allKitArtifacts = useMemo(() => {
    const seen = new Set<string>();
    const combined: SuperAgentArtifact[] = [];
    for (const item of [...listedDeliverables, ...supportingAssets]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      combined.push(item);
    }
    return combined;
  }, [listedDeliverables, supportingAssets]);

  const visualThumbs = useMemo(() => {
    const candidates = allKitArtifacts.filter(
      item => item.kind === 'asset-image' || item.kind === 'asset-video',
    );
    const items: { artifact: SuperAgentArtifact; url: string; isVideo: boolean }[] = [];
    for (const artifact of candidates) {
      const url = resolveArtifactMediaUrl(artifact);
      if (url) {
        items.push({ artifact, url, isVideo: artifact.kind === 'asset-video' });
      }
    }
    return items;
  }, [allKitArtifacts]);

  const packableArtifacts = useMemo(
    () => allKitArtifacts.filter(item => resolveDeliverableDownloadSpec(item, { cloud }) !== null),
    [allKitArtifacts, cloud],
  );

  const primaryProject = listedDeliverables[0] ?? heroDeliverables[0];
  const kitTitle = chatTitle?.trim() || primaryProject?.title || t('Full-channel kit');
  const totalAssets = allKitArtifacts.length;

  const editableProject = useMemo(
    () => listedDeliverables.find(
      item => (item.kind === 'design-project' || item.kind === 'motion-project') && Boolean(item.projectId),
    ) ?? null,
    [listedDeliverables],
  );

  const hasServerZip = Boolean(zipArtifact?.downloadUrl);
  const canClientPackZip = !hasServerZip && packableArtifacts.length >= 2;
  const hasZip = hasServerZip || canClientPackZip;

  const retryDownloadRef = useRef<(() => Promise<void>) | null>(null);
  const executeZipDownload = useCallback(async () => {
    if (!hasZip || downloadingZip) return;
    setDownloadingZip(true);
    try {
      if (zipArtifact?.downloadUrl) {
        const fallback = zipArtifact.title.toLowerCase().endsWith('.zip')
          ? zipArtifact.title
          : `${safeFilenameSlug(kitTitle, zipArtifact.id)}.zip`;
        const filename = await triggerFetchDownload(zipArtifact.downloadUrl, fallback);
        onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
      } else {
        const result = await downloadDeliverableKitZip(packableArtifacts, { kitTitle, cloud });
        if (result.failedCount > 0) {
          onNotify?.(
            t('Downloaded {name} ({included} included, {failed} failed)', {
              name: result.filename,
              included: result.includedCount,
              failed: result.failedCount,
            }),
            'error',
          );
        } else {
          onNotify?.(t('Downloaded {name}', { name: result.filename }), 'info');
        }
      }
    } catch (error) {
      const workType = resolveArtifactWorkType(primaryProject);
      const onRecovered = () => retryDownloadRef.current?.();
      const gateContext = zipArtifact?.downloadUrl && isScenarioBundleUrl(zipArtifact.downloadUrl)
        ? { pageName: 'creative_studio' as const, studioId: 'ads', workType, modality: 'all' as const, onRecovered }
        : { pageName: 'creative_studio' as const, workType, modality: 'all' as const, onRecovered };
      if (!handleMonetizationGateError(error, gateContext)) {
        onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
      }
    } finally {
      setDownloadingZip(false);
    }
  }, [cloud, downloadingZip, hasZip, kitTitle, onNotify, packableArtifacts, primaryProject, t, zipArtifact]);
  retryDownloadRef.current = executeZipDownload;

  const handleDownloadZip = useCallback(async () => {
    if (!hasZip || downloadingZip) return;
    const primaryWorkId = sanitizeV2EntityId(primaryProject?.projectId);
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'chat_action_card',
        element: 'download_package',
        option_value: 'kit_zip',
        ...(primaryWorkId ? { work_id: primaryWorkId } : {}),
      },
      { studio: 'super_agent', workType: resolveArtifactWorkType(primaryProject) },
    );
    await executeZipDownload();
  }, [downloadingZip, executeZipDownload, hasZip, primaryProject]);

  const handleDownloadSingleItem = useCallback(async (artifact: SuperAgentArtifact) => {
    if (downloadingItemId) return;
    const spec = resolveDeliverableDownloadSpec(artifact, { cloud });
    if (!spec || spec.method !== 'GET') return;
    setDownloadingItemId(artifact.id);
    try {
      const fallback = `${safeFilenameSlug(artifact.title, artifact.id)}.${spec.defaultExtension}`;
      const filename = await triggerFetchDownload(spec.url, fallback);
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setDownloadingItemId(null);
    }
  }, [cloud, downloadingItemId, onNotify, t]);

  const handleOpenEditor = useCallback((artifact: SuperAgentArtifact) => {
    const workId = sanitizeV2EntityId(artifact.projectId);
    const optionValue = sanitizeSnakeEnum(artifact.kind);
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'chat_action_card',
        element: 'open_in_editor',
        ...(optionValue ? { option_value: optionValue } : {}),
        ...(workId ? { work_id: workId } : {}),
      },
      { studio: 'super_agent', workType: resolveArtifactWorkType(artifact) },
    );
    if (!artifact.projectId) {
      onOpenArtifactId(artifact.id);
      return;
    }
    if (artifact.kind === 'design-project' && onOpenInDesignStudio) {
      onOpenInDesignStudio(artifact.projectId);
      return;
    }
    if (artifact.kind === 'motion-project' && onOpenInMotionStudio) {
      onOpenInMotionStudio(artifact.projectId);
      return;
    }
    onOpenArtifactId(artifact.id);
  }, [onOpenArtifactId, onOpenInDesignStudio, onOpenInMotionStudio]);

  return (
    <div className="om-sa-kit-bundle-host">
      <section
        className="om-sa-kit-bundle"
        data-kit-bundle-card=""
        data-has-zip={hasZip ? 'true' : 'false'}
        aria-label={t('Full-kit deliverables')}
      >
        <header className="om-sa-kit-bundle-head">
          <div className="om-sa-kit-bundle-head-copy">
            <h3 className="om-sa-kit-bundle-title" title={kitTitle}>{kitTitle}</h3>
            <span className="om-sa-kit-bundle-sub">
              {t('Full kit · {count} items', { count: totalAssets })}
            </span>
          </div>

          {hasZip ? (
            <Button
              type="button"
              variant="plain"
              size="sm"
              className="om-sa-kit-bundle-cta"
              loading={downloadingZip}
              disabled={downloadingZip}
              onClick={() => void handleDownloadZip()}
            >
              <RiDownload2Line size={13} aria-hidden="true" />
              <span className="om-sa-kit-bundle-cta-full">
                {downloadingZip ? t('Downloading…') : t('Download ZIP')}
              </span>
              <span className="om-sa-kit-bundle-cta-short">
                {downloadingZip ? t('Downloading…') : 'ZIP'}
              </span>
            </Button>
          ) : editableProject ? (
            <Button
              type="button"
              variant="plain"
              size="sm"
              className="om-sa-kit-bundle-cta om-sa-kit-bundle-cta--subtle"
              onClick={() => handleOpenEditor(editableProject)}
            >
              <span className="om-sa-kit-bundle-cta-full">{t('Open editor')}</span>
              <span className="om-sa-kit-bundle-cta-short">{t('Edit')}</span>
              <RiArrowRightUpLine size={13} aria-hidden="true" />
            </Button>
          ) : null}
        </header>

        {visualThumbs.length > 0 && (
          <div className="om-sa-kit-bundle-thumbs" aria-label={t('Kit visual previews')}>
            {visualThumbs.slice(0, 4).map((entry, index) => {
              const extraCount = index === 3 && visualThumbs.length > 4 ? visualThumbs.length - 4 : 0;
              return (
                <Button
                  key={entry.artifact.id}
                  type="button"
                  variant="plain"
                  className="om-sa-kit-bundle-thumb"
                  aria-label={entry.artifact.title}
                  onClick={() => {
                    const workId = sanitizeV2EntityId(entry.artifact.projectId);
                    const optionValue = sanitizeSnakeEnum(entry.artifact.kind);
                    trackV2ElementClicked(
                      {
                        page: 'chat',
                        area: 'chat_action_card',
                        element: 'open_detail',
                        position: index + 1,
                        ...(optionValue ? { option_value: optionValue } : {}),
                        ...(workId ? { work_id: workId } : {}),
                      },
                      { studio: 'super_agent', workType: resolveArtifactWorkType(entry.artifact) },
                    );
                    onOpenArtifactId(entry.artifact.id);
                  }}
                >
                  {entry.isVideo ? (
                    <video src={entry.url} muted playsInline preload="metadata" />
                  ) : (
                    <img src={entry.url} alt="" loading="lazy" decoding="async" />
                  )}
                  {entry.isVideo && !extraCount && (
                    <span className="om-sa-kit-bundle-thumb-play" aria-hidden="true">
                      <RiPlayFill size={10} />
                    </span>
                  )}
                  {extraCount > 0 && (
                    <span className="om-sa-kit-bundle-thumb-more">+{extraCount}</span>
                  )}
                </Button>
              );
            })}
          </div>
        )}

        <div className="om-sa-kit-bundle-list" role="list">
          {/* Group only the visible rows. The ZIP still includes all delivered files. */}
          {cards.filter(artifact => artifact.id !== zipArtifact?.id).map((artifact, index) => {
            const meta = artifactDeliverableMeta(artifact);
            const isActive = Boolean(activeViewerArtifactId && activeViewerArtifactId === artifact.id);
            const isEditable =
              (artifact.kind === 'design-project' && Boolean(artifact.projectId && onOpenInDesignStudio))
              || (artifact.kind === 'motion-project' && Boolean(artifact.projectId && onOpenInMotionStudio));
            const rowDownloadSpec = !isEditable ? resolveDeliverableDownloadSpec(artifact, { cloud }) : null;
            const canRowDownload = Boolean(rowDownloadSpec && rowDownloadSpec.method === 'GET');
            const isRowDownloading = downloadingItemId === artifact.id;
            return (
              <div
                key={artifact.id}
                role="listitem"
                className="om-sa-kit-bundle-row"
                data-kind={artifact.kind}
                data-artifact-id={artifact.id}
                data-active={isActive ? 'true' : undefined}
              >
                <Button
                  type="button"
                  variant="plain"
                  className="om-sa-kit-bundle-row-main"
                  onClick={() => {
                    const workId = sanitizeV2EntityId(artifact.projectId);
                    const optionValue = sanitizeSnakeEnum(artifact.kind);
                    trackV2ElementClicked(
                      {
                        page: 'chat',
                        area: 'chat_action_card',
                        element: 'open_detail',
                        position: index + 1,
                        ...(optionValue ? { option_value: optionValue } : {}),
                        ...(workId ? { work_id: workId } : {}),
                      },
                      { studio: 'super_agent', workType: resolveArtifactWorkType(artifact) },
                    );
                    onOpenArtifactId(artifact.id);
                  }}
                >
                  <span className="om-sa-kit-bundle-row-icon" aria-hidden="true">
                    <RemixIcon name={meta.icon} size={15} />
                  </span>
                  <span className="om-sa-kit-bundle-row-name" title={artifact.title}>
                    {artifact.title}
                  </span>
                  <span className="om-sa-kit-bundle-row-kind">
                    {isActive ? t('Previewing') : t(meta.typeLabel)}
                  </span>
                </Button>
                {isEditable ? (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-sa-kit-bundle-row-edit"
                    aria-label={`${t('Open editor')}: ${artifact.title}`}
                    onClick={() => handleOpenEditor(artifact)}
                  >
                    <RiArrowRightUpLine size={13} aria-hidden="true" />
                  </Button>
                ) : canRowDownload ? (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-sa-kit-bundle-row-edit"
                    aria-label={`${t('Download')}: ${artifact.title}`}
                    loading={isRowDownloading}
                    disabled={Boolean(downloadingItemId)}
                    onClick={() => void handleDownloadSingleItem(artifact)}
                  >
                    <RemixIcon name="download-2-line" size={13} aria-hidden="true" />
                  </Button>
                ) : null}
                {renderHistory(artifact.id)}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function DeliverablesTurnGroup({
  deliverableArtifacts,
  heroDeliverables,
  supportingAssets,
  heroPreviewGallery,
  useHeroSingleLayout,
  motionExportMetaById,
  generating,
  preserveIndividualCards = false,
  chatId,
  chatTitle,
  activeViewerArtifactId,
  onOpenArtifactId,
  onCopyText,
  onNotify,
  onOpenAccountSettings,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
  onOpenInAssets,
  onOpenInBrandKit,
  onExpandToFullKit,
  expandDisabled = false,
}: DeliverablesTurnGroupProps) {
  const routeCtx = useV2RouteContext({ page: 'chat', studio: 'motion' });
  const useKitBundle = deliverableArtifacts.length > 0 && shouldRenderDeliverableKitBundle(heroDeliverables, supportingAssets, {
    preserveIndividualCards,
  });
  const { visible: cards, history } = groupTurnMotionExports(heroDeliverables);
  const versions = motionExportMetaById ?? computeMotionExportVersionMeta(heroDeliverables);
  const renderHistory = (id: string) => {
    const clips = history.get(id);
    return clips && <MotionExportHistory onNotify={onNotify} clips={clips} versions={versions} onOpen={onOpenArtifactId} />;
  };
  const paired = new Set(cards.filter(card => card.kind === 'motion-export' && card.projectId).map(card => card.projectId!));
  const motionPair = history.size > 0 || cards.some(card => card.kind === 'motion-project' && card.projectId && paired.has(card.projectId));
  const layoutFor = (card: SuperAgentArtifact) => {
    if (card.projectId && paired.has(card.projectId)) {
      if (card.kind === 'motion-project') return 'compact-motion-project';
      if (card.kind === 'motion-export' && (motionPair || history.has(card.id))) return 'hero';
    }
    return useHeroSingleLayout ? 'hero' : 'default';
  };
  const singleHeroForExpand = deliverableArtifacts.length > 0 && !useKitBundle && heroDeliverables.length === 1 && onExpandToFullKit
    ? heroDeliverables[0]
    : null;
  const expandWorkId = singleHeroForExpand
    ? sanitizeV2EntityId(singleHeroForExpand.projectId ?? singleHeroForExpand.assetId ?? singleHeroForExpand.id)
    : undefined;
  const viewedExpandIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!singleHeroForExpand || routeCtx.suppressed || viewedExpandIdRef.current === singleHeroForExpand.id) return;
    viewedExpandIdRef.current = singleHeroForExpand.id;
    trackV2ElementViewed(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'chat_action_card',
        element: 'cta_primary',
        ...(expandWorkId ? { work_id: expandWorkId } : {}),
      },
      { studio: 'motion', viewKey: `marketing_kit_expand:${singleHeroForExpand.id}` },
    );
  }, [singleHeroForExpand, expandWorkId, routeCtx.page, routeCtx.scene, routeCtx.suppressed]);

  if (deliverableArtifacts.length === 0) return null;

  return (
    <div
      className="om-sa-deliverables-group"
      data-layout={useHeroSingleLayout || motionPair ? 'hero' : useKitBundle ? 'kit-bundle' : undefined}
    >
      {useKitBundle ? (
        <DeliverableKitBundleCard
          heroDeliverables={heroDeliverables}
          cards={cards}
          renderHistory={renderHistory}
          supportingAssets={supportingAssets}
          chatTitle={chatTitle}
          activeViewerArtifactId={activeViewerArtifactId}
          onOpenArtifactId={onOpenArtifactId}
          onNotify={onNotify}
          onOpenInDesignStudio={onOpenInDesignStudio}
          onOpenInMotionStudio={onOpenInMotionStudio}
        />
      ) : heroDeliverables.length > 0 ? (
        <div
          className="om-sa-deliverables"
          data-count={heroDeliverables.length === 1 ? 'single' : 'multi'}
          data-layout={useHeroSingleLayout || motionPair ? 'hero' : undefined}
        >
          {cards.map(artifact => (
            <Fragment key={artifact.id}>
              <ArtifactDeliverableCard
                artifact={artifact}
                previewGallery={heroPreviewGallery}
                chatId={chatId}
                motionExportMeta={versions.get(artifact.id)}
                layout={layoutFor(artifact)}
                generating={generating}
                isActiveInViewer={Boolean(activeViewerArtifactId && activeViewerArtifactId === artifact.id)}
                onOpenArtifactId={onOpenArtifactId}
                onCopyText={onCopyText}
                onNotify={onNotify}
                onOpenAccountSettings={onOpenAccountSettings}
                onOpenInDesignStudio={onOpenInDesignStudio}
                onOpenInMotionStudio={onOpenInMotionStudio}
                onOpenInAssets={onOpenInAssets}
                onOpenInBrandKit={onOpenInBrandKit}
              />
              {renderHistory(artifact.id)}
            </Fragment>
          ))}
        </div>
      ) : null}

      {singleHeroForExpand && onExpandToFullKit && (
        <MarketingKitExpandCard
          heroArtifact={singleHeroForExpand}
          disabled={expandDisabled}
          onExpand={() => onExpandToFullKit(singleHeroForExpand)}
        />
      )}

      {supportingAssets.length > 0 && (
        <SupportingAssetsSection
          assets={supportingAssets}
          onOpenArtifactId={onOpenArtifactId}
          onNotify={onNotify}
          onOpenInAssets={onOpenInAssets}
        />
      )}
    </div>
  );
}

function MarketingKitExpandCard({
  heroArtifact,
  disabled,
  onExpand,
}: {
  heroArtifact: SuperAgentArtifact;
  disabled: boolean;
  onExpand: () => void;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'chat', studio: 'motion' });
  const workId = sanitizeV2EntityId(heroArtifact.projectId ?? heroArtifact.assetId ?? heroArtifact.id);
  return (
    <section
      className="om-sa-kit-expand"
      data-kit-expand-card=""
      aria-label={t('Expand to full 6-piece marketing kit')}
    >
      <div className="om-sa-kit-expand-copy">
        <div className="om-sa-kit-expand-title">
          <RemixIcon name="sparkling-line" size={14} aria-hidden="true" />
          <span>{t('Like this look? Expand into a full 6-piece channel kit')}</span>
        </div>
        <div className="om-sa-kit-expand-pills">
          <span>{t('9:16 TikTok Reel')}</span>
          <span>{t('Storefront PDP')}</span>
          <span>{t('Social Carousel')}</span>
          <span>{t('ZIP Pack')}</span>
        </div>
      </div>
      <Button
        type="button"
        variant="plain"
        size="sm"
        disabled={disabled}
        className="om-sa-kit-bundle-cta"
        aria-label={`${t('Expand to 6-piece kit')}: ${heroArtifact.title}`}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: routeCtx.page,
              ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
              area: 'chat_action_card',
              element: 'cta_primary',
              option_value: 'expand_marketing_kit',
              ...(workId ? { work_id: workId } : {}),
            },
            { studio: 'motion' },
          );
          onExpand();
        }}
      >
        <span>{t('Expand to 6-piece kit')}</span>
        <RemixIcon name="arrow-right-line" size={13} aria-hidden="true" />
      </Button>
    </section>
  );
}
