import { Button } from 'open-design-ui/button';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { MediaPreviewPlayer } from '../components/nle/MediaPreviewPlayer';
import { usesCreateVideoLayout, type StudioDestination } from './creativeStudios';
import { studioExamples, sceneLayout, type SceneExample } from './sceneShowcase';
import { isHostedSkillMedia } from './skillCoverMedia';
import { GuideVideo } from './GuideVideo';
import { CreateVideoGuide } from './CreateVideoGuide';
import { useSkillPreview } from './useSkillPreview';
import { isXVideoUrl, xVideoDocument } from './xVideoEmbed';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import sofaCutout from './scene-art/sofa-cutout.webp';
import sofaEdit from './scene-art/sofa-edit.webp';
import sofaRelight from './scene-art/sofa-relight.webp';
import imageCuratedTrench from './scene-art/image-curated-trench.webp';
import imageCuratedPowder from './scene-art/image-curated-powder.webp';
import imageCuratedMonolith from './scene-art/image-curated-monolith.webp';
import imageCuratedFencers from './scene-art/image-curated-fencers.webp';
import imageCuratedCameras from './scene-art/image-curated-cameras.webp';
import videoVfxBullet from './scene-art/video-vfx-bullet.webp';
import videoVfxBulletClip from './scene-art/video-vfx-bullet.mp4?url';
import videoVfxLiquid from './scene-art/video-vfx-liquid.webp';
import videoVfxLiquidClip from './scene-art/video-vfx-liquid.mp4?url';
import videoVfxFpv from './scene-art/video-vfx-fpv.webp';
import videoVfxFpvClip from './scene-art/video-vfx-fpv.mp4?url';
import videoVfxWorld from './scene-art/video-vfx-world.webp';
import videoVfxOptic from './scene-art/video-vfx-optic.webp';
import '../../../packages/design-system/studio/discovery.css';
import { RiAddLine, RiArrowRightLine, RiDownload2Line, RiFileCopyLine, RiPlayFill, RiSparklingFill, RiVoiceprintLine } from 'open-design-ui/icons';

interface VideoGuidePreset {
  readonly id: 'bullet' | 'liquid' | 'fpv';
  readonly tabTitle: string;
  readonly modelBadge: string;
  readonly vfxTag: string;
  readonly cameraLabel: string;
  readonly step1Title: string;
  readonly step1Sub: string;
  readonly step1Caps: readonly [string, string];
  readonly refMainImg: string;
  readonly refMainBadge: string;
  readonly refSceneImg: string;
  readonly refSceneBadge: string;
  readonly promptBefore: string;
  readonly mentionOne: string;
  readonly promptMiddle: string;
  readonly mentionTwo: string;
  readonly promptAfter: string;
  readonly fullPrompt: string;
  readonly clip: string;
  readonly poster: string;
  readonly ctaTitle: string;
  readonly ctaSub: string;
}

