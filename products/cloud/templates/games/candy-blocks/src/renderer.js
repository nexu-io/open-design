import { CANDIES, FIELD, RULES } from './config.js';

const TAU = Math.PI * 2;
const { x, y, cols, rows, cell } = FIELD;
const boardWidth = cols * cell;
const boardHeight = rows * cell;
const center = (col, row) => [x + (col + 0.5) * cell, y + (row + 0.5) * cell];

function rounded(ctx, x, y, width, height, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, from, to, stops) {
  const fill = ctx.createLinearGradient(...from, ...to);
  for (const [position, color] of stops) fill.addColorStop(position, color);
  return fill;
}

function stamp(ctx, mark) {
  ctx.beginPath();
  switch (mark) {
    case 'heart':
      ctx.moveTo(0, 10);
      ctx.bezierCurveTo(-16, 0, -12, -12, -4, -9);
      ctx.quadraticCurveTo(-1, -8, 0, -5);
      ctx.quadraticCurveTo(2, -10, 6, -10);
      ctx.bezierCurveTo(16, -10, 14, 2, 0, 10);
      break;
    case 'diamond':
      ctx.moveTo(0, -11);
      ctx.quadraticCurveTo(4, -4, 11, 0);
      ctx.quadraticCurveTo(4, 4, 0, 11);
      ctx.quadraticCurveTo(-4, 4, -11, 0);
      ctx.quadraticCurveTo(-4, -4, 0, -11);
      break;
    case 'leaf':
      ctx.moveTo(-9, 9);
      ctx.quadraticCurveTo(-13, -8, 11, -10);
      ctx.quadraticCurveTo(13, 10, -9, 9);
      break;
    case 'ring':
      ctx.arc(0, 0, 10, 0, TAU);
      ctx.moveTo(4.5, 0);
      ctx.arc(0, 0, 4.5, 0, TAU, true);
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const theta = i * TAU / 10 - Math.PI / 2;
        const radius = i % 2 ? 5.3 : 11.5;
        ctx.lineTo(Math.cos(theta) * radius, Math.sin(theta) * radius);
      }
      break;
    case 'swirl':
      ctx.moveTo(-10, 4);
      ctx.bezierCurveTo(-12, -10, 4, -15, 10, -6);
      ctx.bezierCurveTo(15, 4, 4, 12, -3, 7);
      ctx.bezierCurveTo(-10, 2, -5, -7, 2, -5);
      ctx.quadraticCurveTo(6, -4, 5, 0);
      ctx.quadraticCurveTo(4, 3, 1, 1);
      ctx.quadraticCurveTo(-1, 5, 4, 5);
      ctx.bezierCurveTo(11, 4, 9, -8, 0, -8);
      ctx.quadraticCurveTo(-9, -7, -10, 4);
      break;
  }
  ctx.closePath();
}

function candySprite({ light, body, dark, mark }) {
  const image = document.createElement('canvas');
  image.width = image.height = 168;
  const g = image.getContext('2d');
  g.setTransform(3, 0, 0, 3, 84, 84);

  rounded(g, -22, -19, 44, 44, 13, 'rgba(21, 5, 35, .28)');
  rounded(g, -21, -22, 42, 44, 12, gradient(g, [0, -22], [0, 22], [[0, light], [.48, body], [1, dark]]));
  rounded(g, -19.5, -21, 39, 37.5, 11, gradient(g, [-12, -22], [7, 19], [[0, light], [.49, body], [1, dark]]));
  rounded(g, -18, -19, 36, 32, 9, gradient(g, [0, -20], [0, 14], [[0, light], [.67, body], [1, body]]));
  rounded(g, -14, -17, 27, 6, 3, gradient(g, [-12, -17], [12, -12], [[0, '#ffffffb0'], [1, '#ffffff08']]));
  rounded(g, -14, -14, 7, 2.2, 1.1, '#ffffff9e');
  g.save();
  g.translate(0, 3);
  stamp(g, mark);
  g.fillStyle = dark;
  g.globalAlpha = .64;
  g.fill();
  g.translate(0, -1.5);
  stamp(g, mark);
  g.fillStyle = '#fff8ed';
  g.globalAlpha = .88;
  g.fill();
  g.restore();
  return image;
}

