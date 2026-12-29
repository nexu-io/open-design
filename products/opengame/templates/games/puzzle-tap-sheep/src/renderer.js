import { BOARD, COLORS, ICONS, RULES, TRAY, VIEW } from './config.js';
import { trayPosition } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const FLIGHT = 0.23;
const POP = 0.29;
const ease = t => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;

function round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function gradient(ctx, y1, y2, top, bottom) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function disc(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function outline(ctx, draw) {
  ctx.beginPath();
  draw();
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function symbol(ctx, kind) {
  const { light, dark } = ICONS[kind];
  ctx.fillStyle = gradient(ctx, -17, 18, light, dark);
  ctx.strokeStyle = dark;
  ctx.lineWidth = 1.15;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = '#21393050';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 2;
  const shape = draw => outline(ctx, draw);
  const point = (x, y) => ctx.lineTo(x, y);
  const curve = (...args) => ctx.bezierCurveTo(...args);
  const move = (x, y) => ctx.moveTo(x, y);

  switch (kind) {
    case 0:
      shape(() => {
        move(-13, 11); curve(-19, -8, -3, -15, 15, -15);
        curve(16, 3, 9, 18, -8, 14); curve(-10, 14, -12, 13, -13, 11);
      });
      break;
    case 1:
      shape(() => {
        move(0, -17); point(13, -9); point(15, 4); point(0, 17);
        point(-15, 4); point(-13, -9);
      });
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#ffffff69';
      ctx.beginPath(); move(0, -16); point(7, -3); point(-15, 4); point(-12, -8); ctx.fill();
      ctx.fillStyle = '#255c8a42';
      ctx.beginPath(); move(7, -3); point(14, 4); point(0, 16); ctx.fill();
      break;
    case 2:
      for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.rotate(i * TAU / 8);
        shape(() => { move(-3, -9); point(0, -17); point(3, -9); });
        ctx.restore();
      }
      shape(() => ctx.arc(0, 0, 9.5, 0, TAU));
      break;
    case 3:
      shape(() => {
        for (let i = 0; i < 5; i++) {
          const a = i * TAU / 5 - Math.PI / 2;
          ctx.save();
          ctx.rotate(a);
          if (i === 0) move(7, -4);
          curve(21, -10, 21, 10, 7, 4);
          ctx.restore();
        }
      });
      disc(ctx, 0, 0, 4.6, '#ffe3a0');
      break;
    case 4:
      shape(() => {
        move(-3, -6); curve(-8, -16, 2, -17, 11, -14); curve(7, -7, 3, -5, -3, -6);
      });
      shape(() => ctx.arc(-7, 2, 8, 0, TAU));
      shape(() => ctx.arc(8, 2, 8, 0, TAU));
      shape(() => ctx.arc(0, 9, 8, 0, TAU));
      break;
    case 5:
      shape(() => {
        move(-15, 5); curve(-22, 0, -17, -9, -10, -9);
        curve(-8, -18, 7, -18, 9, -10); curve(19, -11, 22, 0, 14, 5);
        curve(13, 16, -13, 18, -15, 5);
      });
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#75666d';
      ctx.beginPath(); ctx.ellipse(0, 4, 8, 9, 0, 0, TAU); ctx.fill();
      disc(ctx, -3, 3, 1.2, '#fff7eb');
      disc(ctx, 3, 3, 1.2, '#fff7eb');
      break;
    case 6:
      shape(() => {
        move(0, -17); curve(5, -10, 14, -3, 14, 5);
        curve(14, 20, -14, 20, -14, 5); curve(-14, -3, -5, -10, 0, -17);
      });
      break;
    case 7:
      shape(() => {
        move(-12, -3); curve(-12, 8, -5, 15, 0, 17);
        curve(7, 15, 14, 8, 12, -3);
      });
      ctx.fillStyle = '#ad683c';
      shape(() => {
        move(-14, -2); curve(-18, -15, 16, -16, 15, -2);
        curve(9, 3, -8, 3, -14, -2);
      });
      break;
    case 8:
      shape(() => {
        move(7, -16); curve(-12, -24, -24, 4, -7, 14);
        curve(3, 20, 15, 14, 17, 4); curve(-2, 14, -12, -6, 7, -16);
      });
      break;
  }

  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = '#ffffffa0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (kind === 0) {
    move(-11, 10); ctx.quadraticCurveTo(-2, 3, 8, -8);
    move(-3, 3); point(-5, -4);
    move(2, -2); point(8, -2);
  } else if (kind !== 5) {
    ctx.arc(-1, 1, kind === 2 ? 5 : 10, 3.7, 4.55);
  }
  ctx.stroke();
}

