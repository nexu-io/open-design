import { clamp, PALETTES, TAU } from './config.js';

const rings = [.64, .79, .96, 1.12];
const motes = Array.from({ length: 75 }, (_, i) => ({
  x: (i * .61803399 + .1) % 1,
  y: (i * .75487767 + .32) % 1,
  size: .4 + i % 5 * .22,
  phase: i * 2.39996
}));

function lineArc(ctx, r, start, end, color, weight, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.beginPath();
  ctx.arc(0, 0, r, start, end);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function halo(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.back = document.createElement('canvas');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.wide = matchMedia('(min-width: 760px) and (min-aspect-ratio: 6/5)');
    this.sparks = [];
    this.popups = [];
    this.shake = 0;
    this.photo = new Image();
    this.photo.onload = () => this.paintBackdrop();
    this.photo.src = './assets/bg.jpg';
    this.resize();
  }

  resize() {
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.ratio);
    this.canvas.height = Math.round(this.h * this.ratio);
    this.back.width = this.canvas.width;
    this.back.height = this.canvas.height;
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.w || !this.h) return;
    const { w, h, ratio } = this;
    const ctx = this.back.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#050916';
    ctx.fillRect(0, 0, w, h);
    if (this.photo.naturalWidth) {
      const scale = Math.max(w / this.photo.naturalWidth, h / this.photo.naturalHeight);
      const width = this.photo.naturalWidth * scale;
      const height = this.photo.naturalHeight * scale;
      ctx.globalAlpha = .73;
      ctx.drawImage(this.photo, (w - width) / 2, (h - height) / 2, width, height);
      ctx.globalAlpha = 1;
    }
    halo(ctx, w * .48, h * .49, Math.max(w * .42, h * .51), '#142e50aa');
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, '#040710aa');
    shade.addColorStop(.32, '#060a1406');
    shade.addColorStop(.67, '#060a1420');
    shade.addColorStop(1, '#040710e8');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    if (this.wide.matches) {
      ctx.strokeStyle = '#79caf319';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = (w % 40) / 2; x < w; x += 40) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = (h % 40) / 2; y < h; y += 40) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }
  }

  clearEffects() {
    this.shake = 0;
    this.sparks.length = 0;
    this.popups.length = 0;
  }

  effect(event, game) {
    const { type } = event;
    if (!['pulse', 'particle', 'overheat', 'style'].includes(type)) return;
    const hot = type === 'overheat';
    const pulse = type === 'pulse';
    const colors = PALETTES[game.palette];
    const count = this.reduced.matches ? 5 : pulse ? 36 : hot ? 23 : 12;
    for (let i = 0; i < count; i++) {
      const angle = (i + Math.random() * .8) / count * TAU;
      const speed = .25 + Math.random() * 1.1;
      this.sparks.push({
        x: Math.cos(angle) * .86, y: Math.sin(angle) * .86,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .42 + Math.random() * .5, size: .7 + Math.random() * 2.2,
        color: hot || i % 5 === 0 ? colors.accent : colors.light
      });
    }
    if (pulse) this.popups.push({ ...event, age: 0 });
    if (!this.reduced.matches) this.shake = pulse ? 6 : hot ? 9 : 2;
  }

  draw(game, dt) {
    const { ctx, w, h, ratio } = this;
    if (!w || !h) return;
    const title = game.phase === 'title';
    const active = game.phase === 'playing';
    const wide = this.wide.matches;
    const reduced = this.reduced.matches;
    const split = wide && title;
    const compact = h < 650;
    const heightRatio = split ? .32 : compact ? .155 : .18;
    const radius = Math.min(w * (split ? .195 : .31), h * heightRatio, split ? 245 : 163);
    const x = w * (split ? .315 : .5);
    const y = h * (title ? (compact && !split ? .535 : .51) : .47);
    const colors = PALETTES[game.palette];
    const spin = reduced ? game.angle * .4 : game.angle;
    const time = game.age;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(this.back, 0, 0, w, h);
    for (const dot of motes) {
      ctx.globalAlpha = .17 + .23 * (.5 + .5 * Math.cos(dot.phase + time * .85));
      ctx.fillStyle = dot.size > 1 ? colors.light : colors.glow;
      ctx.fillRect(dot.x * w, dot.y * h, dot.size, dot.size);
    }
    ctx.globalAlpha = 1;
    this.shake = Math.max(0, this.shake - dt * 24);
    ctx.save();
    ctx.translate(x + Math.sin(time * 104) * this.shake, y + Math.cos(time * 113) * this.shake * .55);
    const lit = active && game.holding && game.inBand && !game.tripped;
    halo(ctx, 0, 0, radius * 1.55, colors.deep + '59');
    halo(ctx, 0, 0, radius * 1.12, colors.glow + (lit ? '48' : '21'));
    this.dial(radius, game, colors);
    this.orbits(radius, spin, game, colors);
    this.glass(radius, time, colors, lit);
    this.effects(radius, dt, colors);
    ctx.restore();
  }

  dial(r, game, colors) {
    const ctx = this.ctx;
    ctx.lineCap = 'butt';
    lineArc(ctx, r * 1.15, 0, TAU, colors.glow, .8, .33);
    lineArc(ctx, r * 1.29, 0, TAU, colors.light, .7, .17);
    for (let i = 0; i < 80; i++) {
      const a = i / 80 * TAU;
      const major = i % 10 === 0;
      const inner = r * (major ? 1.177 : 1.211);
      ctx.strokeStyle = major ? colors.glow : colors.light;
      ctx.globalAlpha = major ? .62 : .26;
      ctx.lineWidth = major ? 1.45 : .8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * r * 1.255, Math.sin(a) * r * 1.255);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const title = game.phase === 'title';
    const [low, high] = title ? [.19, .72] : game.band;
    const start = Math.PI * .13;
    const span = Math.PI * .74;
    ctx.lineCap = 'round';
    lineArc(ctx, r * 1.29, start, start + span, '#223750', 3);
    ctx.shadowColor = colors.glow;
    ctx.shadowBlur = 12;
    lineArc(ctx, r * 1.29, start + span * low, start + span * high, colors.glow, 3.5, .86);
    ctx.shadowBlur = 0;
    const pos = start + span * (title ? .47 + Math.sin(game.age * 1.6) * .20 : game.energy);
    const mx = Math.cos(pos) * r * 1.29;
    const my = Math.sin(pos) * r * 1.29;
    halo(ctx, mx, my, 12, colors.light + 'a8');
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(mx, my, 2.9, 0, TAU);
    ctx.fill();
  }

  orbits(r, spin, game, colors) {
    const ctx = this.ctx;
    ctx.save();
    ctx.rotate(game.turn * .29);
    for (let i = 0; i < rings.length; i++) {
      const band = r * rings[i];
      const direction = i % 2 ? -1 : 1;
      const start = spin * (1 + i * .26) * direction + i * 1.9;
      lineArc(ctx, band, 0, TAU, i % 2 ? colors.deep : colors.glow, 1, .28);
      lineArc(ctx, band, start - 1.42, start, i % 2 ? colors.deep : colors.glow, 7, .2);
      lineArc(ctx, band, start - 1.30, start, colors.glow, 2, .72);
      lineArc(ctx, band, start - .37, start + .05, colors.light, 2.5, .95);
      lineArc(ctx, band, start + 2.3, start + 3.05, i === 2 ? colors.accent : colors.glow, 1.4, .66);
    }

    for (let i = 0; i < game.particles; i++) {
      const rOrbit = r * rings[i % rings.length];
      const a = spin * (1 + (i % 4) * .26) * (i % 2 ? -1 : 1) + i * 2.4 + .6;
      const color = i % 3 === 1 ? colors.accent : colors.glow;
      const x = Math.cos(a) * rOrbit;
      const y = Math.sin(a) * rOrbit;
      const size = i % 3 === 0 ? 5.7 : 4.1;
      lineArc(ctx, rOrbit, a - .28, a, color, 2.2, .7);
      halo(ctx, x, y, size * 4, color + '82');
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a + Math.PI / 4);
      ctx.fillStyle = color;
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.fillStyle = '#fff';
      ctx.fillRect(-size / 2, -size / 2, size * .57, size * .57);
      ctx.restore();
    }
    ctx.restore();
  }

  glass(r, time, colors, lit) {
    const ctx = this.ctx;
    const size = r * (.46 + (lit ? .025 : 0));
    const shell = ctx.createRadialGradient(-size * .33, -size * .54, 0, 0, 0, size);
    shell.addColorStop(0, colors.light);
    shell.addColorStop(.24, colors.glow);
    shell.addColorStop(.56, colors.deep);
    shell.addColorStop(.81, '#081329');
    shell.addColorStop(.91, '#040a17');
    shell.addColorStop(1, colors.glow);
    halo(ctx, 0, 0, size * 1.65, colors.glow + (lit ? '9e' : '42'));
    ctx.save();
    ctx.shadowColor = '#02040c';
    ctx.shadowBlur = size * .36;
    ctx.shadowOffsetY = size * .19;
    ctx.fillStyle = shell;
    ctx.beginPath();
    ctx.arc(0, 0, size, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.clip();
    ctx.translate(0, size * .01);
    ctx.rotate(-.36);
    for (let i = -3; i <= 4; i++) {
      const y = i * size * .22 + Math.sin(time * 2 + i) * size * .045;
      ctx.globalAlpha = i % 2 ? .39 : .62;
      ctx.strokeStyle = i === 2 ? colors.accent : colors.light;
      ctx.lineWidth = i % 2 ? .6 : 1.25;
      ctx.beginPath();
      ctx.moveTo(-size, y);
      ctx.bezierCurveTo(-size * .32, y + size * .37, size * .46, y - size * .28, size, y + size * .02);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const specular = ctx.createRadialGradient(-size * .29, -size * .46, 1, -size * .29, -size * .46, size * .54);
    specular.addColorStop(0, '#ffffffb0');
    specular.addColorStop(1, '#ffffff00');
    ctx.fillStyle = specular;
    ctx.fillRect(-size, -size, size * 2, size * 2);
    ctx.restore();
    lineArc(ctx, size, 3.63, 5.27, colors.light, 1.6, .95);
    lineArc(ctx, size, .48, 1.86, colors.glow, 2, .6);
  }

  effects(r, dt, colors) {
    const ctx = this.ctx;
    this.sparks = this.sparks.filter(spark => {
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.life -= dt;
      if (spark.life <= 0) return false;
      ctx.globalAlpha = Math.min(1, spark.life * 2.5);
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x * r, spark.y * r, spark.size, spark.size);
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      if (popup.age > 1.1) return false;
      ctx.globalAlpha = Math.min(1, (1.1 - popup.age) * 3);
      ctx.textAlign = 'center';
      ctx.fillStyle = popup.perfect ? colors.light : colors.glow;
      ctx.font = '800 24px system-ui';
      ctx.shadowBlur = 13;
      ctx.shadowColor = '#01050d';
      const y = -r * 1.04 - (this.reduced.matches ? 0 : popup.age * 43);
      ctx.fillText('+' + popup.points, 0, y);
      if (popup.combo > 1) {
        ctx.font = '700 11px monospace';
        ctx.fillText('×' + popup.combo + ' COMBO', 0, y + 15);
      }
      return true;
    });
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}
