import { useI18n } from '../i18n/I18n';
import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import { useNearViewport } from '../hooks/useNearViewport';
import { usePreviewMotion } from '../hooks/usePreviewMotion';
import { Slider } from 'open-design-ui/slider';
import { RemixIcon } from '../icons/RemixIcons';
import orbit from '../motion/game/art/setting-space.webp';
import sunset from '../motion/scene-art/komona-sunset.webp';
import monolith from '../motion/scene-art/image-curated-monolith.webp';
import piano from '../motion/scene-art/ambient-piano.webp';
import forest from '../motion/game/art/setting-fantasy.webp';
import './prototypeShowcase.css';

const albums = [
  { name: 'Night Orbit', cover: orbit },
  { name: 'Golden Hour', cover: sunset },
  { name: 'Still Space', cover: monolith },
  { name: 'Midnight Keys', cover: piano },
  { name: 'Wild Echo', cover: forest },
];
const links = ['Home', 'Discover', 'Favorites'] as const;
type Page = typeof links[number];
const artists = ['Luna Park', 'Solstice', 'Arlo Gray', 'Mira Vale', 'Nova Waves'];
const mixes = [
  { title: 'After dark', track: 0 }, { title: 'Slow mornings', track: 1 },
  { title: 'Deep focus', track: 2 }, { title: 'Piano room', track: 3 },
];

const demoSteps = [
  ['.proto-banner span', 'play'],
  ['.proto-albums button:nth-child(2)', 'album'],
  ['.proto-side button:nth-of-type(2)', 'discover'],
  ['.proto-mixes button:nth-child(3)', 'album'],
  ['.proto-side button:last-of-type', 'favorites'],
  ['.proto-list button:first-child', 'album'],
  ['.proto-mini-play', 'pause'],
  ['.proto-side button:first-of-type', 'home'],
] as const;

