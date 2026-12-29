import { COLORS, FACES, RULES } from './config.js';

const TAU = Math.PI * 2;
const range = (value, min, max) => Math.max(min, Math.min(max, value));
const ease = t => 1 - (1 - range(t, 0, 1)) ** 3;

function rect(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x, y, endX, endY, ...colors) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function circle(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function pips(count) {
  if (count === 1) return [[0, 0]];
  if (count === 2) return [[-1, -1], [1, 1]];
  if (count === 3) return [[-1, -1], [0, 0], [1, 1]];
  if (count === 4) return [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  if (count === 5) return [...pips(4), [0, 0]];
  return [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]];
}

function faceArt(ctx, face) {
  const [suit, value] = FACES[face];
  if (suit === 'honor') {
    const ink = face === 'C' ? COLORS.red : face === 'F' ? COLORS.jade : COLORS.ink;
    ctx.font = '700 41px ui-serif, Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fffaf0';
    ctx.fillText(value, 0, 1, 62);
    ctx.fillStyle = ink;
    ctx.fillText(value, 0, 0, 62);
    return;
  }
  for (const [x, y] of pips(value)) {
    const px = x * 14;
    const py = y * (value === 6 ? 13 : 15);
    const ink = x === 0 && y === 0 ? COLORS.red : suit === 'dots' && y > 0 ? COLORS.blue : COLORS.jade;
    if (suit === 'dots') {
      const radius = value === 1 ? 14 : value === 6 ? 5.8 : 7;
      circle(ctx, px, py, radius, ink);
      circle(ctx, px, py, radius * .66, '#fff3d3');
      circle(ctx, px, py, radius * .41, ink);
      circle(ctx, px - radius * .37, py - radius * .42, radius * .145, '#fffaf3a6');
    } else {
      rect(ctx, px - 3.5, py - 8, 7, 16, 3, ink);
      rect(ctx, px - 5, py - 1.8, 10, 3.6, 1.8, COLORS.deepJade);
      rect(ctx, px - 2, py - 6.5, 1, 12, .5, '#c9e4b37d');
    }
  }
}

function tileArt(face) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 224;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(56, 54);
  ctx.shadowColor = '#081b1570';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 5;
  rect(ctx, -39, -44, 78, 87, 12, '#103b31');
  ctx.shadowBlur = ctx.shadowOffsetY = 0;
  rect(ctx, -39, -44, 78, 86, 12, gradient(ctx, 0, 22, 0, 43, '#9bd5a0', '#378366', '#1d5847'));
  rect(ctx, -39, -46, 78, 78, 12, gradient(ctx, -36, -46, 30, 41, '#fffbe8', '#f8eac9', '#b5a478'));
  rect(ctx, -37, -45, 74, 74, 11, gradient(ctx, -19, -45, 27, 39, '#fffef2', '#fcf6e4', '#e6d5af'));
  rect(ctx, -34, -42, 68, 67, 9, null, '#fffdf6a8');
  rect(ctx, -26, -42, 45, 1.5, .75, '#ffffffd9');
  ctx.translate(0, -8);
  faceArt(ctx, face);
  return canvas;
}

export class Renderer {
  constructor(canvas, target) {
    this.canvas = canvas;
    this.target = target;
    this.ctx = canvas.getContext('2d');
    this.background = document.createElement('canvas');
    this.tiles = new Map();
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.photo = new Image();
    this.photo.onload = () => this.paintBackground();
    this.photo.src = './assets/bg.jpg';
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    if (this.w === width && this.h === height && this.dpr === dpr) return;
    this.w = width;
    this.h = height;
    this.dpr = dpr;
    this.canvas.width = this.background.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = this.background.height = Math.max(1, Math.round(height * dpr));
    this.paintBackground();
  }

