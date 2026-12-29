import { FACES, PALETTE, RULES } from './config.js';
import { isFree } from './game.js';

const { deepJade, felt, gold, ivory, cream, ink, vermilion, bamboo } = PALETTE;
const TAU = Math.PI * 2;
const ranks = [
  [], [[0, 0]], [[0, -1], [0, 1]], [[-1, -1], [0, 0], [1, 1]],
  [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [1, 1]],
  [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1], [-1, 0], [1, 0]],
  Array.from({ length: 9 }, (_, i) => [i % 3 - 1, Math.floor(i / 3) - 1]),
];

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, y, length, top, bottom) {
  const result = ctx.createLinearGradient(0, y, 0, y + length);
  result.addColorStop(0, top);
  result.addColorStop(1, bottom);
  return result;
}

function circle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function label(ctx, text, x, y, size, color, weight = 750) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function stamp(ctx, face) {
  const { suit, value } = face;
  if (suit === 'characters') {
    label(ctx, value, 50, 42, 46, ink);
    label(ctx, '萬', 50, 88, 33, vermilion);
  } else if (suit === 'honor') {
    if (value === '白') {
      ctx.lineWidth = 5;
      rounded(ctx, 23, 27, 54, 67, 8, null, ink);
      ctx.lineWidth = 2;
      rounded(ctx, 30, 34, 40, 53, 4, null, bamboo);
    } else {
      label(ctx, value, 50, 63, 65, value === '中' ? vermilion : value === '發' ? bamboo : ink);
    }
  } else {
    const dots = suit === 'dots';
    for (const [i, [col, row]] of ranks[value].entries()) {
      const x = 50 + col * 23;
      const y = 63 + row * 27;
      const color = i === Math.floor(value / 2) ? vermilion : dots ? ink : bamboo;
      if (dots) {
        const radius = value === 1 ? 26 : 9;
        circle(ctx, x, y, radius, color);
        circle(ctx, x, y, radius * 0.68, cream);
        circle(ctx, x, y, radius * 0.45, color);
        if (value === 1) {
          for (let petal = 0; petal < 8; petal++) {
            const angle = petal * TAU / 8;
            circle(ctx, x + Math.cos(angle) * 17, y + Math.sin(angle) * 17, 2.2, color);
          }
        }
      } else {
        const w = value === 1 ? 25 : 12;
        const h = value === 1 ? 56 : 22;
        rounded(ctx, x - w / 2, y - h / 2, w, h, w * 0.37, color);
        rounded(ctx, x - w * 0.26, y - h * 0.36, w * 0.18, h * 0.7, 2, '#fffae68f');
        rounded(ctx, x - w * 0.56, y - 1, w * 1.12, 2, 1, color);
        if (value === 1) {
          ctx.save();
          ctx.translate(x, y - 5);
          ctx.rotate(-0.65);
          rounded(ctx, 2, -27, 10, 26, 5, bamboo);
          ctx.restore();
        }
      }
    }
  }
}

