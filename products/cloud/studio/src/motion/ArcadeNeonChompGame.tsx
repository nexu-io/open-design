import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import styles from './ExploreYearEndArcadeHero.module.css';
import { RiCloseLine, RiFlashlightFill, RiVolumeMuteLine, RiVolumeUpLine } from 'open-design-ui/icons';

export type ArcadeDirection = 'up' | 'down' | 'left' | 'right';

export interface ArcadeNeonChompGameProps {
  /** External direction command from clicking/dragging the cabinet crimson joystick. */
  directionSignal: { dir: ArcadeDirection; seq: number } | null;
  /** Opens the Year-End pricing flow from the end-of-round overlay. */
  pricingHref: string;
  pricingLinkProps: Record<string, string | undefined>;
  onClaimOffer: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Launches Super Agent with a ready-made arcade maze game prompt ("Remix this game"). */
  onRemixGame: () => void;
  /** Returns the CRT screen cleanly to the Year-End campaign channel. */
  onExit: () => void;
  /** Optional physical hardware feedback when steered via keyboard WASD/Arrows. */
  onKeyFeedback?: (dir: ArcadeDirection) => void;
}

// 19 x 11 compact widescreen CRT maze (0 = pellet, 1 = wall, 2 = empty, 3 = power orb, 4 = player spawn, 5 = drone spawn)
const MAZE_TEMPLATE: readonly string[] = [
  '1111111111111111111',
  '1300000010000000031',
  '1011011010110110101',
  '1000000000000000001',
  '1011010121010110101',
  '2000010252010000002',
  '1011010111010110101',
  '1000000040000000001',
  '1011011010110110101',
  '1300000010000000031',
  '1111111111111111111',
];

const COLS = MAZE_TEMPLATE[0]!.length;
const ROWS = MAZE_TEMPLATE.length;
const BEST_SCORE_KEY = 'opengame.arcade.neon-chomp.best.v1';

const DIR_VEC: Record<ArcadeDirection, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

const OPPOSITE: Record<ArcadeDirection, ArcadeDirection> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

const ALL_DIRS: readonly ArcadeDirection[] = ['up', 'down', 'left', 'right'];

interface Drone {
  x: number;
  y: number;
  dir: ArcadeDirection;
  color: string;
  homeX: number;
  homeY: number;
}

interface GameState {
  grid: number[][];
  dotsLeft: number;
  px: number;
  py: number;
  dir: ArcadeDirection;
  nextDir: ArcadeDirection;
  mouthPhase: number;
  boostUntil: number;
  frightUntil: number;
  score: number;
  lives: number;
  phase: 'playing' | 'won' | 'over';
  drones: Drone[];
  wakaToggle: boolean;
}

