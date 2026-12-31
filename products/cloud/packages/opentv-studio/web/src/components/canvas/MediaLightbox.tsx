import { ReviewCaptions } from './ReviewCaptions';
import { useAppStore } from '@/store/useAppStore';
import React, { useEffect, useState } from 'react';
import RiAspectRatioLine from 'open-design-ui/icons/aspect-ratio-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import { mediaFilename, projectMediaFile } from '@shared/media-download';
import { getHost, mediaSave } from '@/host';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useI18n } from '@/store/useI18n';
import type { MediaPreviewPayload } from '@/utils/nodeVisuals';
import { SafeZoneOverlay } from '../common/SafeZoneOverlay';

export const MediaLightbox: React.FC = () => {
  const t = useI18n();
  const [saving, setSaving] = useState(false);
  const [payload, setPayload] = useState<MediaPreviewPayload | null>(null);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [naturalAspect, setNaturalAspect] = useState<number | null>(null);

  useEffect(() => {
    const onPreview = (ev: Event) => {
      const detail = (ev as CustomEvent<MediaPreviewPayload>).detail;
      if (detail?.url) {
        setShowSafeZone(false);
        setNaturalAspect(null);
        setPayload(detail);
      }
    };
    const { uiEvents } = useAppStore.getState();
    uiEvents.addEventListener('opentv:preview-media', onPreview);
    return () => uiEvents.removeEventListener('opentv:preview-media', onPreview);
  }, []);

  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPayload(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [payload]);

  if (!payload) return null;

  const host = getHost();
  const file = projectMediaFile(payload.url);
  const nativeSave = host.available(mediaSave) && file?.standalone;
  const extension = file?.extension ?? (payload.kind === 'video' ? 'mp4' : 'png');
  const format = extension.toUpperCase();
  const save = async () => {
    setSaving(true);
    try {
      const result = await host.invoke<string | null | false>(mediaSave, 'save', {
        source: payload.url, title: payload.title ?? '',
      });
      const { pushToast } = useAppStore.getState();
      if (result.ok && result.data === null) return;
      if (result.ok && result.data) pushToast(`${t.app.mediaPreview.saved} · ${result.data}`, 'success');
      else pushToast(t.app.mediaPreview.failed, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={payload.title ?? 'Media preview'}
      footer={null}
      className="otv-od-modal-shell"
      onOpenChange={(open) => {
        if (!open) setPayload(null);
      }}
    >
      <div
        className="otv-lightbox-shell"
        data-window-controls={(host.surface === 'desktop' && host.platform === 'win32') || undefined}
      >
        <div className="otv-lightbox-bar">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-2)', minWidth: 0 }}>
            <strong style={{ fontSize: 'var(--od-text-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {payload.title || 'Preview'}
            </strong>
            {payload.subtitle && (
              <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)' }}>
                {payload.subtitle}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', flexShrink: 0 }}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="otv-editor-toggle"
              aria-pressed={showSafeZone}
              data-active={showSafeZone}
              data-testid="lightbox-safe-zone-toggle"
              aria-label={showSafeZone ? t.editorGuardrails.safeZoneHide : t.editorGuardrails.safeZoneShow}
              title={showSafeZone ? t.editorGuardrails.safeZoneHide : t.editorGuardrails.safeZoneShow}
              onClick={() => setShowSafeZone((prev) => !prev)}
              icon={<RiAspectRatioLine size={15} aria-hidden="true" />}
            />
            {nativeSave ? (
              <Button type="button" variant="secondary" size="sm" loading={saving} disabled={saving}
                onClick={save} icon={<RiDownload2Line size={13} aria-hidden="true" />}>
                {format}
              </Button>
            ) : (
              <a
                className="otv-btn"
                href={payload.url}
                download={payload.title ? mediaFilename(payload.title, extension) : undefined}
                style={{ height: 30 }}
              >
                <RiDownload2Line size={13} />
                <span>{format}</span>
              </a>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPayload(null)}
              aria-label={t.app.close}
              icon={<RiCloseLine size={16} aria-hidden="true" />}
            />
          </div>
        </div>

        <div className="otv-lightbox-stage">
          <div className="otv-lightbox-media-frame" data-testid="lightbox-media-frame">
            {payload.kind === 'video' ? (
              <video
                key={payload.url}
                src={payload.url}
                controls
                autoPlay
                playsInline
                className="otv-lightbox-media"
                onLoadedMetadata={(e) => {
                  const el = e.currentTarget;
                  if (el.videoWidth > 0 && el.videoHeight > 0) {
                    setNaturalAspect(el.videoWidth / el.videoHeight);
                  }
                }}
              >
                {payload.reviewCaptions && <ReviewCaptions src={payload.url} />}
              </video>
            ) : (
              <img
                src={payload.url}
                alt={payload.title ?? 'Preview'}
                className="otv-lightbox-media"
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setNaturalAspect(el.naturalWidth / el.naturalHeight);
                  }
                }}
              />
            )}
            {showSafeZone && naturalAspect !== null && (
              <SafeZoneOverlay aspectNumeric={naturalAspect} />
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
