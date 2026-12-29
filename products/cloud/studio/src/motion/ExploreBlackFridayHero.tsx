import { Button } from 'open-design-ui/button';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type MutableRefObject,
  type PointerEvent,
} from 'react';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { currentProductId, type ProductId } from '../../../shared/product-identity';
import { useI18n, type Translate } from '../i18n/I18n';
import styles from './ExploreBlackFridayHero.module.css';
import { MODEL_LOGO_ASSETS, type ModelLogoAsset } from './exploreModelLogos';
import { BLACK_FRIDAY_CORRIDOR_ARTWORKS } from './blackFridayCorridorArtworks';
import {
  BLACK_FRIDAY_CAMPAIGN,
  blackFridayHeroActive,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  readBlackFridayHeroCountdown,
} from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import {
  ENTITLEMENT_MODAL_OPEN_EVENT,
  isEntitlementModalOpen,
} from './entitlementModalBus';
import {
  MAGI2_MODAL_OPEN_EVENT,
  isMagi2ModalOpen,
  shouldSkipExploreHeroIntro,
} from './magi2LaunchModalConfig';
import { trackMotion } from './tracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';

const RING_COUNT = 6;
const FOREGROUND_RING_INDEX = RING_COUNT - 2;
const EAGER_RING_THRESHOLD = RING_COUNT - 3;
const SIDE_ROWS = 3;
const BASE_CRUISE_SPEED = 56; // px/sec forward glide along +Z
const AUTO_COLLAPSE_DELAY_MS = 3200; // hold full-screen opening briefly, then glide to reveal Explore cards