export const videoGuidePresets: readonly [VideoGuidePreset, VideoGuidePreset, VideoGuidePreset] = [
  {
    id: 'bullet',
    tabTitle: 'Case 1',
    modelBadge: 'Seedance 2.5',
    vfxTag: '360° zero-warp orbit',
    cameraLabel: '360° high-speed bullet-time orbit',
    step1Title: 'Fuse subject & world refs',
    step1Sub: 'Lock face, wardrobe, and neon lighting automatically',
    step1Caps: ['Subject lock', 'Light transfer'],
    refMainImg: videoVfxBullet,
    refMainBadge: '@Nova',
    refSceneImg: videoVfxWorld,
    refSceneBadge: '0:05',
    promptBefore: '360° bullet-time orbit around',
    mentionOne: '@Nova',
    promptMiddle: 'on',
    mentionTwo: '@Helipad',
    promptAfter: 'as emerald crystal shards and liquid-silver ribbons erupt mid-air with IMAX anamorphic flares.',
    fullPrompt: 'Dramatic 360-degree high-speed bullet-time camera orbit around @Nova on @Helipad as glowing emerald crystal shards and liquid-silver ribbons spiral outward mid-air, wind sweeping hair, IMAX anamorphic lens flares and cinematic sound.',
    clip: videoVfxBulletClip,
    poster: videoVfxBullet,
    ctaTitle: 'Try Case 1 · Bullet Time',
    ctaSub: 'Loads the director prompt and 1080p cinema presets in one click',
  },
  {
    id: 'liquid',
    tabTitle: 'Case 2',
    modelBadge: 'Wan 2.7',
    vfxTag: 'Zero-G liquid physics',
    cameraLabel: 'High-speed macro push-in & roll',
    step1Title: 'Stage product & material refs',
    step1Sub: 'Simulate studio-grade fluid reflections with zero reshoots',
    step1Caps: ['Glass caustics', 'Studio rim light'],
    refMainImg: videoVfxLiquid,
    refMainBadge: '@Core',
    refSceneImg: videoVfxOptic,
    refSceneBadge: '0:05',
    promptBefore: 'Fast macro push-in and roll around',
    mentionOne: '@Core',
    promptMiddle: 'with',
    mentionTwo: '@Caustics',
    promptAfter: 'as liquid mercury and emerald energy filaments burst outward in zero-gravity slow motion.',
    fullPrompt: 'Explosive commercial macro push-in and roll around the floating emerald crystal and gold @Core with @Caustics as liquid mercury waves and glowing emerald filaments detonate outward in zero-gravity slow motion, studio rim lights.',
    clip: videoVfxLiquidClip,
    poster: videoVfxLiquid,
    ctaTitle: 'Try Case 2 · Liquid VFX',
    ctaSub: 'Loads the macro commercial physics script and lighting setup',
  },
  {
    id: 'fpv',
    tabTitle: 'Case 3',
    modelBadge: 'Magi-2',
    vfxTag: 'High-speed particles',
    cameraLabel: 'Low-angle FPV drone chase',
    step1Title: 'Set hero vehicle & night world',
    step1Sub: 'Direct blockbuster drone chases with realistic spray and sparks',
    step1Caps: ['Crisp motion', 'Rain & sparks'],
    refMainImg: videoVfxFpv,
    refMainBadge: '@Hypercar',
    refSceneImg: videoVfxWorld,
    refSceneBadge: '0:05',
    promptBefore: 'Ultra-low FPV chase behind',
    mentionOne: '@Hypercar',
    promptMiddle: 'across',
    mentionTwo: '@Bridge',
    promptAfter: 'drifting sideways through neon rain as golden beams, emerald trails, and tire sparks slash past the lens.',
    fullPrompt: 'Blistering low-angle FPV drone chase diving behind @Hypercar drifting sideways across rain-lit @Bridge at night, blinding golden headlights, emerald plasma light trails, orange tire sparks and rain spray tearing past the IMAX lens.',
    clip: videoVfxFpvClip,
    poster: videoVfxFpv,
    ctaTitle: 'Try Case 3 · FPV Drift',
    ctaSub: 'Loads the blockbuster FPV chase camera prompt and specs',
  },
];

const atelierImageIdeas: readonly [SceneExample, ...SceneExample[]] = [
  {
    title: 'Fire escape emerald trench',
    prompt: 'A dramatic low-angle 35mm film portrait of a young East Asian woman on a wet iron fire escape at night in an avant-garde geometric trench coat, deep emerald ambient lighting and warm amber key beam.',
    poster: imageCuratedTrench,
    posterAspect: 16 / 9,
    posterPosition: 'center 18%',
  },
  {
    title: 'Exploding gold powder stage',
    prompt: 'A performer standing on a pitch-black stage with arms outstretched inside an exploding cloud of fine golden dust illuminated by one diagonal warm spotlight beam, high-contrast chiaroscuro frozen with fast shutter.',
    poster: imageCuratedPowder,
    posterAspect: 1,
    posterPosition: 'center center',
  },
  {
    title: 'Monolith over misty ocean',
    prompt: 'A monolithic brutalist concrete block hovering above a calm misty dark ocean, warm glowing glass interior cutout and cantilevered deck with a tiny silhouetted figure, hyper-minimalist architectural composition.',
    poster: imageCuratedMonolith,
    posterAspect: 1,
    posterPosition: 'center center',
  },
  {
    title: 'Prismatic magenta fencers',
    prompt: 'Two white-clad fencers dueling in thick fog washed in deep magenta light, an intense white backlight piercing between them and casting iridescent rainbow lens flares across the foreground.',
    poster: imageCuratedFencers,
    posterAspect: 2 / 3,
    posterPosition: 'center center',
  },
  {
    title: 'Suspended silver cameras',
    prompt: 'Two brushed silver compact digital cameras suspended by thin black cords against a dark seamless studio backdrop, front and side profile views showing extended black zoom lenses and soft metallic highlights.',
    poster: imageCuratedCameras,
    posterAspect: 2 / 3,
    posterPosition: 'center center',
  },
];