function readBestScore(): number {
  try {
    const raw = Number(localStorage.getItem(BEST_SCORE_KEY) || '0');
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function saveBestScore(score: number): void {
  try {
    const prev = readBestScore();
    if (score > prev) localStorage.setItem(BEST_SCORE_KEY, String(score));
  } catch {
    /* Ignore unavailable storage. */
  }
}

function createInitialState(): GameState {
  let dotsLeft = 0;
  let spawnX = 9;
  let spawnY = 7;
  let droneX = 9;
  let droneY = 5;

  const grid = MAZE_TEMPLATE.map((row, y) =>
    row.split('').map((ch, x) => {
      const code = Number(ch);
      if (code === 0 || code === 3) dotsLeft += 1;
      if (code === 4) {
        spawnX = x;
        spawnY = y;
        return 2;
      }
      if (code === 5) {
        droneX = x;
        droneY = y;
        return 2;
      }
      return code;
    }),
  );

  return {
    grid,
    dotsLeft,
    px: spawnX,
    py: spawnY,
    dir: 'left',
    nextDir: 'left',
    mouthPhase: 0,
    boostUntil: 0,
    frightUntil: 0,
    score: 0,
    lives: 3,
    phase: 'playing',
    wakaToggle: false,
    drones: [
      { x: droneX, y: droneY, dir: 'up', color: '--motion-game-hero-red', homeX: droneX, homeY: droneY },
      { x: droneX - 1, y: droneY, dir: 'left', color: '--motion-yearend-arcade-orchid', homeX: droneX - 1, homeY: droneY },
      { x: droneX + 1, y: droneY, dir: 'right', color: '--motion-game-hero-coin', homeX: droneX + 1, homeY: droneY },
    ],
  };
}

function isWall(grid: number[][], col: number, row: number): boolean {
  if (row < 0 || row >= ROWS) return true;
  const wrappedCol = ((col % COLS) + COLS) % COLS;
  return grid[row]![wrappedCol] === 1;
}

class RetroSynth {
  private ctx: AudioContext | null = null;
  muted = false;

  private ensure(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType, gainPeak = 0.045, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  boot() {
    this.tone(330, 0.07, 'square', 0.04, 0);
    this.tone(440, 0.07, 'square', 0.04, 0.07);
    this.tone(660, 0.12, 'triangle', 0.05, 0.14);
  }

  waka(high: boolean) {
    this.tone(high ? 390 : 280, 0.055, 'triangle', 0.032);
  }

  power() {
    this.tone(440, 0.08, 'square', 0.045, 0);
    this.tone(660, 0.09, 'square', 0.045, 0.06);
    this.tone(880, 0.14, 'triangle', 0.05, 0.12);
  }

  chompDrone() {
    this.tone(520, 0.06, 'sawtooth', 0.04, 0);
    this.tone(780, 0.11, 'square', 0.045, 0.05);
  }

  hit() {
    this.tone(240, 0.12, 'sawtooth', 0.05, 0);
    this.tone(150, 0.18, 'sawtooth', 0.05, 0.11);
  }

  win() {
    this.tone(523, 0.09, 'triangle', 0.05, 0);
    this.tone(659, 0.09, 'triangle', 0.05, 0.09);
    this.tone(784, 0.09, 'triangle', 0.05, 0.18);
    this.tone(1046, 0.22, 'square', 0.05, 0.27);
  }

  close() {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export function ArcadeNeonChompGame({
  directionSignal,
  pricingHref,
  pricingLinkProps,
  onClaimOffer,
  onRemixGame,
  onExit,
  onKeyFeedback,
}: ArcadeNeonChompGameProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<GameState>(createInitialState());
  const synthRef = useRef<RetroSynth | null>(null);
  const [hud, setHud] = useState<{ score: number; best: number; lives: number; phase: GameState['phase']; boosted: boolean }>(() => ({
    score: 0,
    best: readBestScore(),
    lives: 3,
    phase: 'playing',
    boosted: false,
  }));
  const [muted, setMuted] = useState(false);

  const syncHud = useCallback((st: GameState, now: number) => {
    const best = Math.max(readBestScore(), st.score);
    if (st.score > 0) saveBestScore(st.score);
    setHud({
      score: st.score,
      best,
      lives: st.lives,
      phase: st.phase,
      boosted: now < st.boostUntil,
    });
  }, []);

  const restart = useCallback(() => {
    const next = createInitialState();
    stateRef.current = next;
    synthRef.current?.boot();
    syncHud(next, performance.now());
  }, [syncHud]);

  // Boot synth chime once on mount
  useEffect(() => {
    const synth = new RetroSynth();
    synthRef.current = synth;
    synth.boot();
    return () => {
      synth.close();
      synthRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (synthRef.current) synthRef.current.muted = muted;
  }, [muted]);

  // Handle cabinet crimson joystick input
  useEffect(() => {
    if (!directionSignal) return;
    const st = stateRef.current;
    if (st.phase !== 'playing') {
      restart();
    }
    stateRef.current.nextDir = directionSignal.dir;
  }, [directionSignal, restart]);

  // Scoped keyboard listener (only while Easter egg is active and focus is NOT in an input)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const key = event.key;
      if (key === 'Escape') {
        event.preventDefault();
        onExit();
        return;
      }
      let dir: ArcadeDirection | null = null;
      if (key === 'ArrowUp' || key === 'w' || key === 'W') dir = 'up';
      else if (key === 'ArrowDown' || key === 's' || key === 'S') dir = 'down';
      else if (key === 'ArrowLeft' || key === 'a' || key === 'A') dir = 'left';
      else if (key === 'ArrowRight' || key === 'd' || key === 'D') dir = 'right';

      if (dir) {
        event.preventDefault();
        if (stateRef.current.phase !== 'playing') restart();
        stateRef.current.nextDir = dir;
        onKeyFeedback?.(dir);
        return;
      }
      if ((key === ' ' || key === 'Enter') && stateRef.current.phase !== 'playing') {
        if (target?.closest('a, button, input, textarea, select, [role="button"], [role="link"]')) {
          return;
        }
        event.preventDefault();
        restart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit, onKeyFeedback, restart]);

  // Main 2D Canvas game loop (runs ONLY while Easter egg is mounted; pauses automatically when tab hidden)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let lastHudSync = 0;

    const stepPlayer = (st: GameState, dt: number, now: number) => {
      const speed = now < st.boostUntil ? 7.2 : 5.1;
      const move = speed * dt;
      st.mouthPhase += dt * 15;

      // Instant 180-degree reversal like classic arcade Pac-Man
      if (st.nextDir === OPPOSITE[st.dir]) {
        st.dir = st.nextDir;
      } else {
        // Try turning into perpendicular corridor when close to cell center
        const cx = Math.round(st.px);
        const cy = Math.round(st.py);
        const distToCenter = Math.hypot(st.px - cx, st.py - cy);

        if (st.nextDir !== st.dir && distToCenter < 0.34) {
          const nv = DIR_VEC[st.nextDir];
          if (!isWall(st.grid, cx + nv.dx, cy + nv.dy)) {
            st.px = cx;
            st.py = cy;
            st.dir = st.nextDir;
          }
        }
      }

      const v = DIR_VEC[st.dir];
      const targetX = st.px + v.dx * move;
      const targetY = st.py + v.dy * move;
      const aheadCol = v.dx > 0 ? Math.ceil(targetX + 0.02) : v.dx < 0 ? Math.floor(targetX - 0.02) : Math.round(st.px);
      const aheadRow = v.dy > 0 ? Math.ceil(targetY + 0.02) : v.dy < 0 ? Math.floor(targetY - 0.02) : Math.round(st.py);

      if (isWall(st.grid, aheadCol, aheadRow)) {
        st.px = Math.round(st.px);
        st.py = Math.round(st.py);
      } else {
        st.px = targetX;
        st.py = targetY;
      }

      // Wrap-around tunnel on middle row
      if (st.px < -0.45) st.px = COLS - 0.55;
      else if (st.px > COLS - 0.55) st.px = -0.45;

      // Consume pellet / power orb
      const gx = ((Math.round(st.px) % COLS) + COLS) % COLS;
      const gy = Math.max(0, Math.min(ROWS - 1, Math.round(st.py)));
      const cell = st.grid[gy]![gx];
      if (cell === 0 || cell === 3) {
        st.grid[gy]![gx] = 2;
        st.dotsLeft -= 1;
        if (cell === 3) {
          st.score += 50;
          st.frightUntil = now + 5500;
          synthRef.current?.power();
        } else {
          st.score += 10;
          st.wakaToggle = !st.wakaToggle;
          synthRef.current?.waka(st.wakaToggle);
        }
        if (st.dotsLeft <= 0) {
          st.phase = 'won';
          st.score += 200;
          synthRef.current?.win();
          syncHud(st, now);
        }
      }
    };

    const stepDrones = (st: GameState, dt: number, now: number) => {
      const frightened = now < st.frightUntil;
      const speed = frightened ? 2.4 : 3.55;
      const move = speed * dt;

      for (const drone of st.drones) {
        const cx = Math.round(drone.x);
        const cy = Math.round(drone.y);
        const dist = Math.hypot(drone.x - cx, drone.y - cy);

        if (dist < 0.16) {
          const valid = ALL_DIRS.filter(d => {
            const v = DIR_VEC[d];
            return !isWall(st.grid, cx + v.dx, cy + v.dy);
          });
          const forwardChoices = valid.filter(d => d !== OPPOSITE[drone.dir]);
          const choices = forwardChoices.length > 0 ? forwardChoices : valid;
          if (choices.length > 0) {
            // Bias slightly toward player (or away when frightened)
            let chosen = choices[0]!;
            let bestScore = frightened ? -Infinity : Infinity;
            for (const cand of choices) {
              const cv = DIR_VEC[cand];
              const nx = cx + cv.dx;
              const ny = cy + cv.dy;
              const dPlayer = Math.hypot(nx - st.px, ny - st.py) + (Math.random() - 0.5) * 2.2;
              if (frightened ? dPlayer > bestScore : dPlayer < bestScore) {
                bestScore = dPlayer;
                chosen = cand;
              }
            }
            if (chosen !== drone.dir) {
              drone.x = cx;
              drone.y = cy;
              drone.dir = chosen;
            }
          }
        }

        const v = DIR_VEC[drone.dir];
        const nx = drone.x + v.dx * move;
        const ny = drone.y + v.dy * move;
        const aheadCol = v.dx > 0 ? Math.ceil(nx + 0.02) : v.dx < 0 ? Math.floor(nx - 0.02) : Math.round(drone.x);
        const aheadRow = v.dy > 0 ? Math.ceil(ny + 0.02) : v.dy < 0 ? Math.floor(ny - 0.02) : Math.round(drone.y);
        if (isWall(st.grid, aheadCol, aheadRow)) {
          drone.x = Math.round(drone.x);
          drone.y = Math.round(drone.y);
          drone.dir = OPPOSITE[drone.dir];
        } else {
          drone.x = nx;
          drone.y = ny;
        }

        if (drone.x < -0.45) drone.x = COLS - 0.55;
        else if (drone.x > COLS - 0.55) drone.x = -0.45;

        // Collision check
        if (Math.hypot(drone.x - st.px, drone.y - st.py) < 0.58) {
          if (frightened) {
            st.score += 100;
            drone.x = drone.homeX;
            drone.y = drone.homeY;
            drone.dir = 'up';
            synthRef.current?.chompDrone();
            syncHud(st, now);
          } else {
            st.lives -= 1;
            synthRef.current?.hit();
            if (st.lives <= 0) {
              st.phase = 'over';
            } else {
              st.px = 9;
              st.py = 7;
              st.dir = 'left';
              st.nextDir = 'left';
              for (const resetDrone of st.drones) {
                resetDrone.x = resetDrone.homeX;
                resetDrone.y = resetDrone.homeY;
              }
            }
            syncHud(st, now);
            break;
          }
        }
      }
    };

    const readToken = (name: string, fallback: string) => {
      const value = window.getComputedStyle(canvas).getPropertyValue(name).trim();
      return value || fallback;
    };
    const palette = {
      bgInner: readToken('--motion-yearend-arcade-scanline', 'Canvas'),
      bgOuter: readToken('--motion-yearend-arcade-ink-deep', 'Canvas'),
      wallFill: readToken('--motion-yearend-arcade-neon', 'Highlight'),
      wallStroke: readToken('--motion-yearend-arcade-orchid', 'Highlight'),
      pellet: readToken('--motion-yearend-arcade-badge-fg', 'CanvasText'),
      orbGlow: readToken('--motion-game-hero-red', 'Highlight'),
      orbFill: readToken('--motion-game-hero-orange', 'Highlight'),
      fright: readToken('--motion-game-hero-blue', 'Highlight'),
      eyeWhite: readToken('--motion-yearend-arcade-white', 'CanvasText'),
      eyePupil: readToken('--motion-yearend-arcade-ink', 'Canvas'),
      chomper: readToken('--motion-accent', 'Highlight'),
      scanline: readToken('--motion-yearend-arcade-shadow', 'Canvas'),
    };
    const droneColor = (tokenName: string) => readToken(tokenName, palette.wallStroke);

    const draw = (st: GameState, now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Obsidian violet CRT glass backdrop
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, w * 0.65);
      bg.addColorStop(0, palette.bgInner);
      bg.addColorStop(1, palette.bgOuter);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const padX = Math.round(w * 0.115);
      const padTop = Math.round(h * 0.112);
      const padBottom = Math.round(h * 0.084);
      const cellSize = Math.min((w - padX * 2) / COLS, (h - padTop - padBottom) / ROWS);
      const boardW = cellSize * COLS;
      const boardH = cellSize * ROWS;
      const ox = (w - boardW) * 0.5;
      const oy = padTop + (h - padTop - padBottom - boardH) * 0.5;

      // Draw neon purple maze walls + pellets
      const pulse = 0.55 + 0.45 * Math.sin(now * 0.007);
      const wallLineWidth = Math.max(1.5, cellSize * 0.05);
      const wallInset = Math.max(2, cellSize * 0.065);
      const wallRadius = Math.max(4, cellSize * 0.14);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const val = st.grid[r]![c];
          const x = ox + c * cellSize;
          const y = oy + r * cellSize;
          if (val === 1) {
            ctx.lineWidth = wallLineWidth;
            const rw = cellSize - wallInset * 2;
            const rh = cellSize - wallInset * 2;
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(x + wallInset, y + wallInset, rw, rh, wallRadius);
            ctx.globalAlpha = 0.24;
            ctx.fillStyle = palette.wallFill;
            ctx.fill();
            ctx.globalAlpha = 0.66;
            ctx.strokeStyle = palette.wallStroke;
            ctx.stroke();
            ctx.restore();
          } else if (val === 0) {
            ctx.save();
            ctx.globalAlpha = 0.88;
            ctx.fillStyle = palette.pellet;
            ctx.beginPath();
            ctx.arc(x + cellSize * 0.5, y + cellSize * 0.5, Math.max(2.4, cellSize * 0.105), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else if (val === 3) {
            ctx.save();
            ctx.shadowColor = palette.orbGlow;
            ctx.shadowBlur = 12 * pulse;
            ctx.fillStyle = palette.orbFill;
            ctx.beginPath();
            ctx.arc(x + cellSize * 0.5, y + cellSize * 0.5, cellSize * (0.21 + 0.05 * pulse), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }

      // Draw neon pixel drones
      const frightened = now < st.frightUntil;
      for (const drone of st.drones) {
        const dx = ox + (drone.x + 0.5) * cellSize;
        const dy = oy + (drone.y + 0.5) * cellSize;
        const rad = cellSize * 0.36;
        const fill = frightened ? palette.fright : droneColor(drone.color);
        ctx.save();
        ctx.fillStyle = fill;
        ctx.shadowColor = fill;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(dx, dy - rad * 0.12, rad, Math.PI, 0, false);
        ctx.lineTo(dx + rad, dy + rad * 0.78);
        ctx.lineTo(dx + rad * 0.35, dy + rad * 0.48);
        ctx.lineTo(dx, dy + rad * 0.78);
        ctx.lineTo(dx - rad * 0.35, dy + rad * 0.48);
        ctx.lineTo(dx - rad, dy + rad * 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Eyes
        ctx.fillStyle = palette.eyeWhite;
        ctx.beginPath();
        ctx.arc(dx - rad * 0.32, dy - rad * 0.16, rad * 0.2, 0, Math.PI * 2);
        ctx.arc(dx + rad * 0.32, dy - rad * 0.16, rad * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.eyePupil;
        ctx.beginPath();
        ctx.arc(dx - rad * 0.28, dy - rad * 0.16, rad * 0.1, 0, Math.PI * 2);
        ctx.arc(dx + rad * 0.36, dy - rad * 0.16, rad * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw OpenDesign brand-green Neon Chomper
      const px = ox + (st.px + 0.5) * cellSize;
      const py = oy + (st.py + 0.5) * cellSize;
      const pRad = cellSize * 0.4;
      const mouth = 0.1 + 0.26 * Math.abs(Math.sin(st.mouthPhase));
      const baseAngle =
        st.dir === 'right' ? 0
          : st.dir === 'down' ? Math.PI * 0.5
            : st.dir === 'left' ? Math.PI
              : Math.PI * 1.5;

      ctx.save();
      ctx.shadowColor = palette.chomper;
      ctx.shadowBlur = now < st.boostUntil ? 18 : 10;
      ctx.fillStyle = palette.chomper;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, pRad, baseAngle + mouth, baseAngle + Math.PI * 2 - mouth);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Subtle CRT scanlines
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = palette.scanline;
      for (let sy = 0; sy < h; sy += 4) {
        ctx.fillRect(0, sy, w, 1);
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (!document.hidden) {
        const st = stateRef.current;
        if (st.phase === 'playing') {
          stepPlayer(st, dt, now);
          if (st.phase === 'playing') stepDrones(st, dt, now);
        }
        draw(st, now);
        if (now - lastHudSync > 120) {
          lastHudSync = now;
          syncHud(st, now);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [syncHud]);

  return (
    <div
      className={styles.crtGameLayer}
      role="application"
      aria-label={t('Neon Chomp arcade easter egg')}
      onClick={event => event.stopPropagation()}
    >
      <div className={styles.crtGameHud}>
        <div className={styles.crtGameStats} lang="en">
          <span className={styles.crtGameTitle}>NEON CHOMP</span>
          <span>SCORE <strong>{String(hud.score).padStart(4, '0')}</strong></span>
          <span>BEST <strong>{String(hud.best).padStart(4, '0')}</strong></span>
          <span className={styles.crtGameLives} aria-label={t('{count} lives left', { count: hud.lives })}>
            {[0, 1, 2].map(idx => (
              <span key={idx} className={styles.crtGameLifeDot} data-active={idx < hud.lives ? 'true' : 'false'} />
            ))}
          </span>
        </div>
        <div className={styles.crtGameControls}>
          <Button
            variant="plain"
            type="button"
            className={styles.crtGameMiniBtn}
            aria-label={muted ? t('Unmute arcade sound') : t('Mute arcade sound')}
            onClick={() => setMuted(prev => !prev)}
          >
            {muted ? <RiVolumeMuteLine size={12} /> : <RiVolumeUpLine size={12} />}
          </Button>
          <Button
            variant="plain"
            type="button"
            className={styles.crtGameMiniBtn}
            aria-label={t('Exit arcade easter egg')}
            onClick={onExit}
          >
            <RiCloseLine size={12} />
            <span>ESC</span>
          </Button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className={styles.crtGameCanvas}
        width={1025}
        height={500}
      />

      {hud.phase === 'playing' && (
        <div className={styles.crtGameHint} aria-hidden="true">
          {t('WASD / Arrows or drag joystick · ESC to exit')}
        </div>
      )}

      {hud.phase !== 'playing' && (
        <div className={styles.crtGameOverlay}>
          <div className={styles.crtGameResultHead}>
            <span className={styles.crtGameResultTag} data-result={hud.phase} lang="en">
              {hud.phase === 'won' ? 'STAGE CLEAR' : 'GAME OVER'}
            </span>
            <strong className={styles.crtGameResultScore} lang="en">
              {String(hud.score).padStart(4, '0')}
            </strong>
            <span className={styles.crtGameResultBest} lang="en">
              BEST {String(hud.best).padStart(4, '0')}
            </span>
          </div>
          <div className={styles.crtGameOverlayActions}>
            <Button
              variant="plain"
              type="button"
              className={styles.crtGamePrimaryBtn}
              onClick={restart}
            >
              {t('Play again')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className={styles.crtGameSecondaryBtn}
              onClick={onRemixGame}
            >
              {t('Build my own')}
            </Button>
          </div>
          <a
            className={styles.crtGameOfferLink}
            href={pricingHref}
            {...pricingLinkProps}
            onClick={onClaimOffer}
          >
            <RiFlashlightFill size={11} className={styles.crtGameOfferBolt} />
            <span>{t('Up to 60% Off')}</span>
          </a>
        </div>
      )}
    </div>
  );
}