function makeTile(face, open) {
  const sprite = document.createElement('canvas');
  sprite.width = 100;
  sprite.height = 142;
  const ctx = sprite.getContext('2d');
  rounded(ctx, 1, 7, 98, 135, 12, gradient(ctx, 0, 142, '#74a48a', '#347158'));
  rounded(ctx, 1, 4, 98, 130, 12, '#c7a878');
  rounded(ctx, 1, 0, 98, 127, 12, gradient(ctx, 0, 130, open ? '#fffef0' : '#eadcbb', open ? '#eed9a6' : '#c6b68e'));
  ctx.lineWidth = 1.5;
  rounded(ctx, 4, 3, 92, 121, 10, null, '#ffffffab');
  rounded(ctx, 8, 7, 84, 36, 8, gradient(ctx, 0, 49, '#ffffff5e', '#ffffff00'));
  stamp(ctx, face);
  return sprite;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.art = new Image();
    this.art.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.sprites = FACES.map((face) => [makeTile(face, false), makeTile(face, true)]);
    this.particles = [];
    this.pops = [];
    this.time = 0;
    this.shake = 0;
    this.hitTiles = [];
    this.flash = null;
    this.hover = null;
    this.focus = null;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.layoutTiles = null;
    this.w = width;
    this.h = height;
    this.dpr = Math.min(RULES.pixelRatio, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(height * this.dpr));
  }

  layout(tiles, title) {
    const narrow = this.w <= 650;
    const x = title && !narrow ? this.w * 0.43 : 14;
    const w = this.w - x - (title && !narrow ? this.w * 0.045 : 14);
    const y = title ? this.h * (narrow ? 0.52 : 0.20) : (this.h < 500 ? 70 : 100);
    const h = title ? this.h * (narrow ? 0.40 : 0.64) : this.h - y - (this.h < 500 ? 66 : 105);
    const points = tiles.map((tile) => ({
      tile,
      gx: tile.x * 1.04 - tile.z * 0.075,
      gy: tile.y * 1.29 - tile.z * 0.16,
    }));
    const left = Math.min(...points.map((p) => p.gx));
    const top = Math.min(...points.map((p) => p.gy));
    const spanX = Math.max(...points.map((p) => p.gx)) - left + 1;
    const spanY = Math.max(...points.map((p) => p.gy)) - top + 1.42;
    const size = Math.max(1, Math.min((w - 16) / spanX, (h - 18) / spanY, title ? 80 : 96));
    const bx = x + (w - spanX * size) / 2;
    const by = y + (h - spanY * size) / 2;
    return points.map(({ tile, gx, gy }) => ({
      tile, x: bx + (gx - left) * size, y: by + (gy - top) * size, size,
    }));
  }

  hit(x, y) {
    for (let i = this.hitTiles.length - 1; i >= 0; i--) {
      const point = this.hitTiles[i];
      if (point.tile.active && x >= point.x && x <= point.x + point.size
          && y >= point.y && y <= point.y + point.size * 1.42) return point.tile.id;
    }
    return null;
  }

  event(event) {
    if (event.type === 'deal' || event.type === 'shuffle') {
      this.particles = [];
      this.pops = [];
      this.flash = null;
      this.hover = this.focus = null;
      return;
    }
    if (['blocked', 'mismatch'].includes(event.type)) {
      this.flash = { id: event.type === 'blocked' ? event.tile.id : event.previous.id, until: this.time + 0.32 };
      if (!this.reduceMotion) this.shake = Math.max(this.shake, 1.7);
    }
    if (event.type !== 'match') return;
    const centers = this.hitTiles.filter((p) => event.tiles.includes(p.tile));
    if (!centers.length) return;
    if (!this.reduceMotion) this.shake = Math.min(4, 1.3 + event.combo * 0.35);
    for (const point of centers) {
      const x = point.x + point.size * 0.5;
      const y = point.y + point.size * 0.62;
      this.pops.push({ ...point, age: 0, echo: true });
      for (let i = 0; i < (this.reduceMotion ? 5 : 18); i++) {
        const angle = Math.random() * TAU;
        const speed = 25 + Math.random() * 132;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
          life: 0.36 + Math.random() * 0.45, age: 0, size: 1.5 + Math.random() * 3.2, color: i % 3 ? gold : ivory });
      }
    }
    this.pops.push({
      x: centers.reduce((sum, p) => sum + p.x + p.size / 2, 0) / centers.length,
      y: Math.max(32, Math.min(...centers.map((p) => p.y))),
      text: `+${event.points}${event.combo > 1 ? `  ·  ×${event.combo}` : ''}`, age: 0,
    });
  }

  background() {
    const { ctx, w, h } = this;
    ctx.fillStyle = gradient(ctx, 0, h, felt, deepJade);
    ctx.fillRect(0, 0, w, h);
    if (this.art.complete && this.art.naturalWidth) {
      const scale = Math.max(w / this.art.naturalWidth, h / this.art.naturalHeight);
      const aw = this.art.naturalWidth * scale;
      const ah = this.art.naturalHeight * scale;
      ctx.drawImage(this.art, (w - aw) / 2, (h - ah) * 0.96, aw, ah);
      ctx.fillStyle = gradient(ctx, 0, h, '#0e302dcc', '#0a2925af');
      ctx.fillRect(0, 0, w, h);
    }
    const halo = ctx.createRadialGradient(w * 0.56, h * 0.48, 0, w * 0.56, h * 0.48, Math.max(w, h) * 0.68);
    halo.addColorStop(0, '#54a58237');
    halo.addColorStop(1, '#061b1abf');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 1;
    rounded(ctx, 9.5, 9.5, w - 19, h - 19, 19, null, '#e8c78332');
    rounded(ctx, 14.5, 14.5, w - 29, h - 29, 15, null, '#e8c78312');
    for (let i = 0; i < 30; i++) {
      const x = ((i * 0.618 + 0.06) % 1) * w;
      const t = this.reduceMotion ? 0 : this.time;
      const y = ((i * 0.381 + 1 - (t * (0.005 + i % 5 * 0.001)) % 1) % 1) * h;
      ctx.globalAlpha = 0.12 + 0.15 * (1 + Math.sin(i * 3 + t));
      circle(ctx, x, y, 0.7 + i % 4 * 0.28, gold);
    }
    ctx.globalAlpha = 1;
  }

  tray(title) {
    const { ctx, w, h } = this;
    const narrow = w <= 650;
    const x = title && !narrow ? w * 0.43 : Math.max(23, w * 0.038);
    const fieldTop = h < 500 ? 68 : 96;
    const fieldBottom = h - (h < 500 ? 64 : 100);
    const y = title ? h * (narrow ? 0.52 : 0.20) : narrow ? Math.max(fieldTop, this.boardTop - 27) : fieldTop;
    const right = w - (title && !narrow ? w * 0.045 : Math.max(23, w * 0.038));
    const bottom = title ? h * (narrow ? 0.92 : 0.84) : narrow ? Math.min(fieldBottom, this.boardBottom + 27) : fieldBottom;
    const height = Math.max(55, bottom - y);
    ctx.shadowColor = '#031512a0';
    ctx.shadowBlur = 23;
    ctx.shadowOffsetY = 10;
    rounded(ctx, x, y, right - x, height, 28, gradient(ctx, y, height, '#316758d9', '#123d34e8'));
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1;
    rounded(ctx, x, y, right - x, height, 28, null, '#ecc98965');
    rounded(ctx, x + 6, y + 6, right - x - 12, height - 12, 23, null, '#ecc98928');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 7, y + 7, right - x - 14, height - 14, 22);
    ctx.clip();
    ctx.strokeStyle = '#cfe0ac0c';
    for (let i = x - height; i < right; i += 17) {
      ctx.beginPath();
      ctx.moveTo(i, y);
      ctx.lineTo(i + height, y + height);
      ctx.stroke();
    }
    ctx.restore();
    for (const [cx, cy] of [[x + 18, y + 18], [right - 18, y + 18], [x + 18, y + height - 18], [right - 18, y + height - 18]]) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      rounded(ctx, -2.4, -2.4, 4.8, 4.8, 0.6, gold);
      ctx.restore();
    }
  }

  tile(point, game, preview) {
    const { ctx } = this;
    const { tile, x, y, size } = point;
    const free = isFree(tile);
    const selected = tile === game.selected;
    const hinted = game.hintTiles.includes(tile.id);
    const focused = this.focus === tile.id;
    const flashed = this.flash?.id === tile.id && this.flash.until > this.time;
    const rise = !preview && (selected || (free && this.hover === tile.id)) ? -size * 0.033 : 0;
    ctx.save();
    ctx.shadowColor = selected || hinted ? '#ffe28c9c' : '#081e1ba8';
    ctx.shadowBlur = selected || hinted ? 14 : Math.max(2, size * 0.09);
    ctx.shadowOffsetY = selected ? 0 : size * 0.05;
    ctx.drawImage(this.sprites[tile.face][Number(free)], x, y + rise, size, size * 1.42);
    ctx.shadowColor = 'transparent';
    if (selected || hinted || flashed || focused) {
      ctx.globalAlpha = hinted && !this.reduceMotion ? 0.72 + Math.sin(this.time * 8) * 0.23 : 1;
      ctx.lineWidth = focused ? 2 : Math.max(2, size * 0.038);
      rounded(ctx, x + 1, y + rise + 1, size - 2, size * 1.27 - 2, size * 0.12, null,
        flashed ? '#f18c73' : focused ? '#f5fff2' : '#ffd26c');
    }
    ctx.restore();
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      circle(ctx, p.x, p.y, p.size, p.color);
    }
    this.pops = this.pops.filter((p) => p.age < (p.echo ? 0.25 : 0.95));
    for (const p of this.pops) {
      p.age += dt;
      ctx.globalAlpha = Math.max(0, 1 - p.age / (p.echo ? 0.25 : 0.95));
      if (p.echo) {
        const size = p.size * (1 + p.age * 0.45);
        ctx.drawImage(this.sprites[p.tile.face][1], p.x + (p.size - size) / 2, p.y - p.age * 48, size, size * 1.42);
      } else {
        ctx.shadowColor = deepJade;
        ctx.shadowBlur = 8;
        label(ctx, p.text, p.x, p.y - p.age * 44, 20, ivory, 850);
        ctx.shadowColor = 'transparent';
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx, w, h } = this;
    if (w < 32 || h < 32) return;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 19);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.background();
    const title = game.phase === 'ready';
    ctx.save();
    ctx.translate(Math.sin(this.time * 85) * this.shake, Math.cos(this.time * 64) * this.shake * 0.6);
    if (this.layoutTiles !== game.tiles || this.layoutTitle !== title) {
      this.layoutTiles = game.tiles;
      this.layoutTitle = title;
      this.hitTiles = this.layout(game.tiles, title);
      this.boardTop = Math.min(...this.hitTiles.map((point) => point.y));
      this.boardBottom = Math.max(...this.hitTiles.map((point) => point.y + point.size * 1.42));
    }
    this.tray(title);
    for (const point of this.hitTiles) {
      if (point.tile.active) this.tile(point, game, title);
    }
    this.effects(dt);
    ctx.restore();
  }
}
