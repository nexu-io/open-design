import { PALETTES, RULES } from './config.js';

const TAU = Math.PI * 2;
const easeOut = progress => 1 - (1 - progress) ** 3;
const clamp = value => Math.max(0, Math.min(1, value));
const mix = (start, end, amount) => start + (end - start) * amount;

function rounded(ctx, x, y, w, h, radius, paint) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = paint;
  ctx.fill();
}

function gradient(ctx, y, h, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + h);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function diamond(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .18, y - size * .18, x + size, y);
  ctx.quadraticCurveTo(x + size * .18, y + size * .18, x, y + size);
  ctx.quadraticCurveTo(x - size * .18, y + size * .18, x - size, y);
  ctx.quadraticCurveTo(x - size * .18, y - size * .18, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

export class Renderer {
  constructor(canvas, anchor) {
    this.canvas = canvas;
    this.anchor = anchor;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.photo = new Image();
    this.photo.onload = () => this.paintBackdrop();
    this.photo.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.sprites = new Map();
    this.clock = 0;
    this.clear();
    this.resize();
  }

  clear() {
    this.motion = null;
    this.particles = [];
    this.popups = [];
    this.miss = null;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const board = this.anchor.getBoundingClientRect();
    this.bounds = { x: board.left, y: board.top, side: board.width };
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    if (width === this.width && height === this.height && scale === this.scale) return;
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.canvas.width = this.backdrop.width = Math.max(1, Math.round(width * scale));
    this.canvas.height = this.backdrop.height = Math.max(1, Math.round(height * scale));
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.sprites.clear();
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const { width, height, scale, photo } = this;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, height, '#ffebc9', '#f5c8a6', '#b77a71');
    ctx.fillRect(0, 0, width, height);
    if (photo.naturalWidth) {
      const cover = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * cover;
      const h = photo.naturalHeight * cover;
      ctx.drawImage(photo, (width - w) / 2, (height - h) * .56, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, height, '#fff2d5bd', '#ffddab3a', '#7c4a613d');
    ctx.fillRect(0, 0, width, height);
    const edge = ctx.createRadialGradient(width * .5, height * .43, Math.min(width, height) * .27,
      width * .5, height * .45, Math.hypot(width, height) * .58);
    edge.addColorStop(0, '#fff6d500');
    edge.addColorStop(1, '#63395156');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, width, height);
  }

  geometry(size) {
    const { x, y, side } = this.bounds;
    const rim = Math.max(7, side * .048);
    const gap = Math.max(3, side * .018);
    const tile = Math.max(1, (side - 2 * rim - (size - 1) * gap) / size);
    return { x, y, side, rim, gap, tile, stride: tile + gap, size };
  }

  point(index, grid) {
    const { x, y, rim, stride, tile, size } = grid;
    return [x + rim + index % size * stride + tile / 2,
      y + rim + Math.floor(index / size) * stride + tile / 2];
  }

  hit(x, y, size) {
    const grid = this.geometry(size);
    const col = (x - grid.x - grid.rim) / grid.stride;
    const row = (y - grid.y - grid.rim) / grid.stride;
    if (col < 0 || row < 0 || col >= size || row >= size) return -1;
    if (Math.max(col % 1, row % 1) * grid.stride > grid.tile) return -1;
    return Math.floor(row) * size + Math.floor(col);
  }

  tray(grid) {
    const { ctx } = this;
    const { x, y, side, tile, size } = grid;
    const radius = side * .083;
    ctx.save();
    ctx.shadowColor = '#3e1e37a8';
    ctx.shadowBlur = side * .085;
    ctx.shadowOffsetY = side * .046;
    rounded(ctx, x, y + 5, side, side, radius, '#452841');
    ctx.restore();
    rounded(ctx, x, y + 4, side, side, radius, '#48253e');
    rounded(ctx, x, y, side, side, radius, gradient(ctx, y, side, '#b07e86', '#6a455e', '#59344d'));
    rounded(ctx, x + 3, y + 3, side - 6, side - 6, radius - 3,
      gradient(ctx, y, side, '#6f4b64', '#54334c', '#473047'));
    for (let i = 0; i < size ** 2; i++) {
      const [cx, cy] = this.point(i, grid);
      const r = tile * .22;
      rounded(ctx, cx - tile / 2, cy - tile / 2, tile, tile, r, '#38243a');
      rounded(ctx, cx - tile / 2 + 1, cy - tile / 2 + 2, tile - 2, tile - 2, r,
        gradient(ctx, cy - tile / 2, tile, '#3a293d', '#54394f'));
      diamond(ctx, cx, cy, tile * .05, '#e3a7b441');
    }
  }

  sprite(value, tile) {
    if (this.spriteSize !== tile) {
      this.sprites.clear();
      this.spriteSize = tile;
    }
    if (this.sprites.has(value)) return this.sprites.get(value);
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = Math.ceil(tile * this.scale);
    const ctx = sprite.getContext('2d');
    ctx.scale(sprite.width / tile, sprite.height / tile);
    const [light, body, shade] = PALETTES[value];
    const radius = tile * .22;
    rounded(ctx, 0, 1, tile, tile - 1, radius, shade);
    rounded(ctx, 0, 0, tile, tile * .92, radius, gradient(ctx, 0, tile, light, body, body));
    rounded(ctx, tile * .055, tile * .05, tile * .89, tile * .78, radius * .81,
      gradient(ctx, 0, tile * .82, '#ffffff7a', '#ffffff08', '#91487013'));
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, tile, tile * .92, radius);
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(tile * .32, tile * .05, tile * .33, tile * .153, -.09, 0, TAU);
    ctx.fillStyle = '#ffffff79';
    ctx.fill();
    ctx.restore();
    diamond(ctx, tile * .81, tile * .19, tile * .062, '#ffffffb0');
    if (value === 10) diamond(ctx, tile * .18, tile * .64, tile * .055, '#fffad9');
    const fontSize = tile * (value === 10 ? .53 : .61);
    ctx.font = `900 ${fontSize}px ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff8e79c';
    ctx.fillText(value, tile / 2, tile * .50 + 1.4);
    ctx.fillStyle = '#372541';
    ctx.fillText(value, tile / 2, tile * .50);
    this.sprites.set(value, sprite);
    return sprite;
  }

  tile(value, x, y, size, scale = 1) {
    const width = size * scale;
    this.ctx.drawImage(this.sprite(value, size), x - width / 2, y - width / 2, width, width);
  }

  merge(event) {
    this.motion = { ...event, start: this.clock, old: new Map() };
    event.previous.forEach((tile, index) => {
      if (tile) this.motion.old.set(tile.id, index);
    });
    this.popups.push({ ...event, start: this.clock + .12 });
    const count = this.reducedMotion.matches ? 0 : Math.min(29, event.cells.length * 4 + 9);
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU + Math.random() * .4;
      const speed = .60 + Math.random() * 1.25;
      this.particles.push({
        index: event.destination, start: this.clock + .16, life: .4 + Math.random() * .45,
        dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - .5,
        size: .035 + Math.random() * .06, color: PALETTES[event.fused.value][i % 2],
      });
    }
  }

  draw(dt, game, focus, hover) {
    this.clock += dt;
    const { ctx, width, height } = this;
    const grid = this.geometry(game.size);
    const { tile } = grid;
    ctx.drawImage(this.backdrop, 0, 0, width, height);

    if (!this.reducedMotion.matches) {
      for (let i = 0; i < 18; i++) {
        const x = width * ((i * .618) % 1) + Math.sin(this.clock * .54 + i) * 11;
        const y = height * ((1 + (i * .173 - this.clock * .022) % 1) % 1);
        diamond(ctx, x, y, 1.4 + (i % 4) * .6, `rgba(255, 248, 213, ${.32 + Math.sin(i + this.clock * 2) * .2})`);
      }
    }

    const motion = this.motion;
    const age = motion ? this.clock - motion.start : RULES.mergeSeconds;
    if (age >= RULES.mergeSeconds) this.motion = null;
    const animated = this.motion && !this.reducedMotion.matches;
    ctx.save();
    if (animated) {
      const shake = 3.5 * (1 - age / RULES.mergeSeconds);
      ctx.translate(Math.sin(age * 85) * shake, Math.sin(age * 58) * shake * .5);
    }
    this.tray(grid);
    if (animated && age < .12) {
      const [mx, my] = this.point(motion.pivot, grid);
      motion.previous.forEach((piece, index) => {
        if (!piece) return;
        const [x, y] = this.point(index, grid);
        const p = motion.cells.includes(index) ? easeOut(age / .12) : 0;
        this.tile(piece.value, mix(x, mx, p), mix(y, my, p), tile, 1 - p * .43);
      });
    } else {
      ctx.save();
      const { x, y, side } = grid;
      ctx.beginPath();
      ctx.roundRect(x + 4, y + 4, side - 8, side - 8, side * .075);
      ctx.clip();
      game.board.forEach((piece, index) => {
        if (!piece) return;
        const [cx, cy] = this.point(index, grid);
        if (!animated) {
          this.tile(piece.value, cx, cy, tile);
          return;
        }
        const fused = piece.id === motion.fused.id;
        const previous = fused ? motion.pivot : motion.old.get(piece.id);
        const oldY = previous === undefined ? grid.y - tile / 2 : this.point(previous, grid)[1];
        const drop = easeOut(clamp((age - .12) / .23));
        const bounce = fused ? Math.sin(clamp((age - .12) / .26) * Math.PI) * .12 : 0;
        this.tile(piece.value, cx, mix(oldY, cy, drop), tile, 1 + bounce);
      });
      ctx.restore();
    }

    const hovered = hover >= 0 ? game.cluster(hover) : [];
    if (!animated && game.phase === 'playing' && hovered.length > 1) {
      hovered.forEach(index => this.rim(index, grid, '#fff5b7', 2));
    }
    if (game.phase === 'title' && !this.reducedMotion.matches) {
      const glint = Math.max(0, 1 - Math.abs(this.clock % 3.9 - 1.1) * 2);
      if (glint > 0) {
        const first = game.board.findIndex((piece, index) => piece && game.cluster(index).length > 1);
        for (const index of game.cluster(first)) {
          const [x, y] = this.point(index, grid);
          diamond(ctx, x + tile * .30, y - tile * .31, tile * (.06 + .06 * glint),
            `rgba(255, 254, 232, ${glint})`);
        }
      }
    }
    if (focus >= 0 && game.phase === 'playing') this.rim(focus, grid, '#fff', 2.5);
    const miss = this.miss;
    if (miss && this.clock - miss.start < .32) {
      this.rim(miss.index, grid, '#ffabb0', 2.5);
    }

    this.particles = this.particles.filter(particle => this.clock - particle.start < particle.life);
    for (const p of this.particles) {
      const time = this.clock - p.start;
      if (time < 0) continue;
      const [x, y] = this.point(p.index, grid);
      ctx.globalAlpha = 1 - time / p.life;
      diamond(ctx, x + p.dx * tile * time, y + (p.dy * time + 1.3 * time ** 2) * tile, tile * p.size, p.color);
    }

    this.popups = this.popups.filter(popup => this.clock - popup.start < .78);
    for (const popup of this.popups) {
      const time = this.clock - popup.start;
      if (time < 0) continue;
      const [x, y] = this.point(popup.destination, grid);
      ctx.globalAlpha = clamp((.78 - time) * 5);
      ctx.font = '900 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#5c344d';
      ctx.fillStyle = '#fff3be';
      const label = `+${popup.points}${popup.combo > 1 ? `  ×${popup.combo} combo` : ''}`;
      const top = y - tile * .35 - (this.reducedMotion.matches ? 0 : time * 27);
      ctx.strokeText(label, x, top);
      ctx.fillText(label, x, top);
    }
    ctx.restore();
  }

  rim(index, grid, paint, width) {
    const [x, y] = this.point(index, grid);
    const { ctx } = this;
    const { tile } = grid;
    ctx.beginPath();
    ctx.roundRect(x - tile / 2 + 2, y - tile / 2 + 2, tile - 4, tile - 4, tile * .21);
    ctx.strokeStyle = paint;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}
