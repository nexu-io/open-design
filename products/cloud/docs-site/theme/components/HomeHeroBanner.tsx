import React from 'react';
import { Link } from '@rspress/core/theme-original';
import { openPlatformDrawer } from './DetailDrawer';
import { MATRIX_PLATFORMS, SpriteIcon, ledger } from './shared';

interface HeroSlide {
  id: string;
  src: string;
  label: string;
  width: number;
  height: number;
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'diorama',
    src: '/hero/sdk-hero-slide-1.webp',
    label: '等距游戏微缩积木',
    width: 860,
    height: 768,
  },
  {
    id: 'ribbon',
    src: '/hero/sdk-hero-slide-2.webp',
    label: '水彩蓝图与棱镜核心',
    width: 860,
    height: 768,
  },
  {
    id: 'island',
    src: '/hero/sdk-hero-slide-3.webp',
    label: '模块化沙盘浮岛',
    width: 880,
    height: 768,
  },
];

const FEATURED_CHANNELS: Array<{ id: string; label: string }> = [
  { id: 'telegram', label: 'Telegram' },
  { id: 'discord', label: 'Discord' },
  { id: 'itch', label: 'itch.io' },
  { id: 'taptap', label: 'TapTap' },
  { id: 'wechat', label: '微信' },
  { id: 'douyin', label: '抖音' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'qq', label: 'QQ' },
];

const AUTOPLAY_MS = 5200;
const TRANSITION_MS = 820;

