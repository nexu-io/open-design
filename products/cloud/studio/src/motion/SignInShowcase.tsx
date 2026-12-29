import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { showcaseImages, showcaseVideos, type ShowcaseImage } from './signInShowcaseImages';
import { canLoadShowcase, decodeSlide, showcaseTimeout } from './signInShowcaseLoader';

const columns = [
  ['card-media', 'game-style-voxel', 'strip-image-thumb'],
  ['hadal-play-poster', 'game-setting-cyberpunk', 'game-lanternfall-thumb'],
  ['graphic-1-thumb', 'graphic-2', 'motion-hero-poster'],
];

const slides = [
  { id: 'models', action: 'access top AI models', duration: 3200 },
  { id: 'games', action: 'build games', duration: 3200 },
  { id: 'creative', action: 'create it all', duration: 5600 },
] as const;
const initial = 1;
const next = (index: number) => (index + 1) % slides.length;

function Poster({ image }: { image: ShowcaseImage }) {
  return <img data-src={image.url} width={image.width} height={image.height} alt={image.alt} decoding="async" />;
}

function Clip({ video, active }: { video: ShowcaseImage; active: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    // Preserve the outgoing frame during the fade and reuse the clip on later rotations.
    if (!node.src) node.src = video.url;
    void node.play().catch(() => { /* Autoplay may be disabled. Keep the decoded poster. */ });
    return () => node.pause();
  }, [active, video]);
  return <video ref={ref} width={video.width} height={video.height} muted playsInline loop
    onPlaying={event => { event.currentTarget.dataset.playing = 'true'; }}
    onError={event => { delete event.currentTarget.dataset.playing; }} />;
}

function GameWall() {
  return <div className="om-auth-board"><div className="om-auth-wall">
    {[0, 1, 2, 3].map(column => {
      const strip = showcaseImages.games.slice(4 * column, 4 * column + 4);
      return <div key={column}>
        {[...strip, ...strip, ...strip].map((image, index) => <Poster key={index} image={image} />)}
      </div>;
    })}
  </div></div>;
}

const clips = [showcaseVideos['viral-video'], showcaseVideos['brand-ad'], null, null, showcaseVideos.prototype];
function CreativeWall({ motion, active }: { motion: boolean; active: boolean }) {
  const { t } = useI18n();
  const labels = [t('Remix Viral Videos'), t('Brand Ads'), t('Promo Visuals'), t('Social Clips'), t('Prototypes')];
  return <>
    {showcaseImages.creative.map((image, index) => <div key={image.sha256} className="om-auth-tile">
      <Poster image={image} />
      {motion && clips[index] && <Clip video={clips[index]} active={active} />}
      {labels[index] && <span>{labels[index]}</span>}
    </div>)}
    <div className="om-auth-wordmark" />
  </>;
}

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

export function SignInShowcase() {
  const { t, locale } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [target, select] = useState<number>(initial);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const loads = useRef(new Map<number, Promise<void>>());
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const session = new AbortController();
    controller.current = session;
    const cache = loads.current;
    return () => {
      session.abort();
      cache.clear();
    };
  }, []);

  useEffect(() => {
    if (failed || !canLoadShowcase()) return;
    const session = controller.current!;
    const prepare = (index: number, urgent: boolean) => {
      const cached = loads.current.get(index);
      if (cached) return cached;
      const element = stage.current!.children[index] as HTMLElement;
      const timeout = window.setTimeout(fallback, showcaseTimeout);
      const loading = decodeSlide(element, session.signal, urgent).finally(() => {
        clearTimeout(timeout);
        if (!session.signal.aborted) loads.current.delete(index);
      });
      loads.current.set(index, loading);
      return loading;
    };
    function fallback() {
      if (session.signal.aborted) return;
      session.abort();
      setFailed(true);
      setActive(null);
    }
    let current = true;
    prepare(target, true).then(() => {
      if (current && !session.signal.aborted) setActive(target);
    }).catch(fallback);
    void prepare(next(target), false).catch(fallback);
    return () => { current = false; };
  }, [target, failed]);

  const motion = useMotionAllowed();
  useEffect(() => {
    if (!motion || active === null || paused) return;
    const id = window.setTimeout(() => select(next(active)), slides[active].duration);
    return () => clearTimeout(id);
  }, [active, motion, paused]);
  const index = active ?? initial;
  const slide = slides[index];
  const titles = [t('Sign in to access top AI models'), t('Sign in to build games'), t('Sign in to create it all')];

  return <>
    <div className="om-auth-art" aria-hidden="true">
      {columns.map(column => <div key={column[0]}>
        {column.map(file => <img key={file} src={`/editor-assets/epm-${file}.webp`} alt="" />)}
      </div>)}
    </div>
    {!failed && <div ref={stage} aria-hidden="true" className="om-auth-stage">
      {slides.map(({ id }, i) => <div key={id} className={`om-auth-slide om-auth-${id}`} data-active={i === active}>
        {id === 'games' ? <GameWall /> : id === 'creative' ? <CreativeWall motion={motion} active={active === i} /> : <>
          <Poster image={showcaseImages.models[0]} />
          {motion && <Clip video={showcaseVideos.models} active={active === i} />}
        </>}
      </div>)}
    </div>}
    <div className="om-auth-caption" data-slide={active === null ? 'fallback' : slide.id}>
      <h2>{locale === 'en' ? <>Sign in to <strong>{slide.action}</strong></> : titles[index]}</h2>
      <p>{t('Free starter credits for new accounts')}</p>
      {active !== null && <div className="om-auth-pages" onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
        {slides.map(({ id, action, duration }, i) => <Button key={id} variant="plain" type="button"
          aria-label={locale === 'en' ? action : titles[i]} aria-pressed={active === i} onClick={() => select(i)}>
          <span>{active === i && <i style={{ '--slide-duration': `${duration}ms` } as CSSProperties} />}</span>
        </Button>)}
      </div>}
    </div>
  </>;
}
