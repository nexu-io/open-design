import { BACKDROP, BLOCKS, FIELD, TRAY } from './config.js';

const { width: W, height: H, tile: S } = FIELD;
const symbols = [
  ['..000000..', '.00000000.', '0000000000', '0010000100', '.23333332.', '.23323332.', '..333333..', '..2.22.2..', '..2....2..'],
  ['.00....00.', '0000..0000', '0101001010', '.11100111.', '..112211..', '.01111110.', '0001221000', '.00122100.', '......22..'],
  ['....3.3...', '...33333..', '.00133100.', '0011111100', '0110110110', '0111111120', '.11011012.', '..111122..', '...2222...'],
  ['....22....', '...2002...', '..000000..', '..030000..', '..030001..', '.00000111.', '0000011111', '.22222222.', '....11....'],
  ['....00....', '...0000...', '..000000..', '.00033000.', '0003330000', '0010000000', '.11000111.', '..111111..', '....22....'],
  ['.....33...', '....3333..', '...3300...', '..000111..', '.00300112.', '.00011112.', '.00111122.', '..111122..', '...2222...'],
  ['.....3.3..', '....3333..', '.....3300.', '...000001.', '..000111..', '..011112..', '.011112...', '.11222....', '.22.......'],
  ['.....000..', '...0000...', '..0000....', '.0030.....', '.0000....3', '.10000....', '..1000000.', '...111112.', '.....222..'],
];

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y, end, ...colors) {
  const paint = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function label(ctx, message, x, y, font, color, align = 'center') {
  ctx.font = font + ' system-ui, sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(message, x, y);
}

function icon(ctx, kind, x, y, pixel) {
  for (const [row, line] of symbols[kind].entries()) {
    for (const [col, swatch] of [...line].entries()) {
      if (swatch === '.') continue;
      const px = x + col * pixel;
      const py = y + row * pixel;
      ctx.fillStyle = BLOCKS[kind].ink;
      ctx.fillRect(px - pixel / 7, py - pixel / 8, pixel * 1.28, pixel * 1.35);
    }
  }
  for (const [row, line] of symbols[kind].entries()) {
    for (const [col, swatch] of [...line].entries()) {
      if (swatch === '.') continue;
      ctx.fillStyle = BLOCKS[kind].colors[Number(swatch)];
      ctx.fillRect(x + col * pixel, y + row * pixel, pixel + 0.05, pixel + 0.05);
    }
  }
  if (kind === 0) {
    ctx.fillStyle = '#482f37';
    ctx.fillRect(x + 3 * pixel, y + 4 * pixel, pixel * 0.68, pixel * 0.75);
    ctx.fillRect(x + 6.3 * pixel, y + 4 * pixel, pixel * 0.68, pixel * 0.75);
    ctx.fillStyle = '#d5897b';
    ctx.fillRect(x + 4.4 * pixel, y + 5 * pixel, pixel * 1.15, pixel * 0.65);
  }
}

function tileArt(kind, dim) {
  const sheet = surface((S + 12) * 3, (S + 14) * 3);
  const ctx = sheet.getContext('2d');
  const palette = BLOCKS[kind];
  ctx.scale(3, 3);
  ctx.translate(5, 3);
  ctx.shadowColor = dim ? '#13293970' : '#1738448c';
  ctx.shadowBlur = dim ? 3 : 7;
  ctx.shadowOffsetY = 3;
  box(ctx, 0, 0, S, S, 10, palette.edge);
  ctx.shadowColor = 'transparent';
  box(ctx, 0, 0, S, S - 4, 10, gradient(ctx, 0, S - 4, palette.light, palette.face));
  box(ctx, 3, 3, S - 6, 4, 2, '#ffffffb0');
  box(ctx, 5, S - 10, S - 10, 1, 0.5, '#ffffff80');
  icon(ctx, kind, 9.5, 9, 2.8);
  if (dim) box(ctx, 0, 0, S, S, 10, '#18374f9e');
  return sheet;
}

function glint(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.24, y - size * 0.24);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x + size * 0.24, y + size * 0.24);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * 0.24, y + size * 0.24);
  ctx.lineTo(x - size, y);
  ctx.lineTo(x - size * 0.24, y - size * 0.24);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