function ImageGuideHeading({ title, description, titleId }: { title: ReactNode; description: string; titleId?: string }) {
  return <header className="om-canvas-head">
    <h2 id={titleId} className="om-title">{title}</h2>
    <p className="om-muted">{description}</p>
  </header>;
}

function SceneComparisonGuide({ src, width, height, alt, title, description, wide }: {
  src: string; width: number; height: number; alt: string; title: string; description: string; wide?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return <section className="om-scene-guide om-scene-comparison om-image-guide" aria-labelledby={titleId}>
    <ImageGuideHeading titleId={titleId} title={t(title)} description={t(description)} />
    <div className="om-scene-comparison-media" data-wide={wide || undefined}>
      <img src={src} width={width} height={height} alt={t(alt)} />
    </div>
  </section>;
}

function ExampleMedia({ example, enabled, videoGuide }: { example: SceneExample; enabled: boolean; videoGuide: boolean }) {
  const { t } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [failed, setFailed] = useState(false);
  const [audioUrl, setAudioUrl] = useState('');
  const [requestedClip, setRequestedClip] = useState<string>();
  const archivedClip = isHostedSkillMedia(example.clip);
  const xHostedClip = Boolean(example.clip && isXVideoUrl(example.clip));
  const clip = useSkillPreview(example.clip, enabled && !failed && !xHostedClip && (!archivedClip || requestedClip === example.clip), setFailed);
  useEffect(() => { if (!enabled) setRequestedClip(undefined); }, [enabled]);
  useEffect(() => {
    if (!example.audio || !enabled || failed) return;
    // The bundled demo is small. A blob URL supports seeking even on static hosts without byte ranges.
    const controller = new AbortController();
    let url: string | undefined;
    fetch(example.audio, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(response => {
        if (!response.ok) throw new Error('Audio preview unavailable');
        return response.blob();
      }).then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setAudioUrl(url);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setAudioUrl('');
    };
  }, [example.audio, enabled, failed]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const motion = videoGuide && example.clip ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => {
      const visible = enabled && inView && !document.hidden;
      const shouldAutoplay = Boolean(visible && videoGuide && example.clip && !motion?.matches);
      if (shouldAutoplay && !xHostedClip) setRequestedClip(example.clip);
      setAutoplay(shouldAutoplay);
      if (!visible || motion?.matches) element.querySelector<HTMLMediaElement>('audio, video')?.pause();
    };
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    }) : undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
    };
  }, [enabled, videoGuide, example.clip, xHostedClip]);
  useEffect(() => {
    // Resume when the guide re-enters view, including after a tab visibility change.
    if (autoplay && clip) void video.current?.play().catch(() => {});
  }, [autoplay, clip]);
  const mediaStyle = !example.audio && example.posterAspect
    ? { '--poster-aspect': String(example.posterAspect) } as CSSProperties
    : undefined;
  return <div ref={stage} className="om-scene-example-media" style={mediaStyle}>
    {xHostedClip && example.clip && enabled && (!videoGuide || autoplay) ? (
      <iframe
        key={example.clip}
        className="om-hub-lightbox-video"
        srcDoc={xVideoDocument(example.clip, example.poster, !videoGuide, autoplay)}
        sandbox="allow-scripts"
        allow="autoplay; fullscreen"
        title={t(example.title)}
      />
    ) : clip && !failed ? <video ref={video} controls={!videoGuide} playsInline muted={videoGuide} loop={videoGuide} autoPlay={videoGuide ? autoplay : archivedClip} preload="none" poster={example.poster} src={clip} aria-label={t(example.title)} onError={() => setFailed(true)} /> : !example.audio && <img src={example.poster} alt="" referrerPolicy="no-referrer" />}
    {enabled && !videoGuide && archivedClip && !clip && !failed && <Button variant="plain" type="button" className="om-button om-scene-preview-action"
      disabled={requestedClip === example.clip} onClick={() => setRequestedClip(example.clip)}>
      {requestedClip !== example.clip && <RiPlayFill size={14} />}
      {t(requestedClip === example.clip ? 'Loading…' : 'Play')}
    </Button>}
    {example.audio && !failed && enabled && <div className="om-scene-audio">
      <div className="om-sound-sleeve" aria-hidden="true"><img src={example.poster} alt="" /></div>
      <div className="om-sound-track"><h3 className="om-subtitle">{t('OpenMotion welcome soundtrack')}</h3>
        {audioUrl ? <MediaPreviewPlayer kind="audio" url={audioUrl} name={t('OpenMotion welcome soundtrack')} waveform={example.waveform}
          autoPlay={false} onError={() => setFailed(true)} />
          : <div className="om-sound-loading" role="status" aria-label={t('Loading…')}><Skeleton /></div>}
      </div>
    </div>}
    {failed && <Button variant="plain" className="om-button om-scene-preview-action" onClick={() => setFailed(false)}>{t('Retry preview')}</Button>}
    {example.credit && <small className="om-scene-credit">{example.credit}</small>}
  </div>;
}