/** Editorial Ink & Water hero banner with multi-plane parallax carousel on `/`. */
export function HomeHeroBanner() {
  const heroRef = React.useRef<HTMLElement | null>(null);
  const [activeIdx, setActiveIdx] = React.useState(0);
  const activeIdxRef = React.useRef(0);
  const [prevIdx, setPrevIdx] = React.useState<number | null>(null);
  const [dir, setDir] = React.useState<1 | -1>(1);
  const [hoverPaused, setHoverPaused] = React.useState(false);
  const [focusPaused, setFocusPaused] = React.useState(false);
  const [reducedMotion, setReducedMotion] = React.useState(false);
  const leaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const paused = hoverPaused || focusPaused;

  const channelCount = MATRIX_PLATFORMS.length;
  const moduleCount = ledger.modules.length;

  const featuredItems = React.useMemo(
    () =>
      FEATURED_CHANNELS.map((entry) => {
        const plat = MATRIX_PLATFORMS.find((p) => p.id === entry.id);
        return plat && plat.icon ? { id: plat.id, label: entry.label, icon: plat.icon } : null;
      }).filter((item): item is { id: string; label: string; icon: string } => item !== null),
    [],
  );

  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  const goToSlide = React.useCallback(
    (nextIdx: number, explicitDir?: 1 | -1) => {
      const current = activeIdxRef.current;
      const target = (nextIdx + HERO_SLIDES.length) % HERO_SLIDES.length;
      if (target === current) return;
      activeIdxRef.current = target;
      setPrevIdx(current);
      setDir(explicitDir ?? (target > current ? 1 : -1));
      setActiveIdx(target);
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = setTimeout(() => setPrevIdx(null), TRANSITION_MS);
    },
    [],
  );

  React.useEffect(() => {
    return () => {
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (paused || reducedMotion) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      goToSlide(activeIdxRef.current + 1, 1);
    }, AUTOPLAY_MS);
    return () => clearInterval(timer);
  }, [paused, reducedMotion, goToSlide]);

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (reducedMotion || e.pointerType !== 'mouse') return;
    const el = heroRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    el.style.setProperty('--od-px', nx.toFixed(3));
    el.style.setProperty('--od-py', ny.toFixed(3));
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse') setHoverPaused(true);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse') setHoverPaused(false);
    const el = heroRef.current;
    if (!el) return;
    el.style.setProperty('--od-px', '0');
    el.style.setProperty('--od-py', '0');
  };

  const scrollToMatrix = () => {
    const target = document.querySelector('.od-matrix-wrap');
    target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <section
      ref={heroRef}
      className="od-hero"
      data-motion-ui=""
      data-theme="light"
      aria-label="OpenDesign Game SDK 概览"
      style={{ '--od-slide-offset': String(activeIdx - 1) } as React.CSSProperties}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onFocus={() => setFocusPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusPaused(false);
      }}
    >
      {/* Fixed warm-ivory cotton paper ground */}
      <img
        className="od-hero__paper"
        src="/hero/sdk-hero-paper.webp"
        alt=""
        aria-hidden="true"
        width={1280}
        height={512}
        loading="eager"
      />

      {/* Mid-depth parallax pigment wash */}
      <div className="od-hero__wash" aria-hidden="true" />

      {/* Right-side decorative parallax artwork carousel (3 watercolor game-block illustrations) */}
      <div className="od-hero__stage" aria-hidden="true">
        <div className="od-hero__stage-inner">
          {HERO_SLIDES.map((slide, idx) => {
            const isActive = idx === activeIdx;
            const isLeaving = idx === prevIdx;
            const stateClass = isActive
              ? prevIdx !== null
                ? dir === 1
                  ? 'is-active is-enter-next'
                  : 'is-active is-enter-prev'
                : 'is-active'
              : isLeaving
                ? dir === 1
                  ? 'is-leaving-next'
                  : 'is-leaving-prev'
                : 'is-idle';
            return (
              <img
                key={slide.id}
                className={`od-hero__slide ${stateClass}`}
                src={slide.src}
                alt=""
                aria-hidden={!isActive}
                width={slide.width}
                height={slide.height}
                loading="eager"
                decoding="async"
                draggable={false}
              />
            );
          })}
        </div>
      </div>

      <div className="od-hero__veil" aria-hidden="true" />

      <div className="od-hero__body">
        <div className="od-hero__content">
          <div className="od-hero__brand">
            <img
              className="od-hero__logo"
              src="/design-system/opendesign-dark.svg"
              alt="OpenDesign"
              height={20}
            />
            <span className="od-hero__sep" aria-hidden="true" />
            <span className="od-hero__product">Game SDK</span>
            <span className="od-hero__ver">v{ledger.meta.version}</span>
          </div>

          <p className="od-hero__title">
            一套统一接口，
            <span className="od-hero__title-accent">发布到全球游戏平台</span>
          </p>

          <p className="od-hero__sub">
            用自然语言让 Super Agent 接入 <code>{ledger.meta.globalName}</code>，
            <br className="od-hero__br" />
            自动处理广告、存档与生命周期，一键导出至多端渠道。
          </p>

          <div className="od-hero__tags">
            <span className="od-hero__tag">自动注入桥接</span>
            <span className="od-hero__tag">{moduleCount} 大能力模块</span>
            <span className="od-hero__tag">{channelCount} 个目标渠道</span>
            <span className="od-hero__tag">AI 友好文档</span>
          </div>

          <div className="od-hero__actions">
            <Link className="od-btn od-btn--primary" href="/quickstart">
              <span>快速开始</span>
              <SpriteIcon name="ri-arrow-right-line" size={14} />
            </Link>
            <Link className="od-btn od-hero__btn-secondary" href="/api">
              <span>查看 API 参考</span>
            </Link>
          </div>
        </div>

        {/* Single-row channel strip (no label above) + quiet parallax slide dots */}
        <div className="od-hero__footer">
          <div className="od-hero__channels" aria-label="支持的分发渠道">
            {featuredItems.map((ch) => (
              <button
                key={ch.id}
                type="button"
                className="od-hero__ch"
                onClick={() => openPlatformDrawer(ch.id)}
                title={`查看 ${ch.label} 发布说明`}
              >
                <img src={ch.icon} alt="" aria-hidden="true" width={14} height={14} />
                <span>{ch.label}</span>
              </button>
            ))}
            <span className="od-hero__ch-sep" aria-hidden="true" />
            <button type="button" className="od-hero__ch-more" onClick={scrollToMatrix}>
              等 {channelCount} 个渠道
            </button>
          </div>

          <div className="od-hero__dots" role="group" aria-label="切换插画">
            {HERO_SLIDES.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                className={`od-hero__dot ${idx === activeIdx ? 'is-active' : ''}`}
                aria-pressed={idx === activeIdx}
                aria-label={`切换到第 ${idx + 1} 张插画：${slide.label}`}
                title={slide.label}
                onClick={() => goToSlide(idx, idx > activeIdx ? 1 : -1)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
