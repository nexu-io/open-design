import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useI18n } from '../i18n/I18n';
import { reportAdsClick } from './adsTracking';

type SlotMeta = {
  labelKey: string;
  ratio: string;
};

type KitCase = {
  id: string;
  labelKey: string;
  sourceLabelKey?: string;
  srcImg: string;
  video?: string;
  videoPoster?: string;
  reelImg?: string;
  pdpImg?: string;
  pdpVideo?: string;
  pdpPoster?: string;
  bannerImg: string;
  feedImg: string;
  shelfImg: string;
  infoImg: string;
  slotMeta?: readonly [SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta];
};

const AUTO_CYCLE_MS = 4500;

export const KIT_CASES: readonly KitCase[] = [
  {
    id: 'white-musk',
    labelKey: 'White Musk Lotion',
    srcImg: 'https://r.open-design.ai/files/c9e421b9dd8c156c04997ea706b2851f9abdb4f781c856cda738774463389bad',
    video: 'https://r.open-design.ai/files/7591d439da0258f4d9efefc4fb1b11fa3366cede8e9d4e4a9162d0e6c9c8d603',
    videoPoster: 'https://r.open-design.ai/files/689995a547bc0eb8ae3e134e675c4920735d3480f064d7026a99d64458c2ba42',
    pdpImg: 'https://r.open-design.ai/files/a54153128d1074288dca239f934df4ed0e0a324e71fd5eecbb62d50bb66e6b3e',
    bannerImg: 'https://r.open-design.ai/files/8e7bc4633caff3113535afa115187afd7a436bca0d8b0b06ab522100736c901e',
    feedImg: 'https://r.open-design.ai/files/c4d5fc712e71cad9443b88630ce8e3e34c774cdcee5812ace0c9444dfc3bec81',
    shelfImg: 'https://r.open-design.ai/files/b249d639f27d19c509a3a87896559994566f4f63147351b2d6855dd6105bded8',
    infoImg: 'https://r.open-design.ai/files/56d2bfc38b173d8ce19681966fa378543e18b20923b325fd2c1d7e15722c0188',
  },
  {
    id: 'bo-h100',
    labelKey: 'Beoplay H100',
    srcImg: 'https://r.open-design.ai/files/13f8262ce2590864d67854f9d72a8e5c608588911206f031d9dfb1fce38a5a8d',
    reelImg: 'https://r.open-design.ai/files/361d1c828fd67fe5cb127ea27318e71de0dcadbb11e593c8f8b3b0f73533be02',
    pdpVideo: 'https://r.open-design.ai/files/57624a59b2daf9108c0b78150d3659007b17ae9905f60d7a4fa295227a1d82f0',
    pdpPoster: 'https://r.open-design.ai/files/f744d0a20d94313b3cf70df7098831be9b3ce273bc54d3fa5b6c5316d265a142',
    bannerImg: 'https://r.open-design.ai/files/6db1a28e797bc1c45f255efde032bce1e809eda467152d82313a6f7341c5b21e',
    feedImg: 'https://r.open-design.ai/files/aec41710b56ef77fd403f6370b6ba28188ea316f55e2df74c7ac2fff2ac232eb',
    shelfImg: 'https://r.open-design.ai/files/a3af699043ac6a6d031b1f6a7854483acc0908f1ad54ef48dbb4745324a5ab5c',
    infoImg: 'https://r.open-design.ai/files/6803398da27b5ffa9cbce96fef229edae88357b5a924c43d7656b9ac1c54f1d7',
  },
  {
    id: 'atelier-nom-jacket',
    labelKey: 'Chore 04 Jacket',
    srcImg: 'https://r.open-design.ai/files/7191f720d86dca47bfdf8e7308d5d6ac74a382d7884a6eb5675735130f11751d',
    video: 'https://r.open-design.ai/files/19a66f44842c12095318dc506b81bb8a2d596f693551712040d44704b58f7577',
    videoPoster: 'https://r.open-design.ai/files/a9dc7ced843bff9a2f8cd6eae0774381d80164fcaeede1fbe7cd9b023682d414',
    pdpImg: 'https://r.open-design.ai/files/36002eaf821a944dc7eb1ce4e0b274f631865b04d0bff60f65db601dc1a6d49f',
    bannerImg: 'https://r.open-design.ai/files/17e6e6e5b9072d0a5409c09058d45c6797be01f434a643a942e2c5de59f4162c',
    feedImg: 'https://r.open-design.ai/files/9b5828262c8f554e726bb4cef727acfc7a1429d4a89fccd1d5295e51fb3202d4',
    shelfImg: 'https://r.open-design.ai/files/7cb531275291cee53b0ab7c16b10a3678305b8ef4715751a2ecdbb185cc71108',
    infoImg: 'https://r.open-design.ai/files/3d345fd2126499109f5e2cbf706960b794a826903aeab998979bed490814a9a3',
  },
];