export function StudioIdeas({ destination, onPrompt, active = true, modelName, featuredExample }: {
  destination: StudioDestination;
  onPrompt: (prompt: string) => void;
  active?: boolean;
  modelName?: string;
  featuredExample?: { title: string; prompt: string; poster: string; clip?: string; posterAspect?: number };
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  const [guidePresetId, setGuidePresetId] = useState<VideoGuidePreset['id']>('bullet');
  const [stepSecond, setStepSecond] = useState<number | null>(null);
  const { scene } = destination;
  if (featuredExample) {
    const remixExample: SceneExample = {
      title: featuredExample.title,
      prompt: featuredExample.prompt,
      poster: featuredExample.poster,
      clip: featuredExample.clip,
      posterAspect: featuredExample.posterAspect,
    };
    return <section className="om-scene-guide om-scene-hero" data-remix-guide="true">
      <div className="om-scene-hero-stage">
        <ExampleMedia key={remixExample.poster} example={remixExample} enabled={active} videoGuide={scene.modality === 'video'} />
      </div>
      <div className="om-guide-heading">
        <h2 className="om-title">{remixExample.title}</h2>
        <p className="om-muted">{remixExample.prompt}</p>
      </div>
    </section>;
  }
  if (usesCreateVideoLayout(destination)) {
    return <CreateVideoGuide active={active} onPrompt={onPrompt} />;
  }
  if (scene.id === 'image-edit') return (
    <SceneComparisonGuide src={sofaEdit} width={1506} height={1032}
      alt="An armchair before and after changing the room"
      title="Edit images with ease"
      description="Upload an image and describe what to change, from small details to the whole scene." />
  );
  if (scene.id === 'remove-background') return (
    <SceneComparisonGuide src={sofaCutout} width={1004} height={688}
      alt="An armchair before and after background removal"
      title="Remove the background in one click"
      description="For images with multiple subjects, describe what to keep, for example “Keep the sofa and coffee table.”" />
  );
  if (scene.id === 'relight') return (
    <SceneComparisonGuide src={sofaRelight} width={1280} height={715} wide
      alt="An armchair shown under three lighting setups"
      title="Relight with flexible lighting controls"
      description="Adjust light direction, color temperature, and mood to make any photo look its best." />
  );
  const designImage = destination.studio.id === 'design';
  const curatedDeck = designImage && scene.id === 'text-to-image';
  const options = curatedDeck
    ? atelierImageIdeas
    : studioExamples(destination);
  const idea = options[selected] ?? options[0];
  if (destination.studio.id === 'cinema' && scene.modality === 'video') {
    const preset = videoGuidePresets.find(item => item.id === guidePresetId) ?? videoGuidePresets[0];
    const timecode = `0:0${stepSecond ?? 3} / 0:05`;
    return <section className="om-scene-guide om-video-steps-stage" aria-label={t('Create AI video in 3 steps')}>
      <header className="om-video-steps-head">
        <span className="om-video-steps-kicker">{t('AI Cinema VFX Engine')}</span>
        <h2 className="om-video-steps-title">{t('Create AI video in 3 steps')}</h2>
        <div className="om-video-preset-tabs" role="group" aria-label={t('AI showcase presets')}>
          {videoGuidePresets.map(item => (
            <Button
              key={item.id}
              variant="plain"
              className="om-video-preset-tab"
              aria-pressed={item.id === preset.id}
              data-active={item.id === preset.id || undefined}
              onClick={() => {
                trackV2ElementClicked(
                  {
                    page: 'studio',
                    scene: 'video',
                    area: 'studio_ideas',
                    element: 'filter',
                    option_value: sanitizeSnakeEnum(item.id),
                  },
                  { studio: 'motion', workType: 'motion' },
                );
                setGuidePresetId(item.id);
              }}
            >
              <strong>{t(item.tabTitle)}</strong>
            </Button>
          ))}
        </div>
      </header>
      <ol className="om-video-steps-grid">
        <li className="om-video-step-card">
          <div className="om-video-step-visual" aria-hidden="true">
            <div className="om-step-media-stack">
              <div className="om-step-media-back">
                <img src={preset.refSceneImg} alt="" />
                <span className="om-step-clip-badge">
                  <RiPlayFill size={10} />
                  <span>{preset.refSceneBadge}</span>
                </span>
              </div>
              <span className="om-step-fusion-plus">+</span>
              <div className="om-step-media-front">
                <img src={preset.refMainImg} alt="" />
                <span className="om-step-front-badge">{preset.refMainBadge}</span>
              </div>
              <div className="om-step-cap-row">
                {preset.step1Caps.map(cap => <span key={cap} className="om-step-cap-tag">{t(cap)}</span>)}
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge">1</span>
              <h3>{t(preset.step1Title)}</h3>
            </div>
            <p className="om-muted">{t(preset.step1Sub)}</p>
          </div>
        </li>
        <li className="om-video-step-card" data-glass="true">
          <div className="om-video-step-visual om-step-prompt-visual" aria-hidden="true">
            <div className="om-step-prompt-mock">
              <div className="om-step-prompt-box">
                <div className="om-step-prompt-meta">
                  <span>{t('Prompt')}</span>
                  <span className="om-step-prompt-badge">{preset.modelBadge}</span>
                </div>
                <p className="om-step-prompt-text">
                  {t(preset.promptBefore)}{' '}
                  <span className="om-step-prompt-mention">
                    <img src={preset.refMainImg} alt="" className="om-step-mention-thumb" />
                    <span>{preset.mentionOne}</span>
                  </span>{' '}
                  {t(preset.promptMiddle)}{' '}
                  <span className="om-step-prompt-mention">
                    <img src={preset.refSceneImg} alt="" className="om-step-mention-thumb" />
                    <span>{preset.mentionTwo}</span>
                  </span>{' '}
                  {t(preset.promptAfter)}
                </p>
              </div>
              <div className="om-step-param-wrap">
                <div className="om-step-camera-bar">
                  <span>{t(preset.cameraLabel)}</span>
                  <span className="om-step-motion-track" />
                </div>
                <div className="om-step-param-row">
                  <span className="om-step-param-pill">5s</span>
                  <span className="om-step-param-pill">16:9</span>
                  <span className="om-step-param-pill" data-highlight="true">1080p</span>
                  <span className="om-step-param-pill">
                    <span className="om-step-eq"><span className="om-step-eq-bar" /><span className="om-step-eq-bar" /><span className="om-step-eq-bar" /></span>
                    <span>{t('Audio')}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge">2</span>
              <h3>{t('Describe & configure')}</h3>
            </div>
            <p className="om-muted">{t('Write your prompt and choose settings')}</p>
          </div>
        </li>
        <li className="om-video-step-card" data-spotlight="true">
          <div className="om-video-step-visual">
            <div className="om-step-output-frame">
              <div className="om-step-output-media">
                <GuideVideo poster={preset.poster} clip={preset.clip} active={active} className="om-step-output-art" onSecond={setStepSecond} />
              </div>
              <div className="om-step-output-scrim" aria-hidden="true" />
              <div className="om-step-output-hud" aria-hidden="true">
                <div className="om-step-output-live">
                  <span className="om-step-live-dot" />
                  <span>{timecode}</span>
                </div>
                <span className="om-step-output-vfx-tag">{t(preset.vfxTag)}</span>
              </div>
              <div className="om-step-output-bar">
                <Button variant="plain" className="om-step-output-remix" onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'studio',
                      scene: 'video',
                      area: 'studio_ideas',
                      element: 'remix_style',
                      option_value: sanitizeSnakeEnum(preset.id),
                    },
                    { studio: 'motion', workType: 'motion' },
                  );
                  onPrompt(t(preset.fullPrompt));
                }}>
                  <RiSparklingFill size={12} />
                  <span>{t('Remix this style')}</span>
                </Button>
                <div className="om-step-output-dock" aria-hidden="true">
                  <span className="om-step-output-icon"><RiDownload2Line size={13} /></span>
                  <span className="om-step-output-icon"><RiFileCopyLine size={13} /></span>
                </div>
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge" data-accent="true">3</span>
              <h3>{t('Generate & export')}</h3>
            </div>
            <p className="om-muted">{t('Download your clip or iterate again')}</p>
          </div>
        </li>
      </ol>
      <Button variant="plain" className="om-video-remix-bar" title={t(preset.fullPrompt)} onClick={() => {
        trackV2ElementClicked(
          {
            page: 'studio',
            scene: 'video',
            area: 'studio_ideas',
            element: 'use_preset',
            option_value: sanitizeSnakeEnum(preset.id),
          },
          { studio: 'motion', workType: 'motion' },
        );
        onPrompt(t(preset.fullPrompt));
      }}>
        <span className="om-video-remix-fan" aria-hidden="true">
          <img src={videoVfxLiquid} alt="" />
          <img src={preset.poster} alt="" />
          <img src={videoVfxFpv} alt="" />
        </span>
        <span className="om-video-remix-copy">
          <strong>{t(preset.ctaTitle)}</strong>
        </span>
        <span className="om-video-remix-cta" aria-hidden="true">
          <span>{t('Try preset')}</span>
          <RiArrowRightLine size={14} />
        </span>
      </Button>
    </section>;
  }
  const [heroBefore, heroAfter] = t('Start creating with {model}').split('{model}');
  const canvas = sceneLayout(scene) === 'canvas';
  const ideaV2Scene = scene.modality === 'image' ? 'image' as const : scene.modality === 'video' ? 'video' as const : 'audio' as const;
  const ideaV2Ctx = {
    studio: designImage ? ('design' as const) : ('motion' as const),
    workType: designImage ? ('design' as const) : scene.modality === 'video' ? ('motion' as const) : ('other' as const),
  };
  const trackIdeaClick = (element: 'filter' | 'use_preset', position: number) => {
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: ideaV2Scene,
        area: 'studio_ideas',
        element,
        position,
        option_value: sanitizeSnakeEnum(scene.id),
      },
      ideaV2Ctx,
    );
  };
  const blendGuide = scene.id === 'image-blend';
  return canvas ? <section className={curatedDeck ? 'om-canvas-ideas om-image-guide' : 'om-canvas-ideas'} data-curated={curatedDeck || undefined}>
    {curatedDeck && (
      <ImageGuideHeading title={modelName ? <>{heroBefore}<strong>{modelName}</strong>{heroAfter}</> : t(scene.label)}
        description={t('Describe a scene, subject, mood, or style and bring it to life')} />
    )}
    <div className="om-canvas-deck" data-curated={curatedDeck || undefined} role="group" aria-label={t('Try an idea')}>{options.map((item, index) => {
      if (curatedDeck) {
        let rel = index - selected;
        if (rel > 2) rel -= options.length;
        if (rel < -2) rel += options.length;
        return <div key={item.title} className="om-canvas-card" data-rel={rel}>
          <Button variant="plain" className="om-canvas-card-select" aria-label={t(item.title)}
            aria-pressed={index === selected} onClick={() => { setSelected(index); trackIdeaClick('filter', index + 1); }}>
            <img src={item.poster} alt="" style={{ objectPosition: item.posterPosition }} />
            <span className="om-canvas-card-scrim" aria-hidden="true" />
            <span className="om-canvas-card-meta"><strong>{t(item.title)}</strong></span>
          </Button>
          <Button variant="primary" size="xs" className="om-canvas-card-remix"
            aria-label={`${t('Remix')} · ${t(item.title)}`}
            onClick={() => { setSelected(index); trackIdeaClick('use_preset', index + 1); onPrompt(t(item.prompt)); }}>
            {t('Remix')}
          </Button>
        </div>;
      }
      return <Button key={item.title} variant="plain" aria-label={t(item.title)}
        aria-pressed={index === selected} data-current={index === selected}
        onClick={() => {
          setSelected(index);
          trackIdeaClick(designImage ? 'filter' : 'use_preset', index + 1);
          if (!designImage) onPrompt(t(item.prompt));
        }}>
        <img src={item.poster} alt="" style={{ objectPosition: item.posterPosition }} />
        {item.credit && <small className="om-scene-credit">{item.credit}</small>}
      </Button>;
    })}</div>
    {!curatedDeck && <>
      <h2 className="om-title">{modelName ? <>{heroBefore}<strong>{modelName}</strong>{heroAfter}</> : t(scene.label)}</h2>
      <p className="om-muted">{t('Describe a scene, subject, mood, or style and bring it to life')}</p>
      <Button variant="plain" className="om-canvas-pill om-canvas-idea-prompt" aria-label={designImage ? undefined : t('Use prompt')} title={t(idea.prompt)} onClick={() => { trackIdeaClick('use_preset', selected + 1); onPrompt(t(idea.prompt)); }}>
        <RiAddLine size={15} />{t(designImage ? 'Use this example' : idea.title)}
      </Button>
    </>}
  </section> : <section className={`om-scene-guide om-scene-hero${blendGuide ? ' om-image-guide' : ''}`}>
    {blendGuide && <ImageGuideHeading title={t(idea.title)} description={t(idea.prompt)} />}
    <div className="om-scene-hero-stage">
      {scene.id === 'speech'
        ? <blockquote className="om-speech-script"><RiVoiceprintLine size={28} /><p>{t(idea.prompt)}</p></blockquote>
        : <ExampleMedia key={idea.title} example={idea} enabled={active} videoGuide={destination.studio.id === 'cinema' && scene.modality === 'video'} />}
    </div>
    {options.length > 1 && <div className="om-scene-hero-examples" role="group" aria-label={t('Try an idea')}>{options.map((item, index) =>
      <Button variant="plain" key={item.title} aria-label={t(item.title)} aria-pressed={index === selected} onClick={() => { trackIdeaClick('filter', index + 1); setSelected(index); }}>
        <img src={item.poster} alt="" style={{ objectPosition: item.posterPosition }} />
      </Button>)}</div>}
    {!blendGuide && <div className="om-guide-heading">
      <h2 className="om-title">{t(idea.title)}</h2>
      {scene.id !== 'speech' && <p className="om-muted">{t(idea.prompt)}</p>}
    </div>}
    <Button variant="plain" className="om-canvas-pill om-canvas-idea-prompt" title={t(idea.prompt)} onClick={() => { trackIdeaClick('use_preset', selected + 1); onPrompt(t(idea.prompt)); }}>
      <RiAddLine size={15} />{t('Use this example')}
    </Button>
  </section>;
}