function tileSprite(kind, covered) {
  const canvas = document.createElement('canvas');
  canvas.width = 154;
  canvas.height = 166;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(38.5, 39);
  const { width, height } = BOARD;
  const x = -width / 2;
  const y = -height / 2;
  ctx.shadowColor = covered ? '#020d1999' : '#051a20bd';
  ctx.shadowBlur = covered ? 5 : 9;
  ctx.shadowOffsetY = 6;
  round(ctx, x, y + 4, width, height + 2, 9);
  ctx.fillStyle = covered ? '#213f43' : '#9d7d55';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  round(ctx, x + 0.35, y + 0.35, width - 0.7, height - 0.7, 9);
  ctx.fillStyle = covered ? gradient(ctx, y, -y, '#678783', '#39575e') :
    gradient(ctx, y, -y, '#fffbed', '#ecd9ad');
  ctx.fill();
  ctx.strokeStyle = covered ? '#96afa372' : '#fff8db';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  round(ctx, x + 3.5, y + 3.5, width - 7, height - 7, 6.5);
  ctx.strokeStyle = covered ? '#adcdbc33' : '#9c845748';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 10, y + 1.6);
  ctx.lineTo(-x - 10, y + 1.6);
  ctx.strokeStyle = covered ? '#dddcc847' : '#fff';
  ctx.stroke();
  ctx.save();
  ctx.scale(0.9, 0.9);
  if (covered) ctx.globalAlpha = 0.52;
  symbol(ctx, kind);
  ctx.restore();
  return canvas;
}

