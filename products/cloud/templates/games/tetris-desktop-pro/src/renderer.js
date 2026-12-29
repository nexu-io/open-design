import { FIELD, PALETTE, SHAPES } from './config.js';

const { columns, rows } = FIELD;
const mix = (a, b, t) => a + (b - a) * t;
const tileCache = new Map();

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function tile(kind) {
  if (tileCache.has(kind)) return tileCache.get(kind);
  const canvas = surface(64, 64);
  const ctx = canvas.getContext('2d');
  const [light, mid, dark] = PALETTE[kind];
  const gloss = ctx.createLinearGradient(7, 3, 54, 62);
  gloss.addColorStop(0, light);
  gloss.addColorStop(0.39, mid);
  gloss.addColorStop(1, dark);
  ctx.fillStyle = '#040915';
  ctx.beginPath();
  ctx.roundRect(2, 4, 60, 58, 10);
  ctx.fill();
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.roundRect(2, 1, 60, 58, 9);
  ctx.fill();
  ctx.fillStyle = '#ffffff22';
  ctx.beginPath();
  ctx.roundRect(8, 7, 48, 43, 6);
  ctx.fill();
  ctx.strokeStyle = '#ffffff82';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(10, 12);
  ctx.lineTo(10, 9);
  ctx.lineTo(44, 9);
  ctx.stroke();
  ctx.fillStyle = '#080b322d';
  ctx.fillRect(13, 49, 38, 4);
  ctx.fillStyle = '#ffffff74';
  ctx.fillRect(13, 14, 7, 3);
  tileCache.set(kind, canvas);
  return canvas;
}

export class Renderer {
  constructor(canvas, well, preview) {
    this.canvas = canvas;
    this.well = well;
    this.preview = preview;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.back = surface(1, 1);
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.visual = null;
    this.reset();
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(well);
    this.observer.observe(preview);
    window.addEventListener('resize', () => this.resize());
  }

