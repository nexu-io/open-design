import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { ExploreCoverImage } from './ExploreCoverImage';
import { memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { mediaEditorDestination, mediaLabels, motionStudio, type StudioDestination, type StudioScene } from './creativeStudios';
import { studioExamples } from './sceneShowcase';
import { gemini4Spotlight as geminiHub } from './gemini4Spotlight';
import { gptImageStory, seedanceStory } from './exploreModelStories';
import { gptImageSpotlight as gptImageHub, seedanceSpotlight as seedanceHub } from './mediaModelSpotlights';
import { motionStudioCover } from './skillCatalog';
import { destinationTarget, reportCreativeClick } from './exploreTracking';
import type { ScenarioId } from '../../../shared/scenarios';
import aiInfluencerMarketing from './scene-art/ai-influencer-marketing.webp';
import lanternfallPoster from './game/community/lanternfall.webp';
import './scenarioNavigation.css';
import { RiArrowRightLine, RiPauseFill, RiPlayFill } from 'open-design-ui/icons';

const track = (element: Parameters<typeof reportCreativeClick>[2], target: Parameters<typeof reportCreativeClick>[3]) => reportCreativeClick('explore', 'explore_spotlight', element, target);

/** Scenes the Explore feed leaves out because they are featured here; unchanged from main so the feed stays as it was. */
export const featuredSceneIds: readonly StudioScene['id'][] = ['text-to-video', 'text-to-image'];
/** Spotlight scenes open with their Studio's scene tabs. */
const spotlightScenes = [mediaEditorDestination('text-to-image')];
const slideDuration = 6000;
interface FeaturedSlide {
  id: string; title: string; subtitle: string; hint: string; icon: string; poster: string; clip?: string; credit?: string;
  scene?: { target: StudioDestination; prompt: string };
  /** Opens a model hub page instead of a studio. */
  hub?: string;
  /** Launches the matching end-to-end scenario workflow. */
  scenario?: ScenarioId;
  /** Highlights Game Studio with both Super Agent and direct Game Studio entry points. */
  game?: true;
}
const allSlides: FeaturedSlide[] = [{
  id: 'game',
  title: 'Game Studio',
  subtitle: 'Playable web games',
  icon: 'gamepad-line',
  hint: 'Pick a genre, style and setting, describe your game in one line and your Agent builds a playable web game.',
  poster: lanternfallPoster,
  credit: '@loktar00',
  game: true,
}, {
  id: motionStudio.id, title: motionStudio.title, subtitle: 'Motion design', icon: motionStudio.icon,
  hint: 'Animate type and shapes, then edit their timing on the timeline.', poster: motionStudioCover?.poster ?? '', clip: motionStudioCover?.video,
  scenario: 'motion-full-chain',
}, {
  id: 'hub-' + geminiHub.id, title: geminiHub.latestModel, subtitle: geminiHub.eyebrow, icon: 'sparkling-line', poster: geminiHub.poster, hub: geminiHub.id,
  hint: geminiHub.summary, scenario: 'gemini-4-neon',
}, {
  id: seedanceHub.id, title: seedanceHub.latestModel, subtitle: 'Video', icon: 'film-line',
  poster: seedanceHub.poster, hub: seedanceHub.id, hint: seedanceStory.description,
}, {
  id: gptImageHub.id, title: gptImageHub.latestModel, subtitle: 'Image', icon: 'image-line',
  poster: gptImageHub.poster, hub: gptImageHub.id, hint: gptImageStory.description,
}, ...spotlightScenes.map(target => {
  const { scene } = target;
  const { id } = scene;
  const example = studioExamples(target)[0];
  return { ...example, id, icon: scene.icon, subtitle: target.studio.title, hint: scene.hint, scene: { target, prompt: example.prompt }, scenario: 'design-full-chain' as ScenarioId };
}), {
  id: 'ai-influencer',
  title: 'Virtual Creator Episode',
  subtitle: 'Roles',
  icon: 'user-3-line',
  hint: 'Script, consistent persona visuals, bio page, voiceover, and talking video',
  poster: aiInfluencerMarketing,
  scenario: 'ai-influencer',
}];

function playClip(video: HTMLVideoElement, src: string) {
  // The pinned MP4 supports byte ranges. Let the player buffer it directly.
  if (!video.hasAttribute('src') || video.error) video.src = src;
  void video.play().catch(() => { /* Keep the poster if playback is blocked. */ });
}

function FeaturedClip({ src, playing, player, onManualPlayback }: {
  src: string; playing: boolean; player: RefObject<HTMLVideoElement | null>; onManualPlayback?: (playing: boolean) => void;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const video = player.current;
    return () => {
      // Removing a playing video from the DOM alone need not stop its request.
      if (video?.hasAttribute('src')) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      onManualPlayback?.(false);
    };
  }, [player, src, onManualPlayback]);
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    if (playing) playClip(video, src);
    else video.pause();
  }, [playing, player, src]);
  return <video ref={player} muted loop playsInline preload="none" aria-hidden="true" style={{ opacity: ready ? 1 : 0 }}
    onPlaying={() => setReady(true)} onPlay={() => onManualPlayback?.(true)} onPause={() => onManualPlayback?.(false)}
    onError={() => { setReady(false); onManualPlayback?.(false); }} />;
}

