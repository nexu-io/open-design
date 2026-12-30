import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { RiGamepadLine } from 'open-design-ui/icons';
import { useI18n } from '../../i18n/I18n';
import { coverUrl } from './gameCardMeta';
import type { GameCard } from '../../../../shared/game-contract';
import { CoverPlaceholder } from '../../components/ui/CoverPlaceholder';
import { AssetHoverVideo } from '../AssetHoverVideo';
import { TemplateUsageBadge } from '../TemplateUsageBadge';
import { recordTemplateUsage } from '../templateUsageCount';
import { gamePreviewUrl } from './gamePreviewUrl';
import { localizedGameTitle } from './gameSuperAgent';
import '../homeLanding.css';

export function hasGamePreview(id: string) {
  return Boolean(gamePreviewUrl(id));
}

const HOVER_VIDEO_DELAY_MS = 150;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function markPortraitCover(img: HTMLImageElement | null) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  if (img.naturalHeight > img.naturalWidth) img.setAttribute('data-portrait', 'true');
  else img.removeAttribute('data-portrait');
}

export function HomeGameCard({
  game,
  locale,
  onOpen,
}: {
  game: Pick<GameCard, 'id' | 'source' | 'cover' | 'title' | 'i18n'>;
  locale: string;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const cardRef = useRef<HTMLElement>(null);
  const playCue = useRef<HTMLSpanElement>(null);
  const cueTilt = useRef<Animation | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const [hoverPreviewActive, setHoverPreviewActive] = useState(false);
  const previewSrc = game.source !== 'mine' ? gamePreviewUrl(game.id) : undefined;

  useEffect(() => () => window.clearTimeout(previewTimer.current), []);

  function startHoverPreview(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse' || !previewSrc || prefersReducedMotion()) return;
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => setHoverPreviewActive(true), HOVER_VIDEO_DELAY_MS);
  }

  function stopHoverPreview() {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = undefined;
    setHoverPreviewActive(false);
  }

  function followPointer(event: PointerEvent<HTMLButtonElement>) {
    const cue = playCue.current;
    const card = cardRef.current;
    if (event.pointerType !== 'mouse' || !cue || !card) return;
    const bounds = card.getBoundingClientRect();
    const offset = 12;
    const isMoving = event.type === 'pointermove';
    cue.toggleAttribute('data-following', isMoving);
    cue.style.translate = `${event.clientX - bounds.left + offset}px ${event.clientY - bounds.top + offset}px`;
    if (!isMoving) {
      cueTilt.current?.cancel();
      return;
    }
    const angle = Math.max(-5, Math.min(5, event.movementX * 0.14 + event.movementY * 0.18));
    if (
      Math.abs(angle) >= 1
      && cueTilt.current?.playState !== 'running'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    ) {
      cueTilt.current = cue.animate(
        [{ rotate: '0deg' }, { rotate: `${angle}deg`, offset: 0.22 }, { rotate: '0deg' }],
        { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' },
      );
    }
  }

  return (
    <article ref={cardRef} className="om-gallery-card om-home-game-card">
      <div className="om-gallery-card-media">
        <Button
          variant="plain"
          className="motion-gallery-card-cover om-gallery-cover"
          style={{ aspectRatio: '4 / 3' }}
          aria-label={localizedGameTitle(game, locale)}
          onPointerEnter={event => {
            followPointer(event);
            startHoverPreview(event);
          }}
          onPointerMove={followPointer}
          onPointerLeave={stopHoverPreview}
          onPointerCancel={stopHoverPreview}
          onClick={() => {
            stopHoverPreview();
            recordTemplateUsage(game.id);
            onOpen();
          }}
        >
          {coverUrl(game) ? <img
            src={coverUrl(game)!}
            alt=""
            loading="lazy"
            decoding="async"
            className="om-home-game-cover"
            ref={markPortraitCover}
            onLoad={event => markPortraitCover(event.currentTarget)}
          /> : <CoverPlaceholder fill />}
          {hoverPreviewActive && previewSrc && (
            <AssetHoverVideo src={previewSrc} className="om-home-game-preview-video" />
          )}
          <span className="om-gallery-card-shade" />
          <span className="om-gallery-card-bottom">
            <span className="om-gallery-card-caption"><strong>{localizedGameTitle(game, locale)}</strong></span>
          </span>
        </Button>
      </div>
      <div className="om-template-card-meta">
        <span className="om-template-card-meta-title" title={localizedGameTitle(game, locale)}>{localizedGameTitle(game, locale)}</span>
        <TemplateUsageBadge templateId={game.id} />
      </div>
      <span className="om-home-game-play-cue" ref={playCue} aria-hidden="true">
        <RiGamepadLine size={15} />
        {t('Play now', undefined, 'Explore game')}
      </span>
    </article>
  );
}
