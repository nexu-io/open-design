import { BOARD, TIMING, VIEW, palette } from './config.js';

const { width: W, height: H } = VIEW;
const INK = '#294638';
const EASE = t => 1 - (1 - t) ** 3;

function center(column, row) {
  return {
    x: BOARD.x + (column + 0.5) * BOARD.cell,
    y: BOARD.y + (BOARD.rows - row - 0.5) * BOARD.row,
  };
}

function rounded(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y, height, top, bottom) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function label(ctx, value, x, y, size, color = INK, weight = 800) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function diamond(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * 0.21, y - size * 0.2, x + size, y);
  ctx.quadraticCurveTo(x + size * 0.21, y + size * 0.2, x, y + size);
  ctx.quadraticCurveTo(x - size * 0.21, y + size * 0.2, x - size, y);
  ctx.quadraticCurveTo(x - size * 0.21, y - size * 0.2, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function tile(ctx, value, x, y, width, height = width, angle = 0, opacity = 1) {
  const [light, face, rim, ink] = palette(value);
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  const left = -width / 2;
  const top = -height / 2;
  const radius = height * 0.23;
  ctx.shadowColor = '#193a3370';
  ctx.shadowBlur = height * 0.13;
  ctx.shadowOffsetY = height * 0.095;
  rounded(ctx, left, top, width, height, radius, rim);
  ctx.shadowColor = 'transparent';
  rounded(ctx, left + 1, top + 1, width - 2, height * 0.9, radius - 1, gradient(ctx, top, height, light, face));
  rounded(ctx, left + 3, top + 3, width - 6, height * 0.32, radius * 0.75,
    gradient(ctx, top + 2, height * 0.34, '#ffffff6b', '#ffffff00'));
  ctx.beginPath();
  ctx.moveTo(left + radius + 1, top + 2);
  ctx.lineTo(width / 2 - radius - 1, top + 2);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffffffa0';
  ctx.lineWidth = 1.35;
  ctx.stroke();
  const digits = String(value);
  const size = Math.min(height * 0.50, width / (0.64 * digits.length + 0.33));
  label(ctx, digits, 0, 0, size, '#ffffff5c', 900);
  label(ctx, digits, 0, -1.5, size, ink, 900);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W * 2;
    this.backdrop.height = H * 2;
    this.background.onload = () => this.buildBackdrop();
    this.background.src = './assets/bg.jpg';
    this.buildBackdrop();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.idleTime = 0;
    this.clear();
  }

  buildBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, H, '#f4ead0', '#a9c490');
    ctx.fillRect(0, 0, W, H);
    const { naturalWidth, naturalHeight } = this.background;
    if (naturalWidth && naturalHeight) {
      const scale = Math.max(W / naturalWidth, H / naturalHeight);
      const width = naturalWidth * scale;
      const height = naturalHeight * scale;
      ctx.drawImage(this.background, (W - width) / 2, (H - height) / 2, width, height);
    }
    const glow = ctx.createRadialGradient(192, 248, 10, 192, 248, 325);
    glow.addColorStop(0, '#fffae858');
    glow.addColorStop(1, '#fffbe500');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  clear() {
    this.clock = 0;
    this.effect = null;
    this.shakeUntil = 0;
    this.blocked = null;
    this.particles = [];
    this.popups = [];
  }

  resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2.5);
    const { clientWidth, clientHeight } = this.canvas;
    this.canvas.width = Math.max(1, Math.round(clientWidth * scale));
    this.canvas.height = Math.max(1, Math.round(clientHeight * scale));
    this.ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
  }

  event(event) {
    const { type, column, row, combo, points } = event;
    if (type === 'drop' || type === 'merge') {
      this.effect = { ...event, at: this.clock };
    }
    if (type === 'blocked') this.blocked = { column, until: this.clock + 0.33 };
    if (type === 'merge' || type === 'win') {
      const { x, y } = type === 'merge' ? center(column, row) : { x: W / 2, y: 355 };
      const color = type === 'merge' ? palette(event.tile.value)[1] : '#ffe9a0';
      const reduced = this.reduced.matches;
      const count = reduced ? 0 : type === 'win' ? 36 : 8 + 3 * Math.min(combo, 6);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 32 + Math.random() * 126;
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 34,
          color: i % 3 ? color : '#fff7c4', size: 1.7 + Math.random() * 4.7,
          life: 0.36 + Math.random() * 0.46, at: this.clock,
        });
      }
      if (type === 'merge') {
        this.popups.push({ x, y, points, combo, at: this.clock });
        if (combo >= 2 && !reduced) this.shakeUntil = this.clock + 0.19;
      }
    }
  }

  frame(game, dt) {
    if (game.phase !== 'paused') {
      this.clock += dt;
      this.idleTime += dt;
    }
    const ctx = this.ctx;
    ctx.drawImage(this.backdrop, 0, 0, W, H);
    if (game.phase === 'ready') {
      this.drawTitle(ctx);
      return;
    }

    ctx.save();
    const shake = Math.max(0, this.shakeUntil - this.clock);
    if (shake) ctx.translate(Math.sin(this.clock * 148) * shake * 21, Math.cos(this.clock * 117) * shake * 10);
    this.drawBoard(ctx, game);
    this.drawEffects(ctx);
    ctx.restore();
  }

  drawTitle(ctx) {
    const t = this.reduced.matches ? 0 : this.idleTime;
    const halo = ctx.createRadialGradient(200, 358, 26, 200, 358, 151);
    halo.addColorStop(0, '#fff3afad');
    halo.addColorStop(1, '#fff6b700');
    oval(ctx, 200, 358, 151, 151, halo);

    ctx.save();
    ctx.translate(200, 358);
    ctx.rotate(-0.29);
    ctx.setLineDash([2, 6]);
    ctx.strokeStyle = '#658e626c';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 136, 58, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    oval(ctx, 199, 437, 111, 19, '#5b7e4228');
    oval(ctx, 199, 436, 73, 10, '#54774727');
    tile(ctx, 2, 112, 373 + Math.sin(t * 1.6) * 4, 76, 75, -0.20);
    tile(ctx, 4, 286, 375 + Math.sin(t * 1.7 + 0.6) * 4, 78, 76, 0.23);
    tile(ctx, 16, 177, 395 + Math.sin(t * 1.8 + 1) * 3, 87, 84, -0.11);
    tile(ctx, 8, 233, 411 + Math.sin(t * 1.9 + 2) * 3, 75, 72, 0.15);
    tile(ctx, 32, 201, 319 + Math.sin(t * 2) * 5, 99, 95, 0.105);

    const sparks = [[74, 326, 6], [109, 283, 4], [286, 296, 11], [327, 346, 5], [300, 437, 6], [84, 416, 4], [249, 269, 4]];
    sparks.forEach(([x, y, size], index) => {
      diamond(ctx, x, y + Math.sin(t * 2 + index) * 4, size + Math.sin(t * 2 + index) * 2,
        index % 3 ? '#fffbe3' : '#a5bd71');
    });
  }

  drawBoard(ctx, game) {
    const { x, y, cell, row, columns, rows } = BOARD;
    const width = cell * columns;
    const height = row * rows;
    const hot = game.phase === 'playing' && !game.anchor;
    rounded(ctx, x - 5, y - 6, width + 10, height + 14, 20, '#fffde0c4');
    rounded(ctx, x - 3, y - 4, width + 6, height + 10, 18, gradient(ctx, y, height, '#4c6d52', '#2d5044'));

    for (let col = 0; col < columns; col++) {
      const start = x + col * cell;
      const highlighted = hot && col === game.focus;
      const blocked = this.blocked?.column === col && this.blocked.until > this.clock;
      const full = game.columns[col].length >= rows;
      rounded(ctx, start + 2, y + 1, cell - 4, height - 2, 12, blocked ? '#bd6655' : highlighted ? '#779d62' : '#244c3d75');
      for (let r = 0; r < rows; r++) {
        const pos = center(col, r);
        rounded(ctx, pos.x - 30, pos.y - 25, 60, 50, 10, highlighted ? '#d7f0a329' : '#c5e4b916');
        rounded(ctx, pos.x - 4, pos.y - 0.5, 8, 1, 1, '#eafece41');
      }
      const pos = center(col, 0);
      rounded(ctx, pos.x - 13, y + height + 15, 26, 22, 9, highlighted ? '#3b7046' : '#fffbe1c9');
      label(ctx, col + 1, pos.x, y + height + 26, 11, highlighted ? '#fffde4' : '#3f6043', 750);
      if (highlighted && !full) {
        const target = center(col, game.columns[col].length);
        tile(ctx, game.active, target.x, target.y, 60, 51, 0, 0.33);
        diamond(ctx, pos.x, y - 13, 5, '#54834a');
      }
    }

    const effect = this.effect;
    const animated = effect && !this.reduced.matches;
    const elapsed = animated ? this.clock - effect.at : Infinity;
    if (animated && effect.type === 'merge' && elapsed < 0.16) {
      const from = center(effect.neighbor.column, effect.neighbor.row);
      const to = center(effect.column, effect.row);
      const progress = EASE(elapsed / 0.16);
      tile(ctx, effect.removed.value, from.x + (to.x - from.x) * progress,
        from.y + (to.y - from.y) * progress, 60, 51, progress * 0.15, 1 - progress * 0.65);
    }

    for (let c = 0; c < columns; c++) {
      game.columns[c].forEach((block, r) => {
        const point = center(c, r);
        let scale = 1;
        if (animated && effect.tile.id === block.id) {
          if (effect.type === 'drop' && elapsed < TIMING.drop) {
            const progress = Math.max(0, elapsed / TIMING.drop);
            point.y = 227 + (point.y - 227) * progress ** 1.7;
            scale += Math.sin(progress * Math.PI) * -0.06;
          }
          if (effect.type === 'merge' && elapsed < TIMING.merge) {
            const progress = elapsed / TIMING.merge;
            point.y -= (effect.row < effect.origin.row ? row : 0) * (1 - EASE(progress));
            scale += Math.sin(progress * Math.PI) * 0.18;
          }
        } else if (animated && effect.type === 'merge' && elapsed < TIMING.merge && effect.shifted.includes(block.id)) {
          point.y -= row * (1 - EASE(elapsed / TIMING.merge));
        }
        tile(ctx, block.value, point.x, point.y, 60 * scale, 51 * scale);
      });
    }

    rounded(ctx, 89, 171, 222, 64, 18, '#fffdebd9');
    label(ctx, 'DROP', 126, 203, 11, '#49654b');
    tile(ctx, game.active, 174, 203, 44, 44);
    rounded(ctx, 210, 184, 1, 38, 0.5, '#adc29a');
    label(ctx, 'NEXT', 239, 203, 10, '#49654b');
    tile(ctx, game.next, 279, 203, 32, 32);
  }

  drawEffects(ctx) {
    this.particles = this.particles.filter(particle => this.clock - particle.at < particle.life);
    for (const p of this.particles) {
      const age = this.clock - p.at;
      ctx.globalAlpha = (1 - age / p.life) ** 0.8;
      diamond(ctx, p.x + p.vx * age, p.y + p.vy * age + 80 * age ** 2, p.size, p.color);
    }
    ctx.globalAlpha = 1;
    this.popups = this.popups.filter(popup => this.clock - popup.at < 0.95);
    for (const p of this.popups) {
      const age = this.clock - p.at;
      const y = p.y - 32 - (this.reduced.matches ? 0 : age * 43);
      const value = p.combo > 1 ? `${p.combo}×  +${p.points}` : `+${p.points}`;
      const width = 18 + value.length * 8;
      const x = Math.max(width / 2 + 8, Math.min(W - width / 2 - 8, p.x));
      ctx.globalAlpha = Math.min(1, (0.95 - age) * 4);
      rounded(ctx, x - width / 2, y - 11, width, 22, 10, '#254a37eb');
      label(ctx, value, x, y, 12, '#fff5c8');
    }
    ctx.globalAlpha = 1;
  }
}