// Model names stay identical across locales; keep each one on a single line inside the widely tracked hero copy
const HERO_MODEL_NAMES = ['DeepSeek V4.1 Flash', 'GPT Image 2.0', 'Nano Banana 2', 'Seedream 5.5'] as const;
const HERO_MODEL_NAME_PATTERN = new RegExp(`(${HERO_MODEL_NAMES.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);

/**
 * OpenGame and OpenMotion share this hero. OpenGame leads with games ("Games Unlimited", unlimited game
 * characters, scenes and props) and intentionally omits eligibility, which the pricing page and checkout state.
 * OpenMotion keeps the model-led copy, and only its meta line carries "Go Pro / Go Max only · images need annual".
 */
export function resolveExploreHeroCopy(t: Translate, productId: ProductId = currentProductId()) {
  const shared = {
    sectionLabel: t('Black Friday flagship image 7 days unlimited hero'),
    campaign: 'Black Friday',
    serifLead: '7 Days',
    serifItalic: 'Unlimited',
    offerNote: t('Up to 50% off annual'),
    primaryCta: t('Claim 50% Off'),
    scrollHintAria: t('Collapse hero to explore'),
  };
  if (productId === 'opengame') {
    return {
      ...shared,
      sectionLabel: t('Black Friday game assets 7 days unlimited hero'),
      serifLead: 'Games',
      cnHeadline: t('Unlimited game characters, scenes & props for 7 days'),
      modalities: [
        t('Unlimited GPT Image 2.0, Nano Banana 2 & Seedream 5.5'),
        t('Unlimited DeepSeek V4.1 Flash'),
      ] as readonly string[],
      // OpenGame drops the fine-print line (PM decision 2026-12-01); the CTA still carries the 50% off claim
      offerNote: '',
    };
  }
  return {
    ...shared,
    cnHeadline: t('Unlimited GPT Image 2.0, Nano Banana 2 & Seedream 5.5'),
    modalities: [t('Unlimited DeepSeek V4.1 Flash'), t('Go Pro & Go Max only · images need annual')] as readonly string[],
  };
}

function keepModelNamesTogether(text: string) {
  return text.split(HERO_MODEL_NAME_PATTERN).map((part, idx) =>
    (HERO_MODEL_NAMES as readonly string[]).includes(part)
      ? <span key={idx} className={styles.modelName}>{part}</span>
      : part,
  );
}

type TileSpec = {
  id: string;
  src: string | null;
  logo?: ModelLogoAsset;
  rot?: number;
};

type CorridorRingSpec = {
  index: number;
  eager: boolean;
  left: TileSpec[];
  right: TileSpec[];
  top: TileSpec[];
  bottom: TileSpec[];
};

// Pick exactly `artCount` staggered slot indices out of `slotCount` so every wall has balanced rhythm
function pickArtSlots(slotCount: number, artCount: number, seed: number): Set<number> {
  const chosen = new Set<number>();
  const target = Math.min(slotCount, artCount);
  const start = Math.abs(seed) % slotCount;
  // Golden-ratio-like step coprime to 3, 4, 5, 6, 7 when scanning cyclically
  let cursor = start;
  let guard = 0;
  while (chosen.size < target && guard < slotCount * 4) {
    chosen.add(cursor % slotCount);
    cursor += slotCount === 4 ? 1 : 2;
    if (chosen.size < target && chosen.has(cursor % slotCount)) {
      cursor += 1;
    }
    guard += 1;
  }
  return chosen;
}

function buildCorridorRings(topCols: number, artworks: readonly string[]): CorridorRingSpec[] {
  const artworkCount = artworks.length;
  // Deal front-to-back so the closest foreground rings receive bundled local AVIF/WebP covers first.
  return Array.from({ length: RING_COUNT }, (_, ringIdx) => {
    const distanceFromFront = RING_COUNT - 1 - ringIdx;
    const baseDeckOffset = distanceFromFront * 9;

    // 2 art on left, 2 art on right, 5 art split (2+3 or 3+2) across top & bottom = 9 total per ring
    const topArtCount = ringIdx % 2 === 0 ? 3 : 2;
    const bottomArtCount = 5 - topArtCount;

    // Keep the front-left center tile on the hero foreground ring as a clean model logo tile.
    const leftSlots = ringIdx === FOREGROUND_RING_INDEX ? new Set([0, 2]) : pickArtSlots(SIDE_ROWS, 2, ringIdx * 2 + 1);
    const rightSlots = pickArtSlots(SIDE_ROWS, 2, ringIdx * 2 + 2);
    const topSlots = pickArtSlots(topCols, topArtCount, ringIdx * 3 + 1);
    const bottomSlots = pickArtSlots(topCols, bottomArtCount, ringIdx * 3 + 3);

    const ringDeck = Array.from(
      { length: 9 },
      (_, k) => artworks[(baseDeckOffset + k) % artworkCount] ?? null,
    );

    let cursor = 0;
    let logoCursor = ringIdx * 5;
    const fillWall = (wallIdx: number, count: number, artSlots: Set<number>): TileSpec[] =>
      Array.from({ length: count }, (_, slot) => {
        const src = artSlots.has(slot) ? ringDeck[cursor++] : null;
        if (src) {
          return { id: `${ringIdx}-${wallIdx}-${slot}`, src };
        }
        const logoIndex = logoCursor++;
        return {
          id: `${ringIdx}-${wallIdx}-${slot}`,
          src: null,
          logo: MODEL_LOGO_ASSETS[logoIndex % MODEL_LOGO_ASSETS.length],
          rot: ((logoIndex % 5) - 2) * 4,
        };
      });

    return {
      index: ringIdx,
      eager: ringIdx >= EAGER_RING_THRESHOLD,
      left: fillWall(0, SIDE_ROWS, leftSlots),
      right: fillWall(1, SIDE_ROWS, rightSlots),
      top: fillWall(2, topCols, topSlots),
      bottom: fillWall(3, topCols, bottomSlots),
    };
  });
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function easeOutQuart(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv * inv;
}

function easeOutExpo(t: number): number {
  const c = clamp01(t);
  return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c);
}

/** Isolated countdown clock so 1s ticks and opening digit roll never re-render the 3D corridor. */
const BlackFridayCountdown = memo(function BlackFridayCountdown({
  playing,
  skipIntro = false,
  onExpire,
}: {
  playing: boolean;
  skipIntro?: boolean;
  onExpire?: () => void;
}) {
  const { t } = useI18n();
  const [time, setTime] = useState(() => readBlackFridayHeroCountdown());
  const [displayDigits, setDisplayDigits] = useState<[string, string, string] | null>(null);

  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      if (!blackFridayHeroActive()) { onExpire?.(); return; }
      const next = readBlackFridayHeroCountdown();
      setTime(prev => (prev.datetime === next.datetime ? prev : next));
    };
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [onExpire, playing]);

  // Precision staggered countdown digit roll-in synced with the signature opening sequence
  useEffect(() => {
    if (!playing || skipIntro) {
      setDisplayDigits(null);
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setDisplayDigits(null);
      return;
    }

    const startMs = 660;
    const durationMs = 760;
    const startAt = performance.now();
    let rafId = 0;
    let lastEmit = 0;

    const stepRoll = (now: number) => {
      const elapsed = now - startAt;
      if (elapsed < startMs) {
        if (lastEmit === 0) {
          setDisplayDigits(['00', '00', '00']);
          lastEmit = now;
        }
        rafId = window.requestAnimationFrame(stepRoll);
        return;
      }

      const rel = elapsed - startMs;
      if (rel >= durationMs) {
        setDisplayDigits(null);
        return;
      }

      if (now - lastEmit >= 32) {
        lastEmit = now;
        const live = readBlackFridayHeroCountdown();
        const targets = [Number(live.hours), Number(live.minutes), Number(live.seconds)];
        const ranges = [23, 59, 59];
        const next: [string, string, string] = ['00', '00', '00'];

        for (let idx = 0; idx < 3; idx++) {
          // Stagger lock-in left-to-right: HRS -> MIN -> SEC
          const unitEnd = durationMs * (0.64 + idx * 0.18);
          const p = clamp01(rel / unitEnd);
          if (p >= 1) {
            next[idx] = String(targets[idx]).padStart(2, '0');
          } else {
            const eased = easeOutQuart(p);
            const spinOffset = Math.round((1 - eased) * (ranges[idx] + 18 + idx * 7));
            const val = (targets[idx] + spinOffset) % (ranges[idx] + 1);
            next[idx] = String(val).padStart(2, '0');
          }
        }
        setDisplayDigits(next);
      }

      rafId = window.requestAnimationFrame(stepRoll);
    };

    rafId = window.requestAnimationFrame(stepRoll);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, skipIntro]);

  const countdownAria = t('Black Friday round ends in {hours} hours {minutes} minutes {seconds} seconds', {
    hours: time.hours,
    minutes: time.minutes,
    seconds: time.seconds,
  });

  const segments = [
    { key: 'hours', value: displayDigits ? displayDigits[0] : time.hours, label: 'HRS' },
    { key: 'minutes', value: displayDigits ? displayDigits[1] : time.minutes, label: 'MIN' },
    { key: 'seconds', value: displayDigits ? displayDigits[2] : time.seconds, label: 'SEC' },
  ] as const;

  return (
    <time
      className={styles.thinClockRow}
      dateTime={time.datetime}
      role="timer"
      aria-live="off"
      aria-label={countdownAria}
    >
      {segments.map((seg, idx) => (
        <div key={seg.key} className={styles.thinClockItem}>
          <div className={styles.thinClockUnit}>
            <span className={styles.thinClockDigits}>{seg.value}</span>
            <span className={styles.thinClockLabel} aria-hidden="true">{seg.label}</span>
          </div>
          {idx < segments.length - 1 && (
            <span className={styles.thinClockColon} aria-hidden="true">
              <span className={styles.thinColonSq} />
              <span className={styles.thinColonSq} />
            </span>
          )}
        </div>
      ))}
    </time>
  );
});

const CorridorStage = memo(function CorridorStage({
  rings,
  stageRef,
  cameraRef,
  ringRefs,
  wallRefs,
  onTileHoverChange,
}: {
  rings: readonly CorridorRingSpec[];
  stageRef: MutableRefObject<HTMLDivElement | null>;
  cameraRef: MutableRefObject<HTMLDivElement | null>;
  ringRefs: MutableRefObject<(HTMLDivElement | null)[]>;
  wallRefs: MutableRefObject<(HTMLDivElement | null)[][]>;
  onTileHoverChange: (hovering: boolean) => void;
}) {
  const handlePointerOver = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    onTileHoverChange(Boolean(target?.closest('[data-corridor-tile]')));
  }, [onTileHoverChange]);

  const handlePointerLeave = useCallback(() => {
    onTileHoverChange(false);
  }, [onTileHoverChange]);

  const renderTile = (tile: TileSpec, eager: boolean) => {
    if (!tile.src) {
      if (tile.logo) {
        return (
          <div key={tile.id} className={styles.tileLogo} data-corridor-tile="logo">
            <div
              className={styles.tileLogoInner}
              style={{ '--tile-rot': `${tile.rot ?? 0}deg` } as CSSProperties}
            >
              <div className={styles.tileLogoBadge}>
                <img
                  className={styles.tileLogoImg}
                  src={tile.logo.src}
                  alt={tile.logo.label}
                  draggable={false}
                  decoding="async"
                />
              </div>
              <span className={styles.tileLogoName}>{tile.logo.label}</span>
            </div>
          </div>
        );
      }
      return <div key={tile.id} className={styles.tileVoid} />;
    }
    return (
      <div key={tile.id} className={styles.tileArt} data-corridor-tile="art">
        <img
          src={tile.src}
          alt=""
          draggable={false}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority="low"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.style.display = 'none'; }}
        />
      </div>
    );
  };

  const setWallRef = (ringIdx: number, wallIdx: number) => (el: HTMLDivElement | null) => {
    let row = wallRefs.current[ringIdx];
    if (!row) {
      row = [null, null, null, null];
      wallRefs.current[ringIdx] = row;
    }
    row[wallIdx] = el;
  };

  return (
    <div
      ref={stageRef}
      className={styles.corridorStage}
      aria-hidden="true"
      onPointerOver={handlePointerOver}
      onPointerLeave={handlePointerLeave}
    >
      <div ref={cameraRef} className={styles.corridorCamera}>
        {rings.map((ring, idx) => (
          <div
            key={ring.index}
            ref={el => {
              ringRefs.current[idx] = el;
            }}
            className={styles.ring}
          >
            <div ref={setWallRef(idx, 0)} className={`${styles.wall} ${styles.wallLeft}`}>
              {ring.left.map(tile => renderTile(tile, ring.eager))}
            </div>
            <div ref={setWallRef(idx, 1)} className={`${styles.wall} ${styles.wallRight}`}>
              {ring.right.map(tile => renderTile(tile, ring.eager))}
            </div>
            <div ref={setWallRef(idx, 2)} className={`${styles.wall} ${styles.wallTop}`}>
              {ring.top.map(tile => renderTile(tile, ring.eager))}
            </div>
            <div ref={setWallRef(idx, 3)} className={`${styles.wall} ${styles.wallBottom}`}>
              {ring.bottom.map(tile => renderTile(tile, ring.eager))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});

/**
 * `onMarkCheckoutReturn` is supplied by the Explore owner that stays mounted outside React 19.2
 * `<Activity>`, so a claim made here still refreshes after Explore is hidden. Without it the hero
 * owns its own listener, which keeps standalone usage and tests working.
 */
export function ExploreBlackFridayHero({ active = true, onExpire, onMarkCheckoutReturn }: {
  active?: boolean;
  onExpire?: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
} = {}) {
  const { locale, t } = useI18n();
  const script = locale.startsWith('zh') ? 'zh' : (locale === 'ja' || locale === 'ko') ? 'cjk' : 'latin';
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [startedCollapsed] = useState(() => (
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
    shouldSkipExploreHeroIntro()
  ));
  const [magi2ModalOpen, setMagi2ModalOpen] = useState(() => isMagi2ModalOpen());
  const [entitlementModalOpen, setEntitlementModalOpen] = useState(() => isEntitlementModalOpen());
  const blockingModalOpen = magi2ModalOpen || entitlementModalOpen;
  const [collapsed, setCollapsed] = useState(startedCollapsed);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const collapseStartedAtRef = useRef<number | null>(startedCollapsed ? -10_000 : null);
  const [introActivated, setIntroActivated] = useState(() => active);
  const introActivatedRef = useRef(active);
  const [scrolledPastIntro, setScrolledPastIntro] = useState(false);
  const collapseRemainingRef = useRef(AUTO_COLLAPSE_DELAY_MS);
  const ctaEngagedRef = useRef(false);
  const collapseTimerRef = useRef<number | null>(null);
  const collapseTimerStartRef = useRef<number>(0);

  const heroRef = useRef<HTMLElement>(null);
  const heroRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLDivElement>(null);
  const ringRefs = useRef<(HTMLDivElement | null)[]>([]);
  const wallRefs = useRef<(HTMLDivElement | null)[][]>([]);
  const [stageSize, setStageSize] = useState({ width: 1280, height: 660 });
  const [collapsedHeight, setCollapsedHeight] = useState<number | null>(null);
  const introStartRef = useRef<number>(
    (typeof performance !== 'undefined' ? performance.now() : 0) - (startedCollapsed ? 10_000 : 0),
  );

  // Sync with the MAGI-2 launch modal: immediately settle into the compact hero and pause background 3D motion while open.
  useEffect(() => {
    const syncModalOpen = (open: boolean) => {
      setMagi2ModalOpen(open);
      if (open) {
        introStartRef.current = (typeof performance !== 'undefined' ? performance.now() : 0) - 10_000;
        collapseStartedAtRef.current = -10_000;
        setCollapsed(true);
      }
    };
    if (isMagi2ModalOpen()) syncModalOpen(true);
    const onModalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      const open = typeof detail?.open === 'boolean' ? detail.open : isMagi2ModalOpen();
      syncModalOpen(open);
    };
    window.addEventListener(MAGI2_MODAL_OPEN_EVENT, onModalChange);
    return () => window.removeEventListener(MAGI2_MODAL_OPEN_EVENT, onModalChange);
  }, []);

  // Pause background 3D corridor rendering while the entitlement/login modal covers the viewport.
  useEffect(() => {
    const syncEntitlementOpen = (open: boolean) => setEntitlementModalOpen(open);
    syncEntitlementOpen(isEntitlementModalOpen());
    const onEntitlementChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      syncEntitlementOpen(typeof detail?.open === 'boolean' ? detail.open : isEntitlementModalOpen());
    };
    window.addEventListener(ENTITLEMENT_MODAL_OPEN_EVENT, onEntitlementChange);
    return () => window.removeEventListener(ENTITLEMENT_MODAL_OPEN_EVENT, onEntitlementChange);
  }, []);

  // Trigger the full-screen opening choreography the first time Explore actually becomes active,
  // instead of burning through the intro/auto-collapse timer while Explore sits mounted behind another tab.
  useEffect(() => {
    if (!active || introActivatedRef.current) return;
    introActivatedRef.current = true;
    introStartRef.current =
      (typeof performance !== 'undefined' ? performance.now() : 0) - (startedCollapsed ? 10_000 : 0);
    collapseRemainingRef.current = AUTO_COLLAPSE_DELAY_MS;
    setIntroActivated(true);
  }, [active, startedCollapsed]);

  useEffect(() => {
    if (collapsed && collapseStartedAtRef.current === null) {
      collapseStartedAtRef.current = typeof performance !== 'undefined' ? performance.now() : 0;
    }
  }, [collapsed]);

  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || !active) return;
    let inView = true;
    const update = () => setVisible(inView && !document.hidden);
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting;
      update();
    });
    observer?.observe(hero);
    document.addEventListener('visibilitychange', update);
    update();
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, [active]);
  const playing = active && visible && !blockingModalOpen;

  // Interactive physics state kept in refs to avoid React re-renders at 60fps
  const interactionRef = useRef({
    targetPointerX: 0,
    targetPointerY: 0,
    pointerX: 0,
    pointerY: 0,
    boostVelocity: 0,
    hoveringTile: false,
    scrollZ: 0,
  });

  const handleTileHoverChange = useCallback((hovering: boolean) => {
    interactionRef.current.hoveringTile = hovering;
  }, []);

  // Measure the exact compact Spotlight row below so the collapsed Black Friday hero stays large (~64-68% viewport)
  // while keeping the entire row of Spotlight cards 100% visible above the fold with zero bottom clipping.
  useEffect(() => {
    const heroEl = heroRef.current;
    if (!heroEl) return;
    const scroller = heroEl.closest('.om-explore') as HTMLElement | null;
    if (!scroller) return;

    const measure = () => {
      const discovery = scroller.querySelector('.om-discovery-page') as HTMLElement | null;
      const features = discovery?.querySelector('.om-explore-features') as HTMLElement | null;
      const viewportH = scroller.clientHeight;
      if (!discovery || !features || viewportH <= 0) return;

      const discoveryTop = discovery.getBoundingClientRect().top;
      const featuresBottom = features.getBoundingClientRect().bottom;
      const neededBelow = Math.max(0, featuresBottom - discoveryTop) + 16;
      const maxHero = Math.round(viewportH * 0.72);
      const minHero = viewportH < 720 ? 340 : 400;
      const next = Math.max(minHero, Math.min(maxHero, Math.round(viewportH - neededBelow)));
      setCollapsedHeight(prev => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    const features = scroller.querySelector('.om-explore-features');
    if (features) ro.observe(features);
    return () => ro.disconnect();
  }, []);

  const triggerCollapse = () => {
    setCollapsed(true);
  };

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
      const elapsed = performance.now() - collapseTimerStartRef.current;
      collapseRemainingRef.current = Math.max(0, collapseRemainingRef.current - elapsed);
    }
  }, []);

  const scheduleCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current !== null || !active || !introActivated || collapsedRef.current || ctaEngagedRef.current) {
      return;
    }
    const waitMs = Math.max(700, collapseRemainingRef.current);
    collapseRemainingRef.current = waitMs;
    collapseTimerStartRef.current = performance.now();
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null;
      const scroller = heroRef.current?.closest('.om-explore');
      if (scroller && scroller.scrollTop > 20) return;
      setCollapsed(true);
    }, waitMs);
  }, [active, introActivated]);

  // Present full-viewport opening for a few seconds once Explore is active,
  // pausing while hidden or while the user hovers/focuses the CTA so the button never moves away under their cursor.
  useEffect(() => {
    if (!active || !introActivated || collapsed) {
      clearCollapseTimer();
      return;
    }
    scheduleCollapseTimer();
    return clearCollapseTimer;
  }, [active, introActivated, collapsed, clearCollapseTimer, scheduleCollapseTimer]);

  const setCtaEngaged = useCallback((engaged: boolean) => {
    if (ctaEngagedRef.current === engaged) return;
    ctaEngagedRef.current = engaged;
    if (engaged) clearCollapseTimer();
    else scheduleCollapseTimer();
  }, [clearCollapseTimer, scheduleCollapseTimer]);

  // Invalidate cached hero bounds whenever collapse state or container scroll shifts the hero box.
  useEffect(() => {
    heroRectRef.current = null;
    const heroEl = heroRef.current;
    if (!heroEl) return;
    const invalidate = () => { heroRectRef.current = null; };
    const scroller = heroEl.closest('.om-explore') as HTMLElement | null;
    heroEl.addEventListener('transitionend', invalidate);
    scroller?.addEventListener('scroll', invalidate, { passive: true });
    return () => {
      heroEl.removeEventListener('transitionend', invalidate);
      scroller?.removeEventListener('scroll', invalidate);
    };
  }, [collapsed]);

  // If the user manually drags the scrollbar before auto-collapse fires, keep below-the-fold cards at full opacity.
  useEffect(() => {
    if (collapsed) return;
    const scroller = heroRef.current?.closest('.om-explore') as HTMLElement | null;
    if (!scroller) return;
    const onScroll = () => {
      if (scroller.scrollTop > 12) {
        setScrolledPastIntro(true);
      }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [collapsed]);

  // Keep 3D corridor walls flush with viewport corners across resizes.
  // Observe the centered full-height stage rather than the collapsible section
  // so the 3D tunnel never reflows or swaps rings during the height glide.
  useEffect(() => {
    const el = stageRef.current ?? heroRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const width = Math.round(rect.width);
        const height = Math.round(rect.height);
        setStageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
      const heroRect = heroRef.current?.getBoundingClientRect();
      if (heroRect && heroRect.width > 0 && heroRect.height > 0) {
        heroRectRef.current = {
          left: heroRect.left,
          top: heroRect.top,
          width: heroRect.width,
          height: heroRect.height,
        };
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geometry = useMemo(() => {
    const { width, height } = stageSize;
    const tileZ = Math.max(150, Math.round(height / SIDE_ROWS));
    const topCols = Math.max(4, Math.min(7, Math.round(width / tileZ)));
    const perspective = Math.round(Math.max(520, Math.min(width, height) * 0.94));
    const totalDepth = RING_COUNT * tileZ;
    return { width, height, tileZ, topCols, perspective, totalDepth };
  }, [stageSize]);

  const cloud = useCloudDisklessMode();
  const rings = useMemo(() => buildCorridorRings(geometry.topCols, BLACK_FRIDAY_CORRIDOR_ARTWORKS), [geometry.topCols]);

  // 60fps infinite ring-recycling + signature opening camera choreography + mouse parallax + wheel inertia
  useEffect(() => {
    if (!active || !visible) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const { tileZ, totalDepth, perspective: basePerspective } = geometry;
    const zMax = tileZ + 6;
    const zMin = zMax - totalDepth;

    const applyWallOpacity = (ringIdx: number, opacity: number) => {
      const walls = wallRefs.current[ringIdx];
      if (!walls) return;
      const value = opacity.toFixed(3);
      for (let w = 0; w < walls.length; w++) {
        const wall = walls[w];
        if (wall) wall.style.opacity = value;
      }
    };

    const applyStatic = () => {
      if (stageRef.current) {
        stageRef.current.style.perspective = `${basePerspective}px`;
      }
      if (cameraRef.current) {
        cameraRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      for (let i = 0; i < RING_COUNT; i++) {
        const el = ringRefs.current[i];
        if (!el) continue;
        let raw = (tileZ * 0.45 + i * tileZ) % totalDepth;
        if (raw < 0) raw += totalDepth;
        const z = zMin + raw;
        const depthRatio = clamp01((zMax - z) / (totalDepth * 0.9));
        const opacity = clamp01(Math.pow(1 - depthRatio, 1.65));
        el.style.transform = `translate3d(0, 0, ${z.toFixed(2)}px)`;
        applyWallOpacity(i, opacity);
      }
    };

    if (prefersReduced || blockingModalOpen) {
      applyStatic();
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastPerspective = -1;
    let lastCamTransform = '';
    const lastRingOpacity = new Float32Array(RING_COUNT).fill(-1);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const introT = Math.max(0, (now - introStartRef.current) / 1000);

      const state = interactionRef.current;
      const damp = 1 - Math.exp(-6.5 * dt);
      state.pointerX += (state.targetPointerX - state.pointerX) * damp;
      state.pointerY += (state.targetPointerY - state.pointerY) * damp;
      if (Math.abs(state.targetPointerX - state.pointerX) < 0.0005) state.pointerX = state.targetPointerX;
      if (Math.abs(state.targetPointerY - state.pointerY) < 0.0005) state.pointerY = state.targetPointerY;

      state.boostVelocity *= Math.exp(-4.5 * dt);
      if (Math.abs(state.boostVelocity) < 0.2) state.boostVelocity = 0;

      // Signature opening: warp brake + wide-angle lens pullback + subtle steadicam roll settle
      const speedMultiplier = introT < 2.2 ? 1 + 7.5 * Math.exp(-3.6 * introT) : 1;
      const perspectiveScale = introT < 1.25 ? 0.64 + 0.36 * easeOutQuart(introT / 1.25) : 1;
      const introCamZ = introT < 1.1 ? -65 * (1 - easeOutExpo(introT / 1.1)) : 0;
      const introRollDeg = introT < 1.15 ? -2.4 * (1 - easeOutQuart(introT / 1.15)) : 0;

      // Gentle momentum settle as the full-screen opening glides smoothly into the compact hero
      const collapseT = collapseStartedAtRef.current !== null
        ? Math.max(0, (now - collapseStartedAtRef.current) / 1000)
        : null;
      const collapseSpeedBoost = collapseT !== null && collapseT < 2.0 ? 1.45 * Math.exp(-3.2 * collapseT) : 0;
      const collapseSettleZ = collapseT !== null && collapseT < 0.72
        ? -18 * Math.sin(Math.min(1, collapseT / 0.72) * Math.PI)
        : 0;

      const baseSpeed = collapsedRef.current ? BASE_CRUISE_SPEED * 0.58 : BASE_CRUISE_SPEED;
      const cruiseBase = state.hoveringTile ? baseSpeed * 0.28 : baseSpeed;
      const activeSpeed = cruiseBase * (speedMultiplier + collapseSpeedBoost) + state.boostVelocity;
      state.scrollZ = (state.scrollZ + activeSpeed * dt) % totalDepth;

      const nextPerspective = Math.round(basePerspective * perspectiveScale);
      if (stageRef.current && nextPerspective !== lastPerspective) {
        lastPerspective = nextPerspective;
        stageRef.current.style.perspective = `${nextPerspective}px`;
      }

      const cam = cameraRef.current;
      if (cam) {
        const parallaxGain = introT >= 1.2 ? 1 : smoothstep(0.4, 1.2, introT);
        const rotY = -state.pointerX * 4.2 * parallaxGain;
        const rotX = state.pointerY * 2.8 * parallaxGain;
        const shiftX = -state.pointerX * 18 * parallaxGain;
        const shiftY = -state.pointerY * 12 * parallaxGain;
        const nextCamTransform = `translate3d(${shiftX.toFixed(2)}px, ${shiftY.toFixed(2)}px, ${(introCamZ + collapseSettleZ).toFixed(2)}px) rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg) rotateZ(${introRollDeg.toFixed(3)}deg)`;
        if (nextCamTransform !== lastCamTransform) {
          lastCamTransform = nextCamTransform;
          cam.style.transform = nextCamTransform;
        }
      }

      const wave = (introT - 0.06) / 0.78;
      const waveDone = wave >= 1.4;
      for (let i = 0; i < RING_COUNT; i++) {
        const el = ringRefs.current[i];
        if (!el) continue;
        let raw = (state.scrollZ + i * tileZ) % totalDepth;
        if (raw < 0) raw += totalDepth;
        const z = zMin + raw;
        const depthRatio = clamp01((zMax - z) / (totalDepth * 0.9));
        let opacity = clamp01(Math.pow(1 - depthRatio, 1.65));
        if (!waveDone) {
          const ringOrder = 1 - depthRatio;
          const ringLit = smoothstep(ringOrder - 0.35, ringOrder + 0.12, wave);
          opacity *= 0.18 + 0.82 * ringLit;
        }

        el.style.transform = `translate3d(0, 0, ${z.toFixed(2)}px)`;
        // Mutate each .wall's opacity directly instead of a CSS custom property on .ring
        // so Blink never recalculates inherited styles across all tile descendants every frame.
        if (Math.abs(opacity - lastRingOpacity[i]) >= 0.004) {
          lastRingOpacity[i] = opacity;
          applyWallOpacity(i, opacity);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, blockingModalOpen, geometry, visible]);

  // Passive wheel listener for kinetic corridor speed nudge; downward scroll while expanded immediately triggers collapse.
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const impulse = Math.max(-220, Math.min(220, event.deltaY * 1.45));
      interactionRef.current.boostVelocity = Math.max(
        -260,
        Math.min(340, interactionRef.current.boostVelocity + impulse),
      );
      if (!collapsed && event.deltaY > 12) {
        const scroller = el.closest('.om-explore');
        if (!scroller || scroller.scrollTop <= 20) {
          setCollapsed(true);
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => el.removeEventListener('wheel', onWheel);
  }, [collapsed]);

  const handlePointerEnter = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      heroRectRef.current = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    let rect = heroRectRef.current;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      const measured = event.currentTarget.getBoundingClientRect();
      if (measured.width <= 0 || measured.height <= 0) return;
      rect = { left: measured.left, top: measured.top, width: measured.width, height: measured.height };
      heroRectRef.current = rect;
    }
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    interactionRef.current.targetPointerX = Math.max(-1, Math.min(1, nx));
    interactionRef.current.targetPointerY = Math.max(-1, Math.min(1, ny));
  };

  const handlePointerLeave = () => {
    interactionRef.current.targetPointerX = 0;
    interactionRef.current.targetPointerY = 0;
    interactionRef.current.hoveringTile = false;
  };

  const localMarkHeroCheckoutReturn = useCheckoutReturnRefresh('explore', 'explore_bf_hero', undefined, {
    enabled: !onMarkCheckoutReturn,
  });
  const markHeroCheckoutReturn = onMarkCheckoutReturn ?? localMarkHeroCheckoutReturn;
  const heroReportedRef = useRef(false);
  useEffect(() => {
    if (!active || heroReportedRef.current) return;
    heroReportedRef.current = true;
    void trackMotion('surface_view', {
      page_name: 'explore',
      area: 'campaign_banner',
      element: 'banner',
      hook_id: 'explore_bf_hero',
      campaign_id: BLACK_FRIDAY_CAMPAIGN,
      entry_id: entryId,
    });
    trackV2ElementViewed({
      page: 'explore',
      area: 'hero',
      element: 'banner',
      hook_id: 'campaign_cta',
      entry_id: entryId,
    });
  }, [active, entryId]);

  const pricingHref = campaignPricingUrl(locale, 'opengame_explore_bf_hero', entryId, {
    campaignId: BLACK_FRIDAY_CAMPAIGN,
  });
  const claimOffer = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markHeroCheckoutReturn(clickedId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    trackV2ElementClicked({
      page: 'explore',
      area: 'hero',
      element: 'cta_primary',
      hook_id: 'campaign_cta',
      entry_id: clickedId,
    });
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_explore_bf_hero', clickedId, {
      campaignId: BLACK_FRIDAY_CAMPAIGN,
      persistAuthContext: true,
    });
    const report = (destination: UpgradeDestination) => void trackMotion('ui_click', {
      page_name: 'explore',
      area: 'campaign_banner',
      element: 'claim_offer',
      hook_id: 'explore_bf_hero',
      campaign_id: BLACK_FRIDAY_CAMPAIGN,
      entry_id: clickedId,
      destination,
      interaction_method: interactionMethod,
    });
    if (cloud) report('landing_pricing');
    else routeUpgradeClick(event, 'opengame_explore_bf_hero', clickedId, { report });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };

  const copy = resolveExploreHeroCopy(t);

  const collapsedEditorialScale = collapsedHeight !== null
    ? Math.min(0.96, Math.max(0.78, (collapsedHeight - 36) / 480))
    : 0.94;

  const heroClassName = collapsed ? `${styles.hero} ${styles.heroCollapsed}` : styles.hero;

  return (
    <section
      ref={heroRef}
      className={heroClassName}
      data-bf-hero="true"
      data-script={script}
      data-intro-active={introActivated ? 'true' : 'false'}
      data-playing={playing ? 'true' : 'false'}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-instant={startedCollapsed ? 'true' : undefined}
      data-curtain={collapsed || scrolledPastIntro ? 'open' : 'closed'}
      aria-label={copy.sectionLabel}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={
        {
          '--corridor-perspective': `${geometry.perspective}px`,
          '--corridor-tile-z': `${geometry.tileZ}px`,
          '--corridor-cols': `${geometry.topCols}`,
          '--corridor-rows': `${SIDE_ROWS}`,
          ...(collapsedHeight !== null ? { '--hero-collapsed-height': `${collapsedHeight}px` } : {}),
          '--hero-collapsed-scale': collapsedEditorialScale.toFixed(3),
        } as CSSProperties
      }
    >
      <CorridorStage
        rings={rings}
        stageRef={stageRef}
        cameraRef={cameraRef}
        ringRefs={ringRefs}
        wallRefs={wallRefs}
        onTileHoverChange={handleTileHoverChange}
      />

      <div className={styles.stageGlow} aria-hidden="true" />
      <div className={styles.voidVignette} aria-hidden="true" />

      <div className={styles.editorial}>
        <div className={styles.kicker} lang="en">
          <span className={styles.kickerText}>{copy.campaign}</span>
        </div>

        <h2 className={styles.headline}>
          <span className={styles.serifDisplay} lang="en">
            <span className={styles.serifRoman}>{copy.serifLead}</span>
            <em className={styles.serifItalic}>{copy.serifItalic}</em>
          </span>
          <span className={styles.cnHeadline}>{keepModelNamesTogether(copy.cnHeadline)}</span>
        </h2>

        <BlackFridayCountdown playing={playing} skipIntro={startedCollapsed || collapsed} onExpire={onExpire} />

        <p className={styles.metaLine}>
          <span className={styles.metaGroup}>
            {copy.modalities.map((item, idx) => (
              <span key={item} className={styles.metaItem}>
                {idx > 0 && <span className={styles.metaBar} aria-hidden="true" />}
                <span>{keepModelNamesTogether(item)}</span>
              </span>
            ))}
          </span>
          {copy.offerNote && <span>{copy.offerNote}</span>}
        </p>

        <div className={styles.actions}>
          <a
            className={styles.ctaBeam}
            href={pricingHref}
            {...pricingLinkTargetProps()}
            onClick={claimOffer}
            onAuxClick={event => {
              if (event.button === 1) claimOffer(event);
            }}
            onPointerEnter={() => setCtaEngaged(true)}
            onPointerLeave={() => setCtaEngaged(false)}
            onFocus={() => setCtaEngaged(true)}
            onBlur={() => setCtaEngaged(false)}
          >
            <span className={styles.ctaBeamInner}>
              <span>{copy.primaryCta}</span>
            </span>
          </a>
        </div>
      </div>

      <Button
        type="button"
        variant="plain"
        data-bf-hero-scroll="true"
        className={styles.scrollHint}
        aria-label={copy.scrollHintAria}
        tabIndex={collapsed ? -1 : 0}
        aria-hidden={collapsed}
        onClick={triggerCollapse}
      >
        <span className={styles.scrollHairline} />
      </Button>
    </section>
  );
}
