import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import {
  findOptionalNoteField,
  type SocialTemplateCard,
} from '../../../shared/social-templates';
import { useDialogBehavior } from '../components/ui/useDialogBehavior';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';

function cssAspectRatio(raw: string): string {
  const parts = raw.split(':').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return `${parts[0]} / ${parts[1]}`;
  }
  return '9 / 16';
}

function isPortraitAspect(raw: string): boolean {
  const parts = raw.split(':').map(Number);
  return parts.length === 2 && parts[0] > 0 && parts[1] > parts[0];
}

export function HomeSocialDialog({
  card,
  onClose,
  onRemix,
}: {
  card: SocialTemplateCard;
  onClose: () => void;
  onRemix: (idea: string) => void;
}) {
  const { t } = useI18n();
  const [idea, setIdea] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const hintId = useId();
  const noteField = findOptionalNoteField(card.inputForm);
  const portrait = isPortraitAspect(card.aspectRatio);
  const hintText = card.inputForm.submitHint || card.summary;
  const ctaLabel = card.inputForm.ctaLabel || t('Remix this look');

  useDialogBehavior({ open: true, containerRef, onClose });

  return createPortal(
    <div
      className="om-hub-lightbox-backdrop"
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="om-hub-lightbox-shell">
        <div className="om-hub-lightbox">
          <img className="om-hub-lightbox-aura" src={card.coverUrl} alt="" aria-hidden="true" />
          <div className="om-hub-lightbox-stage">
            <div
              className="om-hub-lightbox-media"
              data-portrait={portrait ? 'true' : undefined}
              style={{ aspectRatio: cssAspectRatio(card.aspectRatio) }}
            >
              {card.previewVideoUrl ? (
                <video
                  className="om-hub-lightbox-video"
                  src={card.previewVideoUrl}
                  poster={card.coverUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                  aria-label={card.title}
                />
              ) : (
                <img src={card.coverUrl} alt={card.coverAlt || card.title} />
              )}
            </div>
          </div>
          <aside className="om-hub-lightbox-panel">
            <div className="om-hub-lightbox-top">
              <span className="om-hub-lightbox-index">{t('Viral on Social')}</span>
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-close"
                aria-label={t('Close')}
                onClick={onClose}
              >
                <RemixIcon name="close-line" size={18} />
              </Button>
            </div>
            <div className="om-hub-lightbox-heading">
              <h2 className="om-hub-lightbox-title" id={titleId}>{card.title}</h2>
              <div className="om-hub-lightbox-chips">
                {card.badge && <span>{card.badge}</span>}
                <span>{card.aspectRatio}</span>
                {card.estimatedDurationLabel && <span>{card.estimatedDurationLabel}</span>}
              </div>
              {hintText && (
                <span className="om-hub-lightbox-prompt-head" id={hintId}>
                  {hintText}
                </span>
              )}
            </div>
            <label className="om-hub-lightbox-prompt-box">
              <span className="om-hub-lightbox-prompt-head">
                {noteField?.label || t('Creative notes (optional)')}
              </span>
              <span className="om-hub-lightbox-prompt-field">
                <textarea
                  className="om-hub-lightbox-prompt"
                  value={idea}
                  onChange={event => setIdea(event.target.value)}
                  placeholder={noteField?.placeholder || t('Leave blank to follow the template, or describe your twist')}
                  rows={5}
                  aria-describedby={hintText ? hintId : undefined}
                />
              </span>
            </label>
            <div className="om-hub-lightbox-actions">
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-cta"
                onClick={() => onRemix(idea.trim())}
              >
                {ctaLabel}
              </Button>
            </div>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}
