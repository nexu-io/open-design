import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { cards, modelIcons, type ShowcaseCard } from './signInShowcaseImages';
import { canLoadShowcase, showcaseTimeout } from './signInShowcaseLoader';

function useMotionAllowed() {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!motion) return;
    const update = () => setAllowed(!motion.matches && !document.hidden && Boolean(canLoadShowcase()));
    update();
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return allowed;
}

function Artwork({ card, motion }: { card: ShowcaseCard; motion: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState(() => card.poster && canLoadShowcase() ? 'loading' : 'fallback');
  const ready = status === 'ready';
  const poster = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (status !== 'loading' || !poster.current) return;
    const finish = (next: 'ready' | 'fallback') => setStatus(current => current === 'loading' ? next : current);
    const timer = window.setTimeout(() => finish('fallback'), showcaseTimeout);
    void poster.current.decode().then(() => finish('ready'), () => finish('fallback'));
    return () => clearTimeout(timer);
  }, [status]);

  return <div className="om-auth-tile" data-art={card.slot}>
    {!ready && <img src={card.fallback} alt="" />}
    {status !== 'fallback' && <img ref={poster} src={card.poster?.url} alt="" hidden={!ready} decoding="async" />}
    {motion && ready && card.clip && <video src={card.clip.url} autoPlay muted playsInline loop
      onPlaying={event => { event.currentTarget.dataset.playing = 'true'; }}
      onError={event => { delete event.currentTarget.dataset.playing; }} />}
    {card.label && <span>{t(card.label)}</span>}
  </div>;
}

export function SignInShowcase() {
  const motion = useMotionAllowed();
  const loadRemote = canLoadShowcase();
  return <>
    <div aria-hidden="true">
      {cards.map(card => <Artwork key={card.slot} card={card} motion={motion} />)}
    </div>
    <div className="om-auth-lockup">
      <h2><span className="sr-only">OpenDesign</span></h2>
      <div className="om-auth-models" aria-hidden="true">
        <div>{[0, 1].map(copy => modelIcons.map(({ src, fallback, tile }) =>
          <img key={copy + src} src={loadRemote ? src : fallback} data-tile-icon={(!loadRemote && tile) || undefined} alt=""
            onError={({ currentTarget }) => {
              if (currentTarget.getAttribute('src') === fallback) currentTarget.hidden = true;
              else {
                currentTarget.src = fallback;
                // The local artwork has its own background; the remote one is a plain glyph.
                if (tile) currentTarget.dataset.tileIcon = 'true';
              }
            }} />))}</div>
      </div>
    </div>
  </>;
}
