import { COLS, ROWS, FALL_TIME, PALETTES, formatValue } from './config.js';

const TAU = 2 * Math.PI;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const material = value => PALETTES[(Math.round(Math.log2(value)) - 1) % PALETTES.length];

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.sprites = new Map();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.resize();
  }

  reset() {
    this.particles = [];
    this.burst = null;
    this.drops = new Map();
    this.trail = null;
    this.cursor = null;
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    if (!this.width || !this.height) return;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const top = Math.max(this.height * 0.25, 155);
    this.cell = Math.max(1, Math.min((this.width * 0.88 - 14) / COLS, (this.height - top - 108) / ROWS));
    this.left = (this.width - COLS * this.cell) / 2;
    const centered = (this.height - ROWS * this.cell) * 0.54;
    this.top = clamp(centered, top, this.height - ROWS * this.cell - 108);
    this.canvas.parentElement.style.setProperty('--guide-y', this.top + ROWS * this.cell + 21 + 'px');
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const { width: w, height: h, dpr } = this;
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = ctx.createLinearGradient(0, 0, w * 0.3, h);
    sky.addColorStop(0, '#c3e0d8');
    sky.addColorStop(0.53, '#fff3cc');
    sky.addColorStop(1, '#91ad6f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const fit = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * fit;
      const ih = this.image.naturalHeight * fit;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.31, 20, w * 0.5, h * 0.43, h * 0.68);
    glow.addColorStop(0, '#fff6cf21');
    glow.addColorStop(1, '#38584239');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  point(index) {
    return {
      x: this.left + (index % COLS + 0.5) * this.cell,
      y: this.top + (Math.floor(index / COLS) + 0.5) * this.cell,
    };
  }

  hit(x, y) {
    const col = Math.floor((x - this.left) / this.cell);
    const row = Math.floor((y - this.top) / this.cell);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return -1;
    const index = row * COLS + col;
    const point = this.point(index);
    return Math.hypot(x - point.x, y - point.y) <= this.cell * 0.46 ? index : -1;
  }

  merge(event) {
    const { at, path, points, value, drops } = event;
    this.drops = new Map(drops.map(drop => [drop.to, drop]));
    this.burst = { at, value, points, combo: path.length, age: 0 };
    if (this.reduced) return;
    const colors = material(value);
    const { x, y } = this.point(at);
    for (let i = 0; i < Math.min(60, 16 + path.length * 4); i++) {
      const angle = Math.random() * TAU;
      const speed = 40 + Math.random() * 170;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
        age: 0, life: 0.3 + Math.random() * 0.5, size: 1.5 + Math.random() * 3.8,
        color: colors[i % colors.length],
      });
    }
  }

  update(dt) {
    if (this.burst) {
      this.burst.age += dt;
      if (this.burst.age > 0.95) this.burst = null;
    }
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 245 * dt;
    }
    this.particles = this.particles.filter(p => p.age < p.life);
  }

  sprite(value) {
    const [light, color, shade] = material(value);
    if (this.sprites.has(color)) return this.sprites.get(color);
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 144;
    const ctx = sprite.getContext('2d');
    const middle = 72;
    const radius = 58;
    ctx.shadowColor = '#102b249c';
    ctx.shadowBlur = 11;
    ctx.shadowOffsetY = 7;
    circle(ctx, middle, middle + 2, radius);
    ctx.fillStyle = shade;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    const gloss = ctx.createRadialGradient(52, 36, 3, 77, 80, 64);
    gloss.addColorStop(0, light);
    gloss.addColorStop(0.48, color);
    gloss.addColorStop(1, shade);
    circle(ctx, middle, middle, radius);
    ctx.fillStyle = gloss;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#fffdf38c';
    ctx.stroke();
    ctx.save();
    ctx.translate(53, 37);
    ctx.rotate(-0.52);
    const shine = ctx.createLinearGradient(0, -7, 0, 7);
    shine.addColorStop(0, '#ffffffba');
    shine.addColorStop(1, '#ffffff00');
    ctx.beginPath();
    ctx.ellipse(0, 0, 23, 7, 0, 0, TAU);
    ctx.fillStyle = shine;
    ctx.fill();
    ctx.restore();
    circle(ctx, 39, 50, 2.5);
    ctx.fillStyle = '#ffffff8c';
    ctx.fill();
    this.sprites.set(color, sprite);
    return sprite;
  }

  drawBubble(value, x, y, radius, selected) {
    const { ctx } = this;
    if (selected) {
      circle(ctx, x, y, radius * 1.09);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fffbd9';
      ctx.stroke();
    }
    const size = radius * 144 / 58;
    ctx.drawImage(this.sprite(value), x - size / 2, y - size / 2, size, size);
    const label = formatValue(value);
    ctx.font = `850 ${Math.min(radius * 0.85, radius * 2.45 / label.length)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(1.8, radius * 0.1);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#202f26a8';
    ctx.strokeText(label, x, y + 1);
    ctx.fillStyle = '#fffef3';
    ctx.fillText(label, x, y + 1);
  }

  drawPath(path) {
    if (!path.length) return;
    const { ctx, cell } = this;
    ctx.beginPath();
    path.forEach((index, i) => {
      const { x, y } = this.point(index);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (this.trail) {
      const end = this.point(path.at(-1));
      const dx = this.trail.x - end.x;
      const dy = this.trail.y - end.y;
      const factor = Math.min(1, cell * 0.64 / Math.max(1, Math.hypot(dx, dy)));
      ctx.lineTo(end.x + dx * factor, end.y + dy * factor);
    }
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = cell * 0.24;
    ctx.strokeStyle = '#113e38';
    ctx.stroke();
    ctx.lineWidth = cell * 0.14;
    ctx.strokeStyle = '#ffefad';
    ctx.stroke();
  }

  drawEffects() {
    const { ctx, burst } = this;
    for (const p of this.particles) {
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      circle(ctx, p.x, p.y, p.size * (1 - p.age / p.life * 0.55));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (!burst) return;
    const { x, y } = this.point(burst.at);
    const lift = this.reduced ? 20 : 20 + burst.age * 44;
    if (!this.reduced && burst.age < 0.45) {
      ctx.globalAlpha = 1 - burst.age / 0.45;
      ctx.strokeStyle = material(burst.value)[0];
      ctx.lineWidth = 3;
      circle(ctx, x, y, this.cell * (0.36 + 2.5 * burst.age));
      ctx.stroke();
    }
    ctx.globalAlpha = Math.min(1, (0.95 - burst.age) * 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = '900 20px system-ui';
    ctx.fillStyle = '#fff2ac';
    ctx.strokeStyle = '#234537';
    ctx.lineWidth = 5;
    const label = '+' + formatValue(burst.points);
    ctx.strokeText(label, x, y - lift);
    ctx.fillText(label, x, y - lift);
    if (burst.combo >= 4) {
      ctx.font = '850 11px system-ui';
      const combo = burst.combo + ' LINK COMBO';
      ctx.strokeText(combo, x, y - lift + 18);
      ctx.fillText(combo, x, y - lift + 18);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, time) {
    const { ctx, width: w, height: h, left, top, cell } = this;
    if (!w || !h) return;
    ctx.drawImage(this.backdrop, 0, 0, w, h);
    for (let i = 0; i < 19; i++) {
      const drift = this.reduced ? 0 : time;
      const x = ((i * 89.7 + drift * (4 + i % 4)) % (w + 24)) - 12;
      const y = h * (0.065 + ((i * 37) % 89) / 103) + 10 * Math.sin(drift + i);
      ctx.fillStyle = i % 3 === 0 ? '#fffddac4' : '#fffcdf77';
      circle(ctx, x, y, 1 + i % 3 * 0.7);
      ctx.fill();
    }

    ctx.save();
    if (game.phase === 'ready') {
      ctx.translate(0, -Math.min(53, h * 0.072));
      ctx.globalAlpha = 0.85;
    }
    const shake = this.burst && !this.reduced ? Math.max(0, 1 - this.burst.age * 5) * Math.min(5, this.burst.combo) : 0;
    ctx.translate(Math.sin(time * 109) * shake, Math.cos(time * 92) * shake * 0.4);
    const boardW = COLS * cell;
    const boardH = ROWS * cell;
    rounded(ctx, left - 8, top - 8, boardW + 16, boardH + 16, 25);
    const well = ctx.createLinearGradient(0, top, 0, top + boardH);
    well.addColorStop(0, '#24483e');
    well.addColorStop(1, '#142f2b');
    ctx.fillStyle = well;
    ctx.shadowColor = '#23392c69';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 9;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#eef2bc9e';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    for (let i = 0; i < game.board.length; i++) {
      const { x, y } = this.point(i);
      circle(ctx, x, y + 1.5, cell * 0.445);
      ctx.fillStyle = '#0e29277d';
      ctx.fill();
      ctx.strokeStyle = '#bbdaba21';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.save();
    rounded(ctx, left - 5, top - 5, boardW + 10, boardH + 10, 20);
    ctx.clip();
    this.drawPath(game.path);
    const fall = this.reduced ? 0 : clamp(game.settling / FALL_TIME, 0, 1);
    const selected = new Set(game.path);
    game.board.forEach((value, index) => {
      const { x, y } = this.point(index);
      const drop = fall && this.drops.get(index);
      const offset = drop ? (drop.fromRow - Math.floor(index / COLS)) * cell * fall ** 2 : 0;
      const drift = game.phase === 'ready' && !this.reduced ? Math.sin(time * 2 + index * 0.77) * 2.3 : 0;
      const pulse = drop?.merged ? Math.sin(Math.PI * fall) * 0.075 : 0;
      this.drawBubble(value, x, y + offset + drift, cell * (0.405 + pulse), selected.has(index));
    });
    if (this.cursor !== null) {
      const { x, y } = this.point(this.cursor);
      circle(ctx, x, y, cell * 0.465);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#fffbd9';
      ctx.stroke();
    }
    ctx.restore();
    if (game.phase !== 'ready') this.drawEffects();
    ctx.restore();
  }
}
