import { COLORS, FIELD, PIECES } from './config.js';
import { cells } from './game.js';

const { columns, rows } = FIELD;
const sprites = new Map();
const titlePile = [
  '.........', 'I.......T', 'I......TT', 'I.OO.SS.T',
  'I.OOSS.LL', 'JJ.ZZZ.LZ', 'JJJZ.LLLZ',
];

function blockSprite(kind) {
  if (sprites.has(kind)) return sprites.get(kind);
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d');
  const hue = COLORS[kind];
  const body = ctx.createLinearGradient(9, 0, 51, 62);
  body.addColorStop(0, '#f5ffff');
  body.addColorStop(0.18, hue);
  body.addColorStop(0.58, hue);
  body.addColorStop(1, '#28315c');
  ctx.fillStyle = '#060915b8';
  ctx.beginPath();
  ctx.roundRect(4, 6, 57, 57, 10);
  ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(3, 2, 57, 57, 9);
  ctx.fill();
  ctx.strokeStyle = '#ffffff85';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#17224632';
  ctx.beginPath();
  ctx.roundRect(10, 11, 43, 41, 6);
  ctx.fill();
  ctx.fillStyle = '#ffffff60';
  ctx.beginPath();
  ctx.roundRect(12, 11, 31, 5, 3);
  ctx.fill();
  return sprites.set(kind, sprite).get(kind);
}

function block(ctx, kind, x, y, size, ghost = false) {
  if (!ghost) {
    ctx.drawImage(blockSprite(kind), x, y, size, size);
    return;
  }
  ctx.fillStyle = COLORS[kind] + '12';
  ctx.strokeStyle = COLORS[kind] + '9c';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x + 2, y + 2, size - 4, size - 4, 3);
  ctx.fill();
  ctx.stroke();
}

function fitImage(ctx, img, width, height) {
  const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
}

