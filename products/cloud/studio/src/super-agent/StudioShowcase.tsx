import { useI18n } from '../i18n/I18n';
import { Button } from 'open-design-ui/button';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { assetPath } from '../../../shared/public-base';
import { publicUrl } from '../utils/publicBase';
import changanVideo from './art/changan.mp4';
import changanPoster from './art/changan.jpg';
import { useNearViewport } from '../hooks/useNearViewport';
import { AdsHeroKitStage } from '../scenario/AdsHeroKitStage';
import { ensureActiveLocaleNamespaces } from "../i18n/I18n";
import '../scenario/scenarioSumeHub.css';
import launchVideo from './art/bo-h100.mp4';
import launchPoster from './art/bo-h100.jpg';
import './studioShowcase.css';
import { ProductPhotoButton } from './ProductPhotoButton';
import { PrototypeShowcase } from './PrototypeShowcase';

const GameShowcase = lazy(() => import('./GameShowcase'));

function CampaignKit({ active }: { active: boolean }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const visible = useNearViewport(container, active);
  useEffect(() => {
    if (visible) void ensureActiveLocaleNamespaces(["scenario"]).catch(() => {});
  }, [visible]);
  useEffect(() => {
    if (!container) return;
    // The expanded studio layout uses a fixed 912px coordinate system.
    const observer = new ResizeObserver(([entry]) => {
      container.style.setProperty('--kit-scale', String(Math.max(0.68, entry.contentRect.width / 912)));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  return (
    <div className="showcase-campaign" ref={setContainer}>
      <AdsHeroKitStage expandedSample="bo-h100" active={visible} launchPreview={{ src: launchVideo, poster: launchPoster }} />
    </div>
  );
}

const motionExamples = [
  {
    id: 'motion-9fc27ae8-90f1-4745-af4f-00f390c206a2',
    prompt: 'Create a set of ads for my product using the layout and pacing of this ad. Product link and key benefits:',
    name: 'Ad Studio from a product link',
    src: 'https://r.open-design.ai/files/abc83f47046889dcb995a5816bf6e240a46e19a759f45508f9616410c5f205c6',
    poster: 'https://r.open-design.ai/files/90f3eb860e34299b2c39c00f0284fb95bdbb15a9e82d537bd1462ed035be8c7a',
  },
  {
    id: 'motion-46f34492-8ba1-4ba5-ac6e-4b4a13c80373',
    prompt: 'Create a short brand film using the text animation, lighting and transitions in this video. Brand and theme:',
    name: 'Aesthetics',
    src: 'https://r.open-design.ai/files/4809294d3cc0fe08f51909002ccf415d64d1334609088bd67d5dcac52851e1b7',
    poster: 'https://r.open-design.ai/files/7b1792797ce5d80635ecf6f76b5bd87c502bf01a338d46005484c3bb9aaba229',
  },
  {
    id: 'starter-wallet',
    prompt: 'Use this app ad as a reference for a 12-second vertical 9:16 video showing the interface and main features. App description:',
    name: 'Wallet app',
    src: assetPath('/motion-starters/starter-wallet.mp4'),
    poster: assetPath('/motion-starters/starter-wallet.jpg'),
  },
];

export type MotionRemix = (example: typeof motionExamples[number]) => void;

function MotionGallery({ active, onRemix }: { active: boolean; onRemix?: MotionRemix }) {
  const { t } = useI18n();
  const label = t('Remix');
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const visible = useNearViewport(root, active, { rootMargin: '0px' });
  const [autoplay, setAutoplay] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setAutoplay(!document.hidden && !reduced.matches);
    sync();
    document.addEventListener('visibilitychange', sync);
    reduced.addEventListener('change', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync);
    };
  }, []);
  const [preview, setPreview] = useState<{ name: string; src: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <section ref={setRoot} className="om-motion-gallery">
      <div className="showcase-copy">
        <strong>{t('Edit every frame')}</strong>
        <span>{t('Start with a brand template and customize any detail.')}</span>
        <a className="showcase-upload" href={publicUrl('/studios/motion')}>{t('Pick a template')}</a>
      </div>
      <div className="wall">
        {motionExamples.map(example => (
          <div className="motion-example" key={example.id}>
            <Button variant="plain" type="button" className="piece" aria-label={t(example.name)}
              onClick={() => {
                setPreview(example);
                dialog.current?.showModal();
              }}>
              {visible && autoplay && !preview && (
                <video muted playsInline loop autoPlay poster={example.poster} src={example.src}
                  onError={event => { event.currentTarget.hidden = true; }} />
              )}
              <img src={example.poster} loading="lazy" alt="" />
            </Button>
            {onRemix && (
              <Button variant="plain" type="button" className="motion-remix" aria-label={label + ' · ' + t(example.name)}
                onClick={() => onRemix({ ...example, name: t(example.name), prompt: t(example.prompt) })}>{label}</Button>
            )}
          </div>
        ))}
      </div>
      <dialog ref={dialog} aria-label={t('Template preview')} onClose={() => setPreview(null)}
        onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <header>{preview && t(preview.name)}<Button variant="plain" type="button" aria-label={t('Close')} onClick={() => dialog.current?.close()}>×</Button></header>
        {preview && <video muted loop autoPlay playsInline controls src={preview.src} />}
      </dialog>
    </section>
  );
}

// OpenDesign TV · 朝代系列-唐《盛世长安》 by AIGC野生包, silent excerpt.
function DramaShowcase({ active }: { active: boolean }) {
  const { t } = useI18n();
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [started, setStarted] = useState(false);
  const nearby = useNearViewport(video, active, { rootMargin: '900px 0px' });
  const visible = useNearViewport(video, active, { rootMargin: '0px' });
  useEffect(() => {
    if (!video) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncPlayback = () => {
      if (!visible || reduced.matches) video.pause();
      else void video.play().catch(() => { /* Keep the poster when autoplay is blocked. */ });
    };
    syncPlayback();
    reduced.addEventListener('change', syncPlayback);
    return () => reduced.removeEventListener('change', syncPlayback);
  }, [visible, video]);

  return (
    <section className="showcase-drama" aria-label={t('Short Drama Studio')}>
      <video ref={setVideo} src={changanVideo} preload={nearby ? 'auto' : 'none'}
        muted loop playsInline aria-hidden="true" onPlaying={() => setStarted(true)} />
      {!started && <img src={changanPoster} alt="" fetchPriority="high" />}
      <a className="drama-copy" href={publicUrl('/short-drama')}>
        <strong>{t('Your own film crew')}</strong>
        <span>{t('Take your first episode from script to storyboard to final cut.')}</span>
        <b>{t('Open Short Drama Studio')}</b>
      </a>
    </section>
  );
}

export function StudioShowcase({ active, onOpenGame, onMotionRemix, onPrototype }: {
  active: boolean;
  onOpenGame?: (id?: string) => void;
  onMotionRemix?: MotionRemix;
  onPrototype: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="om-studio-showcase">
      <DramaShowcase active={active} />
      <div className="showcase-row">
        <div className="showcase-copy">
          <strong>{t('One photo, a full campaign')}</strong>
          <span>{t('A week of work in five minutes')}</span>
          <ProductPhotoButton active={active} />
        </div>
        <CampaignKit active={active} />
      </div>
      <MotionGallery active={active} onRemix={onMotionRemix} />
      {onOpenGame && (
        <Suspense fallback={null}>
          <GameShowcase active={active} onOpenGame={onOpenGame} />
        </Suspense>
      )}
      <PrototypeShowcase active={active} onCreate={onPrototype} />
    </div>
  );
}