  paintBackground() {
    const { w, h, dpr, photo } = this;
    if (!w || !h) return;
    const ctx = this.background.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, w * .35, h, '#718d69', '#477e65', '#234c3e');
    ctx.fillRect(0, 0, w, h);
    if (photo.naturalWidth) {
      const scale = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
      const pw = photo.naturalWidth * scale;
      const ph = photo.naturalHeight * scale;
      ctx.drawImage(photo, (w - pw) / 2, (h - ph) / 2, pw, ph);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, '#103e35c7', '#395d4272', '#0c3028c9');
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w * .51, h * .43, w * .14, w * .5, h * .48, h * .62);
    vignette.addColorStop(0, '#162b1800');
    vignette.addColorStop(1, '#0b251e66');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }

  layout(board) {
    const area = this.target.getBoundingClientRect();
    const canvas = this.canvas.getBoundingClientRect();
    const rows = board.length;
    const cols = board[0].length;
    const cell = Math.max(12, Math.min((this.w - 65) / cols, (area.height - 44) / rows, 71));
    return {
      cell, rows, cols,
      x: (this.w - cols * cell) / 2,
      y: area.top - canvas.top + (area.height - rows * cell) / 2,
    };
  }

  drawTile(ctx, face, x, y, size, angle = 0) {
    if (!this.tiles.has(face)) this.tiles.set(face, tileArt(face));
    const sprite = this.tiles.get(face);
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    const span = size * 1.36;
    ctx.drawImage(sprite, -span / 2, -span * 54 / 112, span, span);
    ctx.restore();
  }

  ambient(ctx) {
    const { w, h, time } = this;
    for (let i = 0; i < 24; i++) {
      const x = ((i * 83 + 28) % 257) / 257 * w + Math.sin(time * .38 + i) * 12;
      const y = ((i * 117) % 367) / 367 * h + Math.cos(time * .53 + i) * 13;
      ctx.globalAlpha = .15 + .36 * (.5 + .5 * Math.sin(i * 9 + time * 1.35));
      circle(ctx, x, y, i % 6 ? 1.2 : 2, i % 2 ? COLORS.gold : COLORS.ivory);
    }
    ctx.globalAlpha = 1;
  }

  title(ctx, level) {
    const { w, h, time } = this;
    const x = w / 2;
    const y = h * (h < 550 ? .49 : .5);
    const size = Math.min(w * .32, h * .167);
    const halo = ctx.createRadialGradient(x, y, size * .27, x, y, size * 1.37);
    halo.addColorStop(0, '#fff5b26b');
    halo.addColorStop(1, '#f5df9d00');
    circle(ctx, x, y, size * 1.38, halo);
    circle(ctx, x, y, size * 1.13, '#f8efd115', '#fff4c775');
    circle(ctx, x, y, size * 1.05, null, '#fff4c442');

    ctx.save();
    ctx.translate(x, y + size * .69);
    ctx.scale(1, .18);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.15);
    shadow.addColorStop(0, '#152d20aa');
    shadow.addColorStop(1, '#152d2000');
    circle(ctx, 0, 0, size * 1.15, shadow);
    ctx.restore();

    const float = Math.sin(time * 1.5) * 3;
    const sets = [['B', 'C', 'D'], ['E', 'F', 'A'], ['H', 'I', 'G']];
    const [left, center, right] = sets[level % sets.length];
    this.drawTile(ctx, left, x - size * .62, y + size * .05 - float * .4, size * .82, -.26);
    this.drawTile(ctx, right, x + size * .62, y + size * .07 + float * .3, size * .82, .26);
    this.drawTile(ctx, center, x, y - size * .04 + float, size, -.04);

    for (const [dx, dy, scale] of [[-.99, -.62, 1], [.92, -.54, .7], [.85, .69, .52]]) {
      const px = x + dx * size;
      const py = y + dy * size;
      const ray = size * .078 * scale * (.89 + .11 * Math.sin(time * 2 + dx));
      ctx.beginPath();
      ctx.moveTo(px, py - ray);
      ctx.quadraticCurveTo(px + ray * .15, py - ray * .16, px + ray * .65, py);
      ctx.quadraticCurveTo(px + ray * .15, py + ray * .15, px, py + ray);
      ctx.quadraticCurveTo(px - ray * .15, py + ray * .15, px - ray * .65, py);
      ctx.quadraticCurveTo(px - ray * .15, py - ray * .16, px, py - ray);
      ctx.fillStyle = '#fff8db';
      ctx.fill();
    }
  }

  board(ctx, game, drag, hint, focus) {
    const motion = game.motion;
    const moving = motion && !motion.landed;
    const board = moving ? motion.before : game.board;
    const { cell, rows, cols, x, y } = this.layout(board);
    const width = cols * cell;
    const height = rows * cell;
    ctx.save();
    if (this.shake && !this.reduce.matches) ctx.translate(Math.sin(this.time * 120) * this.shake, Math.cos(this.time * 108) * this.shake * .65);
    ctx.shadowColor = '#0d261eb8';
    ctx.shadowBlur = 23;
    ctx.shadowOffsetY = 11;
    rect(ctx, x - 14, y - 14, width + 28, height + 30, 22, '#102e26');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    rect(ctx, x - 14, y - 16, width + 28, height + 30, 22,
      gradient(ctx, x, y - 16, x + width, y + height, '#627b57', '#2b5743', '#172f28'), '#e7cd8c91');
    rect(ctx, x - 6, y - 7, width + 12, height + 12, 13,
      gradient(ctx, x, y, x + width, y + height, '#153d33', '#2c5c47'), '#14392e');

    const stripe = drag?.axis ? drag : hint;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const highlighted = stripe && (stripe.axis === 'row' ? stripe.index === r : stripe.index === c);
        const left = x + c * cell + 3;
        const top = y + r * cell + 3;
        rect(ctx, left, top, cell - 6, cell - 6, Math.min(8, cell / 6),
          highlighted ? '#e6d28b32' : '#0a261f4e', highlighted ? '#ffdf8f83' : '#bbc99123');
        if (!board[r][c]) circle(ctx, left + (cell - 6) / 2, top + (cell - 6) / 2, 1.3, '#c8d6a263');
      }
    }

    const transition = moving ? {
      axis: motion.axis,
      index: motion.index,
      offset: motion.dragOffset + (motion.step - motion.dragOffset) * ease(motion.age / RULES.slideTime),
    } : drag;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const face = board[r][c];
        if (!face) continue;
        const dx = transition?.axis === 'row' && transition.index === r ? transition.offset : 0;
        const dy = transition?.axis === 'column' && transition.index === c ? transition.offset : 0;
        this.drawTile(ctx, face, x + (c + .5 + dx) * cell, y + (r + .5 + dy) * cell, cell * .9);
        if (focus?.r === r && focus.c === c && !transition?.axis) {
          rect(ctx, x + c * cell + 3, y + r * cell + 2, cell - 6, cell - 5, 8, null, '#ffdd82');
        }
      }
    }
    if (motion?.landed) {
      const fade = range((motion.age - RULES.slideTime) / (RULES.matchTime - RULES.slideTime), 0, 1);
      ctx.globalAlpha = 1 - fade;
      for (const { face, cells } of motion.pairs) {
        for (const [r, c] of cells) {
          this.drawTile(ctx, face, x + (c + .5) * cell, y + (r + .5) * cell, cell * (.9 + fade * .19));
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  burst(game, motion) {
    if (!motion.pairs.length) return;
    const { x, y, cell } = this.layout(game.board);
    const points = motion.pairs.flatMap(pair => pair.cells);
    const centerX = x + (points.reduce((sum, point) => sum + point[1] + .5, 0) / points.length) * cell;
    const centerY = y + (points.reduce((sum, point) => sum + point[0] + .5, 0) / points.length) * cell;
    this.popups.push({ x: centerX, y: centerY, age: 0, points: motion.points, combo: game.combo });
    if (this.reduce.matches) return;
    this.shake = Math.min(4.5, 1.8 + points.length * .42);
    for (const [r, c] of points) {
      for (let i = 0; i < 10; i++) {
        const angle = Math.random() * TAU;
        const speed = 35 + Math.random() * 125;
        this.particles.push({
          x: x + (c + .5) * cell, y: y + (r + .5) * cell,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          age: 0, life: .28 + Math.random() * .42, size: 1.2 + Math.random() * 2.8,
          color: [COLORS.ivory, COLORS.gold, '#aee2a1'][i % 3],
        });
      }
    }
  }

  clear() {
    this.particles.length = this.popups.length = 0;
    this.shake = 0;
  }

  effects(ctx, dt) {
    this.shake = Math.max(0, this.shake - dt * 19);
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 160;
      if (p.age >= p.life) continue;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size * .74);
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    for (const pop of this.popups) {
      pop.age += dt;
      ctx.globalAlpha = range((.95 - pop.age) * 3.2, 0, 1);
      const y = pop.y - 12 - (this.reduce.matches ? 0 : 38 * pop.age);
      ctx.textAlign = 'center';
      ctx.font = '800 21px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = COLORS.ink;
      ctx.strokeText('+' + pop.points, pop.x, y);
      ctx.fillStyle = COLORS.ivory;
      ctx.fillText('+' + pop.points, pop.x, y);
      if (pop.combo > 1) {
        ctx.font = '800 11px system-ui';
        ctx.strokeText(pop.combo + '× COMBO', pop.x, y + 16);
        ctx.fillStyle = COLORS.gold;
        ctx.fillText(pop.combo + '× COMBO', pop.x, y + 16);
      }
    }
    this.popups = this.popups.filter(pop => pop.age < .95);
    ctx.globalAlpha = 1;
  }

  draw(game, dt, drag, hint, focus) {
    if (!this.w || !this.h) return;
    if (!this.reduce.matches) this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.background, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ambient(ctx);
    if (game.phase === 'title') this.title(ctx, game.level);
    else this.board(ctx, game, drag, hint, focus);
    this.effects(ctx, game.phase === 'paused' ? 0 : dt);
  }
}