function sprig(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(0, 28);
  ctx.quadraticCurveTo(-8, -7, 8, -42);
  ctx.stroke();
  for (let i = 0; i < 5; i++) {
    const side = i % 2 ? 1 : -1;
    ctx.beginPath();
    ctx.ellipse(side * 7 + i, 15 - i * 11, 4.5, 10, side * 0.72, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sprites = ICONS.map((_, kind) => [tileSprite(kind, false), tileSprite(kind, true)]);
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W;
    this.backdrop.height = H;
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.age = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.motes = Array.from({ length: 40 }, (_, i) => ({
      x: (i * 137.508) % W, y: (i * 73.7) % H, phase: i * 2.39,
      radius: i % 7 === 0 ? 1.8 : 0.8, drift: 4 + i % 7,
    }));
    this.clear();
    this.paintBackdrop();
  }

  clear() {
    this.age = 0;
    this.flights = new Map();
    this.slides = new Map();
    this.matches = [];
    this.particles = [];
    this.labels = [];
    this.blocked = null;
    this.shakeAt = -10;
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = gradient(ctx, 0, H, COLORS.pine, COLORS.night);
    ctx.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const scale = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.85;
      ctx.globalCompositeOperation = 'soft-light';
      ctx.drawImage(this.image, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(195, 402, 25, 195, 410, 430);
    glow.addColorStop(0, '#58a7833c');
    glow.addColorStop(0.52, '#123f4130');
    glow.addColorStop(1, '#020e19bc');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#a6d5ae35';
    ctx.lineWidth = 0.8;
    for (const [x, y, a, s] of [
      [14, 305, 0.52, 1.55], [366, 266, -0.66, 1.65], [16, 551, 1.1, 1.45],
      [363, 521, 0.45, 1.35], [10, 605, 0.92, 0.75], [380, 576, -0.81, 1.1],
      [22, 791, 0.91, 1.15], [372, 772, -0.91, 1.26],
    ]) sprig(ctx, x, y, a, s);
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(3, devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  drawTile(kind, x, y, scale = 1, covered = false, angle = 0, alpha = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.sprites[kind][Number(covered)], -38.5, -39, 77, 83);
    ctx.restore();
  }

  use(events) {
    for (const event of events) {
      if (event.type === 'pick') {
        this.flights.set(event.tile.id, { ...event, at: this.age });
      }
      if (event.type === 'blocked') this.blocked = { id: event.tile.id, at: this.age };
      if (event.type === 'match') {
        const at = this.age + (this.reduced.matches ? 0 : FLIGHT);
        this.matches.push({ ...event, at });
        const vanished = new Set(event.entries.map(entry => entry.tile.id));
        let slot = 0;
        for (const [from, tile] of event.previous.entries()) {
          if (vanished.has(tile.id)) {
            this.slides.delete(tile.id);
            continue;
          }
          if (from !== slot) this.slides.set(tile.id, { from, slot, at });
          slot++;
        }
        const center = event.entries.reduce((sum, entry) => sum + trayPosition(entry.slot).x, 0) / RULES.matchSize;
        const kind = event.entries[0].tile.kind;
        this.burst(center, TRAY.y, ICONS[kind].light, at, 24);
        this.labels.push({ at, points: event.points, streak: event.streak });
        this.shakeAt = at;
      }
      if (event.type === 'victory') {
        for (const [i, icon] of ICONS.entries()) {
          this.burst(195 + Math.sin(i * 2) * 115, 448 + Math.cos(i * 2) * 100,
            icon.light, this.age + FLIGHT + i * 0.035, 12);
        }
      }
      if (event.type === 'gameover') this.shakeAt = this.age + FLIGHT;
    }
  }

  burst(x, y, color, at, count) {
    if (this.reduced.matches) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 125;
      this.particles.push({
        x, y, color, at, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 80,
        size: 1 + Math.random() * 3.5, life: 0.37 + Math.random() * 0.4,
      });
    }
  }

  ambient(title) {
    const ctx = this.ctx;
    ctx.drawImage(this.backdrop, 0, 0);
    for (const mote of this.motes) {
      const x = mote.x + Math.sin(this.time * 0.22 + mote.phase) * 13;
      const y = (mote.y - this.time * mote.drift % H + H) % H;
      ctx.globalAlpha = 0.35 + Math.sin(this.time * 1.8 + mote.phase) * 0.21;
      disc(ctx, x, y, mote.radius, mote.radius > 1 ? COLORS.gold : COLORS.mint);
    }
    ctx.globalAlpha = 1;
    const y = title ? 426 : 382;
    ctx.strokeStyle = '#bce7bc35';
    ctx.lineWidth = 0.8;
    for (const radius of [104, 122, 145]) {
      ctx.beginPath();
      if (radius === 122) ctx.setLineDash([1, 5]);
      ctx.ellipse(195, y, radius, radius * (title ? 0.57 : 0.78), 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  demo() {
    const ctx = this.ctx;
    const float = this.reduced.matches ? 0 : Math.sin(this.time * 1.55) * 6;
    const halo = ctx.createRadialGradient(195, 421, 10, 195, 421, 142);
    halo.addColorStop(0, '#e4e6a953');
    halo.addColorStop(1, '#a1dba400');
    ctx.fillStyle = halo;
    ctx.fillRect(42, 295, 306, 245);
    for (const [kind, x, y, scale, angle, depth] of [
      [4, 90, 402, 0.76, -0.22, 0.45], [2, 299, 395, 0.84, 0.27, 0.55],
      [6, 125, 467, 0.82, 0.16, -0.55], [1, 275, 457, 0.89, -0.25, -0.45],
      [0, 153, 416, 1.17, -0.19, 0.73], [3, 235, 417, 1.17, 0.18, 0.8],
      [5, 195, 440, 1.48, -0.055, -1],
    ]) this.drawTile(kind, x, y + float * depth, scale, false, angle);
    for (const [x, y, size] of [[65, 427, 6], [318, 429, 7], [102, 367, 4], [270, 366, 4], [244, 477, 4]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = 0.7 + Math.sin(this.time * 2.6 + x) * 0.24;
      ctx.fillStyle = COLORS.gold;
      ctx.beginPath();
      ctx.moveTo(0, -size); ctx.quadraticCurveTo(1, -1, size, 0);
      ctx.quadraticCurveTo(1, 1, 0, size);
      ctx.quadraticCurveTo(-1, 1, -size, 0);
      ctx.quadraticCurveTo(-1, -1, 0, -size);
      ctx.fill();
      ctx.restore();
    }
  }

  tray(game) {
    const ctx = this.ctx;
    const danger = game.tray.length >= RULES.traySize - 1;
    round(ctx, 9, 651, 372, 63, 13);
    ctx.fillStyle = gradient(ctx, 651, 714, '#224f4d', '#0b2329');
    ctx.fill();
    ctx.strokeStyle = danger ? CLR_DANGER : '#9dc6a965';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    for (let i = 0; i < RULES.traySize; i++) {
      const { x, y } = trayPosition(i);
      round(ctx, x - TRAY.width / 2, y - TRAY.height / 2, TRAY.width, TRAY.height, 6);
      ctx.fillStyle = gradient(ctx, 660, 705, '#0b242a', '#16383a');
      ctx.fill();
      ctx.strokeStyle = '#8bae9d44';
      ctx.stroke();
      disc(ctx, x, y, 1.55, '#98c1a785');
    }
    const scale = 0.72;
    for (const [slot, tile] of game.tray.entries()) {
      if (this.flights.has(tile.id)) continue;
      const slide = this.slides.get(tile.id);
      const target = trayPosition(slot);
      if (slide && !this.reduced.matches) {
        target.x = lerp(trayPosition(slide.from).x, target.x,
          ease(Math.max(0, Math.min(1, (this.age - slide.at) / 0.18))));
      }
      this.drawTile(tile.kind, target.x, target.y, scale);
    }
    for (const match of this.matches) {
      const t = (this.age - match.at) / POP;
      for (const { tile, slot } of match.entries) {
        if (this.flights.has(tile.id)) continue;
        const { x, y } = trayPosition(slot);
        const progress = Math.max(0, t);
        this.drawTile(tile.kind, x, y - progress * 13, scale * (1 + progress * 0.22),
          false, 0, 1 - progress);
      }
    }
  }

  effects() {
    const ctx = this.ctx;
    const reduced = this.reduced.matches;
    for (const flight of this.flights.values()) {
      const t = Math.min(1, (this.age - flight.at) / FLIGHT);
      const { x, y } = trayPosition(flight.slot);
      this.drawTile(flight.tile.kind, lerp(flight.tile.x, x, ease(t)),
        lerp(flight.tile.y, y, t * t) - Math.sin(t * Math.PI) * 24,
        lerp(1, 0.72, t), false, Math.sin(t * Math.PI) * 0.12);
    }
    for (const particle of this.particles) {
      const t = this.age - particle.at;
      if (t < 0) continue;
      ctx.globalAlpha = 1 - t / particle.life;
      disc(ctx, particle.x + particle.vx * t, particle.y + particle.vy * t + 115 * t * t,
        particle.size * (1 - 0.55 * t / particle.life), particle.color);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    for (const label of this.labels) {
      const t = this.age - label.at;
      if (t < 0) continue;
      const y = 617 - (reduced ? 0 : t * 33);
      ctx.globalAlpha = Math.min(1, (0.92 - t) * 4);
      ctx.font = '800 22px system-ui';
      ctx.fillStyle = COLORS.gold;
      ctx.fillText('+' + label.points, 195, y);
      if (label.streak > 1) {
        ctx.font = '700 11px system-ui';
        ctx.fillStyle = COLORS.cream;
        ctx.fillText(label.streak + '× COMBO', 195, y + 16);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt, focused) {
    if (!this.reduced.matches) this.time += dt;
    if (game.phase !== 'paused') this.age += dt;
    const flightTime = this.reduced.matches ? 0 : FLIGHT;
    for (const [id, flight] of this.flights) {
      if (this.age - flight.at >= flightTime) this.flights.delete(id);
    }
    for (const [id, slide] of this.slides) {
      if (this.age - slide.at >= 0.18) this.slides.delete(id);
    }
    this.matches = this.matches.filter(match => this.age - match.at < POP);
    this.labels = this.labels.filter(label => this.age - label.at < 0.92);
    this.particles = this.particles.filter(p => this.age - p.at < p.life);

    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.ambient(game.phase === 'title');
    if (game.phase === 'title') {
      this.demo();
      return;
    }

    const shake = this.age - this.shakeAt;
    ctx.save();
    if (!this.reduced.matches && shake >= 0 && shake < 0.22) {
      ctx.translate(Math.sin(shake * 93) * (1 - shake / 0.22) * 3.6, 0);
    }
    for (const tile of game.tiles) {
      if (!game.active.has(tile.id)) continue;
      const covered = !game.available(tile);
      const t = this.blocked?.id === tile.id ? this.age - this.blocked.at : 1;
      const nudge = !this.reduced.matches && t < 0.23 ? Math.sin(t * 79) * (1 - t / 0.23) * 3 : 0;
      this.drawTile(tile.kind, tile.x + nudge, tile.y, 1, covered);
      if (tile.id === focused) {
        round(ctx, tile.x - 25.5, tile.y - 27, 51, 54, 10);
        ctx.strokeStyle = COLORS.gold;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    this.tray(game);
    this.effects();
    ctx.restore();
  }
}

const CLR_DANGER = '#ff9278b0';