const prewarmedImageUrls = new Set<string>();

function getIdlePrewarmUrls(): string[] {
  const urls: string[] = [];
  for (const item of KIT_CASES.slice(1)) {
    for (const url of [
      item.reelImg,
      item.videoPoster,
      item.pdpImg,
      item.pdpPoster,
      item.bannerImg,
      item.feedImg,
      item.shelfImg,
      item.infoImg,
    ]) {
      if (url) urls.push(url);
    }
  }
  return urls;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const DEFAULT_SLOT_META: readonly [SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta] = [
  { labelKey: 'TikTok Reel', ratio: '9:16' },
  { labelKey: 'Storefront PDP', ratio: '16:9' },
  { labelKey: 'X / Email Banner', ratio: '1.91:1' },
  { labelKey: 'IG / Meta Feed', ratio: '4:5' },
  { labelKey: 'Shelf Main Shot', ratio: '1:1' },
  { labelKey: 'Feature Callout', ratio: '1:1' },
];

const APPAREL_SLOT_META: readonly [SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta] = [
  { labelKey: 'UGC Try-On Reel', ratio: '9:16' },
  { labelKey: 'Storefront PDP', ratio: '16:9' },
  { labelKey: 'Campaign Banner', ratio: '21:9' },
  { labelKey: 'IG Lookbook', ratio: '4:5' },
  { labelKey: 'Studio Flat-Lay', ratio: '1:1' },
  { labelKey: 'Craft Detail', ratio: '1:1' },
];

const TECH_SLOT_META: readonly [SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta, SlotMeta] = [
  { labelKey: 'Mobile Page', ratio: '9:16' },
  { labelKey: 'Launch Film', ratio: '16:9' },
  { labelKey: 'Editorial Banner', ratio: '21:9' },
  { labelKey: 'IG Feed · Ad', ratio: '4:5' },
  { labelKey: 'Product Ad', ratio: '1:1' },
  { labelKey: 'Acoustic Specs', ratio: '1:1' },
];

export function AdsHeroKitStage({
  active = true,
  onActiveCaseChange,
}: {
  active?: boolean;
  onActiveCaseChange?: (caseId: string) => void;
}) {
  const { t } = useI18n();

  const [caseIdx, setCaseIdx] = useState(0);
  const [introExpanded, setIntroExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dockHovered, setDockHovered] = useState(false);
  const [fading, setFading] = useState(false);
  const stageBlockRef = useRef<HTMLDivElement | null>(null);
  const activeProgRef = useRef<HTMLElement | null>(null);
  const reelVideoRef = useRef<HTMLVideoElement | null>(null);
  const pdpVideoRef = useRef<HTMLVideoElement | null>(null);
  const fadeTimerRef = useRef<number | null>(null);

  const expanded = introExpanded || hovered || pinned;
  const activeCase = KIT_CASES[caseIdx] ?? KIT_CASES[0];
  const reducedMotion = prefersReducedMotion();
  const shouldAutoPlayVideo = active && !reducedMotion;
  const heroFetchPriority = active ? 'high' : 'low';

  useEffect(() => {
    onActiveCaseChange?.(activeCase.id);
  }, [activeCase.id, onActiveCaseChange]);

  // Auto-unfold smoothly whenever entering / switching into Ads Studio
  useEffect(() => {
    if (!active) {
      setIntroExpanded(false);
      setHovered(false);
      setPinned(false);
      return;
    }
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(
      () => {
        setIntroExpanded(true);
      },
      reducedMotion ? 0 : 220,
    );
    return () => window.clearTimeout(timer);
  }, [active]);

  // Once the user takes an active action (pointer outside stage, scroll, typing), hand control back to hover
  useEffect(() => {
    if (!introExpanded) return;
    const releaseIntro = () => setIntroExpanded(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && stageBlockRef.current?.contains(target)) return;
      releaseIntro();
    };
    const onKeyDown = () => releaseIntro();
    const onScroll = () => releaseIntro();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [introExpanded]);

  const slotMeta =
    activeCase.slotMeta ??
    (activeCase.id === 'atelier-nom-jacket'
      ? APPAREL_SLOT_META
      : activeCase.id === 'bo-h100'
        ? TECH_SLOT_META
        : DEFAULT_SLOT_META);

  useEffect(() => {
    if (!pinned) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinned]);

  const transitionToCase = useCallback((nextIdx: number) => {
    const safeIdx = (nextIdx + KIT_CASES.length) % KIT_CASES.length;
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    setFading(true);
    fadeTimerRef.current = window.setTimeout(() => {
      setCaseIdx(safeIdx);
      setFading(false);
      fadeTimerRef.current = null;
    }, 115);
  }, []);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  // Pause/resume hero showcase videos across route activation and tab visibility changes
  useEffect(() => {
    const syncPlayback = () => {
      for (const videoEl of [reelVideoRef.current, pdpVideoRef.current]) {
        if (!videoEl) continue;
        if (!shouldAutoPlayVideo || document.hidden) {
          videoEl.pause();
        } else {
          const playAttempt = videoEl.play();
          if (playAttempt && typeof playAttempt.catch === 'function') {
            playAttempt.catch(() => {
              // fail-open: browser autoplay policy or background-tab suspension may reject decorative hero video playback
            });
          }
        }
      }
    };

    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    return () => {
      document.removeEventListener('visibilitychange', syncPlayback);
    };
  }, [shouldAutoPlayVideo, activeCase.video, activeCase.pdpVideo]);

  // Gently pre-warm Case 2/3 WebP images and posters during browser idle time (never videos)
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;

    let idleHandle: number | null = null;
    const warmStaticImages = () => {
      for (const url of getIdlePrewarmUrls()) {
        if (prewarmedImageUrls.has(url)) continue;
        prewarmedImageUrls.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    };

    const delayTimer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleHandle = window.requestIdleCallback(warmStaticImages, { timeout: 2500 });
      } else {
        warmStaticImages();
      }
    }, 1500);

    return () => {
      window.clearTimeout(delayTimer);
      if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [active]);

  // Quiet auto-cycle while stacked; pauses immediately when inactive, expanded, hovering, or tab hidden
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (prefersReducedMotion()) return;

    if (!active || expanded || dockHovered) {
      if (activeProgRef.current) activeProgRef.current.style.transform = 'scaleX(0)';
      return;
    }

    let rafId = 0;
    let startTime = performance.now();

    const tick = (now: number) => {
      rafId = 0;
      if (document.hidden) return;
      const ratio = Math.min(1, (now - startTime) / AUTO_CYCLE_MS);
      if (activeProgRef.current) {
        activeProgRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
      if (ratio >= 1) {
        transitionToCase(caseIdx + 1);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const syncCycle = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        startTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    document.addEventListener('visibilitychange', syncCycle);
    syncCycle();
    return () => {
      document.removeEventListener('visibilitychange', syncCycle);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [active, caseIdx, expanded, dockHovered, transitionToCase]);

  const handleEnter = () => {
    setIntroExpanded(false);
    setHovered(true);
  };
  const handleLeave = () => {
    setIntroExpanded(false);
    setHovered(false);
  };
  const handlePinFromMaterial = () => {
    setIntroExpanded(false);
    if (!pinned) {
      reportAdsClick('ads_hero', 'expand_preview', { filterValue: activeCase.id });
    }
    setPinned(true);
  };
  const handleCollapsePinned = () => {
    setIntroExpanded(false);
    setPinned(false);
    setHovered(false);
    reportAdsClick('ads_hero', 'restore_preview', { filterValue: activeCase.id });
  };

  return (
    <div ref={stageBlockRef} className="om-kit-stage-block">
      <div className="om-kit-stage-scaler">
        <div
          className="om-kit-stage"
          data-phase={expanded ? 'expanded' : 'stacked'}
          data-pinned={pinned ? 'true' : undefined}
          role="region"
          aria-label={t('6-piece full-channel marketing kit showcase')}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
        >
          <div className={`om-kit-inner${fading ? ' is-fading' : ''}`}>
            <div className="om-kit-source-mini" onClick={handlePinFromMaterial}>
              <div className="om-kit-source-chip">
                <div className="om-kit-source-thumb">
                  <img
                    src={activeCase.srcImg}
                    alt=""
                    decoding="async"
                    fetchPriority={heroFetchPriority}
                    draggable={false}
                  />
                </div>
                <span className="om-kit-source-lbl">
                  {t(activeCase.sourceLabelKey ?? 'Source photo')}
                </span>
              </div>
              <div className="om-kit-mini-arrow" aria-hidden="true">→</div>
            </div>

            <div className="om-kit-deck">
              <div className="om-kit-piece" data-slot="0" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  {activeCase.video ? (
                    <video
                      ref={reelVideoRef}
                      key={activeCase.video}
                      src={activeCase.video}
                      poster={activeCase.videoPoster}
                      autoPlay={shouldAutoPlayVideo}
                      loop
                      muted
                      playsInline
                      preload={active ? 'metadata' : 'none'}
                    />
                  ) : (
                    <img
                      src={activeCase.reelImg}
                      alt=""
                      decoding="async"
                      fetchPriority={heroFetchPriority}
                      draggable={false}
                    />
                  )}
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[0].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[0].ratio}</span>
                </div>
              </div>

              <div className="om-kit-piece" data-slot="1" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  {activeCase.pdpVideo ? (
                    <video
                      ref={pdpVideoRef}
                      key={activeCase.pdpVideo}
                      src={activeCase.pdpVideo}
                      poster={activeCase.pdpPoster}
                      autoPlay={shouldAutoPlayVideo}
                      loop
                      muted
                      playsInline
                      preload={active ? 'metadata' : 'none'}
                    />
                  ) : (
                    <img
                      src={activeCase.pdpImg}
                      alt=""
                      decoding="async"
                      fetchPriority={heroFetchPriority}
                      draggable={false}
                    />
                  )}
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[1].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[1].ratio}</span>
                </div>
              </div>

              <div className="om-kit-piece" data-slot="2" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  <img
                    src={activeCase.bannerImg}
                    alt=""
                    decoding="async"
                    fetchPriority={heroFetchPriority}
                    draggable={false}
                  />
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[2].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[2].ratio}</span>
                </div>
              </div>

              <div className="om-kit-piece" data-slot="3" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  <img
                    src={activeCase.feedImg}
                    alt=""
                    decoding="async"
                    fetchPriority={heroFetchPriority}
                    draggable={false}
                  />
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[3].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[3].ratio}</span>
                </div>
              </div>

              <div className="om-kit-piece" data-slot="4" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  <img
                    src={activeCase.shelfImg}
                    alt=""
                    decoding="async"
                    fetchPriority={heroFetchPriority}
                    draggable={false}
                  />
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[4].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[4].ratio}</span>
                </div>
              </div>

              <div className="om-kit-piece" data-slot="5" onClick={handlePinFromMaterial}>
                <div className="om-kit-media-box">
                  <img
                    src={activeCase.infoImg}
                    alt=""
                    decoding="async"
                    fetchPriority={heroFetchPriority}
                    draggable={false}
                  />
                </div>
                <div className="om-kit-piece-meta">
                  <span className="om-kit-ch">{t(slotMeta[5].labelKey)}</span>
                  <span className="om-kit-ratio">{slotMeta[5].ratio}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="om-kit-stack-hint" aria-hidden="true">
            {t('Hover to unfold')}
          </div>

          {pinned && (
            <Button
              variant="plain"
              type="button"
              className="om-kit-collapse-btn"
              onClick={event => {
                event.stopPropagation();
                handleCollapsePinned();
              }}
            >
              {t('Collapse')}
            </Button>
          )}
        </div>
      </div>

      {/* Micro Product Thumbnail Dock + Quiet Auto-Cycle Progress */}
      <Tabs
        variant="text"
        size="mini"
        value={activeCase.id}
        onValueChange={next => {
          const nextIdx = KIT_CASES.findIndex(item => item.id === String(next));
          if (nextIdx >= 0 && nextIdx !== caseIdx) {
            reportAdsClick('ads_hero', 'slide_select', { filterValue: KIT_CASES[nextIdx]!.id, position: nextIdx });
            transitionToCase(nextIdx);
          }
        }}
        className="contents"
      >
        <TabsList
          className="om-kit-thumb-dock"
          aria-label={t('Switch sample kit')}
          activateOnFocus={false}
          onMouseEnter={() => setDockHovered(true)}
          onMouseLeave={() => setDockHovered(false)}
        >
          {KIT_CASES.map((item, idx) => {
            const isActive = idx === caseIdx;
            const label = t(item.labelKey);
            return (
              <TabsTrigger
                key={item.id}
                value={item.id}
                className="om-kit-thumb-btn"
                aria-label={label}
                data-active={isActive ? 'true' : undefined}
              >
                <span className="om-kit-thumb-img">
                  <img
                    src={item.srcImg}
                    alt=""
                    decoding="async"
                    fetchPriority={isActive && active ? 'high' : 'low'}
                    draggable={false}
                  />
                </span>
                <span className="om-kit-thumb-tip" aria-hidden="true">{label}</span>
                <span className="om-kit-thumb-prog" aria-hidden="true">
                  <i ref={isActive ? activeProgRef : undefined} />
                </span>
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>
    </div>
  );
}