export function PrototypeShowcase({ active, onCreate }: { active: boolean; onCreate: () => void }) {
  const { t } = useI18n();
  const [art, setArt] = useState<HTMLDivElement | null>(null);
  const [manual, setManual] = useState(false);
  const visible = useNearViewport(art, '0px');
  const animate = usePreviewMotion(active && visible);
  const demo = animate && !manual;
  const [index, setIndex] = useState(4);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [favorites, setFavorites] = useState<number[]>([0, 3, 4]);
  const [page, setPage] = useState<Page>('Home');
  const [step, setStep] = useState(0);
  const [cursor, setCursor] = useState({ left: '60%', top: '82%' });
  const album = albums[index];
  const liked = favorites.includes(index);
  const select = (i: number) => {
    setIndex(i);
    setPlaying(true);
    setProgress(0);
  };
  const toggle = () => setPlaying(value => !value);
  const change = (delta: number) => select((index + delta + albums.length) % albums.length);
  // Drive the same interface for the tour and for direct interaction.
  useEffect(() => {
    if (!demo || !art) return;
    const [selector, action] = demoSteps[step];
    const target = art.querySelector<HTMLElement>(selector);
    if (!target) { setStep(0); setPage('Home'); return; }
    const box = art.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    setCursor({
      left: ((rect.left + rect.width * .5 - box.left) / box.width * 100) + '%',
      top: ((rect.top + rect.height * .5 - box.top) / box.height * 100) + '%',
    });
    const click = window.setTimeout(() => {
      if (action === 'play' || action === 'pause') setPlaying(action === 'play');
      else if (action === 'home') { setPage('Home'); setIndex(4); setProgress(0); }
      else target.click();
    }, 560);
    const next = window.setTimeout(() => setStep(i => (i + 1) % demoSteps.length), 1350);
    return () => { clearTimeout(click); clearTimeout(next); };
  }, [art, demo, step]);

  useEffect(() => {
    if (!playing || !active || !visible || (!manual && !animate)) return;
    const timer = window.setTimeout(() => {
      if (progress >= 100) {
        setIndex(i => (i + 1) % albums.length);
        setProgress(0);
      } else setProgress(progress + 1);
    }, 200);
    return () => clearTimeout(timer);
  }, [active, animate, manual, playing, progress, visible]);

  const shelf = albums.map((_, i) => i).filter(i => i !== index);
  const likeButton = (
    <Button className="proto-like" type="button" variant="plain" aria-label={t('Favorite track')} aria-pressed={liked}
      onClick={() => setFavorites(prev => prev.includes(index) ? prev.filter(i => i !== index) : [index, ...prev])}>
      {liked ? '♥' : '♡'}
    </Button>
  );
  const collection = page === 'Discover' ? (
    <section className="proto-page">
      <h3>Discover</h3>
      <div className="proto-mixes">
        {mixes.map(({ title, track }) => (
          <Button key={track} type="button" variant="plain" onClick={() => select(track)} aria-pressed={index === track}>
            <img src={albums[track].cover} alt="" />
            <strong>{title}</strong>
            <small>{albums[track].name}</small>
          </Button>
        ))}
      </div>
    </section>
  ) : (
    <section className="proto-page">
      <h3>Favorites <small>{favorites.length}</small></h3>
      <div className="proto-list">
        {favorites.map(i => (
          <Button key={i} type="button" variant="plain" onClick={() => index === i ? toggle() : select(i)} aria-pressed={index === i && playing}>
            <img src={albums[i].cover} alt="" />
            <strong>{albums[i].name}</strong>
            <small>{artists[i]}</small>
            <span>{index === i && playing ? 'Ⅱ' : '▶'}</span>
          </Button>
        ))}
        {!favorites.length && <small>{t('Tap the heart on the phone to save a track.')}</small>}
      </div>
    </section>
  );
  return (
    <section className="showcase-row prototype-showcase">
      <div ref={setArt} className="proto-art" data-playing={playing}
        onPointerDownCapture={() => setManual(true)} onFocusCapture={() => setManual(true)}
        role="group" aria-label={t('Interactive music app demo')}>
        <div className="proto-app">
          <div className="proto-side">
            <div className="proto-brand"><i />pulse</div>
            {links.map(name => (
              <Button type="button" variant="plain" key={name} aria-pressed={page === name} onClick={() => setPage(name)}>
                 {name === 'Favorites' ? <span aria-hidden="true">♡</span> : <RemixIcon name={name === 'Home' ? 'home-line' : 'search-line'} size={12} />}{name}
              </Button>
            ))}
          </div>
          <div className="proto-desk" key={page}>
            {page !== 'Home' ? collection : (
              <>
                <Button variant="plain" className="proto-banner" type="button" onClick={toggle} aria-label={t('Simulate playback')} aria-pressed={playing}>
                  <img key={album.name} src={album.cover} alt="" />
                  <div>FEATURED MIX</div>
                  <strong>{album.name}</strong>
                  <span>{playing ? 'Ⅱ　Pause' : '▶　Play mix'}</span>
                  <i className="proto-eq" aria-hidden="true"><i/><i/><i/><i/><i/></i>
                </Button>
                <div>Made for you</div>
                <div className="proto-albums">
                  {shelf.map(i => (
                    <Button variant="plain" key={i} type="button" onClick={() => select(i)} aria-label={albums[i].name}>
                      <img src={albums[i].cover} alt="" loading="lazy" />
                    </Button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="proto-phone">
          {page === 'Home' ? (
            <>
              <div>{playing ? 'Now playing' : 'Paused'}</div>
              <img key={album.name} src={album.cover} alt="" />
              <strong>{album.name}</strong>
              <small>{artists[index]}</small>
              {likeButton}
              <Slider className="proto-progress" label={t('Track position')} min={0} max={100} value={progress} onCommit={setProgress} />
              <div className="proto-controls">
                <Button variant="plain" type="button" onClick={() => change(-1)} aria-label={t('Previous track')}>◀◀</Button>
                <Button variant="plain" type="button" onClick={toggle} aria-label={t('Simulate playback')} aria-pressed={playing}>{playing ? 'Ⅱ' : '▶'}</Button>
                <Button className="proto-next" variant="plain" type="button" onClick={() => change(1)} aria-label={t('Next track')}>▶▶</Button>
              </div>
            </>
          ) : (
            <div className="proto-mobile-page" key={page}>
              {collection}
              <div className="proto-mini">
                <Button type="button" variant="plain" className="proto-mini-title" onClick={() => setPage('Home')}
                  aria-label={t('Return to player · {title}', { title: album.name })}>
                  <img src={album.cover} alt="" />
                  <strong>{album.name}</strong>
                </Button>
                {likeButton}
                <Button variant="plain" type="button" className="proto-mini-play" onClick={toggle}
                  aria-label={t('Simulate playback')} aria-pressed={playing}>{playing ? 'Ⅱ' : '▶'}</Button>
                <i style={{ width: progress + '%' }} />
              </div>
            </div>
          )}
        </div>
        {demo && <div className="proto-pointer" style={cursor} aria-hidden="true">
          <svg viewBox="0 0 24 24" key={step}>
            <path d="M2 2L20 15L11 16L7 23Z" fill="black" stroke="white" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>}
      </div>
      <div className="showcase-copy">
        <strong>{t('Build an app without code')}</strong>
        <span>{t('Describe your app or site and try the prototype as a user would.')}</span>
        <Button variant="plain" type="button" className="showcase-upload" onClick={onCreate}>{t('Try it out')}</Button>
      </div>
    </section>
  );
}
