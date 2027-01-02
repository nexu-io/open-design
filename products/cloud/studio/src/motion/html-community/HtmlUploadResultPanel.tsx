import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { HtmlCommunityCategory, HtmlCommunityItem } from '../../../../shared/html-community';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import {
  localizedHtmlCommunityPath,
  type HtmlCommunityLocale,
} from '../../../../shared/localized-html-community';
import { toPublic } from '../../../../shared/public-base';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { copyTextToClipboard } from '../../utils/clipboard';
import { buildShareOnXUrl } from './htmlDropIngestion';
import { useAuthorPreview } from './useAuthorPreview';
import { HtmlHoloCard } from './HtmlHoloCard';
import { CoverPreviewShowcase, LiveCoverFrame, type CoverPreviewTab } from './HtmlUploadMetadataForm';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

export type ConfettiMode = 'celebrate' | 'share' | 'micro';
export type ConfettiBurst = { id: number; mode: ConfettiMode };

type ConfettiParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  delayMs: number;
  size: number;
  aspect: number;
  rotation: number;
  vRot: number;
  wobblePhase: number;
  wobbleSpeed: number;
  color: string;
  shape: 'ribbon' | 'circle' | 'diamond' | 'star';
  alpha: number;
};

const PALETTE_FALLBACKS = ['limegreen', 'mediumpurple', 'skyblue', 'mediumseagreen', 'gold', 'springgreen'];
const PALETTE_VARS = [
  '--motion-accent',
  '--motion-creative-video',
  '--motion-creative-agent',
  '--motion-creative-image',
  '--motion-creative-audio',
  '--motion-success',
];
const CONFETTI_SHAPES: readonly ConfettiParticle['shape'][] = ['ribbon', 'ribbon', 'star', 'diamond', 'circle'];

const PUBLISH_MILESTONES = [
  'Packing your webpage & assets',
  'Uploading to OpenDesign Cloud',
  'Lighting up your share link',
  'Generating cover previews & QR code',
] as const;

function readConfettiPalette(): string[] {
  if (typeof window === 'undefined' || typeof document === 'undefined') return PALETTE_FALLBACKS;
  const styles = getComputedStyle(document.documentElement);
  return PALETTE_VARS.map((name, idx) => styles.getPropertyValue(name).trim() || PALETTE_FALLBACKS[idx]!).filter(Boolean);
}

function drawParticle(ctx: CanvasRenderingContext2D, p: ConfettiParticle) {
  if (p.shape === 'circle') {
    ctx.beginPath();
    ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
    ctx.fill();
  } else if (p.shape === 'star') {
    const radius = p.size * 0.68;
    const inner = radius * 0.45;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? radius : inner;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
      else ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    ctx.closePath();
    ctx.fill();
  } else if (p.shape === 'diamond') {
    const half = p.size * 0.55;
    ctx.beginPath();
    ctx.moveTo(0, -half);
    ctx.lineTo(half, 0);
    ctx.lineTo(0, half);
    ctx.lineTo(-half, 0);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(-p.size * 0.5, -p.size * p.aspect * 0.5, p.size, p.size * p.aspect);
  }
}

