import { StudioToastViewport } from '../../components/StudioToastViewport';
import { useAuthorPreview } from '../html-community/useAuthorPreview';
import { htmlItemForDisplay } from '../../../../shared/html-community-url';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import qrcode from 'qrcode-generator';
import { useEffect, useState } from 'react';
import { HTML_COMMUNITY_BRAND_NAME, type HtmlCommunityItem } from '../../../../shared/html-community';
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu';
import { Skeleton } from '../../components/ui/Skeleton';
import { ScaledPreviewThumb } from '../../design/ScaledPreviewThumb';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiApps2Fill, RiBookmarkFill, RiChat1Fill, RiCheckLine, RiComputerFill, RiDeleteBinLine, RiExternalLinkLine, RiEyeFill, RiEyeLine, RiEyeOffLine, RiFileCopyLine, RiFullscreenLine, RiGlobalFill, RiGridLine, RiLink, RiMoreLine, RiPlayCircleLine, RiRefreshLine, RiShareForwardLine, RiSparklingFill, RiSparklingLine, RiThumbUpFill, RiUpload2Fill } from 'open-design-ui/icons';
import { HtmlItemThumb, isLocalHtmlPreviewUrl, resolveHtmlCoverSrc } from '../html-community/HtmlItemThumb';
import { CATEGORY_VISUAL_META, CreatorAvatar, formatCompactMetric, formatRelativeTime } from '../html-community/htmlCommunityVisuals';
import { buildShareOnXUrl } from '../html-community/htmlDropIngestion';
import type { ProfileTabId } from './ProfilePage';

export type PublicationLinkFilter = 'all' | 'cloud' | 'pending' | 'approved' | 'local';

export function isLiveCloudPublication(item: HtmlCommunityItem): boolean {
  return item.deploymentMode === 'cloud' && item.webPublish?.status !== 'stopped' && item.moderationStatus !== 'taken_down';
}

type PublicationCardActions = {
  onOpenDetail: (itemId: string) => void;
  onCopyShareUrl: (rawUrl: string | undefined, keyId: string) => void;
  onShowQr: (qr: { title: string; url: string; qrUrl: string }) => void;
  onUpdateVersion: (item: HtmlCommunityItem) => void;
  onToggleShareShell: (item: HtmlCommunityItem) => void;
  onSubmitCommunity: (item: HtmlCommunityItem) => void;
  onWithdraw: (item: HtmlCommunityItem) => void;
  onDelete: (item: HtmlCommunityItem) => void;
  onRemixItem: (item: HtmlCommunityItem) => void;
};

const PROFILE_SKELETON_COUNT = 6;

const MODERATION_META = {
  featured: { tone: 'success', icon: 'sparkling-fill', label: 'Featured in Community' },
  approved: { tone: 'success', icon: 'sparkling-fill', label: 'In Community' },
  pending: { tone: 'warning', icon: 'time-fill', label: 'Pending review' },
  taken_down: { tone: 'danger', icon: 'alert-fill', label: 'Taken down' },
  rejected: { tone: 'danger', icon: 'alert-fill', label: 'Not approved' },
} as const;

export function formatShareShellLabel(enabled: boolean, t: (key: string) => string): string {
  const raw = enabled ? t('htmlCommunity.profile.shareShellOn') : t('htmlCommunity.profile.shareShellOff');
  if (raw === 'htmlCommunity.profile.shareShellOn') return 'Review shell on';
  if (raw === 'htmlCommunity.profile.shareShellOff') return 'Clean fullscreen';
  return raw;
}

function moderationMeta(status: HtmlCommunityItem['moderationStatus']) {
  if (status === 'featured' || status === 'approved' || status === 'pending' || status === 'rejected' || status === 'taken_down') {
    return MODERATION_META[status];
  }
  return { tone: 'neutral', icon: 'link', label: 'Link only' } as const;
}

function buildQrDataUrl(url: string): string | null {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createDataURL(4, 2);
  } catch {
    // fail-open: omit QR action when URL exceeds QR matrix capacity
    return null;
  }
}

