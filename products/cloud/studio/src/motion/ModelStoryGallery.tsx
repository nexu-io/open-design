import { useEffect, useId, useRef, type MouseEventHandler, type PointerEvent } from 'react';
import { Button } from 'open-design-ui/button';
import type { Model } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import { TemplatePoster } from './TemplateGalleryCard';
import type { ModelStory } from './exploreModelStories';
import { supportsScene, type StudioDestination } from './creativeStudios';
import { RiArrowRightLine, RiArrowRightUpLine, RiGamepadLine, RiSparklingLine } from 'open-design-ui/icons';

export function StoryCard({ title, labels, featureLabel, description, poster, position, credit, creditUrl, rank, coverCaption = false, coverAction, tryGame = false, onClick, disabled, brandedFallback = true }: {
  title: string; labels?: readonly string[]; description?: string; poster: string; position?: string; credit?: string; creditUrl?: string;
  rank?: number; coverCaption?: boolean; coverAction?: string; featureLabel?: string; tryGame?: boolean; onClick: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; brandedFallback?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const playCue = useRef<HTMLSpanElement>(null);
  const cueTilt = useRef<Animation>(null);
  const rankCover = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const cover = rankCover.current;
    if (rank !== 1 || !cover || typeof IntersectionObserver === 'undefined') return;
    let revealTimer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(revealTimer);
      if (!entry.isIntersecting) cover.removeAttribute('data-shine');
      if (entry.intersectionRatio >= 0.6 && !cover.hasAttribute('data-shine')) {
        revealTimer = window.setTimeout(() => cover.setAttribute('data-shine', ''), 220);
      }
    }, { threshold: [0, 0.6] });
    observer.observe(cover);
    return () => {
      observer.disconnect();
      window.clearTimeout(revealTimer);
      cover.removeAttribute('data-shine');
    };
  }, [rank]);

  const showCoverCredit = coverCaption && Boolean(credit);
  const heading = <strong id={showCoverCredit ? titleId : undefined}>{t(title)}{!coverCaption && <RiArrowRightUpLine size={16} />}</strong>;
  const tags = labels?.map(label => <span key={label} className="om-feed-card-label">{label}</span>);
  const attribution = creditUrl ? <a className="om-text-link" data-quiet href={creditUrl} target="_blank" rel="noreferrer">{credit}</a> : credit;
  const caption = coverCaption && <span className="om-story-cover-caption">
    {showCoverCredit && <small className="om-explore-credit">{attribution}</small>}
    {heading}
    {(Boolean(tags?.length) || featureLabel) && <span className="om-story-cover-labels">{tags}
      {featureLabel && <span className="om-feed-card-label"><RiSparklingLine size={13} />{t(featureLabel)}</span>}
    </span>}
  </span>;
  function followPointer(event: PointerEvent<HTMLButtonElement>) {
    const cue = playCue.current;
    if (event.pointerType !== 'mouse' || !cue) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const offset = 12;
    const isMoving = event.type === 'pointermove';
    cue.toggleAttribute('data-following', isMoving);
    cue.style.translate = `${event.clientX - bounds.left + offset}px ${event.clientY - bounds.top + offset}px`;
    if (!isMoving) {
      cueTilt.current?.cancel();
      return;
    }
    const angle = Math.max(-5, Math.min(5, event.movementX * .14 + event.movementY * .18));
    if (Math.abs(angle) >= 1 && cueTilt.current?.playState !== 'running' && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      cueTilt.current = cue.animate([{ rotate: '0deg' }, { rotate: `${angle}deg`, offset: .22 }, { rotate: '0deg' }],
        { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
  }
  return <article className="om-story-item"><Button size="sm" type="button" variant="ghost" className="om-scene-tile om-story-card h-auto whitespace-normal font-normal items-stretch justify-normal enabled:hover:bg-transparent enabled:active:scale-100" onClick={onClick} disabled={disabled}
    aria-labelledby={showCoverCredit ? titleId : undefined}
    onPointerEnter={tryGame ? followPointer : undefined} onPointerMove={tryGame ? followPointer : undefined}>
    <span ref={rank === 1 ? rankCover : undefined} className="om-scene-tile-art" style={{ objectPosition: position }}>
      <TemplatePoster key={poster} template={{ title: t(title), posterUrl: poster }} brandedFallback={brandedFallback} />
      {coverCaption && poster && <span className="om-story-cover-blur" aria-hidden="true" />}
      {rank === 1 && <span className="om-story-cover-shine" aria-hidden="true" />}
      {rank !== undefined && <span className="om-story-rank" data-rank={rank}>
        <span className="om-story-rank-label" aria-hidden="true">{'TOP '}<span>{rank}</span></span>
        <span className="sr-only">{t('Rank {rank}', { rank })}</span>
      </span>}
      {!showCoverCredit && caption}
      {coverAction && !disabled && <span className="om-cover-action om-story-cover-action">
        {coverAction}<RiArrowRightLine size={14} aria-hidden="true" />
      </span>}
    </span>
    {!coverCaption && <>{tags}{heading}</>}
    {description && <span className="om-feed-card-description">{t(description)}</span>}
  </Button>
    {tryGame && <span className="om-story-play-cue" ref={playCue} aria-hidden="true"><RiGamepadLine size={15} />{t('Play now', undefined, 'Explore game')}</span>}
    {showCoverCredit && <div className="om-story-cover-overlay">{caption}</div>}
    {credit && !coverCaption && <small className="om-story-credit">{attribution}</small>}
  </article>;
}

export function ModelStoryGallery({ story, models, loading, exact, onNavigate, brandedFallback = false, showLabels = true, preview = false }: {
  story: ModelStory; models: Model[]; loading?: boolean; exact?: boolean; brandedFallback?: boolean; showLabels?: boolean; preview?: boolean;
  onNavigate: (target: StudioDestination, prompt: string) => void;
}) {
  const { t } = useI18n();
  return <div className="om-story-gallery" aria-busy={Boolean(loading)}>{story.cases.map(({ destination, example }) => {
    const model = models.find(item => supportsScene(item, destination.scene));
    if (exact && !model) return null;
    const action = !loading && !model ? 'Choose a model' : destination.scene.label;
    return <StoryCard key={example.title} {...example} labels={showLabels ? [t(destination.studio.title) + ' · ' + t(action)] : undefined}
      position={example.posterPosition} description={preview ? undefined : example.prompt} disabled={loading}
      brandedFallback={brandedFallback} coverCaption={preview} coverAction={preview ? t('Use prompt') : undefined}
      onClick={() => onNavigate({ ...destination, model: model?.id ?? null }, t(example.prompt))} />;
  })}</div>;
}
