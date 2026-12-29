import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { stageFilterBar } from '../utils/stageFilterBar';
import { HorizontalRail } from './HorizontalRail';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import {
  CINEMA_TEMPLATE_CATEGORIES,
  cinemaHero,
  cinemaTemplates,
  type CinemaCategoryId,
  type CinemaTemplate,
} from './cinemaTemplates';
import '../../../packages/design-system/studio/discovery.css';
import '../design/design.css';
import './sceneDiscovery.css';
import { RiArrowRightLine } from 'open-design-ui/icons';

type CinemaFilterId = 'all' | 'image-to-video' | CinemaCategoryId;

function CinemaHeroVideo({ src, poster }: { src: string; poster: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setReady(false);
    setFailed(false);
  }, [src]);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed) return;
    void video.play?.()?.catch(() => { /* Static poster remains visible when autoplay is blocked. */ });
    return () => {
      video.pause?.();
    };
  }, [src, failed]);
  if (failed) return null;
  return (
    <video
      ref={ref}
      className="om-cinema-hero-video"
      data-ready={ready || undefined}
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay
      preload="auto"
      aria-hidden="true"
      onCanPlay={() => setReady(true)}
      onPlaying={() => setReady(true)}
      onError={() => setFailed(true)}
    />
  );
}

function CinemaCardPreviewVideo({ src, poster }: { src: string; poster: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed) return;
    void video.play?.()?.catch(() => { /* Static poster remains visible when autoplay is blocked. */ });
    return () => {
      video.pause?.();
    };
  }, [src, failed]);
  if (failed) return null;
  return (
    <video
      ref={ref}
      className="om-cinema-card-video"
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay
      preload="metadata"
      aria-hidden="true"
      onError={() => setFailed(true)}
    />
  );
}