function formatStageHost(url: string): string {
  try {
    if (url.startsWith('/')) return 'localhost';
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function resolveFullShareUrl(item: HtmlCommunityItem): string {
  const rawHref = item.shareUrl || item.previewUrl || '';
  return rawHref.startsWith('/') ? `${window.location.origin}${rawHref}` : rawHref;
}

function ProfileCardSkeleton() {
  return (
    <article className="om-profile-card-skeleton" aria-hidden="true">
      <Skeleton className="om-profile-skeleton-thumb" />
      <div className="om-profile-skeleton-body">
        <Skeleton className="om-profile-skeleton-title" />
        <Skeleton className="om-profile-skeleton-desc" />
        <Skeleton className="om-profile-skeleton-desc-short" />
        <div className="om-profile-skeleton-actions">
          <Skeleton className="om-profile-skeleton-btn" />
          <Skeleton className="om-profile-skeleton-btn" />
        </div>
      </div>
    </article>
  );
}

function PublicationStage({ item, fullShareUrl, t }: { item: HtmlCommunityItem; fullShareUrl: string; t: (key: string) => string }) {
  const [coverFailed, setCoverFailed] = useState(false);
  const coverSrc = resolveHtmlCoverSrc(item);
  const previewIsLocal = isLocalHtmlPreviewUrl(item.previewUrl);
  const catMeta = CATEGORY_VISUAL_META[item.category];
  const mod = moderationMeta(item.moderationStatus);
  const takenDown = item.moderationStatus === 'taken_down';

  useEffect(() => {
    setCoverFailed(false);
  }, [coverSrc]);

  return (
    <div className="om-profile-card-stage" data-category={item.category}>
      {coverSrc && !coverFailed ? (
        <img src={coverSrc} alt={item.title} loading="lazy" className="om-profile-card-cover-img" onError={() => setCoverFailed(true)} />
      ) : previewIsLocal ? (
        <ScaledPreviewThumb src={item.previewUrl!} title={item.title} brandedFallback playOnHover />
      ) : (
        <div className="om-profile-stage-art" data-category={item.category}>
          <div className="om-profile-stage-chrome" aria-hidden="true">
            <span className="om-profile-stage-dots"><i /><i /><i /></span>
            <span className="om-profile-stage-domain">{fullShareUrl ? formatStageHost(fullShareUrl) : HTML_COMMUNITY_BRAND_NAME}</span>
          </div>
          <div className="om-profile-stage-canvas">
            <div className="om-profile-stage-wire" aria-hidden="true">
              <span className="om-profile-wire-bar" />
              <span className="om-profile-wire-bar-short" />
            </div>
            <div className="om-profile-stage-center">
              <span className="om-profile-stage-emblem" data-category={item.category}>
                <RemixIcon name={catMeta.fillIcon} size={22} />
              </span>
              <span className="om-profile-stage-title">{item.title}</span>
              <span className="om-profile-stage-sub">{t(catMeta.label)}</span>
            </div>
          </div>
        </div>
      )}

      <div className="om-profile-card-stage-badges">
        {!takenDown && (
          <span className="om-html-status-pill" data-tone={item.deploymentMode === 'cloud' ? 'success' : 'neutral'}>
            {item.deploymentMode === 'cloud' ? <RiGlobalFill size={11} /> : <RiComputerFill size={11} />}
            <span>{item.deploymentMode === 'cloud' ? t('Cloud Link') : t('Local Preview')}</span>
          </span>
        )}
        {item.webPublish?.version && (
          <span className="om-html-status-pill" data-tone="neutral"><span>v{item.webPublish.version}</span></span>
        )}
        <span className="om-html-status-pill" data-tone={mod.tone}>
          <RemixIcon name={mod.icon} size={11} />
          <span>{t(mod.label)}</span>
        </span>
      </div>

      {!takenDown && (
        <span className="om-profile-card-open-cue">
          <RiExternalLinkLine size={13} />
          <span>{t('Open')}</span>
        </span>
      )}
    </div>
  );
}

function ProfileItemCard({
  item: publication,
  mode,
  locale,
  t,
  isBusy,
  copiedId,
  onOpenDetail,
  onCopyShareUrl,
  onShowQr,
  onUpdateVersion,
  onToggleShareShell,
  onSubmitCommunity,
  onWithdraw,
  onDelete,
  onRemixItem,
}: PublicationCardActions & {
  item: HtmlCommunityItem;
  mode: 'owned' | 'saved';
  locale: string;
  t: (message: string, values?: Record<string, string | number>, context?: string) => string;
  isBusy: boolean;
  copiedId: string | null;
}) {
  const item = htmlItemForDisplay(publication);
  const [confirmPublic, setConfirmPublic] = useState(false);
  const preview = useAuthorPreview(item);
  const isOwned = mode === 'owned';
  const takenDown = item.moderationStatus === 'taken_down';
  const fullShareUrl = isOwned && !takenDown && !preview.open ? resolveFullShareUrl(item) : '';
  const qrUrl = isOwned && /^https?:\/\//i.test(fullShareUrl) ? buildQrDataUrl(fullShareUrl) : null;
  const catMeta = CATEGORY_VISUAL_META[item.category];
  const relDate = isOwned ? formatRelativeTime(item.updatedAt, locale) : '';
  const isSub = item.id.startsWith('sub-');
  const canSubmit = item.moderationStatus === 'none' || item.moderationStatus === 'rejected';
  const canWithdraw = item.moderationStatus === 'pending' || item.moderationStatus === 'approved' || item.moderationStatus === 'featured';
  const shareShellEnabled = Boolean(item.showShareShell);

  const stageAndBody = (
    <>
      {isOwned ? (
        <PublicationStage item={item} fullShareUrl={fullShareUrl} t={t} />
      ) : (
        <div className="om-profile-card-stage" data-category={item.category}>
          <HtmlItemThumb item={item} title={item.title} />
          <div className="om-profile-card-stage-badges">
            <span className="om-profile-cat-chip" data-category={item.category}>
              <RemixIcon name={catMeta.fillIcon} size={11} />
              <span>{t(catMeta.label)}</span>
            </span>
          </div>
        </div>
      )}

      <div className="om-profile-card-body">
        <div className="om-profile-link-title-row">
          <h3 className="om-profile-card-title" title={item.title}>{item.title}</h3>
          {isOwned && (
            <span className="om-profile-cat-chip" data-category={item.category}>
              <RemixIcon name={catMeta.fillIcon} size={11} />
              <span>{t(catMeta.label)}</span>
            </span>
          )}
        </div>
        {item.description && <p className="om-profile-card-desc">{item.description}</p>}
        {isOwned && item.moderationReason && (
          <span className="text-xs text-text-muted">{t('Review note: {reason}', { reason: item.moderationReason })}</span>
        )}
        {isOwned && !takenDown && (
          <div className="om-profile-link-url-row">
            {fullShareUrl && <>
              <span className="om-profile-link-icon"><RiLink size={12} /></span>
              <span className="om-profile-link-url" title={fullShareUrl}>{fullShareUrl}</span>
            </>}
            {relDate && <span className="om-profile-link-date">{relDate}</span>}
          </div>
        )}
      </div>
    </>
  );

  return (
    <article className="om-profile-link-card">
      {takenDown ? (
        <div className="om-profile-card-main">{stageAndBody}</div>
      ) : isOwned && preview.open ? (
        <Button type="button" variant="plain" className="om-profile-card-main om-profile-card-btn" aria-label={`${t('Open')} ${item.title}`} onClick={preview.open}>
          {stageAndBody}
        </Button>
      ) : isOwned && fullShareUrl ? (
        <a href={fullShareUrl} target="_blank" rel="noopener noreferrer" className="om-profile-card-main" aria-label={`${t('Open')} ${item.title}`}>
          {stageAndBody}
        </a>
      ) : (
        <Button type="button" variant="plain" className="om-profile-card-main om-profile-card-btn" onClick={() => onOpenDetail(item.id)}>
          {stageAndBody}
        </Button>
      )}

      <StudioToastViewport {...preview.feedback} />
      <div className="om-profile-card-footer">
        <div className="om-profile-footer-stats">
          {!isOwned && (
            <span className="om-profile-stat-item">
              <CreatorAvatar authorId={item.authorId} authorName={item.authorName} avatarUrl={item.authorAvatar} size="xs" />
              <span>{item.authorName}</span>
            </span>
          )}
          <span className="om-profile-stat-item" data-tone="violet">
            <RiEyeFill size={12} />
            <span>{formatCompactMetric(item.stats.views + item.stats.plays)}</span>
          </span>
          <span className="om-profile-stat-item" data-tone="amber">
            <RiThumbUpFill size={12} />
            <span>{formatCompactMetric(item.stats.likes)}</span>
          </span>
        </div>

        {!takenDown && <div className="om-profile-card-footer-group">
          {isOwned ? (
            <>
              <Button
                type="button"
                size="md"
                variant="plain"
                className="om-profile-action-btn"
                aria-pressed={shareShellEnabled}
                disabled={isBusy}
                onClick={() => onToggleShareShell(item)}
              >
                {shareShellEnabled ? <RiChat1Fill size={13} /> : <RiFullscreenLine size={13} />}
                <span>{formatShareShellLabel(shareShellEnabled, t)}</span>
              </Button>
              {fullShareUrl && (
                <Button type="button" size="md" variant="plain" className="om-profile-action-btn" onClick={() => onCopyShareUrl(item.shareUrl || item.previewUrl, item.id)}>
                  {copiedId === item.id ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                  <span>{t(copiedId === item.id ? 'Copied' : 'Copy')}</span>
                </Button>
              )}
            </>
          ) : (
            item.allowRemix && (
              <Button type="button" size="md" variant="plain" className="om-profile-action-btn" onClick={() => onRemixItem(item)}>
                <RiSparklingFill size={13} />
                <span>{t('Remix')}</span>
              </Button>
            )
          )}

          <Menu
            align="end"
            aria-label={t('More actions')}
            trigger={
              <Button
                type="button"
                size="md"
                variant="ghost"
                aria-label={t('More actions')}
                disabled={isOwned && isBusy}
                icon={<RiMoreLine size={15} />}
              />
            }
          >
            {isOwned ? (
              <>
                {(preview.open || fullShareUrl) && (
                  <MenuItem icon={<RiExternalLinkLine size={14} />} onClick={preview.open ?? (() => window.open(fullShareUrl, '_blank', 'noopener,noreferrer'))}>
                    {t('Open')}
                  </MenuItem>
                )}
                {qrUrl && (
                  <MenuItem icon={<RiGridLine size={14} />} onClick={() => onShowQr({ title: item.title, url: fullShareUrl, qrUrl })}>
                    {t('QR Code')}
                  </MenuItem>
                )}
                {isSub && (
                  <MenuItem icon={<RiRefreshLine size={14} />} onClick={() => onUpdateVersion(item)}>
                    {t('Update version')}
                  </MenuItem>
                )}
                {fullShareUrl && /^https?:\/\//i.test(fullShareUrl) && (
                  <MenuItem icon={<RiShareForwardLine size={14} />} onClick={() => window.open(buildShareOnXUrl(fullShareUrl, t('Check out "{title}" on OpenDesign Explore', { title: item.title })), '_blank', 'noopener,noreferrer')}>
                    {t('Share on X')}
                  </MenuItem>
                )}
                {(isSub || item.id.startsWith('pub-')) && (
                  <MenuItem icon={<RiEyeLine size={14} />} onClick={() => onOpenDetail(item.id)}>
                    {t('Preview')}
                  </MenuItem>
                )}
                {canSubmit && (
                  <MenuItem icon={<RiSparklingLine size={14} />} disabled={isBusy} onClick={() => {
                    if (item.visibility === 'public') onSubmitCommunity(item);
                    else setConfirmPublic(true);
                  }}>
                    {t('Submit to Community')}
                  </MenuItem>
                )}
                {canWithdraw && isSub && (
                  <MenuItem icon={<RiEyeOffLine size={14} />} disabled={isBusy} onClick={() => onWithdraw(item)}>
                    {t('Withdraw')}
                  </MenuItem>
                )}
                {isSub && (
                  <>
                    <MenuSeparator />
                    <MenuItem tone="danger" icon={<RiDeleteBinLine size={14} />} disabled={isBusy} onClick={() => onDelete(item)}>
                      {t('Delete')}
                    </MenuItem>
                  </>
                )}
              </>
            ) : (
              <>
                <MenuItem icon={<RiPlayCircleLine size={14} />} onClick={() => onOpenDetail(item.id)}>
                  {t('Open')}
                </MenuItem>
                {item.shareUrl && (
                  <MenuItem icon={<RiFileCopyLine size={14} />} onClick={() => onCopyShareUrl(item.shareUrl, item.id)}>
                    {t('Copy share link')}
                  </MenuItem>
                )}
              </>
            )}
          </Menu>
        </div>}
        {confirmPublic && isOwned && canSubmit && (
          <Modal
            open
            size="sm"
            title={t('Make public and submit')}
            labels={{ close: t('Close') }}
            onOpenChange={setConfirmPublic}
            footer={
              <>
                <Button type="button" variant="plain" onClick={() => setConfirmPublic(false)}>{t('Cancel')}</Button>
                <Button type="button" variant="primary" disabled={isBusy} onClick={() => {
                  setConfirmPublic(false);
                  onSubmitCommunity(item);
                }}>{t('Make public and submit')}</Button>
              </>
            }
          >
            <p className="m-0 wrap-break-word text-sm text-text-muted">{item.title}</p>
          </Modal>
        )}
      </div>
    </article>
  );
}

export function ProfilePublicationList({
  tab,
  loading,
  items,
  busyId,
  copiedId,
  onOpenUpload,
  onOpenHtmlCommunity,
  ...actions
}: PublicationCardActions & {
  tab: Extract<ProfileTabId, 'links' | 'saved'>;
  loading: boolean;
  items: readonly HtmlCommunityItem[];
  busyId: string | null;
  copiedId: string | null;
  onOpenUpload: () => void;
  onOpenHtmlCommunity: () => void;
}) {
  const { t, locale } = useI18n();

  if (loading) {
    return (
      <div className="om-profile-showcase-grid" role="status" aria-busy="true" aria-label={t('Loading your profile…')}>
        {Array.from({ length: PROFILE_SKELETON_COUNT }, (_, idx) => (
          <ProfileCardSkeleton key={`profile-sk-${idx}`} />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    const isLinks = tab === 'links';
    return (
      <div className="om-profile-empty-card">
        <span className="om-profile-stage-emblem" data-category={isLinks ? 'web-apps' : 'motion-3d'}>
          {isLinks ? <RiGlobalFill size={20} /> : <RiBookmarkFill size={20} />}
        </span>
        {isLinks ? (
          <div className="grid gap-1">
            <strong className="text-sm text-text-0">{t('No published links yet')}</strong>
            <span className="text-xs text-text-muted">
              {t('Upload an HTML file, ZIP bundle, or Studio project to publish a shareable cloud link.')}
            </span>
          </div>
        ) : (
          <span className="text-xs text-text-muted">{t('Bookmark or like items in HTML Community to keep them here.')}</span>
        )}
        <Button
          type="button"
          size="lg"
          variant={isLinks ? 'primary' : 'plain'}
          className={isLinks ? undefined : 'om-profile-tonal-btn'}
          onClick={isLinks ? onOpenUpload : onOpenHtmlCommunity}
        >
          {isLinks ? <RiUpload2Fill size={15} /> : <RiApps2Fill size={15} />}
          <span>{isLinks ? t('Upload & Publish HTML') : t('Community', undefined, 'home nav')}</span>
        </Button>
      </div>
    );
  }

  const mode = tab === 'links' ? 'owned' : 'saved';

  return (
    <div className="om-profile-showcase-grid">
      {items.map(item => (
        <ProfileItemCard key={item.id} item={item} mode={mode} locale={locale} t={t} isBusy={busyId === item.id} copiedId={copiedId} {...actions} />
      ))}
    </div>
  );
}