const slotX = slot => TRAY.x + slot * TRAY.pitch;

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = reducedMotion;
    this.art = BLOCKS.map((_, index) => [tileArt(index, false), tileArt(index, true)]);
    this.mascot = surface(148, 134);
    icon(this.mascot.getContext('2d'), 0, 4, 4, 14);
    this.backdrop = surface(W * 2, H * 2);
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.paintBackdrop();
    this.image.src = BACKDROP;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.flights = [];
    this.trayTiles = new Map();
    this.reveals = new Map();
    this.shake = 0;
    this.stamp = null;
    this.hover = null;
    this.cursor = null;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, H, '#87bcdf', '#c3e8e6', '#a7c981', '#456c47');
    ctx.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const scale = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, H, '#15416123', '#2451651a', '#103b304d');
    ctx.fillRect(0, 0, W, H);
  }

  tile(kind, x, y, size = S, dim = false) {
    const scale = size / S;
    this.ctx.drawImage(this.art[kind][Number(dim)], x - 5 * scale, y - 3 * scale,
      (S + 12) * scale, (S + 14) * scale);
  }

  burst(x, y, colors, count, power, delay = 0) {
    if (this.reducedMotion.matches) count = Math.min(4, count);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = (0.35 + Math.random() * 0.65) * power;
      this.particles.push({
        x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - 20,
        start: this.time + delay, life: 0.32 + Math.random() * 0.45,
        size: 1.8 + Math.random() * 3.5, color: colors[i % colors.length], spin: Math.random() * 7,
      });
    }
  }

  feedback(event, game) {
    const { tile, rejected, slot, matched, revealed, points, combo, phase } = event;
    if (rejected) {
      this.stamp = { id: tile.id, until: this.time + 0.28 };
      return;
    }

    const colors = BLOCKS[tile.kind].colors;
    const duration = this.reducedMotion.matches ? 0 : 0.23;
    if (duration) this.flights.push({ tile, slot, start: this.time, duration });
    this.burst(tile.x + S / 2, tile.y + S / 2, colors, 9, 78);
    for (const id of revealed) this.reveals.set(id, this.time + 0.4);
    if (matched.length) {
      for (const index of matched) this.burst(slotX(index) + TRAY.size / 2,
        TRAY.y + TRAY.size / 2, [...colors, '#fff8cb'], 13, 150, duration);
      this.popups.push({ x: W / 2, y: 574, text: combo > 1 ? `+${points}  ·  ${combo}× COMBO` : `+${points}  ·  TRIPLE`,
        start: this.time + duration });
      if (!this.reducedMotion.matches) this.shake = combo > 1 ? 5 : 2.5;
    }
    if (phase === 'victory') {
      for (const [index, x] of [62, 133, 263, 334].entries()) {
        this.burst(x, 460, ['#ffe493', '#fff8e7', '#90e6a5', '#f99ea8'], 16, 290, duration + index * 0.065);
      }
    }
    if (phase === 'gameover' && !this.reducedMotion.matches) this.shake = 6;

    const next = new Map();
    for (const [index, item] of game.tray.entries()) {
      const old = this.trayTiles.get(item.id);
      const from = old ? this.trayPosition(old) : slotX(slot);
      const changed = !old || old.target !== slotX(index);
      const entry = changed ? { item, from, target: slotX(index), start: this.time,
        wait: old ? Math.max(old.wait, matched.length && duration ? this.time + duration : this.time) : this.time + duration } : old;
      next.set(item.id, entry);
    }
    this.trayTiles = next;

    if (matched.length && duration) {
      // Keep the two existing blocks visible until the third flies into place.
      for (const index of matched) {
        if (index !== slot) this.flights.push({
          tile: { ...tile, x: slotX(index), y: TRAY.y }, slot: index, start: this.time, duration, parked: true,
        });
      }
    }
  }

  trayPosition(entry) {
    if (this.reducedMotion.matches) return entry.target;
    const progress = Math.max(0, Math.min(1, (this.time - entry.start) / 0.15));
    return entry.target + (entry.from - entry.target) * (1 - progress) ** 3;
  }

  ambient() {
    const ctx = this.ctx;
    const t = this.reducedMotion.matches ? 0 : this.time;
    for (let i = 0; i < 18; i++) {
      const x = ((i * 83 + 31) % W) + Math.sin(t * 0.45 + i) * 13;
      const y = ((i * 67 + 67 - t * (5 + i % 3) + H * 1000) % (H - 90)) + 50;
      ctx.globalAlpha = 0.33 + Math.sin(t * 1.3 + i) * 0.19;
      glint(ctx, x, y, i % 4 === 0 ? 4.5 : 2.2, '#fff9d3');
    }
    ctx.globalAlpha = 1;
  }

  title() {
    const ctx = this.ctx;
    const t = this.reducedMotion.matches ? 0 : this.time;
    const halo = ctx.createRadialGradient(198, 198, 20, 198, 198, 162);
    halo.addColorStop(0, '#fff5caba');
    halo.addColorStop(0.62, '#fff6d957');
    halo.addColorStop(1, '#fff6d900');
    ctx.fillStyle = halo;
    ctx.fillRect(12, 32, 372, 350);

    const orbit = [[1, 66, 156, 51, -0.21], [2, 281, 122, 48, 0.18], [3, 289, 246, 58, 0.20],
      [4, 54, 256, 54, -0.15], [5, 151, 103, 35, -0.24], [6, 231, 289, 40, 0.2]];
    for (const [kind, x, y, size, angle] of orbit) {
      ctx.save();
      ctx.translate(x + size / 2, y + size / 2 + Math.sin(t * 1.5 + kind) * 7);
      ctx.rotate(angle + Math.sin(t + kind) * 0.08);
      this.tile(kind, -size / 2, -size / 2, size);
      ctx.restore();
    }

    const bob = Math.sin(t * 2.1) * 6;
    ctx.fillStyle = '#25717a38';
    ctx.beginPath();
    ctx.ellipse(198, 304, 70 - bob * 0.7, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(198, 217 + bob);
    ctx.rotate(Math.sin(t * 1.35) * 0.045 - 0.08);
    this.tile(0, -73, -73, 146);
    ctx.shadowColor = '#65473342';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 4;
    box(ctx, -63, -61, 126, 119, 17, gradient(ctx, -61, 57, '#fff3d9', '#ffe9bf', '#ffe2aa'));
    ctx.shadowColor = 'transparent';
    ctx.drawImage(this.mascot, -61, -61, 122, 110);
    ctx.restore();

    for (const [index, [x, y, size]] of [[119, 110, 13], [272, 205, 9], [125, 284, 12], [320, 198, 8], [70, 219, 8]].entries()) {
      glint(ctx, x, y, size * (0.86 + Math.sin(index + t * 2) * 0.14), '#fff8d8');
    }
  }

  board(game) {
    const ctx = this.ctx;
    const light = ctx.createRadialGradient(198, 325, 60, 198, 325, 252);
    light.addColorStop(0, '#e1fff580');
    light.addColorStop(1, '#e1fff500');
    ctx.fillStyle = light;
    ctx.fillRect(0, 90, W, 450);

    for (const tile of game.tiles) {
      if (tile.removed) continue;
      const rejection = this.stamp?.id === tile.id && this.stamp.until > this.time;
      const offset = rejection && !this.reducedMotion.matches ? Math.sin((this.stamp.until - this.time) * 58) * 2 : 0;
      this.tile(tile.kind, tile.x + offset, tile.y, S, tile.blockers > 0);
      const reveal = this.reveals.get(tile.id) - this.time;
      if (reveal > 0) {
        ctx.globalAlpha = reveal * 1.7;
        glint(ctx, tile.x + S - 7, tile.y + 8, 7, '#fffef2');
        ctx.globalAlpha = 1;
      }
      if (rejection || (!tile.blockers && (tile.id === this.hover || tile.id === this.cursor))) {
        ctx.beginPath();
        ctx.roundRect(tile.x + 1, tile.y + 1, S - 2, S - 3, 9);
        ctx.lineWidth = tile.id === this.cursor ? 3 : 2;
        ctx.strokeStyle = rejection ? '#f28a8a' : '#fff9d6';
        ctx.stroke();
      }
    }
  }

  drawTray(game) {
    const ctx = this.ctx;
    const danger = game.tray.length >= TRAY.capacity - 1;
    const closed = game.phase === 'gameover';
    box(ctx, 16, 551, W - 32, 89, 20, '#193b3860');
    box(ctx, 16, 547, W - 32, 89, 20, gradient(ctx, 547, 636, '#1c514d', '#102f33'));
    box(ctx, 29, 549, W - 58, 2, 1, '#b7e1c347');
    label(ctx, 'MATCH TRAY', 29, 567, '800 11px', '#e7f4e5', 'left');
    for (let index = 0; index < TRAY.capacity; index++) {
      box(ctx, slotX(index), TRAY.y, TRAY.size, TRAY.size, 9,
        closed || (danger && index === TRAY.capacity - 1) ? '#633d42' : '#102f36');
      box(ctx, slotX(index) + 2, TRAY.y + 2, TRAY.size - 4, TRAY.size - 4, 7, '#ffffff0a');
      glint(ctx, slotX(index) + TRAY.size / 2, TRAY.y + TRAY.size / 2, 4, '#a9d5c443');
    }
    label(ctx, `${game.tray.length} / ${TRAY.capacity}`, W - 29, 567, '800 13px',
      danger ? '#ffb2a2' : '#c7e8d8', 'right');

    for (const entry of this.trayTiles.values()) {
      if (this.time < entry.wait) continue;
      this.tile(entry.item.kind, this.trayPosition(entry), TRAY.y, TRAY.size);
    }
    this.flights = this.flights.filter(flight => this.time < flight.start + flight.duration);
    for (const { tile, slot, start, duration, parked } of this.flights) {
      const p = (this.time - start) / duration;
      const ease = 1 - (1 - p) ** 2;
      const x = tile.x + (slotX(slot) - tile.x) * ease;
      const y = tile.y + (TRAY.y - tile.y) * ease - (parked ? 0 : Math.sin(Math.PI * p) * 24);
      this.tile(tile.kind, x, y, parked ? TRAY.size : S + (TRAY.size - S) * ease);
    }
  }

  effects() {
    const ctx = this.ctx;
    this.particles = this.particles.filter(particle => this.time - particle.start < particle.life);
    for (const p of this.particles) {
      const age = this.time - p.start;
      if (age < 0) continue;
      ctx.save();
      ctx.translate(p.x + p.vx * age, p.y + p.vy * age + 130 * age ** 2);
      ctx.rotate(p.spin * age);
      ctx.globalAlpha = 1 - age / p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
    this.popups = this.popups.filter(popup => this.time - popup.start < 1.05);
    for (const p of this.popups) {
      const age = this.time - p.start;
      if (age < 0) continue;
      const y = p.y - 28 - (this.reducedMotion.matches ? 0 : age * 54);
      ctx.globalAlpha = Math.min(1, (1.05 - age) * 3);
      const width = p.text.length * 8.4 + 24;
      box(ctx, p.x - width / 2, y - 15, width, 30, 15, '#143e42');
      label(ctx, p.text, p.x, y, '900 14px', '#ffedaa');
      ctx.globalAlpha = 1;
    }
  }

  draw(game, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 20);
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, W, H);
    this.ambient();
    if (game.phase === 'title') {
      this.title();
      return;
    }
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.time * 113) * this.shake, Math.cos(this.time * 137) * this.shake * 0.45);
    }
    this.board(game);
    this.drawTray(game);
    ctx.restore();
    this.effects();
  }
}