export function CinemaStudioPage({ onTemplate, onStart }: {
  onTemplate: (template: CinemaTemplate, position: number) => void;
  onStart: () => void;
}) {
  const { t, locale } = useI18n();
  const chinese = locale === 'zh-CN';
  const title = t('Cinema Studio');
  const [activeFilter, setActiveFilter] = useState<CinemaFilterId>('all');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(pref.matches);
    pref.addEventListener('change', onChange);
    return () => pref.removeEventListener('change', onChange);
  }, []);

  const filterOptions = useMemo(() => {
    const counts = new Map<CinemaFilterId, number>();
    counts.set('all', cinemaTemplates.length);
    let i2vCount = 0;
    for (const tpl of cinemaTemplates) {
      counts.set(tpl.category, (counts.get(tpl.category) ?? 0) + 1);
      if (tpl.scene === 'image-to-video') i2vCount += 1;
    }
    counts.set('image-to-video', i2vCount);
    return [
      { id: 'all' as const, label: t('All'), count: counts.get('all') ?? 0 },
      ...CINEMA_TEMPLATE_CATEGORIES.map(cat => ({
        id: cat.id as CinemaFilterId,
        label: t(cat.en),
        count: counts.get(cat.id) ?? 0,
      })),
      { id: 'image-to-video' as const, label: t('Image to video'), count: counts.get('image-to-video') ?? 0 },
    ];
  }, [t]);

  const visibleTemplates = useMemo(() => {
    if (activeFilter === 'all') return cinemaTemplates;
    if (activeFilter === 'image-to-video') {
      return cinemaTemplates.filter(tpl => tpl.scene === 'image-to-video');
    }
    return cinemaTemplates.filter(tpl => tpl.category === activeFilter);
  }, [activeFilter]);

  return <main className="om-explore om-cinema-home" aria-label={title}>
    <div className="om-discovery-page">
      <section className="om-discovery-hero" aria-labelledby="cinema-studio-title">
        <img src={cinemaHero.poster} alt="" referrerPolicy="no-referrer" />
        {!reducedMotion && <CinemaHeroVideo src={cinemaHero.video} poster={cinemaHero.poster} />}
        <div className="om-discovery-hero-copy">
          <h1 id="cinema-studio-title">{title}</h1>
          <p>{chinese ? '从一个镜头开始。选择模板，用提示词或首帧把画面动起来。' : 'Start with a shot. Use a template to bring a prompt or a first frame to life.'}</p>
          <Button variant="plain" className="om-button om-cinema-hero-cta h-auto" data-primary="media" onClick={() => {
            trackV2ElementClicked(
              { page: 'studio', scene: 'video', area: 'cinema_hero', element: 'create' },
              { studio: 'motion', workType: 'motion' },
            );
            onStart();
          }}>
            <span>{t('Create video')}</span><RiArrowRightLine size={18} />
          </Button>
        </div>
      </section>

      <section className="om-studio-template-shelf" data-studio="cinema" aria-labelledby="cinema-templates-title">
        <header>
          <div className="om-studio-template-heading">
            <h2 className="om-title" id="cinema-templates-title">{t('Templates')}</h2>
            <span className="om-cinema-template-count">{visibleTemplates.length}</span>
          </div>
        </header>
        <div ref={stageFilterBar} className="om-cinema-toolbar" data-pin-on-overlap="">
          <HorizontalRail label="Filter cinema templates" className="om-category-strip"
            viewportClassName="om-category-strip-viewport" selection={activeFilter} plainArrows>
            <div className="om-cinema-filter-bar" role="tablist" aria-label={t('Filter cinema templates')}>
              {filterOptions.map(option => {
                const selected = activeFilter === option.id;
                return (
                  <Button
                    key={option.id}
                    type="button"
                    variant="plain"
                    role="tab"
                    aria-selected={selected}
                    className="om-cinema-filter-pill h-auto"
                    data-active={selected || undefined}
                    onClick={() => {
                      trackV2ElementClicked(
                        {
                          page: 'studio',
                          scene: 'video',
                          area: 'cinema_hero',
                          element: 'filter',
                          option_value: sanitizeSnakeEnum(option.id),
                        },
                        { studio: 'motion', workType: 'motion' },
                      );
                      setActiveFilter(option.id);
                    }}
                  >
                    <span>{option.label}</span>
                    <span className="om-cinema-filter-count">{option.count}</span>
                  </Button>
                );
              })}
            </div>
          </HorizontalRail>
        </div>
        <div className="om-studio-template-grid">
          {visibleTemplates.map((template, position) => {
            const copy = chinese ? template.zh : template.en;
            const mode = t(template.scene === 'text-to-video' ? 'Create video' : 'Image to video');
            const playingVideo = Boolean(template.video && hoveredId === template.id && !reducedMotion);
            return <Button type="button" key={template.id} variant="plain" className="om-design-card om-design-gallery-card om-cinema-template-card"
              data-template-id={template.id} aria-label={copy.title} aria-describedby={`${template.id}-mode ${template.id}-details ${template.id}-materials`}
              onMouseEnter={() => setHoveredId(template.id)}
              onMouseLeave={() => setHoveredId(prev => (prev === template.id ? null : prev))}
              onFocus={() => setHoveredId(template.id)}
              onBlur={() => setHoveredId(prev => (prev === template.id ? null : prev))}
              onClick={() => onTemplate(template, position + 1)}>
              <span className="om-design-card-thumb">
                <img src={template.poster} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                {playingVideo && template.video && <CinemaCardPreviewVideo src={template.video} poster={template.poster} />}
                <span className="om-design-thumb-badge" id={template.id + '-mode'}>{mode}</span>
                {template.credit && <small className="om-scene-credit">{template.credit}</small>}
              </span>
              <span className="om-design-card-body">
                <strong className="om-design-card-title">{copy.title}</strong>
                <span className="om-design-card-desc" id={template.id + '-details'}>{copy.tag} · {chinese ? '推荐' : 'Recommended'} {template.model.name} · {template.aspect} · {t('{value}s', { value: template.duration })}</span>
                <span className="om-design-card-desc" id={template.id + '-materials'}>{copy.materials}</span>
              </span>
            </Button>;
          })}
        </div>
      </section>
    </div>
  </main>;
}
