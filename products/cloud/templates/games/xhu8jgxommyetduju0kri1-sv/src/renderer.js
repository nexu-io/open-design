import { COLORS, PALETTES, RULES } from './config.js';

const TAU = Math.PI * 2;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rgba = (hex, alpha) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0');

function disk(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function sprite(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size / 2);
  return canvas;
}

function makeBead(palette) {
  return sprite(64, (ctx, center) => {
    const fill = ctx.createRadialGradient(24, 21, 0, 32, 34, 24);
    fill.addColorStop(0, palette.light);
    fill.addColorStop(.42, palette.base);
    fill.addColorStop(.79, palette.ink);
    fill.addColorStop(1, '#180f27');
    const aura = ctx.createRadialGradient(center, center, 13, center, center, 31);
    aura.addColorStop(0, rgba(palette.glow, .40));
    aura.addColorStop(1, rgba(palette.glow, 0));
    disk(ctx, center, center, 31, aura);
    disk(ctx, center, center, 22, fill);
    ctx.strokeStyle = rgba(palette.light, .64);
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(center, center, 20.3, 3.6, 5.44);
    ctx.stroke();
    ctx.fillStyle = rgba(palette.light, .54);
    ctx.beginPath();
    ctx.ellipse(26, 21, 7, 2.6, -.42, 0, TAU);
    ctx.fill();
  });
}

function makeOrb(palette) {
  return sprite(48, (ctx, center) => {
    const halo = ctx.createRadialGradient(center, center, 2, center, center, 23);
    halo.addColorStop(0, rgba(palette.glow, .85));
    halo.addColorStop(.37, rgba(palette.glow, .26));
    halo.addColorStop(1, rgba(palette.glow, 0));
    disk(ctx, center, center, 23, halo);
    disk(ctx, center, center, 7.5, palette.base);
    disk(ctx, center, center - 1, 5, palette.glow);
    disk(ctx, center - 1.6, center - 3, 2.5, '#fff7ff');
  });
}

function arcRibbon(path, steps, wave, width, height, spacing) {
  const points = [];
  for (const [x0, y0, x1, y1, x2, y2, x3, y3] of path) {
    for (let i = points.length ? 1 : 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = (u ** 3 * x0 + 3 * u ** 2 * t * x1 + 3 * u * t ** 2 * x2 + t ** 3 * x3) * width;
      const y = (u ** 3 * y0 + 3 * u ** 2 * t * y1 + 3 * u * t ** 2 * y2 + t ** 3 * y3) * height;
      const point = { x: x + Math.sin(y * .023 + wave) * 4, y: y + Math.cos(x * .015 + wave) * 4 };
      const last = points.at(-1);
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= spacing) points.push(point);
    }
  }
  return points;
}

const HERO = [
  [.74, .22, .60, .08, .39, .08, .37, .32],
  [.37, .32, .34, .58, .62, .57, .55, .79],
  [.55, .79, .47, 1.04, .22, .98, .14, .71],
];
const RIVAL = [
  [.83, .59, .71, .51, .65, .68, .75, .84],
  [.75, .84, .83, .97, 1.05, .93, 1.02, 1.04],
];
const SECOND_RIVAL = [
  [.19, .33, .27, .26, .19, .12, .05, .19],
  [.05, .19, -.02, .25, -.02, .34, -.06, .38],
];