export function ConfettiCannon({ burst }: { burst: ConfettiBurst | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!burst || burst.id <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || window.innerWidth || 1280;
    const height = canvas.clientHeight || window.innerHeight || 800;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = readConfettiPalette();
    const particles: ConfettiParticle[] = [];
    const pushVolley = (
      count: number, ox: number, oy: number, baseAngle: number, spread: number,
      minSpeed: number, maxSpeed: number, delayMs: number, starBias = false,
    ) => {
      for (let i = 0; i < count; i++) {
        const angle = baseAngle + (Math.random() - 0.5) * spread;
        const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
        particles.push({
          x: ox + (Math.random() - 0.5) * 28,
          y: oy + (Math.random() - 0.5) * 20,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - Math.random() * 2.4,
          delayMs,
          size: 5.5 + Math.random() * 6.5,
          aspect: 0.45 + Math.random() * 0.5,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.28,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.08 + Math.random() * 0.11,
          color: palette[(i + Math.floor(delayMs / 80)) % palette.length]!,
          shape: starBias && i % 2 === 0 ? 'star' : CONFETTI_SHAPES[i % CONFETTI_SHAPES.length]!,
          alpha: 1,
        });
      }
    };

    if (burst.mode === 'celebrate') {
      pushVolley(48, width * 0.14, height * 0.66, -Math.PI * 0.34, 0.72, 8.5, 16.5, 0);
      pushVolley(48, width * 0.86, height * 0.66, -Math.PI * 0.66, 0.72, 8.5, 16.5, 0);
      pushVolley(48, width * 0.5, height * 0.24, -Math.PI * 0.5, Math.PI * 1.4, 5.5, 12.5, 240, true);
      pushVolley(18, width * 0.24, height * 0.38, -Math.PI * 0.38, 0.8, 6.5, 13, 520, true);
      pushVolley(18, width * 0.76, height * 0.38, -Math.PI * 0.62, 0.8, 6.5, 13, 520, true);
    } else if (burst.mode === 'share') {
      pushVolley(44, width * 0.6, height * 0.56, -Math.PI * 0.5, 1.35, 6, 13.5, 0, true);
    } else {
      pushVolley(24, width * 0.5, height * 0.26, -Math.PI * 0.5, Math.PI * 1.25, 4.2, 9.2, 0, true);
    }

    let raf = 0;
    const start = performance.now();
    const maxDurationMs = burst.mode === 'celebrate' ? 3500 : burst.mode === 'share' ? 1900 : 1350;
    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);
      let alive = false;
      for (const p of particles) {
        const activeElapsed = elapsed - p.delayMs;
        if (activeElapsed < 0) {
          alive = true;
          continue;
        }
        p.vx *= 0.985;
        p.vy = p.vy * 0.986 + 0.23;
        p.wobblePhase += p.wobbleSpeed;
        p.x += p.vx + Math.sin(p.wobblePhase) * 0.7;
        p.y += p.vy;
        p.rotation += p.vRot;
        const fadeStart = Math.max(600, maxDurationMs - p.delayMs - 1100);
        if (activeElapsed > fadeStart) p.alpha = Math.max(0, 1 - (activeElapsed - fadeStart) / 1100);
        if (p.alpha <= 0.01 || p.y > height + 36) continue;
        alive = true;
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.scale(1, Math.max(0.28, Math.abs(Math.cos(p.wobblePhase))));
        ctx.fillStyle = p.color;
        drawParticle(ctx, p);
        ctx.restore();
      }
      if (alive && elapsed < maxDurationMs) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, width, height);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, width, height);
    };
  }, [burst]);

  if (!burst || burst.id <= 0) return null;
  return <canvas ref={canvasRef} className="om-html-confetti-viewport" data-mode={burst.mode} aria-hidden="true" />;
}

export function HtmlPublishingStage({
  title,
  category,
  draftPreview,
  publishStage,
}: {
  title: string;
  category: HtmlCommunityCategory;
  draftPreview: { src: string | null; srcDoc: string | null };
  publishStage: number;
}) {
  const { t } = useI18n();
  const displayTitle = title.trim() || t('Publishing your creation…');
  return (
    <div key="publishing" className="om-html-publishing-stage om-html-stage-enter" role="status" aria-live="polite">
      <div className="om-html-publishing-thumb">
        <LiveCoverFrame src={draftPreview.src} srcDoc={draftPreview.srcDoc} title={displayTitle} category={category} variant="mini" />
      </div>
      <div className="om-html-publishing-copy">
        <strong className="om-html-publishing-title">{displayTitle}</strong>
        <span className="om-html-publishing-status">
          {publishStage >= 4
            ? t('Launch complete! Opening your live showcase…')
            : t(PUBLISH_MILESTONES[Math.min(publishStage, PUBLISH_MILESTONES.length - 1)]!)}
        </span>
      </div>
      <div className="om-html-publishing-bar">
        <div className="om-html-publishing-fill" data-stage={publishStage} />
      </div>
    </div>
  );
}

