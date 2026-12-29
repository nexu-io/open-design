import { AI, HUMAN, PALETTE, SIZE } from './config.js';

const DEMO = [
  [5, 5, AI], [6, 6, HUMAN], [7, 6, AI], [8, 6, HUMAN],
  [6, 7, AI], [7, 7, HUMAN], [8, 7, AI], [9, 7, HUMAN],
  [5, 8, HUMAN], [7, 8, AI], [8, 8, HUMAN], [9, 9, AI],
  [10, 9, HUMAN], [10, 10, AI],
];

function linear(ctx, x, y, stops) {
  const gradient = ctx.createLinearGradient(0, 0, x, y);
  stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
  return gradient;
}

function disc(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function box(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function texture(seed) {
  let value = seed;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export class Renderer {
  constructor(canvas, slot) {
    this.canvas = canvas;
    this.slot = slot;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.wood = document.createElement('canvas');
    this.stones = [document.createElement('canvas'), document.createElement('canvas')];
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.bg = new Image();
    this.bg.onload = () => this.paintBackdrop();
    this.bg.src = './assets/bg.jpg';
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.placed = null;
    this.hover = null;
    this.shake = 0;
  }

  layout() {
    const bounds = this.canvas.getBoundingClientRect();
    const slot = this.slot.getBoundingClientRect();
    this.x = slot.left - bounds.left;
    this.y = slot.top - bounds.top;
    this.size = slot.width;
    this.inset = this.size * 0.064;
    this.step = (this.size - this.inset * 2) / (SIZE - 1);
    this.w = bounds.width;
    this.h = bounds.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(this.w * dpr) || this.canvas.height !== Math.round(this.h * dpr) || this.dpr !== dpr) {
      this.dpr = dpr;
      this.canvas.width = Math.round(this.w * dpr);
      this.canvas.height = Math.round(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.paintBackdrop();
    }
    if (this.wood.width !== Math.round(this.size * dpr)) this.paintBoard();
  }

  paintBackdrop() {
    if (!this.w || !this.h) return;
    const ctx = this.backdrop.getContext('2d');
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = linear(ctx, this.w * 0.5, this.h, [PALETTE.dusk, '#2d1a1d', PALETTE.night]);
    ctx.fillRect(0, 0, this.w, this.h);
    if (this.bg.naturalWidth) {
      const scale = Math.max(this.w / this.bg.naturalWidth, this.h / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.filter = 'grayscale(1) sepia(0.8)';
      ctx.drawImage(this.bg, (this.w - w) / 2, (this.h - h) / 2, w, h);
      ctx.restore();
    }
    const light = ctx.createRadialGradient(this.w * 0.52, this.h * 0.48, 0,
      this.w * 0.52, this.h * 0.48, Math.hypot(this.w, this.h) * 0.6);
    light.addColorStop(0, '#e88c5140');
    light.addColorStop(0.5, '#934b3320');
    light.addColorStop(1, '#0a070bc9');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  paintBoard() {
    const size = this.size;
    if (!size) return;
    const ctx = this.wood.getContext('2d');
    this.wood.width = this.wood.height = Math.round(size * this.dpr);
    ctx.scale(this.dpr, this.dpr);
    const edge = Math.max(5, size * 0.017);
    box(ctx, 0, 1, size, size - 1, 13);
    ctx.fillStyle = linear(ctx, size * 0.3, size, PALETTE.rim);
    ctx.fill();
    box(ctx, 2, 1, size - 4, size - edge, 11);
    ctx.fillStyle = linear(ctx, size * 0.45, size, PALETTE.maple);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const random = texture(98);
    for (let i = 0; i < 155; i++) {
      const y = random() * size;
      const wave = (random() - 0.5) * size * 0.05;
      ctx.beginPath();
      ctx.moveTo(-2, y);
      ctx.bezierCurveTo(size * 0.25, y + wave, size * 0.67, y - wave, size + 2, y + wave * 0.4);
      ctx.strokeStyle = i % 3 ? '#763b2014' : '#fff2c220';
      ctx.lineWidth = 0.45 + random() * 1.1;
      ctx.stroke();
    }
    ctx.restore();
    box(ctx, 4.5, 3.5, size - 9, size - edge - 5, 9);
    ctx.strokeStyle = '#fff4c95a';
    ctx.lineWidth = 1;
    ctx.stroke();
    const start = this.inset;
    const end = size - start;
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = Math.max(0.55, size * 0.002);
    ctx.beginPath();
    for (let i = 0; i < SIZE; i++) {
      const p = start + i * this.step;
      ctx.moveTo(start, p);
      ctx.lineTo(end, p);
      ctx.moveTo(p, start);
      ctx.lineTo(p, end);
    }
    ctx.stroke();
    ctx.strokeRect(start, start, end - start, end - start);
    ctx.fillStyle = PALETTE.grid;
    for (const y of [3, 7, 11]) {
      for (const x of [3, 7, 11]) {
        disc(ctx, start + x * this.step, start + y * this.step, size * (x === 7 && y === 7 ? 0.008 : 0.0055));
        ctx.fill();
      }
    }
    ctx.font = `700 ${Math.max(6, size * 0.021)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < SIZE; i++) {
      const p = start + i * this.step;
      const label = String.fromCharCode(65 + i + Number(i >= 8));
      ctx.fillText(label, p, start * 0.48);
      ctx.fillText(String(SIZE - i), start * 0.46, p);
    }
    this.stones.forEach((stone, i) => this.paintStone(stone, i === 0 ? PALETTE.ink : PALETTE.pearl));
  }

  paintStone(canvas, colors) {
    const ctx = canvas.getContext('2d');
    canvas.width = canvas.height = 80;
    const finish = ctx.createRadialGradient(28, 24, 1, 40, 39, 32);
    colors.forEach((color, i) => finish.addColorStop([0, 0.45, 0.82, 1][i], color));
    ctx.save();
    ctx.shadowColor = '#25120dbb';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = finish;
    disc(ctx, 40, 38, 29);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.ellipse(32, 26, 15, 7, -0.48, Math.PI, Math.PI * 2);
    ctx.strokeStyle = '#fff3df72';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(40, 38, 27, 0.27, 2.28);
    ctx.strokeStyle = '#fff1ca4d';
    ctx.stroke();
  }

  point(x, y) {
    return { x: this.inset + x * this.step, y: this.inset + y * this.step };
  }

  hit(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const x = (clientX - bounds.left - this.x - this.inset) / this.step;
    const y = (clientY - bounds.top - this.y - this.inset) / this.step;
    if (x < -0.5 || y < -0.5 || x >= SIZE - 0.5 || y >= SIZE - 0.5) return null;
    return { x: Math.round(x), y: Math.round(y) };
  }

  impact(event) {
    const big = event.phase === 'victory' || (event.phase === 'gameover' && !event.draw);
    this.placed = { ...event, time: this.time };
    if (event.side === HUMAN) {
      this.popups.push({
        x: event.x, y: event.y, life: 1.25,
        text: event.phase === 'victory' ? 'FIVE IN A ROW' : event.combo ? 'THREAT  +150' : '+25',
      });
    }
    if (this.reduced.matches) return;
    this.shake = big ? 6 : event.combo ? 3 : 0;
    const random = texture(event.x + event.y * SIZE + Math.floor(this.time * 97));
    const count = big ? 40 : event.combo ? 22 : 8;
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const speed = 15 + random() * (big ? 185 : 72);
      this.particles.push({
        x: event.x, y: event.y, ox: 0, oy: 0, life: 0.25 + random() * 0.55,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 18,
        radius: 0.7 + random() * (big ? 2.9 : 1.4),
        color: i % 4 ? PALETTE.gold : PALETTE.coral,
      });
    }
  }

  stone(x, y, side, scale = 1, alpha = 1) {
    const ctx = this.ctx;
    const p = this.point(x, y);
    const art = this.step * 1.23 * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.stones[side - 1], p.x - art / 2, p.y - art * 0.475, art, art);
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    this.time += dt;
    const ctx = this.ctx;
    ctx.drawImage(this.backdrop, 0, 0, this.w, this.h);
    if (!this.size) return;
    const idle = game.phase === 'title';
    const motion = !this.reduced.matches;
    const shake = Math.sin(this.time * 105) * this.shake;
    this.shake = Math.max(0, this.shake - dt * 22);
    this.ambient(motion);
    ctx.save();
    ctx.translate(this.x + shake, this.y + shake * 0.45);
    ctx.save();
    ctx.shadowBlur = this.size * 0.12;
    ctx.shadowOffsetY = this.size * 0.047;
    ctx.shadowColor = '#090608ce';
    ctx.drawImage(this.wood, 0, 0, this.size, this.size);
    ctx.restore();
    if (idle && !game.stage.opening.length) {
      for (const [x, y, side] of DEMO) this.stone(x, y, side);
    } else {
      for (let i = 0; i < game.board.length; i++) {
        if (!game.board[i]) continue;
        const x = i % SIZE;
        const y = Math.floor(i / SIZE);
        const age = this.placed?.x === x && this.placed?.y === y ? this.time - this.placed.time : 1;
        const scale = motion && age < 0.18 ? 1 + Math.sin(age / 0.18 * Math.PI) * 0.21 : 1;
        this.stone(x, y, game.board[i], scale);
      }
    }
    if (idle) {
      const opening = game.stage.opening.at(-1) ?? DEMO.at(-1);
      const pulse = motion ? Math.sin(this.time * 3) : 0;
      this.ring(opening[0], opening[1], this.step * (0.6 + pulse * 0.06), PALETTE.gold);
    }
    if (game.phase === 'playing' && game.turn === HUMAN && this.hover &&
        !game.board[this.hover.y * SIZE + this.hover.x]) {
      this.stone(this.hover.x, this.hover.y, HUMAN, 1, 0.42);
      this.ring(this.hover.x, this.hover.y, this.step * 0.46, '#fff7d4');
    }
    if (game.last && !game.line.length) {
      this.ring(game.last.x, game.last.y, this.step * 0.17, game.last.side === AI ? '#893f31' : PALETTE.gold);
    }
    if (game.line.length) this.drawWin(game.line, game.phase === 'victory');
    this.drawEffects(dt);
    ctx.restore();
  }

  ring(x, y, radius, color) {
    const point = this.point(x, y);
    disc(this.ctx, point.x, point.y, radius);
    this.ctx.lineWidth = 1.4;
    this.ctx.strokeStyle = color;
    this.ctx.stroke();
  }

  ambient(motion) {
    if (!motion) return;
    const ctx = this.ctx;
    const random = texture(72);
    for (let i = 0; i < 22; i++) {
      const x = this.w * random() + Math.sin(this.time * 0.21 + i) * 13;
      const y = ((this.h * random() - this.time * (4 + random() * 6)) % this.h + this.h) % this.h;
      ctx.globalAlpha = (Math.sin(this.time + i) + 1) * 0.14;
      ctx.fillStyle = PALETTE.gold;
      disc(ctx, x, y, 0.6 + random() * 1.4);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawWin(line, win) {
    const ctx = this.ctx;
    const start = this.point(line[0].x, line[0].y);
    const end = this.point(line.at(-1).x, line.at(-1).y);
    const color = win ? PALETTE.gold : PALETTE.coral;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    for (const { x, y } of line) this.ring(x, y, this.step * 0.55, color);
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter((spark) => {
      spark.life -= dt;
      if (spark.life <= 0) return false;
      spark.ox += spark.vx * dt;
      spark.oy += spark.vy * dt;
      spark.vy += 85 * dt;
      const point = this.point(spark.x, spark.y);
      ctx.globalAlpha = Math.min(1, spark.life * 3);
      ctx.fillStyle = spark.color;
      disc(ctx, point.x + spark.ox, point.y + spark.oy, spark.radius);
      ctx.fill();
      return true;
    });
    this.popups = this.popups.filter((popup) => {
      popup.life -= dt;
      if (popup.life <= 0) return false;
      const point = this.point(popup.x, popup.y);
      const x = Math.max(68, Math.min(this.size - 68, point.x));
      const y = Math.max(10, point.y - 11) - (this.reduced.matches ? 0 : (1.25 - popup.life) * 31);
      ctx.globalAlpha = Math.min(1, popup.life * 2);
      ctx.textAlign = 'center';
      ctx.font = '800 12px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#321b1b';
      ctx.fillStyle = PALETTE.gold;
      ctx.strokeText(popup.text, x, y);
      ctx.fillText(popup.text, x, y);
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
