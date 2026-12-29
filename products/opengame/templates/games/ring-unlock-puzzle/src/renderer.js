import { angleDelta } from './game.js';
import { metals, TAU } from './config.js';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const point = (radius, angle) => [Math.cos(angle) * radius, Math.sin(angle) * radius];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => this.paintBackdrop();
    this.background.src = './assets/bg.jpg';
    this.effects = [];
    this.shake = 0;
    this.flash = null;
    this.width = 0;
    this.height = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.width === width && this.height === height && this.dpr === dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    for (const canvas of [this.canvas, this.backdrop]) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    this.x = width / 2;
    this.y = height * (height < 630 ? 0.55 : 0.535);
    this.outer = Math.min(width * 0.369, height * 0.185);
    this.paintBackdrop();
  }

  paintBackdrop() {
    const { width, height, dpr, x, y, outer, background } = this;
    if (!width || !height) return;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const fallback = ctx.createLinearGradient(0, 0, width * 0.7, height);
    fallback.addColorStop(0, '#f2ede5');
    fallback.addColorStop(0.56, '#e5edf5');
    fallback.addColorStop(1, '#c0cadf');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    const light = ctx.createRadialGradient(x, y - outer * 0.35, outer * 0.1, x, y, height * 0.67);
    light.addColorStop(0, '#fffffff0');
    light.addColorStop(0.55, '#f6f8ff22');
    light.addColorStop(1, '#536ea944');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);

    const radius = outer * 1.167;
    ctx.save();
    ctx.translate(x, y);
    const pad = ctx.createLinearGradient(-radius, -radius, radius, radius);
    pad.addColorStop(0, '#ffffff');
    pad.addColorStop(0.54, '#e6ebf2');
    pad.addColorStop(1, '#a5b3cb');
    ctx.shadowColor = '#3a4e8452';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 16;
    this.disc(ctx, radius, pad);
    ctx.shadowColor = 'transparent';
    this.disc(ctx, radius * 0.973, '#d0d9e8');
    const inset = ctx.createLinearGradient(radius, radius, -radius, -radius);
    inset.addColorStop(0, '#f4f6f9');
    inset.addColorStop(1, '#c4cede');
    this.disc(ctx, radius * 0.955, inset);
    for (let i = 0; i < 96; i++) {
      const angle = i / 96 * TAU;
      const major = i % 8 === 0;
      const a = point(radius * (major ? 0.906 : 0.927), angle);
      const b = point(radius * 0.947, angle);
      ctx.strokeStyle = major ? '#526785b8' : '#788eae79';
      ctx.lineWidth = major ? 1.35 : 0.7;
      ctx.beginPath();
      ctx.moveTo(...a);
      ctx.lineTo(...b);
      ctx.stroke();
    }
    ctx.restore();
  }

  disc(ctx, radius, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.fill();
  }

  track(count, id) {
    const outer = this.outer;
    const step = (outer - outer * 0.29) / Math.max(3, count);
    return { radius: outer - step * (id + 0.4), width: step * 0.65 };
  }

  hit(game, x, y) {
    const radius = Math.hypot(x, y);
    let hit = null;
    let nearest = Infinity;
    for (const ring of game.rings) {
      if (ring.status !== 'held') continue;
      const track = this.track(game.rings.length, ring.id);
      const distance = Math.abs(radius - track.radius);
      if (distance < Math.max(14, track.width * 0.8) && distance < nearest) {
        hit = ring;
        nearest = distance;
      }
    }
    return hit;
  }

  reset() {
    this.effects = [];
    this.flash = null;
    this.shake = 0;
  }

  react(event, game) {
    if (event.type === 'blocked') {
      this.flash = { id: event.id, direction: event.direction, time: 0.58 };
    }
    if (event.type !== 'release') return;
    const reduced = this.motion.matches;
    if (!reduced) this.shake = 0.19;
    const ring = game.rings[event.id];
    const metal = metals[ring.color];
    const { radius } = this.track(game.rings.length, ring.id);
    const [x, y] = point(radius, event.direction);
    if (!reduced) {
      for (let i = 0; i < 22; i++) {
        const angle = event.direction + (Math.random() - 0.5) * 3.6;
        const [vx, vy] = point(40 + Math.random() * 160, angle);
        const life = 0.32 + Math.random() * 0.36;
        this.effects.push({ x, y, vx, vy, life, max: life, tint: i % 3 ? metal.mid : '#fff5c6', size: 1.5 + Math.random() * 3 });
      }
    }
    const popupY = clamp(y - 16, -this.outer + 16, this.outer * 0.84);
    this.effects.push({ x: clamp(x, -this.outer * 0.56, this.outer * 0.56), y: popupY,
      vx: 0, vy: reduced ? 0 : -29, life: 0.9, max: 0.9, label: '+' + event.points,
      combo: event.combo > 1 ? '×' + event.combo + ' COMBO' : '' });
  }

  ring(ctx, ring, track, angle, slide, active, aligned, seated) {
    const { radius, width } = track;
    const pale = metals[ring.color];
    const gap = ring.gap / 2;
    const start = angle + gap;
    const end = angle + TAU - gap;
    const [dx, dy] = point(this.outer * (slide * 1.75), angle + Math.PI);
    ctx.save();
    ctx.globalAlpha = 1 - clamp((slide - 0.2) / 0.8, 0, 1);
    ctx.translate(dx, dy + slide * slide * 18);
    ctx.rotate(slide * 0.32);
    ctx.lineCap = 'butt';

    const edge = ctx.createLinearGradient(-radius, -radius, radius, radius);
    edge.addColorStop(0, pale.mid);
    edge.addColorStop(0.38, pale.edge);
    edge.addColorStop(0.67, pale.low);
    edge.addColorStop(1, pale.edge);

    const face = ctx.createLinearGradient(-radius * 0.62, -radius, radius * 0.57, radius);
    for (const [at, color] of [[0, pale.high], [0.15, pale.mid], [0.35, pale.low],
      [0.51, pale.mid], [0.6, pale.high], [0.7, pale.mid], [0.88, pale.low], [1, pale.mid]]) {
      face.addColorStop(at, color);
    }
    const arc = (r, w, style, a = start, b = end, y = 0) => {
      ctx.beginPath();
      ctx.arc(0, y, r, a, b);
      ctx.lineWidth = w;
      ctx.strokeStyle = style;
      ctx.stroke();
    };

    if (seated) arc(radius, width + 7, '#5c72952b', 0, TAU, 2);
    if (active) arc(radius, width + 5, aligned ? '#ffffff' : pale.high, start, end);
    ctx.shadowBlur = width * 0.55;
    ctx.shadowColor = '#26365969';
    ctx.shadowOffsetY = width * 0.37;
    arc(radius, width + 1, edge, start, end, width * 0.23);
    ctx.shadowColor = 'transparent';
    arc(radius, width, face);
    arc(radius + width * 0.39, Math.max(0.9, width * 0.09), pale.high);
    arc(radius - width * 0.41, Math.max(0.8, width * 0.07), pale.edge);
    arc(radius + width * 0.16, Math.max(1, width * 0.12), '#ffffff62');
    arc(radius - width * 0.21, 0.75, '#ffffff36');

    for (const side of [start, end]) {
      ctx.save();
      ctx.rotate(side);
      ctx.fillStyle = pale.glint;
      ctx.fillRect(radius - width / 2, -0.75, width, 1.5);
      ctx.fillStyle = pale.edge;
      ctx.fillRect(radius - width * 0.34, 0.8, width * 0.68, 0.8);
      ctx.restore();
    }
    ctx.restore();
  }

  pin(ctx, radius, width, direction, open, hot, blocked) {
    const scale = clamp(width / 14, 0.62, 1.08);
    ctx.save();
    ctx.rotate(direction);
    ctx.translate(radius, 0);
    ctx.scale(scale, scale);
    ctx.fillStyle = blocked ? '#8a2c47' : open ? '#263968' : '#4a596e';
    ctx.shadowColor = hot ? '#e5f9ff' : '#22375868';
    ctx.shadowBlur = hot ? 12 : 3;
    ctx.beginPath();
    ctx.roundRect(-8, -5.5, 16, 11, 3.5);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = hot ? '#ffffff' : open ? '#a9f7ff' : '#c3cada';
    ctx.lineWidth = hot ? 2 : 1.5;
    ctx.beginPath();
    if (open) {
      ctx.moveTo(-3, -2.5);
      ctx.lineTo(0, 0);
      ctx.lineTo(-3, 2.5);
      ctx.moveTo(1, -2.5);
      ctx.lineTo(4, 0);
      ctx.lineTo(1, 2.5);
    } else {
      ctx.moveTo(-3, 0);
      ctx.lineTo(3, 0);
    }
    ctx.stroke();
    ctx.restore();
  }

  render(game, time, dt) {
    const { ctx, backdrop, dpr, x, y } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(backdrop, 0, 0, this.width, this.height);
    const reduced = this.motion.matches;
    const shake = reduced ? 0 : this.shake * 23;
    ctx.save();
    ctx.translate(x + Math.sin(time * 87) * shake, y + Math.cos(time * 109) * shake * 0.65);
    if (game.phase !== 'paused') {
      this.shake = Math.max(0, this.shake - dt);
      if (this.flash) this.flash.time -= dt;
    }

    const core = this.outer * 0.265;
    const cap = ctx.createLinearGradient(-core, -core, core, core);
    cap.addColorStop(0, '#b7c4d8');
    cap.addColorStop(0.48, '#f6faff');
    cap.addColorStop(1, '#adbad1');
    this.disc(ctx, core, '#8d9eb9');
    this.disc(ctx, core * 0.94, cap);
    this.disc(ctx, core * 0.77, '#eef2f8');
    if (this.canvas.matches(':focus-visible')) {
      ctx.strokeStyle = '#2445db';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, core * 0.84, 0, TAU);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#40567c';
    ctx.font = '750 ' + Math.max(13, core * 0.58) + 'px system-ui';
    ctx.fillText(String(game.level + 1).padStart(2, '0'), 0, 1);

    const ready = game.phase === 'ready';
    for (const ring of game.rings) {
      const track = this.track(game.rings.length, ring.id);
      if (ring.status !== 'held') {
        ctx.strokeStyle = '#778eac3c';
        ctx.lineWidth = track.width * 0.35;
        ctx.beginPath();
        ctx.arc(0, 0, track.radius, 0, TAU);
        ctx.stroke();
        continue;
      }
      const active = !ready && (game.selected === ring.id || game.hint?.id === ring.id);
      const angle = ready && !reduced ? ring.angle + Math.sin(time * 0.7 + ring.id * 0.9) * 0.13 : ring.angle;
      const aligned = ring.exits.some(exit => game.isOpen(exit) &&
        Math.abs(angleDelta(angle, exit.direction)) <= game.stage.tolerance * Math.PI / 180);
      this.ring(ctx, ring, track, angle, 0, active, aligned, true);
      for (const exit of ring.exits) {
        const open = game.isOpen(exit);
        const blocked = this.flash?.time > 0 && this.flash.id === ring.id && this.flash.direction === exit.direction;
        const hinted = game.hint?.id === ring.id && game.hint.direction === exit.direction;
        const hot = open && (hinted || (active && aligned &&
          Math.abs(angleDelta(angle, exit.direction)) <= game.stage.tolerance * Math.PI / 180));
        this.pin(ctx, track.radius, track.width, exit.direction, open, hot, blocked);
      }
    }
    for (const ring of game.rings) {
      if (ring.status !== 'sliding') continue;
      const slide = 1 - (1 - ring.slide) ** 2;
      this.ring(ctx, ring, this.track(game.rings.length, ring.id), ring.angle, slide, false, false, false);
    }
    this.drawEffects(ctx, game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  drawEffects(ctx, dt) {
    for (const effect of this.effects) {
      effect.life -= dt;
      if (effect.life <= 0) continue;
      effect.x += effect.vx * dt;
      effect.y += effect.vy * dt;
      ctx.globalAlpha = Math.min(1, effect.life / (effect.max * 0.62));
      if (effect.label) {
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#f8faff';
        ctx.fillStyle = '#213dad';
        ctx.font = '850 23px system-ui';
        ctx.strokeText(effect.label, effect.x, effect.y);
        ctx.fillText(effect.label, effect.x, effect.y);
        if (effect.combo) {
          ctx.font = '850 11px system-ui';
          ctx.strokeText(effect.combo, effect.x, effect.y + 20);
          ctx.fillText(effect.combo, effect.x, effect.y + 20);
        }
      } else {
        effect.vy += 165 * dt;
        ctx.fillStyle = effect.tint;
        ctx.save();
        ctx.translate(effect.x, effect.y);
        ctx.rotate(effect.life * 12);
        ctx.fillRect(0, 0, effect.size * 1.9, effect.size);
        ctx.restore();
      }
    }
    this.effects = this.effects.filter(effect => effect.life > 0);
    ctx.globalAlpha = 1;
  }
}