export const ExploreSpotlight = memo(function ExploreSpotlight({ active, onNavigate, onOpenMotionEditor, motionEditorDisabled, onOpenBlackFriday, onModelHub, onStartScenario, onOpenGameStudio, onBuildGameInSuperAgent }: {
  active: boolean; onNavigate: (target: StudioDestination, prompt: string) => void;
  onOpenMotionEditor: () => void; motionEditorDisabled: boolean;
  onOpenBlackFriday: (trigger: HTMLButtonElement) => void; onModelHub: (id: string) => void;
  onStartScenario?: (id: ScenarioId) => void;
  onOpenGameStudio?: (gameId?: string) => void;
  onBuildGameInSuperAgent?: () => void;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLElement>(null);
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const workflowsEnabled = useCloudFeatureEnabled('workflows');
  const slides = allSlides.filter(slide => (gamesEnabled || !slide.game) && ((workflowsEnabled && onStartScenario) || slide.game || slide.hub || slide.scene || slide.id === 'black-friday' || slide.id === motionStudio.id));
  const [selectedIndex, setIndex] = useState(0);
  const index = Math.min(selectedIndex, slides.length - 1);
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(false);
  const [readingSlide, setReadingSlide] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
  const [saveData, setSaveData] = useState(Boolean(connection?.saveData));
  const [manualPlayback, setManualPlayback] = useState(false);
  const clock = useRef({ index: 0, remaining: slideDuration });
  const playing = active && visible && !paused && !readingSlide && !manualPlayback;

  useEffect(() => {
    const change = () => setSaveData(Boolean(connection?.saveData));
    connection?.addEventListener?.('change', change);
    return () => connection?.removeEventListener?.('change', change);
  }, [connection]);

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setPaused(preference.matches);
    preference.addEventListener('change', change);
    return () => preference.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting;
      update();
    });
    observer.observe(element);
    document.addEventListener('visibilitychange', update);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);

  useEffect(() => {
    if (clock.current.index !== index) clock.current = { index, remaining: slideDuration };
    if (!playing) return;
    const started = performance.now();
    const timer = window.setTimeout(() => setIndex((index + 1) % slides.length), clock.current.remaining);
    return () => {
      window.clearTimeout(timer);
      clock.current.remaining = Math.max(0, clock.current.remaining - (performance.now() - started));
    };
  }, [index, playing, slides.length]);


  return <section ref={root} className="om-discovery-hero om-feature-carousel" data-scene={slides[index].id} aria-label={t('Featured')}
    onFocus={() => setReadingSlide(true)} onBlur={event => setReadingSlide(event.currentTarget.contains(event.relatedTarget))}
    style={{ '--slide-duration': slideDuration + 'ms', '--slide-play-state': playing ? 'running' : 'paused' } as CSSProperties}>
    {slides.map((slide, i) => {
      const current = i === index;
      const scene = slide.scene;
      const blackFriday = slide.id === 'black-friday';
      const motionSlide = slide.id === motionStudio.id;
      const gameSlide = Boolean(slide.game);
      const showWorkflowPrimary = Boolean(slide.scenario && onStartScenario);
      const subtitle = !designStudioEnabled && scene?.target.studio.id === 'design'
        ? mediaLabels[scene.target.scene.modality]
        : slide.subtitle;
      const slideClickHandler = slide.hub
        ? (event: MouseEvent<HTMLDivElement>) => {
            if ((event.target as Element).closest('button')) return;
            track('slide_action', { slide: slide.id, position: i + 1 });
            onModelHub(slide.hub!);
          }
        : gameSlide && onOpenGameStudio
          ? (event: MouseEvent<HTMLDivElement>) => {
              if ((event.target as Element).closest('button')) return;
              track('slide_action', { slide: slide.id, position: i + 1, studio: 'game' });
              onOpenGameStudio();
            }
          : undefined;
      // A hub or game slide is clickable as a whole; its buttons stay the keyboard entries.
      return <div key={slide.id} className="om-feature-slide" data-scene={slide.id} data-clickable={slideClickHandler ? 'true' : undefined} aria-hidden={!current} inert={!current}
        onClick={slideClickHandler}>
        <div className="om-feature-art" aria-hidden="true"><div className="om-feature-camera">
          <ExploreCoverImage src={slide.poster} eager={current} />
          {current && active && visible && slide.clip && <FeaturedClip key={saveData ? 'manual' : 'auto'} src={slide.clip} player={player}
            playing={!saveData && playing} onManualPlayback={saveData ? setManualPlayback : undefined} />}
        </div></div>
        <div className="om-discovery-hero-copy">
          <span><RemixIcon name={slide.icon} size={16} />{t(subtitle)}</span>
          {slide.credit && <small className="om-explore-credit">{slide.credit}</small>}
          <h2>{t(slide.title)}</h2><p>{t(slide.hint)}</p>
          <div className="om-hero-actions">
            {showWorkflowPrimary && <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="workflow" data-primary="media" onClick={() => {
              track('slide_action', { slide: slide.id, position: i + 1, navTarget: 'workflow' });
              onStartScenario!(slide.scenario!);
            }}>
              {t('Start workflow')}<RiArrowRightLine size={16} />
            </Button>}
            {gameSlide && onBuildGameInSuperAgent && <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="game-agent" data-primary="media" onClick={() => {
              track('slide_action', { slide: slide.id, position: i + 1, studio: 'game', navTarget: 'super_agent' });
              onBuildGameInSuperAgent();
            }}>
              {t('Build with Super Agent')}<RiArrowRightLine size={16} />
            </Button>}
            {gameSlide && onOpenGameStudio ? <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="destination" data-primary={onBuildGameInSuperAgent ? undefined : 'media'} onClick={() => {
              track('slide_action', { slide: slide.id, position: i + 1, studio: 'game' });
              onOpenGameStudio();
            }}>
              {t('Open Game Studio')}<RiArrowRightLine size={16} />
            </Button> : slide.hub ? <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="destination" data-primary={showWorkflowPrimary ? undefined : 'media'} onClick={() => { track('slide_action', { slide: slide.id, position: i + 1 }); onModelHub(slide.hub!); }}>
              {t('Try {model} now', { model: slide.title })}<RiArrowRightLine size={16} />
            </Button> : blackFriday ? <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="destination" data-primary={showWorkflowPrimary ? undefined : 'media'} onClick={event => { track('slide_action', { slide: slide.id, position: i + 1 }); onOpenBlackFriday(event.currentTarget); }}>
              {t('View collection')}<RiArrowRightLine size={16} />
            </Button> : scene ? <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="destination" data-primary={showWorkflowPrimary ? undefined : 'media'} onClick={() => {
              track('slide_action', { slide: slide.id, position: i + 1, ...destinationTarget(scene.target) });
              onNavigate(scene.target, t(scene.prompt));
            }}>
              {t(scene.target.scene.label)}<RiArrowRightLine size={16} />
            </Button> : motionSlide ? <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-slide-action="destination" data-primary={showWorkflowPrimary ? undefined : 'media'} disabled={motionEditorDisabled} onClick={() => {
              track('slide_action', { slide: slide.id, position: i + 1, studio: motionStudio.id });
              onOpenMotionEditor();
            }}>
              {t('Open in Motion Editor')}<RiArrowRightLine size={16} />
            </Button> : null}
            {current && saveData && slide.clip && <Button size="sm" variant="ghost" type="button" className="om-button h-auto" disabled={!active || !visible} onClick={() => {
              const video = player.current;
              if (!video) return;
              if (video.paused || video.error) playClip(video, slide.clip!); else video.pause();
            }}>{manualPlayback ? <RiPauseFill size={16} /> : <RiPlayFill size={16} />}{t(manualPlayback ? 'Pause' : 'Play')}</Button>}
          </div>
        </div>
      </div>;
    })}
    <div className="om-feature-controls om-media-pagination om-media-segments" role="group" aria-label={t('Featured')}>
      {slides.map((slide, i) => <Button variant="plain" type="button" key={slide.id} aria-label={t('Featured') + ' · ' + t(slide.title)} aria-current={i === index ? 'true' : undefined} onClick={() => { track('slide_select', { slide: slide.id, position: i + 1 }); setIndex(i); }}>
        <span className="om-media-track" />
      </Button>)}
    </div>
  </section>;
});