  reset() {
    this.particles = [];
    this.flashes = [];
    this.popups = [];
    this.trails = [];
    this.shake = 0;
    this.visual = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const well = this.well.getBoundingClientRect();
    this.area = { x: well.left - rect.left, y: well.top - rect.top, w: well.width, h: well.height };
    this.w = rect.width;
    this.h = rect.height;
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(this.w * this.ratio));
    this.canvas.height = Math.max(1, Math.round(this.h * this.ratio));
    this.ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.paintBackdrop();
    this.lastPreview = '';
  }

  paintBackdrop() {
    const { w, h, area } = this;
    if (!w || !h) return;
    const ratio = Math.min(1, 1600 / Math.max(w, h));
    this.back.width = Math.max(1, Math.round(w * ratio));
    this.back.height = Math.max(1, Math.round(h * ratio));
    const ctx = this.back.getContext('2d');
    ctx.scale(ratio, ratio);
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, '#151d40');
    gradient.addColorStop(0.55, '#0e1733');
    gradient.addColorStop(1, '#100e25');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * scale;
      const ih = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.64;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const center = w / 2;
    const aura = ctx.createRadialGradient(center, area.y + area.h * 0.44, 8, center, h * 0.51, Math.max(w, h) * 0.55);
    aura.addColorStop(0, '#5297ed37');
    aura.addColorStop(0.55, '#11183628');
    aura.addColorStop(1, '#060b19bf');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#699ce825';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const y = area.y + area.h * 0.62;
    for (const radius of [0.66, 0.81, 0.97]) {
      ctx.moveTo(center + area.h * radius, y);
      ctx.ellipse(center, y, area.h * radius, area.h * radius * 0.51, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    for (let i = 0; i < 46; i++) {
      const x = ((i * 0.61803398875 + 0.08) % 1) * w;
      const dotY = ((i * 0.41421356 + 0.01) % 1) * h;
      ctx.fillStyle = i % 5 === 0 ? '#94d7ff6b' : '#94d7ff32';
      ctx.fillRect(x, dotY, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1);
    }
  }

  event(effect) {
    if (effect.type === 'clear') {
      const { count, combo, gain, cleared } = effect;
      for (const { y, row } of cleared) {
        this.flashes.push({ y, life: 0.34, max: 0.34 });
        row.forEach((kind, x) => this.burst(x + 0.5, y + 0.5, PALETTE[kind][0], count >= 4 ? 6 : 4));
      }
      const label = combo > 1 ? `×${combo} COMBO` : count === 1 ? 'LINE CLEAR' : `${count} LINES`;
      this.popups = [{ y: Math.max(5, cleared[0].y - 1), label: count >= 4 ? 'FOUR-LINE BURST' : label,
        points: count >= 4 && combo > 1 ? `+${gain}  /  ×${combo} COMBO` : `+${gain}`, life: 1.15, max: 1.15, major: count >= 4 }];
      this.shake = this.motion.matches ? 0 : count >= 4 ? 0.50 : 0.23;
    } else if (effect.type === 'drop' && !this.motion.matches) {
      const distance = Math.max(...effect.cells.map(([, y]) => y)) - effect.from;
      this.trails = effect.cells.map(([x, y]) => ({ x, y, distance, kind: effect.kind, life: 0.20, max: 0.20 }));
      this.shake = Math.max(this.shake, 0.12);
    } else if (effect.type === 'lock') {
      effect.cells.forEach(([x, y]) => this.burst(x + 0.5, y + 0.85, PALETTE[effect.kind][0], 2));
    }
  }

  burst(x, y, color, count) {
    if (this.motion.matches) return;
    for (let i = 0; i < count && this.particles.length < 360; i++) {
      const life = 0.20 + Math.random() * 0.43;
      this.particles.push({ x, y, color, size: 0.04 + Math.random() * 0.15,
        vx: (Math.random() - 0.5) * 13, vy: -Math.random() * 8, life, max: life });
    }
  }

  draw(game, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 2.5);
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 15 * dt;
    }
    for (const name of ['particles', 'flashes', 'popups', 'trails']) {
      this[name] = this[name].filter(effect => (effect.life -= dt) > 0);
    }
    const { ctx, area } = this;
    if (!area.w || !area.h) return;
    ctx.drawImage(this.back, 0, 0, this.w, this.h);
    ctx.save();
    const jitter = this.shake * 9;
    ctx.translate(area.x + Math.sin(this.time * 122) * jitter, area.y + Math.cos(this.time * 111) * jitter * 0.45);
    this.frame(ctx, area);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, area.w, area.h, 10);
    ctx.clip();
    ctx.scale(area.w / columns, area.h / rows);
    this.grid(ctx, area.w);
    if (game.phase === 'title') this.attract(ctx, game);
    else this.blocks(ctx, game, dt);
    this.effects(ctx);
    ctx.restore();
    ctx.restore();
    const preview = game.queue[0];
    if (this.lastPreview !== preview) this.drawPreview(preview);
  }

  frame(ctx, { w, h }) {
    ctx.shadowBlur = 28;
    ctx.shadowColor = '#3d90fb38';
    ctx.fillStyle = '#091329ef';
    ctx.beginPath();
    ctx.roundRect(-3, -3, w + 6, h + 6, 13);
    ctx.fill();
    ctx.shadowBlur = 0;
    const edge = ctx.createLinearGradient(0, 0, w, h);
    edge.addColorStop(0, '#9eeaffb0');
    edge.addColorStop(0.42, '#374c7bca');
    edge.addColorStop(1, '#8b67d9b0');
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[-3, -3, 1, 1], [w + 3, -3, -1, 1], [-3, h + 3, 1, -1], [w + 3, h + 3, -1, -1]]) {
      ctx.moveTo(x, y + dy * 19);
      ctx.lineTo(x, y + dy * 10);
      ctx.quadraticCurveTo(x, y, x + dx * 10, y);
      ctx.lineTo(x + dx * 19, y);
    }
    ctx.strokeStyle = '#a6ecffc0';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  grid(ctx, width) {
    ctx.fillStyle = '#253b6a1f';
    for (let x = 0; x < columns; x += 2) ctx.fillRect(x, 0, 1, rows);
    ctx.strokeStyle = '#709aca23';
    ctx.lineWidth = columns / width;
    ctx.beginPath();
    for (let x = 1; x < columns; x++) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, rows);
    }
    for (let y = 1; y < rows; y++) {
      ctx.moveTo(0, y);
      ctx.lineTo(columns, y);
    }
    ctx.stroke();
  }

  attract(ctx, game) {
    ctx.globalAlpha = 0.56;
    const beds = ['..........', '.......d..', '..b...ddd.', '.bb.a.ccd.', 'bbbaa.ccdd', 'bbbbaaacdd'];
    const colors = { a: 'corner', b: 'rail', c: 'stair', d: 'bridge' };
    beds.forEach((row, y) => Array.from(row).forEach((code, x) => {
      if (colors[code]) this.block(ctx, x, rows - beds.length + y, colors[code]);
    }));
    for (const [kind, x, y, pace] of [[game.piece?.kind ?? 'rail', 2, 1, 0.45], ['bridge', 7, 4, 0.32], ['kite', 2, 9, 0.24]]) {
      const drift = this.motion.matches ? 0 : Math.sin(this.time * 1.25 + y) * pace;
      for (const [dx, dy] of SHAPES[kind]) this.block(ctx, x + dx, y + dy + drift, kind);
    }
    ctx.globalAlpha = 1;
  }

  blocks(ctx, game, dt) {
    game.board.forEach((row, y) => row.forEach((kind, x) => {
      if (kind) this.block(ctx, x, y, kind);
    }));
    const piece = game.piece;
    if (!piece) return;
    const landing = game.landingY();
    if (landing !== piece.y) {
      const tint = PALETTE[piece.kind][0];
      ctx.strokeStyle = tint + 'ac';
      ctx.fillStyle = tint + '22';
      ctx.lineWidth = 0.043;
      for (const [x, y] of game.cells({ ...piece, y: landing })) {
        ctx.beginPath();
        ctx.roundRect(x + 0.095, y + 0.095, 0.81, 0.81, 0.13);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (this.lastPiece !== game.pieces || !this.visual || this.motion.matches) {
      this.visual = { x: piece.x, y: piece.y };
      this.lastPiece = game.pieces;
    } else {
      const blend = 1 - Math.exp(-dt * 38);
      this.visual.x = mix(this.visual.x, piece.x, blend);
      this.visual.y = mix(this.visual.y, piece.y, blend);
    }
    for (const [dx, dy] of piece.shape) this.block(ctx, this.visual.x + dx, this.visual.y + dy, piece.kind);
  }

  block(ctx, x, y, kind) {
    ctx.drawImage(tile(kind), x + 0.025, y + 0.025, 0.95, 0.95);
  }

  effects(ctx) {
    for (const trail of this.trails) {
      ctx.globalAlpha = trail.life / trail.max * 0.26;
      const gradient = ctx.createLinearGradient(0, trail.y - trail.distance, 0, trail.y + 1);
      gradient.addColorStop(0, '#ffffff00');
      gradient.addColorStop(1, PALETTE[trail.kind][0]);
      ctx.fillStyle = gradient;
      ctx.fillRect(trail.x + 0.16, trail.y - trail.distance, 0.68, trail.distance + 1);
    }
    for (const flash of this.flashes) {
      ctx.globalAlpha = flash.life / flash.max * (this.motion.matches ? 0.32 : 0.65);
      ctx.fillStyle = '#b1f9ff';
      ctx.fillRect(0, flash.y + 0.06, columns, 0.88);
    }
    for (const particle of this.particles) {
      ctx.globalAlpha = particle.life / particle.max;
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3.5);
      const y = popup.y - (this.motion.matches ? 0 : 1.6 * (1 - popup.life / popup.max));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0a1632';
      ctx.lineWidth = 0.18;
      ctx.font = `900 ${popup.major ? 0.72 : 0.62}px system-ui`;
      ctx.fillStyle = popup.major ? '#ffd49b' : '#efffff';
      ctx.strokeText(popup.label, columns / 2, y);
      ctx.fillText(popup.label, columns / 2, y);
      ctx.font = '800 0.44px system-ui';
      ctx.fillStyle = '#87fff3';
      ctx.strokeText(popup.points, columns / 2, y + 0.65);
      ctx.fillText(popup.points, columns / 2, y + 0.65);
    }
    ctx.globalAlpha = 1;
  }

  drawPreview(kind) {
    const { clientWidth: width, clientHeight: height } = this.preview;
    if (!width || !height || !SHAPES[kind]) return;
    this.lastPreview = kind;
    this.preview.setAttribute('aria-label', `Next piece: ${kind}`);
    this.preview.width = Math.round(width * this.ratio);
    this.preview.height = Math.round(height * this.ratio);
    const ctx = this.preview.getContext('2d');
    const cells = SHAPES[kind];
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const cols = Math.max(...xs) - left + 1;
    const lines = Math.max(...ys) - top + 1;
    const size = Math.min((width - 4) / cols, (height - 4) / lines, 24);
    ctx.scale(this.ratio, this.ratio);
    ctx.translate((width - cols * size) / 2, (height - lines * size) / 2);
    ctx.scale(size, size);
    cells.forEach(([x, y]) => this.block(ctx, x - left, y - top, kind));
  }
}