export function HtmlUploadResultPanel({
  item,
  updatingItem,
  nextVersionNum,
  resultPreview,
  coverTab,
  onSelectCoverTab,
  onFireConfetti,
  onViewProfile,
}: {
  item: HtmlCommunityItem;
  updatingItem?: HtmlCommunityItem | null;
  nextVersionNum: number | null;
  resultPreview: { src: string | null; srcDoc: string | null };
  coverTab?: CoverPreviewTab;
  onSelectCoverTab?: (tab: CoverPreviewTab) => void;
  onFireConfetti: (mode: ConfettiMode) => void;
  onViewProfile: () => void;
}) {
  const { t, locale } = useI18n();
  const layout = useHtmlCommunityLayout();
  // Uploaded private works have no address to share. Only their author can open them.
  const preview = useAuthorPreview(item);
  const [copied, setCopied] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [justShared, setJustShared] = useState(false);

  const htmlLocale: HtmlCommunityLocale = locale;
  const communityDetailPath = item.visibility === 'public' && item.moderationStatus !== 'pending' && item.slug
    ? localizedHtmlCommunityPath(htmlLocale, item.slug)
    : null;
  const fullShareUrl = communityDetailPath
    ? `${window.location.origin}${toPublic(communityDetailPath)}`
    : item.shareUrl
      ? (item.shareUrl.startsWith('/') ? `${window.location.origin}${toPublic(item.shareUrl)}` : item.shareUrl)
      : '';

  useEffect(() => {
    setCopied(false);
    setShareFeedback(null);
    setJustShared(false);
  }, [item.id, fullShareUrl]);

  const qrUrl = useMemo(() => {
    if (preview.open || !fullShareUrl || !/^https?:\/\//i.test(fullShareUrl)) return null;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(fullShareUrl);
      qr.make();
      return qr.createDataURL(4, 2);
    } catch {
      // fail-open: omit QR preview when URL exceeds QR matrix capacity
      return null;
    }
  }, [preview.open, fullShareUrl]);
  const shareOnXHref = fullShareUrl && /^https?:\/\//i.test(fullShareUrl)
    ? buildShareOnXUrl(fullShareUrl, t('Check out "{title}" on OpenDesign Explore', { title: item.title }))
    : null;

  const markShared = (feedback: string) => {
    setJustShared(true);
    setShareFeedback(feedback);
    onFireConfetti('share');
  };

  const copyShareUrl = async () => {
    if (!fullShareUrl) return;
    await copyTextToClipboard(fullShareUrl);
    setCopied(true);
    markShared(t('Link copied! Paste it in a chat or post to show it off'));
    setTimeout(() => setCopied(false), 2200);
  };

  const saveQrImage = () => {
    if (!qrUrl) return;
    const anchor = document.createElement('a');
    anchor.href = qrUrl;
    anchor.download = `${(item.slug || item.id || 'share').replace(/[^a-z0-9_-]/gi, '-')}-qr.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    markShared(t('QR code saved! Ready to drop into chats or slides'));
  };

  if (layout === 'standalone') {
    return (
      <div key="step-3" className="om-html-celebrate om-html-stage-enter">
        <div className="om-html-celebrate-hero" data-reveal="1">
          <div className="om-html-celebrate-hero-main">
            <Button
              type="button"
              variant="plain"
              className="om-html-celebrate-emblem-btn"
              aria-label={t('Pop confetti')}
              onClick={() => onFireConfetti('celebrate')}
            >
              <RemixIcon name="sparkling-fill" size={20} />
            </Button>
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 text-sm font-bold text-text-0">
                  {updatingItem
                    ? t('Updated to v{version}!', { version: item.webPublish?.version ?? nextVersionNum ?? 2 })
                    : t('Woohoo! Your page is live')}
                </h3>
                {item.webPublish?.version && (
                  <span className="om-html-status-pill" data-tone="neutral">v{item.webPublish.version}</span>
                )}
                <span
                  className="om-html-status-pill shrink-0"
                  data-tone={item.moderationStatus === 'pending' ? 'warning' : 'success'}
                >
                  {item.deploymentMode === 'cloud' && <span className="om-html-live-beacon" aria-hidden="true" />}
                  {item.moderationStatus === 'pending'
                    ? t('Pending community review')
                    : item.deploymentMode === 'cloud'
                      ? t('Live on Cloud')
                      : t('Local preview ready')}
                </span>
              </div>
              {!preview.open && (
                <span className="truncate text-xs text-text-muted">
                  {updatingItem
                    ? t('Your existing share link now serves the latest version.')
                    : t('Copy your link below and send it to friends — it works right away!')}
                </span>
              )}
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="plain"
            className="om-html-warm-soft-btn shrink-0"
            onClick={() => onFireConfetti('celebrate')}
          >
            <RemixIcon name="sparkling-fill" size={13} />
            <span>{t('Pop confetti')}</span>
          </Button>
        </div>

        <div className="om-html-celebrate-grid">
          <CoverPreviewShowcase
            coverTab={coverTab}
            onSelectTab={onSelectCoverTab}
            src={resultPreview.src}
            srcDoc={resultPreview.srcDoc}
            title={item.title}
            description={item.description}
            category={item.category}
            displayUrl={preview.open ? '' : fullShareUrl}
            showSheen
            revealIndex={2}
          />

          <div className="om-html-share-panel" data-reveal="3">
            <div className="om-html-link-box" data-just-copied={copied || undefined}>
              <strong className="truncate text-xs font-semibold text-text-0">{item.title}</strong>
              {preview.open ? (
                <Button type="button" variant="plain" className="om-html-warm-cta" onClick={preview.open}>
                  <RemixIcon name="external-link-line" size={14} />
                  <span>{t('Open')}</span>
                </Button>
              ) : <>
              <div className="om-html-link-url-row">
                <RemixIcon name="link" size={14} />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-text-0" title={fullShareUrl}>
                  {fullShareUrl}
                </span>
              </div>
              <div className="om-html-link-actions">
                <Button
                  type="button"
                  variant="plain"
                  className="om-html-warm-cta om-html-warm-cta-shimmer"
                  onClick={() => void copyShareUrl()}
                >
                  <RemixIcon name={copied ? 'check-line' : 'file-copy-line'} size={14} />
                  <span>{t(copied ? 'Copied' : 'Copy link')}</span>
                </Button>
                <a href={fullShareUrl} target="_blank" rel="noopener noreferrer" className="om-html-warm-soft-btn om-html-link-anchor">
                  <RemixIcon name="external-link-line" size={14} />
                  <span>{t('Open')}</span>
                </a>
              </div>
              <div className="om-html-share-actions">
                {shareOnXHref && (
                  <a
                    href={shareOnXHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="om-html-warm-soft-btn om-html-link-anchor"
                    onClick={() => markShared(t('Share composer opened — your creation is ready for the spotlight!'))}
                  >
                    <RemixIcon name="share-forward-line" size={14} />
                    <span>{t('Share on X')}</span>
                  </a>
                )}
              </div>
              </>}
            </div>
            <StudioToastViewport {...preview.feedback} />

            {!preview.open && (
              <div className="om-html-share-momentum" data-shared={justShared || undefined} role="status" aria-live="polite">
                <RemixIcon name={justShared ? 'checkbox-circle-fill' : 'fire-line'} size={15} />
                <span>{shareFeedback || t('Your page is live — share it with friends to collect likes & feedback!')}</span>
              </div>
            )}

            {qrUrl && (
              <div className="om-html-qr-card">
                <img src={qrUrl} alt={t('Share QR code')} width={76} height={76} className="rounded-lg" />
                <div className="om-html-qr-copy">
                  <div className="grid gap-0.5">
                    <strong className="text-xs text-text-0">{t('Scan on your phone')}</strong>
                    <span className="text-xs text-text-muted">{t('Open right away on mobile or share in chat')}</span>
                  </div>
                  <Button type="button" size="sm" variant="plain" className="om-html-warm-soft-btn" onClick={saveQrImage}>
                    <RemixIcon name="download-2-line" size={13} />
                    <span>{t('Save QR')}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div key="step-3" className="om-html-celebrate om-html-stage-enter">
      <div className="om-html-celebrate-hero" data-reveal="1">
        <div className="om-html-celebrate-hero-main">
          <div className="grid min-w-0 justify-items-center gap-2 text-center">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <h3 className="om-html-celebrate-title m-0 font-bold text-text-0">
                {updatingItem
                  ? t('Updated to v{version}!', { version: item.webPublish?.version ?? nextVersionNum ?? 2 })
                  : t('Woohoo! Your page is live')}
              </h3>
              {item.webPublish?.version && (
                <span className="om-html-status-pill" data-tone="neutral">v{item.webPublish.version}</span>
              )}
              <span
                className="om-html-status-pill shrink-0"
                data-tone={item.moderationStatus === 'pending' ? 'warning' : 'success'}
              >
                {item.deploymentMode === 'cloud' && <span className="om-html-live-beacon" aria-hidden="true" />}
                {item.moderationStatus === 'pending'
                  ? t('Pending community review')
                  : item.deploymentMode === 'cloud'
                    ? t('Live on Cloud')
                    : t('Local preview ready')}
              </span>
            </div>
            {!preview.open && <span className="max-w-full truncate text-xs text-text-muted">
              {updatingItem
                ? t('Your existing share link now serves the latest version.')
                : t('Copy your link below and send it to friends — it works right away!')}
            </span>}
          </div>
        </div>
      </div>

      <div className="om-html-celebrate-grid">
        <CoverPreviewShowcase
          coverTab={coverTab}
          onSelectTab={onSelectCoverTab}
          src={resultPreview.src}
          srcDoc={resultPreview.srcDoc}
          title={item.title}
          description={item.description}
          category={item.category}
          displayUrl={preview.open ? '' : fullShareUrl}
          showSheen
          revealIndex={2}
        />

        <div className="om-html-share-panel" data-reveal="3">
          <HtmlHoloCard className="om-html-link-box" justCopied={copied}>
            <strong className="truncate text-xs font-semibold text-text-0">{item.title}</strong>
            {preview.open ? (
              <Button type="button" variant="plain" className="om-html-warm-cta" onClick={preview.open}>
                <RemixIcon name="external-link-line" size={14} />
                <span>{t('Open')}</span>
              </Button>
            ) : <>
            <div className="om-html-link-url-row">
              <RemixIcon name="link" size={14} />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-text-0" title={fullShareUrl}>
                {fullShareUrl}
              </span>
              <IconButton
                type="button"
                size="sm"
                variant="plain"
                className="om-html-link-copy-btn"
                data-copied={copied || undefined}
                aria-label={t(copied ? 'Copied' : 'Copy link')}
                title={t(copied ? 'Copied' : 'Copy link')}
                onClick={() => void copyShareUrl()}
                icon={<RemixIcon name={copied ? 'check-line' : 'file-copy-line'} size={16} />}
              />
            </div>
            <div className="om-html-share-actions">
              <a href={fullShareUrl} target="_blank" rel="noopener noreferrer" className="om-html-warm-soft-btn om-html-link-anchor">
                <RemixIcon name="external-link-line" size={14} />
                <span>{t('Open')}</span>
              </a>

              {shareOnXHref && (
                <a
                  href={shareOnXHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="om-html-warm-soft-btn om-html-link-anchor"
                  onClick={() => onFireConfetti('share')}
                >
                  <RemixIcon name="share-forward-line" size={14} />
                  <span>{t('Share on X')}</span>
                </a>
              )}
            </div>
            </>}
          </HtmlHoloCard>
          <StudioToastViewport {...preview.feedback} />

          <Button type="button" size="sm" variant="plain" className="om-html-warm-soft-btn w-full" onClick={onViewProfile}>
            <RemixIcon name="user-3-line" size={14} />
            <span>{t('View in My Profile')}</span>
          </Button>

          {qrUrl && (
            <div className="om-html-qr-card">
              <img src={qrUrl} alt={t('Share QR code')} width={76} height={76} className="rounded-lg" />
              <div className="om-html-qr-copy">
                <div className="grid gap-0.5">
                  <strong className="text-xs text-text-0">{t('Scan on your phone')}</strong>
                  <span className="text-xs text-text-muted">{t('Open right away on mobile or share in chat')}</span>
                </div>
                <Button type="button" size="sm" variant="plain" className="om-html-warm-soft-btn" onClick={saveQrImage}>
                  <RemixIcon name="download-2-line" size={13} />
                  <span>{t('Save QR')}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