export class Renderer {
  constructor(canvas, well, preview, insignia) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.well = well;
    this.preview = preview;
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.sparks = [];
    this.popups = [];
    this.trails = [];
    this.shake = 0;
    this.clock = 0;
    this.paintInsignia(insignia);
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.width = width;
    this.height = height;
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * this.ratio));
    this.canvas.height = Math.max(1, Math.round(height * this.ratio));
    this.ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.bounds = this.well.getBoundingClientRect();
    const rail = this.well.querySelector('.rail').offsetHeight;
    this.fieldTop = this.bounds.top + rail + 1;
    const available = this.bounds.bottom - this.fieldTop;
    this.size = Math.max(1, Math.floor(Math.min((this.bounds.width - 24) / columns, (available - 14) / rows)));
    this.x = Math.round(this.bounds.left + (this.bounds.width - this.size * columns) / 2);
    this.y = Math.round(this.fieldTop + (available - this.size * rows) / 2);
    this.base = this.ctx.createLinearGradient(0, 0, width, height);
    this.base.addColorStop(0, '#15172d');
    this.base.addColorStop(0.56, '#0a1221');
    this.base.addColorStop(1, '#191630');
    this.vignette = this.ctx.createRadialGradient(width / 2, height * 0.49, 12, width / 2, height * 0.49, Math.max(30, width * 0.66, height * 0.66));
    this.vignette.addColorStop(0, '#080c1800');
    this.vignette.addColorStop(1, '#04050ed8');
  }

  paintInsignia(canvas) {
    const ctx = canvas.getContext('2d');
    const halo = ctx.createRadialGradient(128, 78, 8, 128, 78, 77);
    halo.addColorStop(0, '#68c6ff45');
    halo.addColorStop(1, '#68c6ff00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, 256, 164);
    ctx.save();
    ctx.translate(128, 80);
    ctx.rotate(-0.24);
    for (const [x, y, kind] of [[-46, -47, 'T'], [0, -47, 'I'], [-46, 0, 'J'], [0, 0, 'S']]) {
      block(ctx, kind, x, y, 47);
    }
    ctx.restore();
    for (const [x, y, radius, hue] of [[54, 39, 4, '#c7a4ff'], [193, 46, 7, '#90f9f0'], [200, 102, 3, '#b5afff'], [61, 112, 6, '#83a6ff'], [159, 19, 3, '#f9daa9']]) {
      ctx.fillStyle = hue;
      ctx.beginPath();
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius * 0.5, y);
      ctx.lineTo(x, y + radius);
      ctx.lineTo(x - radius * 0.5, y);
      ctx.fill();
    }
  }

  paintPreview(kind) {
    if (kind === this.next) return;
    this.next = kind;
    const ctx = this.preview.getContext('2d');
    ctx.clearRect(0, 0, this.preview.width, this.preview.height);
    const piece = cells({ shape: PIECES[kind], x: 0, y: 0 });
    const right = Math.max(...piece.map(({ x }) => x));
    const top = Math.min(...piece.map(({ y }) => y));
    const bottom = Math.max(...piece.map(({ y }) => y));
    const size = 27;
    const x = (this.preview.width - (right + 1) * size) / 2;
    const y = (this.preview.height - (bottom - top + 1) * size) / 2;
    for (const cell of piece) block(ctx, kind, x + cell.x * size, y + (cell.y - top) * size, size);
    this.preview.setAttribute('aria-label', 'Upcoming piece: ' + kind);
  }

  addEffects(events) {
    for (const event of events) {
      if (event.type === 'start' || event.type === 'menu') {
        this.sparks.length = this.popups.length = this.trails.length = 0;
        this.shake = 0;
        this.active = null;
      }
      if (event.type === 'lock') this.active = null;
      if (event.type === 'lock' && event.hard && !this.reduced.matches) {
        this.shake = Math.max(0.16, this.shake);
        this.trails.push({ blocks: event.blocks, life: 0.16 });
        for (const cell of event.blocks) this.burst(cell.x, cell.y, cell.kind, 3);
      }
      if (event.type === 'clear') {
        this.shake = this.reduced.matches ? 0 : 0.34;
        const { cleared, combo, points } = event;
        for (const { row, y } of cleared) {
          row.forEach((kind, x) => this.burst(x, y, kind, this.reduced.matches ? 1 : 5));
        }
        const names = ['', 'LINE CLEAR', 'DOUBLE', 'TRIPLE', 'PRISM CLEAR'];
        this.popups.push({
          title: names[cleared.length],
          score: '+' + points + (combo > 1 ? '  •  ' + combo + ' STREAK' : ''),
          y: Math.min(rows - 3, Math.max(2.5, cleared[0].y)), life: 1.1,
        });
      }
    }
    if (this.sparks.length > 260) this.sparks.splice(0, this.sparks.length - 260);
  }

  burst(x, y, kind, amount) {
    for (let index = 0; index < amount; index++) {
      this.sparks.push({
        x: x + Math.random(), y: y + 0.5, kind, life: 0.28 + Math.random() * 0.44,
        vx: (Math.random() - 0.5) * 11, vy: -1 - Math.random() * 6, size: 0.035 + Math.random() * 0.11,
      });
    }
  }

  draw(game, dt) {
    const { ctx, width, height, bounds, fieldTop, size } = this;
    if (!this.reduced.matches) this.clock += dt;
    ctx.fillStyle = this.base;
    ctx.fillRect(0, 0, width, height);
    if (this.bg.naturalWidth) {
      ctx.globalAlpha = 0.84;
      fitImage(ctx, this.bg, width, height);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, width, height);
    const w = columns * size;
    const h = rows * size;
    const title = game.phase === 'title';

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(bounds.left + 1, bounds.top + 1, Math.max(1, bounds.width - 2), Math.max(1, bounds.height - 2), 15);
    ctx.clip();
    const chamber = ctx.createLinearGradient(bounds.left, fieldTop, bounds.right, bounds.bottom);
    chamber.addColorStop(0, '#111831b8');
    chamber.addColorStop(0.52, '#090e20e8');
    chamber.addColorStop(1, '#24254dbd');
    ctx.fillStyle = chamber;
    ctx.fillRect(bounds.left, bounds.top, bounds.width, bounds.height);

    this.shake = Math.max(0, this.shake - dt);
    const offset = this.reduced.matches ? 0 : Math.sin(this.shake * 92) * this.shake * 11;
    ctx.translate(this.x + offset, this.y);
    ctx.fillStyle = '#090f20ca';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#7797dd21';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= columns; x++) {
      ctx.moveTo(x * size + 0.5, 0);
      ctx.lineTo(x * size + 0.5, h);
    }
    for (let y = 0; y <= rows; y++) {
      ctx.moveTo(0, y * size + 0.5);
      ctx.lineTo(w, y * size + 0.5);
    }
    ctx.stroke();
    ctx.strokeStyle = '#7797dd55';
    ctx.strokeRect(0.5, 0.5, w, h);

    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    if (title) this.drawTitle(size);
    else this.drawBoard(game, dt, size);
    this.paintEffects(dt, w, size);
    ctx.restore();
    this.paintPreview(title ? 'I' : game.next);
  }

  drawTitle(size) {
    const { ctx, clock } = this;
    ctx.globalAlpha = 0.72;
    titlePile.forEach((row, y) => [...row].forEach((kind, x) => {
      if (kind !== '.') block(ctx, kind, x * size, (rows - titlePile.length + y) * size, size);
    }));
    for (const [index, kind] of ['I', 'J', 'T', 'O'].entries()) {
      const x = index % 2 ? columns - 2 : 0;
      const y = (clock * (0.63 + index * 0.16) + index * 4) % (rows + 4) - 2;
      for (const cell of cells({ shape: PIECES[kind], x, y })) {
        block(ctx, kind, cell.x * size, cell.y * size, size * 0.91);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawBoard(game, dt, size) {
    const { ctx } = this;
    game.board.forEach((row, y) => row.forEach((kind, x) => {
      if (kind !== '.') block(ctx, kind, x * size, y * size, size);
    }));
    if (!game.piece) return;

    if (size > 4) {
      for (const { x, y, kind } of cells(game.landing())) block(ctx, kind, x * size, y * size, size, true);
    }
    const { piece } = game;
    if (!this.active || this.active.shape !== piece.shape || Math.abs(piece.y - this.active.y) > 1.2 || this.reduced.matches) {
      this.active = { ...piece };
    }
    const blend = 1 - Math.exp(-dt * 34);
    this.active.x += (piece.x - this.active.x) * blend;
    this.active.y += (piece.y - this.active.y) * blend;
    for (const { x, y, kind } of cells(this.active)) block(ctx, kind, x * size, y * size, size);
  }

  paintEffects(dt, width, size) {
    const { ctx } = this;
    this.trails = this.trails.filter((trail) => trail.life > 0);
    for (const trail of this.trails) {
      ctx.globalAlpha = trail.life * 2.5;
      for (const { x, y, kind } of trail.blocks) {
        if (y <= 0) continue;
        const streak = ctx.createLinearGradient(0, Math.max(0, y - 5) * size, 0, y * size);
        streak.addColorStop(0, COLORS[kind] + '00');
        streak.addColorStop(1, COLORS[kind]);
        ctx.fillStyle = streak;
        ctx.fillRect((x + 0.3) * size, Math.max(0, y - 5) * size, size * 0.4, Math.min(5, y) * size);
      }
      trail.life -= dt;
    }

    this.sparks = this.sparks.filter((spark) => spark.life > 0);
    for (const spark of this.sparks) {
      ctx.globalAlpha = Math.min(1, spark.life * 2.5);
      ctx.fillStyle = COLORS[spark.kind];
      ctx.fillRect(spark.x * size, spark.y * size, spark.size * size, spark.size * size);
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += dt * 14;
      spark.life -= dt;
    }

    this.popups = this.popups.filter((popup) => popup.life > 0);
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      const y = (popup.y - (this.reduced.matches ? 0 : (1.1 - popup.life) * 2)) * size;
      ctx.textAlign = 'center';
      ctx.shadowColor = '#080b1b';
      ctx.shadowBlur = 9;
      ctx.fillStyle = '#f3ffff';
      ctx.font = '900 ' + Math.max(14, size * 0.69) + 'px system-ui';
      ctx.fillText(popup.title, width / 2, y);
      ctx.fillStyle = '#ffde9f';
      ctx.font = '800 ' + Math.max(11, size * 0.45) + 'px system-ui';
      ctx.fillText(popup.score, width / 2, y + size * 0.64);
      popup.life -= dt;
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}
