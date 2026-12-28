import { PALETTES, PHYSICS, clamp } from './config.js';

const TAU = Math.PI * 2;
const color = (hue, light, alpha = 1) => `hsla(${hue}, 93%, ${light}%, ${alpha})`;

function oval(ctx, x, y, rx, ry = rx) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function orbTexture(hue) {
  const image = document.createElement('canvas');
  image.width = image.height = 192;
  const ctx = image.getContext('2d');
  const aura = ctx.createRadialGradient(96, 96, 32, 96, 96, 96);
  aura.addColorStop(0, color(hue, 57, 0.57));
  aura.addColorStop(0.4, color(hue, 53, 0.22));
  aura.addColorStop(0.72, color(hue, 52, 0.065));
  aura.addColorStop(1, color(hue, 53, 0));
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, 192, 192);

  const surface = ctx.createRadialGradient(78, 72, 3, 101, 99, 47);
  surface.addColorStop(0, color(hue + 20, 96));
  surface.addColorStop(0.22, color(hue + 8, 80));
  surface.addColorStop(0.53, color(hue, 48));
  surface.addColorStop(0.77, color(hue + 26, 20));
  surface.addColorStop(0.94, color(hue - 19, 47));
  surface.addColorStop(1, color(hue - 11, 87));
  oval(ctx, 96, 96, 43);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = color(hue - 16, 93, 0.56);
  ctx.stroke();

  ctx.save();
  ctx.translate(82, 76);
  ctx.rotate(-0.61);
  const shine = ctx.createRadialGradient(0, 0, 0, 0, 0, 21);
  shine.addColorStop(0, '#ffffffde');
  shine.addColorStop(0.38, '#ffffffe0');
  shine.addColorStop(1, '#ffffff00');
  ctx.scale(1, 0.36);
  oval(ctx, 0, 0, 21);
  ctx.fillStyle = shine;
  ctx.fill();
  ctx.restore();
  return image;
}

