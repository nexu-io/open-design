import { COLORS, FIELD } from './config.js';
import { POLYGONS, tilePosition } from './game.js';

const TAU = Math.PI * 2;
const { width, height, left, right, top, floor, rowHeight } = FIELD;
const roundRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
};
const line = (ctx, x1, y1, x2, y2) => {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
};
const circle = (ctx, x, y, radius) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
};
const mix = (hex, alpha) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0');

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.trails = new Map();
    this.ambient = Array.from({ length: 26 }, (_, i) => ({
      x: (Math.sin(i * 129 + 7) * 5149 % 1 + 1) % 1 * width,
      y: i * height / 26,
      speed: 4 + (i % 5) * 3,
      radius: i % 5 === 0 ? 1.35 : 0.65,
    }));
    this.reset();
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  reset() {
    this.particles = [];
    this.blasts = [];
    this.popups = [];
    this.trails.clear();
    this.shake = 0;
    this.flash = 0;
  }

  event(event) {
    const { type, x, y, color = COLORS.cyan } = event;
    if (type === 'hit') {
      this.sparks(x, y, color, 3, 48);
    } else if (type === 'return' || type === 'fire' || type === 'recall') {
      this.sparks(x, y, COLORS.cyan, type === 'return' ? 3 : 14, 90);
    } else if (['break', 'blast', 'orb'].includes(type)) {
      this.sparks(x, y, color, type === 'blast' ? 34 : 16, type === 'blast' ? 215 : 125);
      const label = type === 'orb' ? (event.atCap ? 'MAX BALLS' : '+1 BALL')
        : type === 'blast' ? (event.effect === 'nova' ? 'NOVA' : event.chain > 1 ? 'CHAIN ×' + event.chain : 'LASER')
          : '+' + event.reward;
      this.popups.push({ x, y, color, label, life: 0.88, max: 0.88 });
      if (this.popups.length > 36) this.popups.shift();
      if (type === 'blast') {
        this.blasts.push({ ...event, life: 0.43, max: 0.43 });
        this.shake = Math.max(this.shake, event.effect === 'nova' ? 6 : 3.6);
        this.flash = Math.max(this.flash, 0.16);
      } else {
        this.blasts.push({ x, y, color, effect: 'ring', life: 0.33, max: 0.33 });
      }
    }
  }

  sparks(x, y, color, count, speed) {
    if (this.reducedMotion.matches) count = Math.ceil(count / 3);
    count = Math.min(count, 360 - this.particles.length);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const v = speed * (0.25 + Math.random() * 0.75);
      const life = 0.18 + Math.random() * 0.46;
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, color, life, max: life,
        size: 0.8 + Math.random() * 2.7,
      });
    }
  }

  update(dt, game) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 21);
    this.flash = Math.max(0, this.flash - dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
    }
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= 28 * dt;
    }
    for (const blast of this.blasts) blast.life -= dt;
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
    this.blasts = this.blasts.filter(p => p.life > 0);

    const live = new Set(game.balls);
    for (const ball of this.trails.keys()) if (!live.has(ball)) this.trails.delete(ball);
    if (game.state !== 'playing') return;
    for (const ball of game.balls) {
      if (!this.trails.has(ball)) this.trails.set(ball, []);
      const trail = this.trails.get(ball);
      const last = trail.at(-1);
      if (!last || Math.hypot(last.x - ball.x, last.y - ball.y) > 2) {
        trail.push({ x: ball.x, y: ball.y });
        if (trail.length > 7) trail.shift();
      }
    }
  }

  backgroundLayer(title) {
    const { ctx, background } = this;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.globalAlpha = title ? 0.85 : 0.70;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, '#070a18e8');
    shade.addColorStop(0.29, '#080b1b4a');
    shade.addColorStop(0.63, '#1009217d');
    shade.addColorStop(1, '#080b18fa');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(width / 2, 290, 12, width / 2, 290, 265);
    glow.addColorStop(0, '#5b27882c');
    glow.addColorStop(1, '#110c2b00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    for (const star of this.ambient) {
      const motion = this.reducedMotion.matches ? 0 : this.time * star.speed;
      const y = (star.y + motion) % height;
      ctx.fillStyle = mix(star.radius > 1 ? COLORS.cyan : COLORS.violet, 0.15 + 0.16 * (1 + Math.sin(y / 32)) / 2);
      circle(ctx, star.x, y, star.radius);
      ctx.fill();
    }
  }

  grid(game) {
    const { ctx } = this;
    const danger = top + FIELD.dangerRow * rowHeight;
    const shade = ctx.createLinearGradient(0, top, 0, floor);
    shade.addColorStop(0, '#10193469');
    shade.addColorStop(0.74, '#080b1b14');
    shade.addColorStop(1, '#bb366626');
    ctx.fillStyle = shade;
    roundRect(ctx, left, top, right - left, floor - top, 8);
    ctx.fill();
    ctx.strokeStyle = '#9eacff17';
    ctx.lineWidth = 0.65;
    for (let col = 1; col < FIELD.columns; col++) {
      const x = left + col * FIELD.columnWidth;
      line(ctx, x, top, x, floor);
    }
    for (let row = 1; row < FIELD.dangerRow; row++) {
      const y = top + row * rowHeight;
      line(ctx, left, y, right, y);
    }
    ctx.strokeStyle = '#8edaff64';
    ctx.lineWidth = 1;
    line(ctx, left, top + 8, left, floor);
    line(ctx, right, top + 8, right, floor);
    ctx.strokeStyle = '#c5c4ff85';
    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 1, top - 1, right - left + 2, 10);
    ctx.clip();
    roundRect(ctx, left, top, right - left, 16, [8, 8, 0, 0]);
    ctx.stroke();
    ctx.restore();
    const threatened = game.tiles.some(tile => tile.hp > 0 && tile.row >= FIELD.dangerRow - 1 && tile.effect !== 'orb');
    ctx.strokeStyle = threatened ? COLORS.danger : '#ff608e78';
    ctx.lineWidth = threatened ? 1.55 : 0.85;
    ctx.setLineDash([3, 5]);
    line(ctx, left, danger, right, danger);
    ctx.setLineDash([]);
    ctx.fillStyle = threatened ? COLORS.danger : '#f5a3bc99';
    ctx.font = '650 7.5px system-ui';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('DANGER LINE', left + 6, danger + 9);
    ctx.strokeStyle = '#83dcff82';
    ctx.lineWidth = 1;
    line(ctx, left, floor, right, floor);
    for (let x = left; x <= right; x += FIELD.columnWidth / 2) {
      line(ctx, x, floor + 1, x, floor + (x % FIELD.columnWidth === left ? 5 : 3));
    }
  }

  tile(tile, offset) {
    if (tile.hp <= 0) return;
    const { ctx } = this;
    const { x, y } = tilePosition(tile);
    const color = tile.color;
    ctx.save();
    ctx.translate(x, y + offset);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tile.effect === 'orb') {
      this.drawOrb(color);
      ctx.restore();
      return;
    }
    const points = POLYGONS[tile.shape || 'node'];
    const centerY = tile.shape === 'triangle' ? 4 : tile.shape === 'inverted' ? -4 : 0;
    const outline = (scale = 1) => {
      ctx.beginPath();
      points.forEach(([px, py], i) => {
        const sx = px * scale;
        const sy = centerY + (py - centerY) * scale;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
    };
    const glass = ctx.createLinearGradient(0, -19, 0, 19);
    glass.addColorStop(0, mix(color, tile.effect ? 0.72 : 0.48));
    glass.addColorStop(0.53, mix(color, 0.18));
    glass.addColorStop(1, mix(color, 0.29));
    outline();
    ctx.fillStyle = '#111629';
    ctx.fill();
    ctx.fillStyle = glass;
    ctx.fill();
    if (tile.flash > 0) {
      ctx.fillStyle = mix(COLORS.white, tile.flash * 3.1);
      ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = tile.effect ? 1.55 : 1.25;
    ctx.shadowColor = color;
    ctx.shadowBlur = tile.effect ? 12 : 6;
    ctx.stroke();
    ctx.shadowBlur = 0;
    outline(0.77);
    ctx.strokeStyle = mix(color, 0.38);
    ctx.lineWidth = 0.65;
    ctx.stroke();

    if (tile.effect) this.nodeSymbol(tile);
    else {
      ctx.fillStyle = COLORS.white;
      ctx.font = '800 13px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tile.hp, 0, centerY);
    }
    ctx.restore();
  }

  drawOrb(color) {
    const { ctx } = this;
    const pulse = this.reducedMotion.matches ? 0 : Math.sin(this.time * 4);
    ctx.strokeStyle = mix(color, 0.35);
    ctx.lineWidth = 0.75;
    circle(ctx, 0, 0, 13 + pulse * 1.5);
    ctx.stroke();
    const glow = ctx.createRadialGradient(-3, -4, 0, 0, 0, 11);
    glow.addColorStop(0, '#ddffe8');
    glow.addColorStop(0.45, color);
    glow.addColorStop(1, '#28b590');
    ctx.fillStyle = glow;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    circle(ctx, 0, 0, 9);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#103f39';
    ctx.lineWidth = 1.6;
    line(ctx, -3, 0, 3, 0);
    line(ctx, 0, -3, 0, 3);
  }

  nodeSymbol(tile) {
    const { ctx } = this;
    ctx.strokeStyle = COLORS.white;
    ctx.fillStyle = COLORS.white;
    ctx.lineWidth = 1.45;
    if (tile.effect === 'row' || tile.effect === 'cross') line(ctx, -6, -2.5, 6, -2.5);
    if (tile.effect === 'column' || tile.effect === 'cross') line(ctx, 0, -8, 0, 2.5);
    if (tile.effect === 'nova') {
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        line(ctx, Math.cos(a) * 2, -3 + Math.sin(a) * 2, Math.cos(a) * 5, -3 + Math.sin(a) * 5);
      }
    }
    ctx.font = '750 7px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tile.hp, 0, 7);
  }

  aim(points) {
    const { ctx } = this;
    let d = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      for (let t = 8 - d % 8; t < length; t += 8) {
        const position = d + t;
        const alpha = Math.max(0.23, 0.92 - position / 1400);
        ctx.fillStyle = mix(b.rebound ? COLORS.mint : i === 1 ? COLORS.cyan : COLORS.violet,
          b.rebound ? alpha * 0.48 : alpha);
        const pulse = this.reducedMotion.matches ? 0 : Math.cos(this.time * 6 - position / 23);
        circle(ctx, a.x + (b.x - a.x) * t / length, a.y + (b.y - a.y) * t / length, 1.55 + pulse * 0.38);
        ctx.fill();
      }
      d += length;
      if (b.impact === 'wall' || b.impact === 'tile') {
        ctx.strokeStyle = b.color || COLORS.cyan;
        ctx.lineWidth = 1;
        circle(ctx, b.x, b.y, b.impact === 'tile' ? 6 : 4);
        ctx.stroke();
      }
    }
  }

  plasma(x, y, radius) {
    const { ctx } = this;
    ctx.shadowColor = COLORS.cyan;
    ctx.shadowBlur = 12;
    circle(ctx, x, y, radius);
    ctx.fillStyle = COLORS.cyan;
    ctx.fill();
    ctx.shadowBlur = 0;
    circle(ctx, x - radius * 0.19, y - radius * 0.23, radius * 0.63);
    ctx.fillStyle = COLORS.white;
    ctx.fill();
  }

  launcher(game, title) {
    const { ctx } = this;
    const x = game.returnX ?? game.launchX;
    ctx.strokeStyle = '#78f6ff88';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, floor, 12, Math.PI, TAU);
    ctx.stroke();
    ctx.fillStyle = '#67f7ff2e';
    circle(ctx, x, floor, 10);
    ctx.fill();
    if (title || game.phase === 'aim' || game.returnX !== null) this.plasma(x, floor, 5.2);
    if (!title) {
      ctx.fillStyle = COLORS.cyan;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '750 9px system-ui';
      ctx.fillText('×' + game.ballCount, x, floor + 14);
    }
  }

  drawEffects() {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, floor - top + 3);
    ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    for (const blast of this.blasts) {
      const alpha = blast.life / blast.max;
      const beam = (x1, y1, x2, y2) => {
        ctx.strokeStyle = mix(blast.color, alpha * 0.32);
        ctx.lineWidth = 9 * alpha + 2;
        ctx.shadowColor = blast.color;
        ctx.shadowBlur = 14;
        line(ctx, x1, y1, x2, y2);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = mix(COLORS.white, alpha);
        ctx.lineWidth = 2.5 * alpha + 0.55;
        line(ctx, x1, y1, x2, y2);
      };
      if (blast.effect === 'row' || blast.effect === 'cross') beam(left, blast.y, right, blast.y);
      if (blast.effect === 'column' || blast.effect === 'cross') beam(blast.x, top, blast.x, floor);
      if (blast.effect === 'nova' || blast.effect === 'ring') {
        const radius = 8 + (1 - alpha) * (blast.effect === 'nova' ? 111 : 27);
        ctx.fillStyle = mix(blast.color, alpha * 0.15);
        ctx.strokeStyle = mix(blast.color, alpha * 0.92);
        ctx.lineWidth = 1 + alpha * 4;
        circle(ctx, blast.x, blast.y, radius);
        ctx.fill();
        ctx.stroke();
      }
    }
    for (const p of this.particles) {
      ctx.fillStyle = mix(p.color, Math.min(1, p.life / p.max));
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.atan2(p.vy, p.vx));
      ctx.fillRect(-p.size * 1.6, -p.size / 2, p.size * 2.4, p.size);
      ctx.restore();
    }
    ctx.restore();
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.textAlign = p.x < left + 34 ? 'left' : p.x > right - 34 ? 'right' : 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '850 10px system-ui';
      ctx.strokeStyle = COLORS.background;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(p.label, p.x, p.y - 10);
      ctx.fillStyle = p.color;
      ctx.fillText(p.label, p.x, p.y - 10);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, aiming) {
    const { ctx, canvas } = this;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    const title = game.state === 'title';
    this.backgroundLayer(title);
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.time * 94) * this.shake, Math.cos(this.time * 79) * this.shake * 0.42);
    }
    this.grid(game);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 2, top - 1, right - left + 4, floor - top);
    ctx.clip();
    const offset = game.phase === 'shift' ? -rowHeight * (game.shift / 0.24) ** 2 : 0;
    for (const tile of game.tiles) this.tile(tile, offset);
    if (title) {
      const movement = this.reducedMotion.matches ? 0 : Math.sin(this.time * 0.8) * 0.28;
      this.aim(game.preview(-2.56 + movement, 700));
    }
    if (game.state === 'playing' && game.phase === 'aim' && aiming) this.aim(game.preview());
    ctx.restore();

    for (const ball of game.balls) {
      const trail = this.trails.get(ball) || [];
      for (let i = 1; i < trail.length; i++) {
        const alpha = i / trail.length;
        ctx.lineWidth = 1 + alpha * 2;
        ctx.lineCap = 'round';
        ctx.strokeStyle = mix(COLORS.cyan, alpha * 0.42);
        line(ctx, trail[i - 1].x, trail[i - 1].y, trail[i].x, trail[i].y);
      }
      this.plasma(ball.x, ball.y, FIELD.radius);
    }
    this.launcher(game, title);
    this.drawEffects();
    ctx.restore();
    if (this.flash && !this.reducedMotion.matches) {
      ctx.fillStyle = mix(COLORS.violet, this.flash * 0.48);
      ctx.fillRect(0, top, width, floor - top);
    }
  }
}
