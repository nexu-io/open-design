import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiArrowLeftSLine, RiArrowRightSLine } from 'open-design-ui/icons';
import { ensureLocaleNamespaces, useI18n } from '../i18n/I18n';
import { useNearViewport } from '../hooks/useNearViewport';
import { usePreviewMotion } from '../hooks/usePreviewMotion';
import { AssetHoverVideo } from '../motion/AssetHoverVideo';
import { communityGames, coverUrl } from '../motion/game/gameCatalogRuntime';
import { localizedGameTitle } from '../motion/game/gameSuperAgent';
import { gamePreviewUrl } from '../motion/game/gamePreviewUrl';
import { reportCreativeClick, reportExploreCollectionBannerView } from '../motion/exploreTracking';
import { useCardImpressions } from '../motion/useTemplateImpressions';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract';
import './gameShowcase.css';

const games = ['omw-castle-valley', 'mist-locked-mountain-gate', 'rug-racers', 'turbo-tails', 'lanternfall']
  .flatMap(slug => communityGames.filter(game => game.id === 'community-' + slug));

export default function GameShowcase({ active, onOpenGame }: {
  active: boolean;
  onOpenGame: (id?: string) => void;
}) {
  const { t, locale } = useI18n();
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const visible = useNearViewport(stage, active, { rootMargin: '0px' });
  const motion = usePreviewMotion(visible);
  const [current, setCurrent] = useState(2);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const autoAdvance = motion && !hovered && !focused && games.length > 1;
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const banner = useRef<HTMLElement | null>(null);
  useCardImpressions(banner, 'game', true, 'game', id => {
    reportExploreCollectionBannerView(id);
    return true;
  }, 'data-collection-banner');
  useEffect(() => {
    if (visible) void ensureLocaleNamespaces(locale, ['game', 'model-hub']);
  }, [locale, visible]);
  useEffect(() => {
    if (!autoAdvance) return;
    // Normally the clip advances the deck. Keep moving if playback fails or stalls.
    const timer = window.setTimeout(() => setCurrent(i => (i + 1) % games.length), 12000);
    return () => clearTimeout(timer);
  }, [autoAdvance, current]);

  const go = (index: number) => {
    const slideFocused = stage?.querySelector('.game-slide:focus');
    if (slideFocused) {
      requestAnimationFrame(() => stage?.querySelector<HTMLButtonElement>('.game-slide[data-offset="0"]')?.focus({ preventScroll: true }));
    }
    setCurrent((index + games.length) % games.length);
  };
  return (
    <section className="showcase-row game-showcase" aria-labelledby="home-game-heading">
      <header ref={banner} data-collection-banner="game" className="showcase-copy">
        <h2 id="home-game-heading">{t('Remix a hit game in one click')}</h2>
        <span>{t('Try a game, swap characters and change the rules to make it yours.')}</span>
        <Button variant="plain" type="button" className="showcase-upload" onClick={() => {
          reportCreativeClick('explore', 'explore_collection', 'open_studio', { studio: 'game' });
          onOpenGame();
        }}>{t('Pick a game')}</Button>
      </header>
      <div className="game-stage" ref={setStage}
        onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
        onKeyDown={e => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          go(current + (e.key === 'ArrowLeft' ? -1 : 1));
        }}>
        <div className="game-deck"
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            start.current = e.clientX;
            dragged.current = false;
            (e.target as Element).closest('button')?.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => { start.current = null; }}
          onPointerUp={e => {
            if (start.current === null || !e.isPrimary) return;
            const dx = start.current - e.clientX;
            start.current = null;
            if (Math.abs(dx) > 32) {
              dragged.current = true;
              go(current + Math.sign(dx));
            }
          }}>
          {games.map((game, i) => {
            const half = Math.floor(games.length / 2);
            const offset = (i - current + games.length + half) % games.length - half;
            const title = localizedGameTitle(game, locale);
            const video = motion && !offset ? gamePreviewUrl(game.id) : undefined;
            return (
              <Button type="button" variant="plain" key={game.id} className="game-slide"
                data-offset={offset} tabIndex={offset ? -1 : 0} aria-hidden={Math.abs(offset) > 1 || undefined}
                aria-label={offset ? t('Show game {title}', { title }) : t('Try game {title}', { title })}
                onClick={e => {
                  if (dragged.current && e.detail) return;
                  if (offset) return go(i);
                  trackV2ElementClicked({
                    page: 'explore', area: 'explore_fable', element: 'open',
                    work_id: sanitizeV2EntityId(game.id), position: i + 1,
                  }, { studio: 'game', workType: 'game' });
                  onOpenGame(game.id);
                }}>
                <img src={coverUrl(game) ?? undefined} alt="" loading="lazy" draggable={false} />
                {video && <AssetHoverVideo src={video} onEnded={autoAdvance ? () => go(i + 1) : undefined} />}
                {!offset && <span className="game-try">{t('Play', undefined, 'game')}</span>}
              </Button>
            );
          })}
        </div>
        {[-1, 1].map(dir => (
          <Button key={dir} type="button" variant="plain" className="game-step" data-dir={dir}
            aria-label={t(dir < 0 ? 'Previous' : 'Next')} onClick={() => go(current + dir)}>
            {dir < 0 ? <RiArrowLeftSLine size={20} /> : <RiArrowRightSLine size={20} />}
          </Button>
        ))}
        <div className="game-dots">
          {games.map((game, i) => (
            <Button key={game.id} type="button" variant="plain" aria-label={localizedGameTitle(game, locale)}
              aria-pressed={i === current} onClick={() => go(i)} />
          ))}
        </div>
      </div>
    </section>
  );
}
