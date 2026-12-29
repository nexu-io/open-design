import { ANIMALS, MILESTONES, WORLD, clamp } from './config.js';
import { animal } from './animals.js';
import { box, line, oval, shine, wash } from './paint.js';
import { pedestal, Scenery } from './scenery.js';

const { width: W, height: H } = WORLD;
const FLAG_COLORS = ['#efaf70', '#e995a1', '#b6a2dc', '#9ccaca'];
const fraction = value => value - Math.floor(value);

function label(ctx, text, x, y, size, color, align = 'center') {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = `750 ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function shadow(ctx, x, y, width, opacity) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, 0.21);
  ctx.globalAlpha = opacity;
  oval(ctx, 0, 0, width, width, wash(ctx, 0, 0, width, '#413247a8', '#41324700'));
  ctx.restore();
}

class Effects {
  constructor() { this.reset(); }

  reset() {
    this.particles = [];
    this.callout = null;
    this.shake = 0;
  }

  receive(event) {
    const { type } = event;
    if (type === 'miss') this.callout = { text: 'Oops, a tumble!', tone: 'rose', life: 0.95 };
    if (type === 'milestone' && this.callout?.tone !== 'gold') {
      this.callout = { text: `${event.meters} m milestone!`, tone: 'cream', life: 1.1 };
    }
    if (type === 'perfect') this.callout = { text: 'PERFECT BALANCE! +2x', tone: 'gold', life: 1.35 };
    if (type === 'land' && event.kind === 0) this.shake = event.strength * 4.3;
    const stars = type === 'perfect' || type === 'milestone';
    if (!stars && type !== 'land') return;

    const count = type === 'perfect' ? 15 : type === 'milestone' ? 8 : 10;
    for (let i = 0; i < count; i += 1) {
      const spread = fraction(i * 0.617);
      const duration = 0.38 + fraction(i * 0.397) * (stars ? 0.55 : 0.26);
      const angle = i * 2.39996;
      this.particles.push({
        x: event.x + (stars ? 0 : spread * 21 - 10), y: event.y,
        vx: Math.cos(angle) * (30 + spread * 71), vy: 21 + (stars ? Math.sin(angle) * 85 : spread * 42),
        life: duration, duration, size: 2 + fraction(i * 0.713) * 5, stars,
        color: ['#fff1b1', '#ffcf87', '#ffd7bf'][i % 3],
      });
    }
  }

  update(dt) {
    this.shake *= Math.exp(-dt * 13);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= (p.stars ? 116 : 73) * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    if (this.callout) this.callout.life -= dt;
  }

  draw(ctx, screenY) {
    for (const p of this.particles) {
      const age = 1 - p.life / p.duration;
      ctx.globalAlpha = Math.min(1, (1 - age) * 1.5);
      if (p.stars) shine(ctx, p.x, screenY(p.y), p.size * (1 - age * 0.4), p.color);
      else oval(ctx, p.x, screenY(p.y), p.size * (0.6 + age), p.size * (0.4 + age * 0.62), '#f9e7c2');
    }
    ctx.globalAlpha = 1;
  }

  drawCallout(ctx) {
    if (!this.callout || this.callout.life <= 0) return;
    const { text, tone, life } = this.callout;
    const color = { rose: '#f7d6d6', gold: '#ffe8a1', cream: '#fff0d1' }[tone];
    const y = 140;
    ctx.globalAlpha = clamp(life * 4, 0, 1);
    box(ctx, 95, y - 13, 200, 28, 14, color);
    if (tone === 'gold') {
      shine(ctx, 107, y + 1, 4, '#a66b42');
      shine(ctx, 283, y + 1, 4, '#a66b42');
    }
    label(ctx, text, W / 2, y + 1, 12, '#65434a');
    ctx.globalAlpha = 1;
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scenery = new Scenery();
    this.effects = new Effects();
    this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.camera = 0;
    this.time = 0;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
  }

  reset() {
    this.camera = 0;
    this.effects.reset();
  }

  receive(event) { this.effects.receive(event); }

  screenY(y) { return WORLD.groundY + this.camera - y; }

  draw(game, dt) {
    const ctx = this.ctx;
    if (game.state !== 'paused') {
      this.time += dt;
      const target = Math.max(0, game.towerTop - 114);
      this.camera += (target - this.camera) * (1 - Math.exp(-dt * 4.6));
      this.effects.update(dt);
    }
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    const ink = this.scenery.draw(ctx, this.camera, this.motion.matches ? 0 : this.time, game.mode);
    if (game.state === 'title') {
      this.titleStack(game);
      return;
    }
    this.ruler(game, ink);
    ctx.save();
    if (!this.motion.matches) {
      ctx.translate(Math.sin(this.time * 82) * this.effects.shake, Math.sin(this.time * 111) * this.effects.shake * 0.43);
    }
    this.playfield(game, ink);
    ctx.restore();
    this.indicators(game);
    if (game.state === 'playing') this.effects.drawCallout(ctx);
  }

  titleStack(game) {
    const { ctx, time } = this;
    const base = 612;
    pedestal(ctx, 195, base, game.platform.width);
    shadow(ctx, 194, base, 55, 0.72);
    const cast = [
      [0, 197, 579, -0.06, 1.02], [3, 260, 581, -0.11, 0.95],
      [6, 136, 575, 0.17, 0.94], [1, 157, 521, 0.12, 0.98],
      [2, 222, 510, -0.12, 1.04], [7, 268, 534, -0.29, 0.81],
      [5, 178, 472, 0.14, 0.89], [4, 118, 530, 0.25, 0.76],
    ];
    for (const [kind, x, y, angle, scale] of cast) animal(ctx, kind, x, y, angle, time, { scale });
    const bob = this.motion.matches ? 0 : Math.sin(time * 2) * 3;
    shine(ctx, 92, 479 + bob, 11, '#fff1ae');
    shine(ctx, 289, 458 - bob, 10, '#fff1ae');
    shine(ctx, 306, 496, 5, '#fff7dc');
  }

  ruler(game, ink) {
    const { ctx } = this;
    const bestY = this.screenY(game.best);
    if (game.best > 0 && bestY >= 184 && bestY < 520) {
      line(ctx, ink, 1.1, [[14, bestY + 9], [14, bestY - 8]]);
      box(ctx, 14, bestY - 8, 34, 13, [0, 4, 4, 0], '#fff0d1');
      label(ctx, 'BEST', 31, bestY - 1, 7.3, '#566257');
    }
    const start = Math.max(0, Math.floor((this.camera - 55) / 50) * 50);
    for (let height = start; height < this.camera + 450; height += 50) {
      const y = this.screenY(height);
      if (y < 132 || y > 530 || height === 0) continue;
      const meters = height / WORLD.heightUnit;
      const flag = MILESTONES.indexOf(meters);
      if (flag < 0) {
        line(ctx, ink, 1, [[365, y], [374, y]]);
        label(ctx, `${meters} m`, 359, y, 9, ink, 'right');
        continue;
      }
      const x = 351;
      const wave = this.motion.matches ? 0 : Math.sin(this.time * 4 + flag) * 1.8;
      const reached = flag < game.milestone;
      ctx.save();
      ctx.globalAlpha = reached ? 1 : 0.82;
      ctx.beginPath();
      ctx.moveTo(x, y - 15);
      ctx.quadraticCurveTo(x + 13, y - 19 + wave, x + 31, y - 15);
      ctx.lineTo(x + 26, y - 9);
      ctx.lineTo(x + 31, y - 4);
      ctx.quadraticCurveTo(x + 13, y - 7 + wave, x, y - 4);
      ctx.closePath();
      ctx.fillStyle = FLAG_COLORS[flag];
      ctx.fill();
      line(ctx, ink, 1.2, [[x, y - 17], [x, y + 4]]);
      label(ctx, `${meters} m`, x + 13.5, y - 9.7, 8, '#513b51');
      if (reached) shine(ctx, x - 6, y - 11, 3.8, '#fff3ad');
      ctx.restore();
    }
  }

  guide(game, ink) {
    const { ctx, time } = this;
    const { x, kind, angle } = game.aim;
    const y = this.screenY(game.launchY);
    const a = ANIMALS[kind];
    const radius = (Math.abs(Math.cos(angle)) * a.height + Math.abs(Math.sin(angle)) * a.width) / 2;
    const points = game.dropGuide(game.towerTop + radius + 3);
    const phase = this.motion.matches ? 0 : (time * 31) % 11;
    let dotY = game.launchY - radius - 6 - phase;
    ctx.globalAlpha = 0.61;
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const curr = points[i];
      while (dotY >= curr.y && dotY <= prev.y) {
        const dx = (prev.y - dotY) / (prev.y - curr.y);
        oval(ctx, prev.x + (curr.x - prev.x) * dx, this.screenY(dotY), 1.55, 1.55, ink);
        dotY -= 11;
      }
    }
    ctx.globalAlpha = 1;
    const land = points.at(-1);
    shadow(ctx, land.x, this.screenY(land.y - radius), a.width * 0.39, 0.74);
    const bob = this.motion.matches ? 0 : Math.sin(time * 3) * 1.6;
    animal(ctx, kind, x, y + bob, angle, time);
    label(ctx, a.name, clamp(x, 48, W - 48), y - radius - 12, 9, ink);
  }

  playfield(game, ink) {
    const { ctx, time } = this;
    pedestal(ctx, game.platform.x, this.screenY(0), game.platform.width);
    for (const body of game.bodies) {
      const y = this.screenY(body.y);
      if (y < -85 || y > H + 85) continue;
      const wobble = Math.abs(body.spin) > 0.48
        || Math.abs(body.angle - Math.round(body.angle / (Math.PI / 2)) * (Math.PI / 2)) > 0.31;
      const mood = !body.rooted ? 'falling' : wobble ? 'dizzy' : 'happy';
      if (body.rooted) shadow(ctx, body.x, this.screenY(body.bounds.bottom), body.width * 0.49, 0.68);
      animal(ctx, body.kind, body.x, y, body.angle, time, { mood, squash: body.squash });
      if (mood === 'dizzy' && !this.motion.matches) {
        const orbit = time * 6 + body.kind;
        shine(ctx, body.x + Math.cos(orbit) * 24, y - body.height * 0.53 + Math.sin(orbit) * 4, 4, '#ffeab1');
      }
    }

    if (game.state === 'playing' && !game.active && !game.clearPending) this.guide(game, ink);
    this.effects.draw(ctx, y => this.screenY(y));
  }

  indicators(game) {
    const { ctx } = this;
    if (game.rules.wind) {
      const wind = game.windAt(game.elapsed);
      box(ctx, 280, 65, 95, 27, 13, '#eef2e5');
      const direction = Math.sign(wind);
      const tip = 304 + direction * 9;
      line(ctx, '#486669', 1.4, [[300 - direction * 8, 78], [tip, 78]]);
      line(ctx, '#486669', 1.4, [[tip - direction * 4, 74], [tip, 78], [tip - direction * 4, 82]]);
      label(ctx, Math.abs(wind) > 110 ? 'GUST' : 'WIND', 345, 78, 9, '#486669');
    }
    if (Math.abs(game.tilt) > 0.57) {
      box(ctx, 132, 94, 126, 27, 13, '#f8d5b2');
      ctx.save();
      ctx.translate(153, 107.5);
      ctx.rotate(game.tilt * 0.65);
      line(ctx, '#894a45', 1.8, [[-8, 0], [8, 0]]);
      ctx.restore();
      label(ctx, 'Tower leaning!', 203, 107.5, 10, '#894a45');
    }
  }
}