export class Renderer {
  constructor(canvas, map) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.beads = Object.fromEntries(COLORS.map(name => [name, makeBead(PALETTES[name])]));
    this.orbs = Object.fromEntries(COLORS.map(name => [name, makeOrb(PALETTES[name])]));
    this.sparkles = Array.from({ length: 75 }, (_, i) => ({
      x: (i * .61803399 + .21) % 1, y: (i * .359327 + .17) % 1,
      radius: i % 8 ? 1.7 + (i % 3) * .55 : 4.1, color: COLORS[i % COLORS.length],
    }));
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.camera = { x: 0, y: 0 };
    this.scale = 1;
    this.clock = 0;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(this.height * this.dpr));
    this.scale = Math.max(.86, Math.min(1.16, this.width / 470));
  }

  reset(player) {
    this.camera.x = player.x;
    this.camera.y = player.y;
    this.particles.length = this.labels.length = 0;
    this.shake = 0;
  }

  target(x, y) {
    return {
      x: this.camera.x + (x - this.width / 2) / this.scale,
      y: this.camera.y + (y - this.height / 2) / this.scale,
    };
  }

  consume(event) {
    const color = PALETTES[event.color].glow;
    const count = event.type === 'eat' ? 9 : 34;
    if (!reducedMotion) {
      for (let i = 0; i < count; i++) {
        const angle = i / count * TAU + Math.random() * .36;
        const force = 30 + Math.random() * (event.type === 'eat' ? 54 : 150);
        const life = .26 + Math.random() * .46;
        this.particles.push({ x: event.x, y: event.y, dx: Math.cos(angle) * force, dy: Math.sin(angle) * force, life, maxLife: life, color });
      }
      if (event.type === 'crash' && event.player) this.shake = .4;
    }
    if (event.type === 'eat') {
      const latest = this.labels.at(-1);
      const label = latest && latest.life > .44 && Math.hypot(event.x - latest.x, event.y - latest.y) < 64
        ? latest : { x: event.x, y: event.y - 19, points: 0 };
      label.points += event.points;
      label.life = .72;
      label.color = color;
      label.text = event.combo > 2 ? `+${label.points}  ·  ${event.combo}×` : `+${label.points}`;
      if (label !== latest) this.labels.push(label);
    }
  }

  backdrop(title, accent) {
    const { ctx, width: w, height: h } = this;
    ctx.fillStyle = '#1a1028';
    ctx.fillRect(0, 0, w, h);
    if (this.image.complete && this.image.naturalWidth) {
      const zoom = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * zoom;
      const ih = this.image.naturalHeight * zoom;
      ctx.globalAlpha = title ? .16 : .11;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const bloom = ctx.createRadialGradient(w * .53, h * .27, 0, w * .53, h * .27, Math.max(w, h) * .62);
    bloom.addColorStop(0, rgba(accent, title ? .23 : .10));
    bloom.addColorStop(.6, '#311b4452');
    bloom.addColorStop(1, '#10091de6');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, w, h);
  }

  grid(spacing, ox, oy) {
    const { ctx, width: w, height: h } = this;
    ctx.strokeStyle = '#d7a0f024';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = ox % spacing; x < w; x += spacing) {
      ctx.moveTo(Math.floor(x) + .5, 0);
      ctx.lineTo(Math.floor(x) + .5, h);
    }
    for (let y = oy % spacing; y < h; y += spacing) {
      ctx.moveTo(0, Math.floor(y) + .5);
      ctx.lineTo(w, Math.floor(y) + .5);
    }
    ctx.stroke();
  }

  orb(x, y, radius, color) {
    const size = radius * 5.5;
    this.ctx.drawImage(this.orbs[color], x - size / 2, y - size / 2, size, size);
  }

  drawSnake(points, angle, radius, color, boosting = false) {
    const { ctx } = this;
    const palette = PALETTES[color];
    const head = points[0];
    if (!head) return;
    ctx.beginPath();
    ctx.moveTo(head.x, head.y);
    for (const point of points) ctx.lineTo(point.x, point.y);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(palette.glow, boosting ? .35 : .12);
    ctx.lineWidth = radius * (boosting ? 3.2 : 2.7);
    ctx.stroke();
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = radius * 1.24;
    ctx.stroke();

    for (let i = points.length - 1; i > 0; i--) {
      const point = points[i];
      const size = radius * (2.07 + .68 * Math.min(1, (points.length - i) / 10));
      ctx.drawImage(this.beads[color], point.x - size / 2, point.y - size / 2, size, size);
    }
    ctx.save();
    ctx.translate(head.x, head.y);
    ctx.rotate(angle);
    ctx.scale(radius, radius);
    const shine = ctx.createLinearGradient(-.5, -1, .5, .92);
    shine.addColorStop(0, palette.light);
    shine.addColorStop(.43, palette.base);
    shine.addColorStop(1, palette.ink);
    ctx.fillStyle = shine;
    ctx.strokeStyle = palette.light;
    ctx.lineWidth = .085;
    ctx.beginPath();
    ctx.ellipse(.08, 0, 1.12, .83, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    for (const y of [-.40, .40]) {
      disk(ctx, .58, y, .23, '#1a152b');
      disk(ctx, .64, y - .065, .069, '#ffffff');
    }
    ctx.strokeStyle = rgba(palette.light, .76);
    ctx.lineWidth = .073;
    ctx.beginPath();
    ctx.moveTo(-.63, -.32);
    ctx.quadraticCurveTo(-.62, -.54, -.35, -.63);
    ctx.stroke();
    ctx.restore();
  }

  title() {
    const { width: w, height: h, ctx } = this;
    const time = reducedMotion ? 0 : this.clock;
    this.grid(33, 14, 11);
    const artHeight = Math.min(h * .57, h - 100);
    for (const [index, sparkle] of this.sparkles.entries()) {
      const pulse = .73 + Math.sin(time * 2 + index) * .25;
      const y = 13 + sparkle.y * Math.max(1, artHeight * 1.23);
      this.orb(sparkle.x * w, y, sparkle.radius * pulse, sparkle.color);
      if (index % 13 !== 0) continue;
      const x = sparkle.x * w;
      ctx.strokeStyle = rgba(PALETTES[sparkle.color].light, .72);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 7, y);
      ctx.lineTo(x + 7, y);
      ctx.moveTo(x, y - 7);
      ctx.lineTo(x, y + 7);
      ctx.stroke();
    }
    const radius = Math.min(25, Math.max(14, w * .049), h * .048);
    for (const [path, color, multiplier, wave] of [[SECOND_RIVAL, 'violet', .64, 2], [RIVAL, 'orchid', .77, 4], [HERO, 'mint', 1, 0]]) {
      const points = arcRibbon(path, 80, time * 1.15 + wave, w, artHeight, radius * multiplier * .64);
      const [head, neck] = points;
      if (neck) this.drawSnake(points, Math.atan2(head.y - neck.y, head.x - neck.x), radius * multiplier, color);
    }
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(particle => particle.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      disk(ctx, p.x, p.y, 1.7 + p.life * 2, p.color);
    }
    this.labels = this.labels.filter(label => label.life > 0);
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1a1029';
    for (const label of this.labels) {
      label.life -= dt;
      label.y -= dt * 26;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3));
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
    }
    ctx.globalAlpha = 1;
  }

  radar(state) {
    const ctx = this.map;
    const w = ctx.canvas.width;
    const s = (w - 8) / state.size;
    ctx.fillStyle = '#281b36';
    ctx.fillRect(0, 0, w, w);
    ctx.strokeStyle = '#604668';
    ctx.strokeRect(4.5, 4.5, w - 9, w - 9);
    ctx.strokeStyle = '#60466883';
    ctx.beginPath();
    ctx.moveTo(w / 2, 5);
    ctx.lineTo(w / 2, w - 5);
    ctx.moveTo(5, w / 2);
    ctx.lineTo(w - 5, w / 2);
    ctx.stroke();
    const viewW = this.width / this.scale * s;
    const viewH = this.height / this.scale * s;
    ctx.save();
    ctx.beginPath();
    ctx.rect(4, 4, w - 8, w - 8);
    ctx.clip();
    ctx.strokeStyle = '#a1ffdb78';
    ctx.strokeRect(4 + this.camera.x * s - viewW / 2, 4 + this.camera.y * s - viewH / 2, viewW, viewH);
    for (const bot of state.bots) {
      if (bot.alive) disk(ctx, 4 + bot.x * s, 4 + bot.y * s, 2, PALETTES[bot.color].glow);
    }
    disk(ctx, 4 + state.player.x * s, 4 + state.player.y * s, 3.1, '#c0ffe7');
    ctx.restore();
  }

  draw(state, dt) {
    const { ctx, width: w, height: h, scale } = this;
    if (!w || !h) return;
    this.clock += dt;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.backdrop(!state.player, PALETTES[state.level.colors[1]].base);
    if (!state.player) {
      this.title();
      return;
    }
    const { player } = state;
    const follow = 1 - Math.exp(-dt * 8);
    this.camera.x += (player.x - this.camera.x) * follow;
    this.camera.y += (player.y - this.camera.y) * follow;
    this.shake = Math.max(0, this.shake - dt);
    const offsetX = (w / 2) - this.camera.x * scale + Math.sin(this.clock * 125) * this.shake * 21;
    const offsetY = (h / 2) - this.camera.y * scale + Math.cos(this.clock * 111) * this.shake * 16;
    this.grid(RULES.grid * scale, offsetX, offsetY);
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    const visible = point => Math.abs(point.x - this.camera.x) < w / (2 * scale) + 36 &&
      Math.abs(point.y - this.camera.y) < h / (2 * scale) + 36;
    ctx.strokeStyle = '#d976ecdb';
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#d976ec';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, state.size, state.size);
    ctx.shadowBlur = 0;
    for (const food of state.food) {
      if (visible(food)) this.orb(food.x, food.y, food.value === 3 ? 4.1 : 3.18, food.color);
    }
    for (const snake of [...state.bots, player]) {
      if (snake.alive && snake.body.some(visible)) this.drawSnake(snake.body, snake.angle, RULES.headRadius, snake.color, snake.boosting);
    }
    this.effects(dt);
    ctx.restore();
    if (state.phase === 'playing') this.radar(state);
  }
}
