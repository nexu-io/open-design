import { PALETTE, SIZE } from './config.js';

export const VIEW = { width: 420, height: 740 };
export const GRID = { x: 34, y: 172, cell: 44 };
export const TRAY = { x: 30, y: 552, width: 360, height: 104 };
const SPAN = GRID.cell * SIZE;

function rounded(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function fill(ctx, color, x, y, width, height, radius) {
  rounded(ctx, x, y, width, height, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function shade(ctx, y, height, ...colors) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function jewel(palette) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 96;
  const ctx = sprite.getContext('2d');
  ctx.scale(2, 2);
  const [light, body, edge] = palette;
  fill(ctx, '#030714a8', 1, 4, 46, 43, 9);
  fill(ctx, shade(ctx, 1, 44, light, body, edge), 1, 1, 46, 44, 9);
  fill(ctx, shade(ctx, 3, 36, light, body, body, edge), 3, 3, 42, 36, 7);
  fill(ctx, shade(ctx, 4, 19, '#ffffff71', '#ffffff00'), 4, 4, 40, 19, 6);
  fill(ctx, '#ffffffab', 7, 5, 22, 1.5, 1);
  fill(ctx, '#06102539', 8, 37, 32, 2, 1);
  ctx.fillStyle = '#ffffff67';
  ctx.beginPath();
  ctx.moveTo(38, 8);
  ctx.lineTo(42, 12);
  ctx.lineTo(38, 16);
  ctx.lineTo(34, 12);
  ctx.fill();
  return sprite;
}

function piece(ctx, tiles, shape, x, y, cell, gap = 2) {
  for (const [dx, dy] of shape.cells) {
    ctx.drawImage(tiles[shape.color - 1], x + dx * cell + gap / 2, y + dy * cell + gap / 2, cell - gap, cell - gap);
  }
}

const showcase = [
  '..22....',
  '...2.33.',
  '....33..',
  '.11..4..',
  '.111.44.',
  '...5..4.',
  '..55....',
];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tiles = PALETTE.map(jewel);
    this.bursts = [];
    this.clock = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = VIEW.width;
    this.backdrop.height = VIEW.height;
    const photo = new Image();
    this.paintBackdrop();
    photo.onload = () => this.paintBackdrop(photo);
    photo.src = './assets/bg.jpg';
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
  }

  paintBackdrop(photo) {
    const ctx = this.backdrop.getContext('2d');
    const { width, height } = VIEW;
    ctx.fillStyle = shade(ctx, 0, height, '#171c37', '#090f24', '#152a42');
    ctx.fillRect(0, 0, width, height);
    if (photo) {
      const scale = Math.max(width / photo.width, height / photo.height);
      const w = photo.width * scale;
      const h = photo.height * scale;
      ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = shade(ctx, 0, height, '#070d20ba', '#111f3a32', '#070c1bbf');
    ctx.fillRect(0, 0, width, height);
  }

  clear() { this.bursts.length = 0; }

  addBurst(event) {
    const { cell } = GRID;
    const particles = this.reduced.matches ? [] : event.cleared.flatMap(({ x, y, color }) =>
      Array.from({ length: 7 }, () => {
        const angle = Math.random() * Math.PI * 2;
        const speed = 45 + Math.random() * 225;
        return {
          x: GRID.x + (x + 0.5) * cell, y: GRID.y + (y + 0.5) * cell,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          color: PALETTE[color - 1][0], size: 2 + Math.random() * 6,
        };
      }));
    this.bursts.push({ ...event, particles, age: 0 });
  }

  title(ctx) {
    const t = this.reduced.matches ? 0 : this.clock;
    const glow = ctx.createRadialGradient(210, 357, 10, 210, 357, 185);
    glow.addColorStop(0, '#52bfff48');
    glow.addColorStop(1, '#52bfff00');
    ctx.fillStyle = glow;
    ctx.fillRect(20, 165, 380, 385);
    ctx.save();
    ctx.translate(210, 363 + Math.sin(t * 1.55) * 6);
    ctx.rotate(-0.13 + Math.sin(t * 0.8) * 0.037);
    fill(ctx, '#121f38cc', -145, -126, 290, 252, 18);
    rounded(ctx, -145, -126, 290, 252, 18);
    ctx.strokeStyle = '#74b6f971';
    ctx.stroke();
    showcase.forEach((row, y) => [...row].forEach((color, x) => {
      const left = x * 34 - 136;
      const top = y * 34 - 119;
      fill(ctx, '#77b9f11d', left + 2, top + 2, 30, 30, 6);
      if (color !== '.') ctx.drawImage(this.tiles[Number(color) - 1], left, top, 34, 34);
    }));
    ctx.restore();
    for (let i = 0; i < 18; i++) {
      const x = 26 + (i * 113) % 368;
      const y = 245 + (i * 71 + t * (7 + i % 3)) % 235;
      ctx.globalAlpha = 0.17 + 0.23 * (1 + Math.sin(t * 3 + i));
      fill(ctx, i % 3 ? '#91e6ff' : '#ffd481', x, y, i % 4 ? 2 : 4, i % 4 ? 2 : 4, 1);
    }
    ctx.globalAlpha = 1;
  }

  board(ctx, game, selection) {
    const { x, y, cell } = GRID;
    fill(ctx, '#030611ac', x - 10, y - 5, SPAN + 20, SPAN + 20, 18);
    fill(ctx, shade(ctx, y - 8, SPAN + 16, '#3e5271', '#263451', '#465a77'),
      x - 8, y - 8, SPAN + 16, SPAN + 16, 16);
    fill(ctx, '#0a1124', x - 3, y - 3, SPAN + 6, SPAN + 6, 11);
    game.board.forEach((color, index) => {
      const left = x + index % SIZE * cell;
      const top = y + Math.floor(index / SIZE) * cell;
      fill(ctx, '#192741', left + 2, top + 2, cell - 4, cell - 4, 7);
      fill(ctx, '#304563', left + 7, top + cell - 5, cell - 14, 1, 1);
      if (color) ctx.drawImage(this.tiles[color - 1], left + 1, top + 1, cell - 2, cell - 2);
    });
    if (!selection || !game.tray[selection.slot]) return;
    const shape = game.tray[selection.slot];
    const left = x + selection.x * cell;
    const top = y + selection.y * cell;
    if (selection.inBounds) {
      const forecast = game.preview(selection.slot, selection.x, selection.y);
      if (forecast) {
        for (const row of forecast.rows) fill(ctx, '#aaffed4f', x, y + row * cell + 2, SPAN, cell - 4, 7);
        for (const col of forecast.cols) fill(ctx, '#aaffed4f', x + col * cell + 2, y, cell - 4, SPAN, 7);
        ctx.globalAlpha = 0.68;
        piece(ctx, this.tiles, shape, left, top, cell);
        ctx.globalAlpha = 1;
      } else {
        for (const [dx, dy] of shape.cells) {
          fill(ctx, '#ff708a67', left + dx * cell + 3, top + dy * cell + 3, cell - 6, cell - 6, 8);
        }
      }
    } else if (selection.pointer) {
      ctx.globalAlpha = 0.82;
      piece(ctx, this.tiles, shape, selection.pointer.x - shape.width * cell / 2,
        selection.pointer.y - shape.height * cell / 2, cell);
      ctx.globalAlpha = 1;
    }
  }

  tray(ctx, game, selection) {
    const { x, y, width, height } = TRAY;
    fill(ctx, '#101a30ed', x, y, width, height, 16);
    ctx.font = '800 12px system-ui';
    ctx.textAlign = 'center';
    game.tray.forEach((shape, slot) => {
      const left = x + slot * width / 3;
      const center = left + width / 6;
      fill(ctx, selection?.slot === slot ? '#30445d' : '#1c2942', left + 5, y + 5, width / 3 - 10, height - 10, 12);
      ctx.fillStyle = shape ? '#a9bfd9' : '#647593';
      ctx.fillText(shape ? String(slot + 1).padStart(2, '0') : '–', center, y + 88);
      if (!shape || selection?.slot === slot) return;
      const cell = Math.min(22, 94 / shape.width, 64 / shape.height);
      piece(ctx, this.tiles, shape, center - shape.width * cell / 2, y + 42 - shape.height * cell / 2, cell);
    });
  }

  effects(ctx) {
    for (const event of this.bursts) {
      const { age } = event;
      const { x, y, cell } = GRID;
      if (event.lines && age < 0.25) {
        ctx.globalAlpha = (1 - age * 4) * 0.74;
        event.rows.forEach(row => fill(ctx, '#e6fff8', x, y + row * cell + 3, SPAN, cell - 6, 8));
        event.cols.forEach(col => fill(ctx, '#e6fff8', x + col * cell + 3, y, cell - 6, SPAN, 8));
      }
      ctx.globalAlpha = Math.max(0, 1 - age / 0.62);
      for (const p of event.particles) {
        const px = p.x + p.vx * age;
        const py = p.y + p.vy * age + 230 * age * age;
        fill(ctx, p.color, px, py, p.size, p.size, 1);
      }
      ctx.globalAlpha = Math.min(1, (0.92 - age) * 3);
      ctx.textAlign = 'center';
      ctx.font = event.lines ? '900 22px system-ui' : '850 15px system-ui';
      const label = event.combo > 1 ? `${event.combo}× COMBO` : `${event.lines} LINE${event.lines === 1 ? '' : 'S'}`;
      const message = event.lines ? `${label}  +${event.points}` : `+${event.points}`;
      const left = event.lines ? VIEW.width / 2 : x + (event.x + event.piece.width / 2) * cell;
      const top = Math.max(y + 25, y + event.y * cell) - (this.reduced.matches ? 0 : 34 * age);
      const width = ctx.measureText(message).width + 23;
      fill(ctx, '#0c172eee', left - width / 2, top - 23, width, 31, 10);
      ctx.fillStyle = event.lines ? '#ffd889' : '#b2fff0';
      ctx.fillText(message, left, top);
    }
    ctx.globalAlpha = 1;
  }

  draw(dt, game, selection) {
    const { ctx, canvas } = this;
    this.clock += dt;
    ctx.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    if (game.phase === 'title') {
      this.title(ctx);
      return;
    }
    if (game.phase !== 'paused') this.bursts.forEach(event => { event.age += dt; });
    this.bursts = this.bursts.filter(event => event.age < 0.92);
    const kick = this.reduced.matches ? 0 : this.bursts.reduce((max, event) =>
      Math.max(max, event.lines ? (0.24 - event.age) * 20 : 0), 0);
    ctx.save();
    ctx.translate(Math.sin(this.clock * 95) * kick, Math.cos(this.clock * 110) * kick);
    this.tray(ctx, game, selection);
    this.board(ctx, game, selection);
    this.effects(ctx);
    ctx.restore();
  }
}
