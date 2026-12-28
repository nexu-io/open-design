import { VIEW, WOODS } from './config.js';

const TAU = Math.PI * 2;
const { width: W, height: H } = VIEW;

export function geometry(board) {
  const fit = Boolean(board.pieces);
  const cell = (fit ? 242 : 282) / Math.max(board.cols, board.rows);
  const w = board.cols * cell;
  const h = board.rows * cell;
  const boardRect = { x: (W - w) / 2, y: fit ? 24 + (242 - h) / 2 : (H - h) / 2, w, h, cell };
  const trays = board.pieces?.map((piece, index) => {
    const count = Math.ceil(board.pieces.length / 2);
    const slot = 324 / count;
    const size = Math.min((slot - 18) / piece.w, 55 / piece.h, 28);
    return { x: 38 + slot * (index % count + 0.5) - piece.w * size / 2,
      y: 299 + Math.floor(index / count) * 60 + (55 - piece.h * size) / 2, size };
  });
  return { ...boardRect, trays };
}

function gradient(ctx, x, y, w, h, colors) {
  const fill = ctx.createLinearGradient(x, y, x + w, y + h);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function woodTexture(ctx) {
  const stamp = document.createElement('canvas');
  stamp.width = 256;
  stamp.height = 128;
  const brush = stamp.getContext('2d');
  for (let i = 0; i < 76; i++) {
    const y = (i * 7.17) % 128;
    const lift = Math.sin(i * 11.7) * 12;
    brush.beginPath();
    brush.moveTo(-4, y);
    brush.bezierCurveTo(57, y + lift, 107, y - lift, 161, y + lift / 2);
    brush.quadraticCurveTo(217, y + lift, 260, y);
    brush.strokeStyle = i % 3 ? '#481c143b' : '#ffe0a82f';
    brush.lineWidth = i % 7 === 0 ? 1.1 : 0.55;
    brush.stroke();
  }
  return ctx.createPattern(stamp, 'repeat');
}

function plaque(ctx, grain, x, y, w, h, tint, r = 10) {
  ctx.save();
  round(ctx, x, y + 4, w, h, r);
  ctx.fillStyle = tint[2];
  ctx.shadowColor = '#1b0809b0';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetY = 5;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  round(ctx, x, y, w, h, r);
  ctx.fillStyle = gradient(ctx, x, y, w * 0.32, h, tint);
  ctx.fill();
  ctx.fillStyle = grain;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ffe2ae69';
  ctx.stroke();
  round(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(2, r - 3));
  ctx.strokeStyle = '#ffe3a62e';
  ctx.stroke();
  ctx.restore();
}

// Trace the outer edges so an inlay is drawn as one solid cut of wood.
function outline(piece, x, y, size) {
  const path = new Path2D();
  const filled = new Set(piece.cells.map(cell => cell.join(',')));
  const edges = new Map();
  for (const [c, r] of piece.cells) {
    if (!filled.has([c, r - 1].join(','))) edges.set([c, r].join(','), [c + 1, r]);
    if (!filled.has([c + 1, r].join(','))) edges.set([c + 1, r].join(','), [c + 1, r + 1]);
    if (!filled.has([c, r + 1].join(','))) edges.set([c + 1, r + 1].join(','), [c, r + 1]);
    if (!filled.has([c - 1, r].join(','))) edges.set([c, r + 1].join(','), [c, r]);
  }
  while (edges.size) {
    const first = edges.keys().next().value;
    const [c, r] = first.split(',').map(Number);
    path.moveTo(x + c * size, y + r * size);
    let cursor = first;
    while (edges.has(cursor)) {
      const [nextCol, nextRow] = edges.get(cursor);
      edges.delete(cursor);
      path.lineTo(x + nextCol * size, y + nextRow * size);
      cursor = [nextCol, nextRow].join(',');
    }
    path.closePath();
  }
  return path;
}

function inlay(ctx, grain, piece, x, y, size, tint, ghost = false) {
  ctx.save();
  ctx.beginPath();
  for (const [c, r] of piece.cells) ctx.rect(x + c * size + 2, y + r * size + 2, size - 4, size - 4);
  const silhouette = outline(piece, x, y, size);
  if (ghost) {
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#30140e';
  ctx.lineWidth = 3.6;
  ctx.shadowColor = '#190b08a0';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 5;
  ctx.stroke(silhouette);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = gradient(ctx, x, y, size * piece.w * 0.45, size * piece.h, tint);
  ctx.fill(silhouette);
  ctx.save();
  ctx.clip(silhouette);
  const grainOffset = piece.id.charCodeAt(0) * 13 % 256;
  ctx.translate(x + grainOffset, y);
  ctx.fillStyle = grain;
  ctx.fillRect(-grainOffset, 0, size * piece.w, size * piece.h);
  ctx.restore();
  const sheen = ctx.createLinearGradient(x, y, x + size * piece.w, y + size * piece.h);
  sheen.addColorStop(0, '#fff1c642');
  sheen.addColorStop(0.29, '#fff1c609');
  sheen.addColorStop(0.48, '#fff1c600');
  ctx.fillStyle = sheen;
  ctx.fill(silhouette);
  ctx.strokeStyle = '#ffdfab9a';
  ctx.lineWidth = 1.2;
  ctx.stroke(silhouette);
  ctx.restore();
}

function rivet(ctx, x, y) {
  ctx.beginPath();
  ctx.arc(x, y, 2.7, 0, TAU);
  ctx.fillStyle = gradient(ctx, x - 2, y - 2, 4, 4, ['#ffe0a2', '#a46938', '#623b24']);
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.grain = woodTexture(this.ctx);
    this.bg = new Image();
    this.bg.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.time = 0;
    this.particles = [];
    this.labels = [];
    this.pulses = new Map();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize(area) {
    this.rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(devicePixelRatio || 1, VIEW.maxDpr);
    this.canvas.width = Math.round(this.rect.width * this.dpr);
    this.canvas.height = Math.round(this.rect.height * this.dpr);
    this.scale = Math.min(area.width / W, area.height / H);
    this.x = area.left - this.rect.left + (area.width - W * this.scale) / 2;
    this.y = area.top - this.rect.top + (area.height - H * this.scale) / 2;
    const { width, height } = this.rect;
    const ctx = this.ctx;
    this.backdrop = ctx.createRadialGradient(width * 0.54, height * 0.39, 12, width * 0.5, height * 0.48, height * 0.7);
    this.backdrop.addColorStop(0, '#81533a');
    this.backdrop.addColorStop(0.58, '#4a2a1f');
    this.backdrop.addColorStop(1, '#21120f');
    this.shade = gradient(ctx, 0, 0, width * 0.24, height, ['#28150fdd', '#603919b5', '#1a0e0be8']);
  }

  point(clientX, clientY) {
    return { x: (clientX - this.rect.left - this.x) / this.scale, y: (clientY - this.rect.top - this.y) / this.scale };
  }

  clear() {
    this.particles = [];
    this.labels = [];
    this.pulses.clear();
    this.slide = null;
    this.shake = 0;
  }

  react(game, effect) {
    const board = geometry(game.board);
    const { location, source, mode, award, combo, win } = effect;
    if (location < 0) return;
    this.pulses.set(location, this.time);
    if (mode === 'slide' && !this.reduced && Number.isInteger(source)) {
      this.slide = { from: source, to: location, start: this.time };
    }
    const x = board.x + (location % game.board.cols + 0.5) * board.cell;
    const y = board.y + (Math.floor(location / game.board.cols) + 0.5) * board.cell;
    if (award) this.labels.push({ x, y, date: this.time, label: combo > 1 ? '+' + award + '  ·  ×' + combo : '+' + award });
    if (this.reduced) return;
    const count = win ? 60 : award ? 13 : 4;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 24 + Math.random() * (win ? 230 : 90);
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        life: (win ? 0.36 : 0.17) + Math.random() * 0.56, color: ['#ffdc96', '#f5a959', '#fff1d4'][i % 3] });
    }
    if (win) this.shake = this.time + 0.36;
  }

  background() {
    const { ctx, bg, rect: { width, height } } = this;
    ctx.fillStyle = this.backdrop;
    ctx.fillRect(0, 0, width, height);
    if (bg.naturalWidth) {
      const scale = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
      ctx.fillStyle = this.shade;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.globalAlpha = 0.21;
    ctx.fillStyle = this.grain;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  render(game, dt, input) {
    if (!this.rect || !this.scale) return;
    this.time += dt;
    const { ctx, grain } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.background();
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(this.scale, this.scale);
    const shake = Math.max(0, (this.shake ?? 0) - this.time) * 12;
    ctx.translate(Math.cos(this.time * 105) * shake, Math.sin(this.time * 138) * shake * 0.55);
    const g = geometry(game.board);
    const { x, y, w, h } = g;
    const frameTint = ['#d6a071', '#8e5136', '#542d22'];
    if (game.phase === 'title' && !this.reduced) {
      const glow = ctx.createRadialGradient(W / 2, 177, 50, W / 2, 177, 205);
      glow.addColorStop(0, '#ffd4a35e');
      glow.addColorStop(1, '#fac18400');
      ctx.globalAlpha = 0.66 + Math.sin(this.time * 1.6) * 0.26;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    plaque(ctx, grain, x - 16, y - 16, w + 32, h + 32, frameTint, 18);
    for (const px of [x - 8, x + w + 8]) for (const py of [y - 8, y + h + 8]) rivet(ctx, px, py);
    if (game.level.mode === 'fit') this.drawFit(game, g, input);
    else this.drawTiles(game, g, input);
    if (input?.keyboard) this.cursor(game.board, g, input);
    this.effects(dt);
    ctx.restore();
  }

  drawFit(game, g, input) {
    const { ctx, grain } = this;
    const { pieces, placements, cols, rows } = game.board;
    for (let index = 0; index < cols * rows; index++) {
      const x = g.x + (index % cols) * g.cell;
      const y = g.y + Math.floor(index / cols) * g.cell;
      round(ctx, x + 1, y + 1, g.cell - 2, g.cell - 2, 5);
      ctx.fillStyle = gradient(ctx, x, y, 0, g.cell, ['#301b16', '#60382a']);
      ctx.fill();
      ctx.fillStyle = grain;
      ctx.fill();
      ctx.strokeStyle = '#f1b98337';
      ctx.stroke();
    }
    plaque(ctx, grain, 28, 290, 344, 126, ['#754731', '#513022', '#361e17'], 17);
    const drag = input?.drag;
    pieces.forEach((piece, index) => {
      if (drag?.id === piece.id) return;
      const position = placements[piece.id] ?? (game.phase === 'title' && index < Math.ceil(pieces.length / 2) ? { col: piece.x, row: piece.y } : null);
      const start = position ? { x: g.x + position.col * g.cell, y: g.y + position.row * g.cell, size: g.cell } : g.trays[index];
      if (input?.keyboard && input.selected === piece.id && !position) {
        round(ctx, start.x - 5, start.y - 5, piece.w * start.size + 10, piece.h * start.size + 10, 6);
        ctx.strokeStyle = '#ffe8ae';
        ctx.stroke();
      }
      inlay(ctx, grain, piece, start.x, start.y, start.size, WOODS[index % WOODS.length]);
    });
    if (!drag?.id) return;
    const index = pieces.findIndex(piece => piece.id === drag.id);
    const piece = pieces[index];
    if (drag.target) {
      const { col, row } = drag.target;
      inlay(ctx, grain, piece, g.x + col * g.cell, g.y + row * g.cell, g.cell,
        drag.target.valid ? '#fbe19a87' : '#f88c7670', true);
    }
    ctx.globalAlpha = 0.88;
    inlay(ctx, grain, piece, drag.x, drag.y, g.cell, WOODS[index % WOODS.length]);
    ctx.globalAlpha = 1;
  }

  drawTiles(game, g, input) {
    const { ctx, grain } = this;
    const { cells, cols } = game.board;
    const slideMode = game.level.mode === 'slide';
    const glide = this.slide && 1 - Math.min(1, (this.time - this.slide.start) * 9);
    const gap = cells.indexOf(0);
    plaque(ctx, grain, g.x, g.y, g.w, g.h, ['#48271e', '#38201b', '#321b15'], 8);
    for (let index = 0; index < cells.length; index++) {
      const value = cells[index];
      let x = g.x + (index % cols) * g.cell + 4;
      let y = g.y + Math.floor(index / cols) * g.cell + 4;
      const size = g.cell - 8;
      if (slideMode && !value) {
        round(ctx, x, y, size, size, 9);
        ctx.fillStyle = '#2d1813';
        ctx.fill();
        ctx.strokeStyle = '#d19b643d';
        ctx.stroke();
        continue;
      }
      if (slideMode && input?.drag?.index === index) {
        const { fraction } = input.drag;
        x += ((gap % cols) - (index % cols)) * g.cell * fraction;
        y += (Math.floor(gap / cols) - Math.floor(index / cols)) * g.cell * fraction;
      } else if (slideMode && glide > 0 && this.slide.to === index) {
        const { from } = this.slide;
        x += (from % cols - index % cols) * g.cell * glide * glide;
        y += (Math.floor(from / cols) - Math.floor(index / cols)) * g.cell * glide * glide;
      }
      const tint = slideMode ? (value === index + 1 ? WOODS[0] : WOODS[1]) :
        value ? WOODS[2] : ['#7c503e', '#57342a', '#3a211c'];
      plaque(ctx, grain, x, y, size, size, tint, 9);
      const cx = x + size / 2;
      const cy = y + size / 2;
      if (slideMode) {
        ctx.font = 'bold ' + Math.round(size * 0.46) + 'px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffeccb95';
        ctx.fillText(value, cx, cy + 2);
        ctx.fillStyle = '#502718';
        ctx.fillText(value, cx, cy + 1);
      } else {
        const lamp = ctx.createRadialGradient(cx, cy - 1, 1, cx, cy, size * 0.41);
        if (value) {
          lamp.addColorStop(0, '#fff4be');
          lamp.addColorStop(0.34, '#ffcb64');
          lamp.addColorStop(1, '#fa8a2800');
          ctx.fillStyle = lamp;
          ctx.fillRect(x, y, size, size);
        }
        ctx.beginPath();
        ctx.arc(cx, cy, size * 0.16, 0, TAU);
        ctx.strokeStyle = value ? '#fff3c4' : '#d8a97855';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, size * 0.05, 0, TAU);
        ctx.fillStyle = value ? '#fff9df' : '#34211c';
        ctx.fill();
      }
      const pulse = 1 - (this.time - (this.pulses.get(index) ?? -10)) * 3;
      if (pulse > 0) {
        ctx.globalAlpha = pulse * 0.44;
        round(ctx, x + 2, y + 2, size - 4, size - 4, 7);
        ctx.strokeStyle = '#ffedb1';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  cursor(board, g, input) {
    const { ctx } = this;
    const index = input.cursor;
    const col = index % board.cols;
    const row = Math.floor(index / board.cols);
    const piece = board.pieces?.find(item => item.id === input.selected);
    if (piece) {
      inlay(ctx, this.grain, piece, g.x + col * g.cell, g.y + row * g.cell, g.cell,
        input.valid ? '#fbe19a87' : '#f88c7670', true);
    }
    round(ctx, g.x + col * g.cell + 3, g.y + row * g.cell + 3, g.cell - 6, g.cell - 6, 6);
    ctx.strokeStyle = '#fff4c7';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 150 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2.8));
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 2.5, 2.5);
    }
    this.labels = this.labels.filter(item => this.time - item.date < 0.92);
    for (const item of this.labels) {
      const age = this.time - item.date;
      ctx.globalAlpha = Math.min(1, (0.92 - age) * 3);
      ctx.fillStyle = '#ffedbb';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.shadowColor = '#31150e';
      ctx.shadowBlur = 6;
      ctx.fillText(item.label, item.x, item.y - 18 - (this.reduced ? 0 : age * 36));
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}
