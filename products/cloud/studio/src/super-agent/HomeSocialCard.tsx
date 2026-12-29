import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { findPrimaryImageField, type SocialTemplateCard } from '../../../shared/social-templates';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { useI18n } from '../i18n/I18n';
import { AssetHoverVideo } from '../motion/AssetHoverVideo';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { TemplateUsageBadge } from '../motion/TemplateUsageBadge';
import { recordTemplateUsage } from '../motion/templateUsageCount';
import { HomeSocialDialog } from './HomeSocialDialog';
import { useCardHoverVideo } from './useCardHoverVideo';

function SocialCard({
  active,
  item,
  position,
  onTrackClick,
  onSelect,
}: {
  active: boolean;
  item: SocialTemplateCard;
  position: number;
  onTrackClick: (id: string, position: number) => void;
  onSelect: (card: SocialTemplateCard) => void;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [card, setCard] = useState<HTMLButtonElement | null>(null);
  const video = item.previewVideoUrl;
  const { showVideo, stopPlayback, interactionProps } = useCardHoverVideo(active, video, card);
  const ctaLabel = item.inputForm.ctaLabel || t('Remix');

  return (
    <Button
      ref={setCard}
      variant="plain"
      type="button"
      className="om-home-template-card om-hub-showcase-card"
      data-social-template-id={item.id}
      data-template-id={item.id}
      aria-label={`${ctaLabel} · ${item.title}`}
      {...interactionProps}
      onClick={() => {
        stopPlayback();
        recordTemplateUsage(item.id);
        onTrackClick(item.id, position);
        onSelect(item);
      }}
    >
      <span className="om-hub-showcase-media" aria-hidden="true">
        {item.coverUrl && !failed ? (
          <img src={item.coverUrl} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
        ) : <CoverPlaceholder fill />}
        {showVideo && video && (
          <AssetHoverVideo className="om-hub-showcase-video" src={video} />
        )}
        {item.badge && <span className="om-hub-showcase-model-tag">{item.badge}</span>}
        <span className="om-hub-showcase-overlay">
          <strong className="om-hub-showcase-title" title={item.title}>{item.title}</strong>
          <span className="om-hub-showcase-cta">{ctaLabel}</span>
        </span>
      </span>
      <span className="om-template-card-meta">
        <span className="om-template-card-meta-title" title={item.title}>{item.title}</span>
        <TemplateUsageBadge templateId={item.id} />
      </span>
    </Button>
  );
}

export function HomeSocialGrid({
  active,
  items,
  locale,
  onTrackClick,
}: {
  active: boolean;
  items: readonly SocialTemplateCard[];
  locale: string;
  onTrackClick: (id: string, position: number) => void;
}) {
  const [selectedSocialId, setSelectedSocialId] = useState<string | null>(null);
  const selectedCard = selectedSocialId ? items.find(item => item.id === selectedSocialId) ?? null : null;

  return (
    <div className="om-home-template-grid">
      {items.map((item, index) => (
        <SocialCard
          key={item.id}
          active={active && !selectedCard}
          item={item}
          position={index + 1}
          onTrackClick={onTrackClick}
          onSelect={card => setSelectedSocialId(card.id)}
        />
      ))}
      {selectedCard && (
        <HomeSocialDialog
          key={selectedCard.id}
          card={selectedCard}
          onClose={() => setSelectedSocialId(null)}
          onRemix={idea => {
            setSelectedSocialId(null);
            const imageField = findPrimaryImageField(selectedCard.inputForm);
            queueSuperAgentHandoff(
              buildSuperAgentHandoff(
                {
                  kind: 'social-template',
                  id: selectedCard.id,
                  title: selectedCard.title,
                  subtitle: selectedCard.badge || selectedCard.tagline,
                  previewUrl: selectedCard.coverUrl,
                  uploadLabel: imageField?.label,
                  submitHint: selectedCard.inputForm.submitHint,
                  tags: selectedCard.tags,
                },
                {
                  prompt: idea,
                  locale,
                  autoSend: false,
                  newChat: false,
                  preserveExistingText: true,
                },
              ),
            );
          }}
        />
      )}
    </div>
  );
}
