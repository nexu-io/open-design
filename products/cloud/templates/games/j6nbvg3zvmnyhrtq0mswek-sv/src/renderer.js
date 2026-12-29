import { FIELD, PALETTE } from './config.js';
import { hitboxes } from './game.js';

const { width, height, shipX, top, bottom } = FIELD;
const colors = { block: PALETTE.pink, sine: PALETTE.violet, tracker: PALETTE.amber, gate: PALETTE.red };
const tau = Math.PI * 2;

function line(ctx, points, color, weight = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function polygon(ctx, points, fill, edge) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, '#0000');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.stars = Array.from({ length: 47 }, (_, i) => ({
      x: (i * 137.51) % width,
      y: 68 + (i * 53.13) % 625,
      speed: 18 + (i % 8) * 9,
      size: 1 + (i % 4) * 2,
    }));
    this.reset();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.trail = [];
    this.shake = 0;
    this.flash = 0;
    this.trailClock = 0;
    this.previousY = null;
    this.tilt = 0;
  }

  burst(x, y, count, color, force) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * tau;
      const speed = force * (0.25 + Math.random() * 0.75);
      const life = 0.25 + Math.random() * 0.55;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, duration: life, color, size: 1 + Math.random() * 3 });
    }
  }

  react(event) {
    if (event.type === 'rewind') {
      this.trail.length = 0;
      this.popups.length = 0;
      this.rings.push({ x: shipX, y: this.previousY ?? 382, life: 0.48, color: PALETTE.red });
    }
    if (event.type === 'pass') {
      this.burst(shipX + 26, event.y, 11, PALETTE.cyan, 95);
      this.popups.push({ x: shipX + 30, y: event.y - 28, life: 0.9,
        label: event.streak % 3 === 0 ? `+${FIELD.points}   /   ${event.streak} CHAIN` : `+${FIELD.points}` });
    }
    if (event.type === 'crash' || event.type === 'clear') {
      const crash = event.type === 'crash';
      const color = crash ? PALETTE.red : PALETTE.cyan;
      this.burst(shipX, event.y, crash ? 48 : 34, color, 255);
      this.rings.push({ x: shipX, y: event.y, life: 0.58, color });
      this.shake = crash ? 8 : 3;
      this.flash = crash ? 0.32 : 0.16;
    }
  }

  backdrop(t, signal, phase) {
    const ctx = this.ctx;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(0, 0, width, height);
    if (this.bg.naturalWidth) {
      const scale = Math.max(width / this.bg.naturalWidth, height / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      ctx.drawImage(this.bg, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#182745');
      gradient.addColorStop(0.53, '#080a1a');
      gradient.addColorStop(1, '#1f183f');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    }

    const title = phase === 'title';
    const horizon = title ? 191 : 392;
    const wash = ctx.createLinearGradient(0, 0, 0, height);
    wash.addColorStop(0, '#060717df');
    wash.addColorStop(0.3, '#0b0d24a0');
    wash.addColorStop(0.75, '#100e24a2');
    wash.addColorStop(1, '#060817eb');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
    glow(ctx, title ? 230 : 276, horizon, 280, `${signal}21`);

    ctx.beginPath();
    for (let x = -width; x <= width * 2; x += 47) {
      ctx.moveTo(241, horizon);
      ctx.lineTo(x, height);
    }
    const offset = t * 0.41 % 1;
    for (let i = 0; i < 15; i++) {
      const y = horizon + ((i + offset) / 15) ** 2 * (height - horizon);
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.strokeStyle = `${signal}1c`;
    ctx.stroke();

    for (const star of this.stars) {
      const direction = signal === PALETTE.red ? 1 : -1;
      const x = ((star.x + t * star.speed * direction) % width + width) % width;
      ctx.fillStyle = `${signal}${star.size > 4 ? '66' : '33'}`;
      ctx.fillRect(x, star.y, star.size, star.size > 4 ? 1.4 : 1);
    }

    if (!title) {
      for (const y of [top, bottom]) {
        line(ctx, [[0, y], [width, y]], `${signal}55`);
        for (let x = 18; x < width; x += 36) {
          const direction = y === top ? -1 : 1;
          line(ctx, [[x - 4, y + direction * 6], [x + 1, y]], `${signal}60`);
        }
      }
      return;
    }

    ctx.save();
    ctx.translate(219, 186);
    ctx.rotate(-0.14);
    for (const [rx, ry, opacity] of [[152, 42, '29'], [118, 33, '55'], [83, 25, '44']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, tau);
      ctx.strokeStyle = `${signal}${opacity}`;
      ctx.stroke();
    }
    line(ctx, [[-180, 0], [180, 0]], `${signal}32`);
    line(ctx, [[0, -60], [0, 59]], `${signal}32`);
    ctx.restore();
  }

  obstacle(obstacle, stage, t) {
    const ctx = this.ctx;
    const color = colors[obstacle.type];
    if (obstacle.type === 'tracker' && !obstacle.passed && obstacle.x < shipX + FIELD.trackerLockRange + 35) {
      const locked = obstacle.x <= shipX + FIELD.trackerLockRange;
      ctx.setLineDash([4, 6]);
      line(ctx, [[18, obstacle.y], [Math.max(18, obstacle.x), obstacle.y]], `${color}${locked ? '85' : '42'}`);
      ctx.setLineDash([]);
    }
    for (const { x, y, width: w, height: h } of hitboxes(obstacle, stage)) {
      if (h < 1 || x >= width || x + w <= 0) continue;
      const cut = Math.min(8, h / 3);
      const body = ctx.createLinearGradient(x, y, x + w, y + 16);
      body.addColorStop(0, '#321725');
      body.addColorStop(0.3, `${color}6f`);
      body.addColorStop(0.5, '#241d39');
      body.addColorStop(1, '#0b1025');
      ctx.shadowColor = `${color}80`;
      ctx.shadowBlur = 12;
      polygon(ctx, [[x, y + cut], [x + cut, y], [x + w - cut, y],
        [x + w, y + cut], [x + w, y + h - cut], [x + w - cut, y + h],
        [x + cut, y + h], [x, y + h - cut]], body, color);
      ctx.shadowBlur = 0;
      if (h < 22) continue;
      ctx.fillStyle = '#101226';
      ctx.fillRect(x + 11, y + 10, w - 21, h - 20);
      line(ctx, [[x + 5, y + 11], [x + 5, y + h - 11]], `${color}ba`, 2);
      line(ctx, [[x + 12, y + 3], [x + w - 10, y + 3]], '#fff7');
      for (let mark = y + 20; mark < y + h - 12; mark += 13) {
        line(ctx, [[x + 14, mark + 4], [x + w - 11, mark]], `${color}48`, 2);
      }
      if (obstacle.type === 'gate') {
        const edge = y === top ? y + h - 4 : y + 4;
        glow(ctx, x + w / 2, edge, 28, `${color}44`);
        line(ctx, [[x + 6, edge], [x + w - 6, edge]], color, 3);
      }
      if (obstacle.type === 'tracker') {
        const eyeY = y + h / 2;
        glow(ctx, x + w / 2, eyeY, 17 + Math.sin(t * 16) * 3, `${color}9c`);
        ctx.fillStyle = color;
        ctx.fillRect(x + 10, eyeY - 2, w - 20, 4);
      }
    }
  }

  ship(x, y, size, angle, color, t, reverse) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);
    glow(ctx, -4, 1, 64, `${color}40`);
    const flame = ctx.createLinearGradient(-80, 0, -10, 0);
    flame.addColorStop(0, '#0000');
    flame.addColorStop(0.7, `${color}90`);
    flame.addColorStop(1, '#e5ffff');
    const wake = 56 + Math.sin(t * 42) * 10;
    if (reverse) ctx.scale(-1, 1);
    polygon(ctx, [[-wake, 0], [-15, -7], [-4, 0], [-15, 7]], flame);
    if (reverse) ctx.scale(-1, 1);
    const shell = ctx.createLinearGradient(0, -19, 0, 19);
    shell.addColorStop(0, '#e5ffff');
    shell.addColorStop(0.31, color);
    shell.addColorStop(0.58, '#233655');
    shell.addColorStop(1, '#101b38');
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    polygon(ctx, [[27, 0], [6, -9], [-22, -17], [-15, -4], [-20, 0], [-15, 4],
      [-22, 17], [6, 9]], shell, color);
    ctx.shadowBlur = 0;
    polygon(ctx, [[23, 0], [2, -4], [-8, -3], [-12, 0], [-8, 3], [2, 4]], '#162940', '#e2fffd');
    line(ctx, [[-18, -13], [4, -7], [21, -1]], '#eaffff', 1.1);
    line(ctx, [[-17, 11], [-6, 8], [3, 7]], color, 1.2);
    ctx.restore();
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.duration);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size * 2.2, p.size);
    }
    this.popups = this.popups.filter(p => p.life > 0);
    ctx.font = '800 14px system-ui';
    for (const p of this.popups) {
      p.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2.7));
      ctx.fillStyle = PALETTE.ice;
      ctx.fillText(p.label, p.x, p.y - (0.9 - p.life) * 35);
    }
    this.rings = this.rings.filter(ring => ring.life > 0);
    for (const ring of this.rings) {
      ring.life -= dt;
      ctx.globalAlpha = Math.max(0, ring.life);
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, 18 + (0.6 - ring.life) * 220, 10 + (0.6 - ring.life) * 145, 0, 0, tau);
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt, clock) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const danger = game.rewinding || game.phase === 'gameover';
    const signal = danger ? PALETTE.red : PALETTE.cyan;
    const steady = this.motion.matches;
    const t = game.phase === 'paused' || steady ? game.time : clock;
    const effectDt = game.phase === 'paused' ? 0 : dt;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.backdrop(t, signal, game.phase);
    ctx.save();
    if (!steady && this.shake > 0.1) {
      ctx.translate(Math.sin(t * 147) * this.shake, Math.cos(t * 124) * this.shake * 0.7);
    }
    this.shake *= Math.exp(-effectDt * 12);
    for (const obstacle of game.obstacles) this.obstacle(obstacle, game.stage, t);

    if (title) {
      this.ship(216, 181 + Math.sin(t * 2) * 6, 2.35, -0.14 + Math.sin(t * 1.4) * 0.034, signal, t, false);
    } else if (game.phase !== 'gameover') {
      this.trailClock += effectDt;
      if (this.trailClock >= 0.027 && game.phase === 'playing') {
        this.trailClock = 0;
        this.trail.push({ y: game.y, life: 0.32 });
      }
      this.trail = this.trail.filter(p => p.life > 0);
      for (const p of this.trail) {
        p.life -= effectDt;
        const age = 0.32 - p.life;
        ctx.globalAlpha = Math.max(0, p.life * 1.05);
        ctx.fillStyle = signal;
        ctx.fillRect(shipX + (danger ? 1 : -1) * (25 + age * 233), p.y - 1, 9 + age * 14, 2);
      }
      ctx.globalAlpha = 1;
      const rise = game.y - (this.previousY ?? game.y);
      this.tilt += (Math.max(-0.32, Math.min(0.32, rise * 0.041)) - this.tilt) * 0.27;
      this.ship(shipX, game.y, 1, steady ? 0 : this.tilt, signal, t, danger);
      this.previousY = game.y;
    }
    this.effects(effectDt);
    ctx.restore();

    if (danger) {
      ctx.fillStyle = '#fc325419';
      ctx.fillRect(0, 0, width, height);
      const scan = (t * 175) % 16;
      for (let y = scan; y < height; y += 16) {
        ctx.fillStyle = '#ff42621a';
        ctx.fillRect(0, y, width, 1);
      }
    }
    if (!steady && this.flash > 0.01) {
      ctx.globalAlpha = this.flash;
      ctx.fillStyle = signal;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }
    this.flash *= Math.exp(-effectDt * 10);
  }
}