function spark(ctx, px, py, radius, color) {
  ctx.beginPath();
  ctx.moveTo(px, py - radius);
  ctx.quadraticCurveTo(px + radius * .18, py - radius * .18, px + radius, py);
  ctx.quadraticCurveTo(px + radius * .18, py + radius * .18, px, py + radius);
  ctx.quadraticCurveTo(px - radius * .18, py + radius * .18, px - radius, py);
  ctx.quadraticCurveTo(px - radius * .18, py - radius * .18, px, py - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

export class CandyRenderer {
  constructor(canvas, stage, hero) {
    this.canvas = canvas;
    this.stage = stage;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.hero = hero.getContext('2d');
    this.sprites = CANDIES.map(candySprite);
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
    this.resize();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.miss = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const stageRect = this.stage.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.ratio = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.ratio);
    this.canvas.height = Math.round(this.height * this.ratio);
    this.offsetX = stageRect.left - rect.left;
    this.offsetY = stageRect.top - rect.top;
    this.scale = stageRect.width / FIELD.width;

    const ctx = this.ctx;
    this.fallback = gradient(ctx, [0, 0], [this.width * .4, this.height], [
      [0, '#fce2d0'], [.47, '#b9accd'], [1, '#7c6eae'],
    ]);
    this.ambient = ctx.createRadialGradient(this.width / 2, this.height * .39, 40,
      this.width / 2, this.height * .44, Math.max(this.width, this.height) * .68);
    this.ambient.addColorStop(0, '#ffe9fb0d');
    this.ambient.addColorStop(.52, '#58357a2b');
    this.ambient.addColorStop(1, '#33164891');
  }

  cellAt(clientX, clientY) {
    if (!this.scale) return null;
    const rect = this.stage.getBoundingClientRect();
    const col = Math.floor(((clientX - rect.left) / this.scale - x) / cell);
    const row = Math.floor(((clientY - rect.top) / this.scale - y) / cell);
    return row >= 0 && row < rows && col >= 0 && col < cols ? { row, col } : null;
  }

  piece(ctx, color, px, py, size, rotation = 0) {
    ctx.save();
    ctx.translate(px, py);
    if (rotation) ctx.rotate(rotation);
    ctx.drawImage(this.sprites[color], -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  react(event) {
    const reduced = this.reduceMotion.matches;
    if (event.type === 'miss') this.miss = { ...event, life: .28 };
    if (event.type === 'gameover' && !reduced) this.shake = .23;
    if (event.type === 'victory') this.flash = .8;
    if (event.type !== 'match') return;

    const shade = CANDIES[event.color];
    const [px, py] = center(event.col, event.row);
    this.popups.push({ x: Math.max(x + 40, Math.min(x + boardWidth - 40, px)), y: py - 8,
      life: .85, text: '+' + event.points, streak: event.streak, fill: shade.light });
    if (!reduced && event.pieces.length >= 5) this.shake = .12 + Math.min(.12, event.pieces.length * .009);
    for (const { row, col } of event.pieces) {
      const [cx, cy] = center(col, row);
      for (let i = 0; i < (reduced ? 2 : 6); i++) {
        const angle = Math.random() * TAU;
        const speed = 28 + Math.random() * 185;
        this.particles.push({
          x: cx, y: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
          life: .26 + Math.random() * .35, size: 2 + Math.random() * 4,
          fill: i % 2 ? shade.light : shade.body, star: i % 3 === 0,
        });
      }
    }
    if (this.particles.length > 440) this.particles.splice(0, this.particles.length - 440);
  }

  drawBackdrop(time) {
    const g = this.ctx;
    g.fillStyle = this.fallback;
    g.fillRect(0, 0, this.width, this.height);
    if (this.bg.naturalWidth) {
      const scale = Math.max(this.width / this.bg.naturalWidth, this.height / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      g.drawImage(this.bg, (this.width - w) / 2, (this.height - h) / 2, w, h);
    }
    g.fillStyle = this.ambient;
    g.fillRect(0, 0, this.width, this.height);
    const drift = this.reduceMotion.matches ? 0 : 8;
    for (let i = 0; i < 21; i++) {
      const px = this.width * (((i * .618 + .057) % 1));
      const py = this.height * ((i * .381 + .09) % 1) + Math.sin(time * .6 + i) * drift;
      spark(g, px, py, i % 4 === 0 ? 7 : 3, i % 2 ? '#fff6dcaa' : '#ffffff7a');
    }
  }

  drawCabinet() {
    const g = this.ctx;
    g.shadowColor = '#301a5857';
    g.shadowBlur = 29;
    g.shadowOffsetY = 13;
    rounded(g, 9, 12, 402, 722, 31, '#251943');
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    rounded(g, 9, 12, 402, 722, 31, gradient(g, [0, 10], [310, 734], [
      [0, '#4a305f'], [.27, '#2a1c45'], [.78, '#2b1c4a'], [1, '#392552'],
    ]));
    g.strokeStyle = '#eabaff35';
    g.lineWidth = 1.5;
    g.stroke();

    rounded(g, x - 11, y - 11, boardWidth + 22, boardHeight + 22, 22, '#140c2a');
    g.strokeStyle = '#f4c5ff32';
    g.lineWidth = 1;
    g.stroke();
    rounded(g, x - 4, y - 4, boardWidth + 8, boardHeight + 8, 15, '#26163a');
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        rounded(g, x + c * cell + 2, y + r * cell + 2, cell - 4, cell - 4, 9,
          r === 0 ? '#54334579' : (r + c) % 2 ? '#ffffff08' : '#ffffff0d');
      }
    }
  }

  drawBoard(game, selection, cursor, time) {
    const g = this.ctx;
    const title = game.phase === 'title';
    const urgent = game.timeToDrop < 1.4;
    for (const candy of game.incoming) {
      const [cx] = center(candy.col, 0);
      if (game.board[0][candy.col]) {
        const pulse = this.reduceMotion.matches ? 0 : .22 * Math.sin(time * 14);
        g.globalAlpha = urgent ? .75 + pulse : .6;
        rounded(g, cx - 24, y + 1, 48, 48, 11, '#ffa1bc');
      }
      g.globalAlpha = title ? .6 : 1;
      this.piece(g, candy.color, cx, y - 22, 24);
      g.globalAlpha = 1;
    }

    g.save();
    g.beginPath();
    g.roundRect(x - 4, y - 4, boardWidth + 8, boardHeight + 8, 15);
    g.clip();
    const active = new Set(selection.map(({ row, col }) => row * cols + col));
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = 0; c < cols; c++) {
        const candy = game.board[r][c];
        if (!candy) continue;
        const progress = this.reduceMotion.matches ? 1 : Math.min(1, candy.motion / RULES.animationTime);
        const row = r + (candy.from - r) * (1 - progress) ** 3;
        const [cx, cy] = center(c, row);
        if (active.has(r * cols + c)) rounded(g, cx - 24, cy - 24, 48, 48, 13, '#fff1bf');
        const bob = title && !this.reduceMotion.matches ? Math.sin(time * 2.2 + c * .8 + r * .43) * 1.8 : 0;
        this.piece(g, candy.color, cx, cy + bob, active.has(r * cols + c) ? 61 : 56);
      }
    }
    if (this.miss) {
      const [cx, cy] = center(this.miss.col, this.miss.row);
      g.globalAlpha = this.miss.life / .28;
      rounded(g, cx - 22, cy - 22, 44, 44, 11, '#170b37a0');
      g.globalAlpha = 1;
    }
    if (cursor) {
      const [cx, cy] = center(cursor.col, cursor.row);
      g.beginPath();
      g.roundRect(cx - 23, cy - 23, 46, 46, 11);
      g.strokeStyle = '#fff6ce';
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
  }

  effects(dt) {
    const g = this.ctx;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 300;
      g.globalAlpha = Math.min(1, p.life * 4);
      if (p.star) spark(g, p.x, p.y, p.size * 1.55, p.fill);
      else rounded(g, p.x, p.y, p.size, p.size, 1.5, p.fill);
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    g.textAlign = 'center';
    g.lineJoin = 'round';
    for (const p of this.popups) {
      p.life -= dt;
      if (p.life <= 0) continue;
      const py = p.y - (this.reduceMotion.matches ? 0 : (.85 - p.life) * 67);
      g.globalAlpha = Math.min(1, p.life * 4);
      g.font = '900 25px system-ui';
      g.lineWidth = 5;
      g.strokeStyle = '#331442';
      g.strokeText(p.text, p.x, py);
      g.fillStyle = p.fill;
      g.fillText(p.text, p.x, py);
      if (p.streak > 1) {
        g.font = '850 12px system-ui';
        const copy = p.streak + '× STREAK';
        g.strokeText(copy, p.x, py + 17);
        g.fillStyle = '#fff2b3';
        g.fillText(copy, p.x, py + 17);
      }
    }
    this.popups = this.popups.filter((p) => p.life > 0);
    g.globalAlpha = 1;
    if (this.flash > 0) {
      rounded(g, 25, 174, 370, 470, 22, 'rgba(255, 221, 160, ' + this.flash * .14 + ')');
    }
  }

  drawHero(time) {
    const g = this.hero;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, 330, 123);
    const drift = this.reduceMotion.matches ? 0 : Math.sin(time * 2.5);
    const halo = g.createRadialGradient(165, 66, 2, 165, 66, 105);
    halo.addColorStop(0, '#f587ba65');
    halo.addColorStop(1, '#f587ba00');
    g.fillStyle = halo;
    g.fillRect(0, 0, 330, 123);
    this.piece(g, 3, 115, 68 - drift * 3, 76, -.31);
    this.piece(g, 1, 217, 67 + drift * 3, 78, .31);
    this.piece(g, 0, 164, 58 + drift * 3, 105, -.07);
    spark(g, 75, 43, 10, '#ffdd9d');
    spark(g, 250, 33, 11, '#ffe5aa');
    spark(g, 267, 80, 5, '#ffc5df');
    spark(g, 76, 92, 4, '#e6dcff');
    spark(g, 206, 17, 5, '#fff0c9');
  }

  draw(game, selection, cursor, dt, time) {
    if (!this.width || !this.height) return;
    const g = this.ctx;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.drawBackdrop(time);
    g.translate(this.offsetX, this.offsetY);
    g.scale(this.scale, this.scale);
    this.drawCabinet();
    g.save();
    if (this.shake > 0) g.translate(Math.sin(time * 115) * this.shake * 19, Math.cos(time * 97) * this.shake * 12);
    this.drawBoard(game, selection, cursor, time);
    this.effects(dt);
    g.restore();
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    if (this.miss && (this.miss.life -= dt) <= 0) this.miss = null;
    if (game.phase === 'title') this.drawHero(time);
  }
}