export class FusionRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.sprites = new Map();
    this.stars = Array.from({ length: 150 }, (_, i) => ({
      x: (i * 0.6180339) % 1, y: (i * 0.4142135) % 1, a: 0.11 + (i % 8) * 0.05,
    }));
    this.clear();
    this.image = new Image();
    this.image.onload = () => { if (this.width) this.paintBackdrop(); };
    this.image.src = new URL('../assets/bg.jpg', import.meta.url).href;
  }

  clear() {
    this.effects = [];
    this.shake = 0;
  }

  layout(width, height, title) {
    this.width = width;
    this.height = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * this.dpr);
    const pixelHeight = Math.round(height * this.dpr);
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight || !this.backdrop.width) {
      this.canvas.width = this.backdrop.width = pixelWidth;
      this.canvas.height = this.backdrop.height = pixelHeight;
    }
    const wide = width > 760;
    const left = title && wide ? width * 0.46 : width * (wide ? 0.13 : 0.055);
    const right = width * (wide ? (title ? 0.065 : 0.13) : 0.055);
    const top = title ? (wide ? height * 0.13 : 65) : 140;
    const bottom = title
      ? (wide ? height * 0.12 : height * (height > 720 ? 0.56 : 0.54))
      : 62;
    const fieldWidth = Math.max(1, width - left - right);
    const fieldHeight = Math.max(1, height - top - bottom);
    this.scale = clamp(Math.min(fieldWidth / 310, fieldHeight / (title ? 245 : 370)), 0.04, 1.5);
    this.area = { x: left, y: top, w: fieldWidth, h: fieldHeight };
    this.paintBackdrop();
    return [fieldWidth / this.scale, fieldHeight / this.scale];
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const { width: w, height: h, dpr, image } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const base = ctx.createLinearGradient(0, 0, w * 0.9, h);
    base.addColorStop(0, '#060b19');
    base.addColorStop(0.5, '#101b32');
    base.addColorStop(1, '#080b19');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const fit = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * fit;
      const ih = image.naturalHeight * fit;
      ctx.globalAlpha = 0.7;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }

    const { x, y, w: fw, h: fh } = this.area;
    const cx = x + fw / 2;
    const cy = y + fh / 2;
    const radius = Math.max(22, Math.min(fw, fh) * 0.49);
    const nebula = ctx.createRadialGradient(cx, cy, radius * 0.04, cx, cy, radius * 1.7);
    nebula.addColorStop(0, '#32537473');
    nebula.addColorStop(0.48, '#182b4c53');
    nebula.addColorStop(1, '#1a284100');
    ctx.fillStyle = nebula;
    ctx.fillRect(0, 0, w, h);

    for (const star of this.stars) {
      ctx.fillStyle = `rgba(181,219,252,${star.a})`;
      ctx.fillRect(star.x * w, star.y * h, star.a > 0.4 ? 1.35 : 0.7, star.a > 0.4 ? 1.35 : 0.7);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineWidth = 1;
    for (const ring of [0.42, 0.73, 1]) {
      ctx.setLineDash(ring === 1 ? [2, 5] : []);
      ctx.strokeStyle = ring === 0.73 ? '#8cd9ef31' : '#8cd9ef22';
      oval(ctx, 0, 0, radius * ring);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let i = 0; i < 48; i++) {
      const angle = TAU * i / 48;
      const x = Math.cos(angle);
      const y = Math.sin(angle);
      const tick = i % 12 ? 3 : 8;
      ctx.strokeStyle = i % 12 ? '#7cafd04b' : '#a5eee5a3';
      ctx.beginPath();
      ctx.moveTo(x * (radius - tick), y * (radius - tick));
      ctx.lineTo(x * (radius + 1), y * (radius + 1));
      ctx.stroke();
    }
    ctx.restore();
  }

  point(x, y) {
    return [(x - this.area.x) / this.scale, (y - this.area.y) / this.scale];
  }

  hue(tone, game) {
    return PALETTES[game.stage.palette][tone] + Math.sin(game.elapsed * 0.76 + tone) * 19;
  }

  sphere(ball, game, hero) {
    const hue = ((Math.round(this.hue(ball.tone, game) / 6) * 6) + 360) % 360;
    if (!this.sprites.has(hue)) this.sprites.set(hue, orbTexture(hue));
    const size = ball.radius * (hero ? 4.35 : 2.23);
    this.ctx.drawImage(this.sprites.get(hue), ball.x - size, ball.y - size, size * 2, size * 2);
  }

  bridge(a, b, game) {
    const ctx = this.ctx;
    const gap = Math.hypot(b.x - a.x, b.y - a.y);
    const reach = (a.radius + b.radius) * 1.53;
    if (gap >= reach || gap < 1) return;
    const tension = 1 - gap / reach;
    const nx = -(b.y - a.y) / gap;
    const ny = (b.x - a.x) / gap;
    const first = a.radius * 0.68;
    const last = b.radius * 0.68;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const neck = Math.min(first, last) * (0.07 + tension * 1.35);
    const hueA = this.hue(a.tone, game);
    const hueB = this.hue(b.tone, game);
    const fill = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    fill.addColorStop(0, color(hueA, 52, tension * 0.65));
    fill.addColorStop(0.5, color((hueA + hueB) / 2, 82, tension * 0.95));
    fill.addColorStop(1, color(hueB, 55, tension * 0.65));
    ctx.fillStyle = fill;
    ctx.strokeStyle = color((hueA + hueB) / 2, 85, tension * 0.86);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x + nx * first, a.y + ny * first);
    ctx.bezierCurveTo(mx + nx * neck, my + ny * neck, mx + nx * neck, my + ny * neck, b.x + nx * last, b.y + ny * last);
    ctx.lineTo(b.x - nx * last, b.y - ny * last);
    ctx.bezierCurveTo(mx - nx * neck, my - ny * neck, mx - nx * neck, my - ny * neck, a.x - nx * first, a.y - ny * first);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  emit(event, game) {
    if (event.type !== 'fusion') return;
    const { x, y, tone, points, combo } = event;
    const hue = this.hue(tone, game);
    const sparks = Array.from({ length: 12 }, (_, i) => {
      const angle = i * TAU / 12 + Math.random() * 0.3;
      const speed = 30 + Math.random() * 94;
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, size: 1 + Math.random() * 2.7 };
    });
    this.effects.push({ x, y, hue, points, combo, age: 0, sparks });
    if (this.effects.length > 24) this.effects.shift();
    this.shake = Math.min(7, 2 + 0.8 * combo);
  }

  draw(game, dt, reducedMotion) {
    const ctx = this.ctx;
    const { area, dpr, scale } = this;
    this.shake = Math.max(0, this.shake - dt * 25);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    const shake = reducedMotion ? 0 : this.shake;
    ctx.translate(area.x + shake * Math.sin(game.elapsed * 185), area.y + shake * Math.cos(game.elapsed * 131));
    ctx.scale(scale, scale);
    if (game.grip) {
      const { ball } = game.grip;
      const hue = this.hue(ball.tone, game);
      const radius = PHYSICS.pullRange * (0.91 + 0.05 * Math.sin(game.elapsed * 4));
      ctx.lineWidth = 0.85;
      ctx.strokeStyle = color(hue, 83, 0.34);
      ctx.setLineDash([2, 6]);
      oval(ctx, ball.x, ball.y, radius);
      ctx.stroke();
      ctx.setLineDash([]);
      oval(ctx, ball.x, ball.y, ball.radius + 6);
      ctx.stroke();
    }
    const title = game.phase === 'title';
    const hero = title ? {
      ...game.balls[0], x: game.width / 2, y: game.height / 2 + 5 * Math.sin(game.elapsed * 1.2),
      radius: Math.min(32, game.height * 0.13),
    } : null;
    const balls = hero ? [hero, ...game.balls.slice(1)] : game.balls;
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) this.bridge(balls[i], balls[j], game);
    }
    for (const ball of balls) this.sphere(ball, game, ball === hero);
    this.drawEffects(dt, reducedMotion, game.level < 0);
  }

  drawEffects(dt, reducedMotion, ambient) {
    const ctx = this.ctx;
    for (const effect of this.effects) {
      effect.age += dt;
      const { x, y, age, hue, sparks, combo, points } = effect;
      const fade = Math.max(0, 1 - age / 0.88);
      ctx.strokeStyle = color(hue, 88, fade * 0.85);
      ctx.lineWidth = 1.4;
      oval(ctx, x, y, 10 + (reducedMotion ? 18 : age * 86));
      ctx.stroke();
      for (const spark of sparks) {
        const travel = reducedMotion ? 0 : age * (1 - age * 0.33);
        ctx.fillStyle = color(hue, 85, fade);
        oval(ctx, x + spark.vx * travel, y + spark.vy * travel, spark.size * fade);
        ctx.fill();
      }
      if (!ambient) {
        ctx.textAlign = 'center';
        ctx.font = '750 13px system-ui, sans-serif';
        ctx.fillStyle = color(hue, 93, fade);
        const text = combo > 1 ? `+${points} · ${combo}× LINK` : `+${points}`;
        ctx.fillText(text, clamp(x, 54, Math.max(54, this.area.w / this.scale - 54)), y - 19 - (reducedMotion ? 0 : age * 35));
      }
    }
    this.effects = this.effects.filter(effect => effect.age < 0.88);
  }
}
