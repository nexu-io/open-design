import { FIELD as F, PALETTE } from './config.js';
import { center } from './game.js';

const TAU = Math.PI * 2;
const random = (min, max) => min + Math.random() * (max - min);

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function mark(ctx, name) {
  ctx.beginPath();
  if (name === 'heart') {
    ctx.moveTo(0, 6);
    ctx.bezierCurveTo(-17, -5, -4, -12, 0, -5);
    ctx.bezierCurveTo(4, -12, 17, -5, 0, 6);
  } else if (name === 'sun') {
    for (let i = 0; i < 16; i++) {
      const angle = i * TAU / 16;
      const length = i % 2 ? 4.8 : 8;
      ctx.lineTo(Math.cos(angle) * length, Math.sin(angle) * length);
    }
  } else if (name === 'leaf') {
    ctx.moveTo(-6, 6);
    ctx.quadraticCurveTo(-10, -5, 8, -8);
    ctx.quadraticCurveTo(8, 8, -6, 6);
  } else if (name === 'wave') {
    ctx.moveTo(-8, 1);
    ctx.quadraticCurveTo(-3, -9, 2, -3);
    ctx.quadraticCurveTo(5, 1, 9, -3);
    ctx.quadraticCurveTo(6, 8, 0, 4);
    ctx.quadraticCurveTo(-5, 0, -8, 5);
  } else if (name === 'diamond') {
    ctx.moveTo(0, -8);
    ctx.lineTo(7, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-7, 0);
  } else {
    ctx.arc(0, 0, 6.4, 0, TAU);
    ctx.moveTo(3.4, 0);
    ctx.arc(0, 0, 3.4, 0, TAU, true);
  }
  ctx.closePath();
  ctx.fill();
}

function makeBubble(palette) {
  const image = document.createElement('canvas');
  image.width = image.height = 120;
  const ctx = image.getContext('2d');
  ctx.setTransform(2.5, 0, 0, 2.5, 60, 60);
  const glow = ctx.createRadialGradient(0, 2, 12, 0, 2, 23);
  glow.addColorStop(0, '#032335a0');
  glow.addColorStop(1, '#03233500');
  circle(ctx, 0, 2, 23);
  ctx.fillStyle = glow;
  ctx.fill();

  const fill = ctx.createRadialGradient(-7, -9, 1, 0, 1, 21);
  fill.addColorStop(0, palette.light);
  fill.addColorStop(.53, palette.body);
  fill.addColorStop(1, palette.dark);
  circle(ctx, 0, 0, 19.1);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = '#f0fffccc';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 15.8, .55, 1.95);
  ctx.strokeStyle = '#ffffff6b';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-7, -10, 6.9, 3.1, -.55, 0, TAU);
  ctx.fillStyle = '#fffefaeb';
  ctx.fill();
  circle(ctx, -13, -3.5, 1.85);
  ctx.fill();
  ctx.translate(1, 2.5);
  ctx.fillStyle = '#1926458b';
  mark(ctx, palette.mark);
  ctx.translate(0, -.8);
  ctx.fillStyle = '#fffce1e8';
  mark(ctx, palette.mark);
  return image;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sprites = Object.fromEntries(Object.entries(PALETTE).map(([color, palette]) => [color, makeBubble(palette)]));
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.dust = Array.from({ length: 28 }, () => ({
      x: random(0, F.width), y: random(0, F.height), speed: random(5, 17), size: random(.8, 2.7),
    }));
    this.reset();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio, 3);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(this.canvas.width / F.width, 0, 0, this.canvas.height / F.height, 0, 0);
    const gradient = this.ctx.createLinearGradient(0, 0, 0, F.height);
    gradient.addColorStop(0, '#19556d');
    gradient.addColorStop(.7, '#62c6bc');
    gradient.addColorStop(1, '#ebb87e');
    this.fallback = gradient;
  }

  reset() {
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.shake = 0;
    this.kick = 0;
    this.shift = 0;
  }

  bubble(color, x, y, scale = 1) {
    if (!color) return;
    const size = 24 * scale;
    this.ctx.drawImage(this.sprites[color], x - size, y - size, 2 * size, 2 * size);
  }

  sparks({ x, y, color }, count, speed) {
    for (let i = 0; i < count && this.particles.length < 420; i++) {
      const angle = random(0, TAU);
      const velocity = random(speed * .35, speed);
      this.particles.push({ x, y, color, vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity, life: 0, max: random(.24, .62), size: random(1.4, 4.6) });
    }
  }

  effect(event) {
    const { type, x, y, color } = event;
    if (type === 'fire') this.kick = 1;
    if (type === 'bank' || type === 'stick') this.sparks(event, 6, type === 'bank' ? 125 : 75);
    if (type === 'lower') {
      this.shift = F.rowPitch;
      this.shake = 8;
      this.labels.push({ x: F.width / 2, y: F.floor - 23, text: 'RACK DOWN', sub: '', life: 0, color: '#ffd2a1' });
    }
    if (type === 'pop') {
      for (const bubble of event.burst) {
        this.sparks(bubble, 9, 185);
        this.rings.push({ ...bubble, life: 0 });
      }
      for (const bubble of event.falling) {
        this.particles.push({ ...bubble, vx: random(-60, 60), vy: random(-90, -35), life: 0, max: 1.25, falling: true });
      }
      this.shake = Math.min(9, 2 + event.burst.length * .38);
      this.labels.push({
        x: Math.max(63, Math.min(F.width - 63, x)), y, text: '+' + event.points,
        sub: event.combo > 1 ? '×' + event.combo + ' COMBO' : event.falling.length ? 'DROP BONUS' : '',
        life: 0, color: '#fff0b2',
      });
    }
  }

  animate(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 24);
    this.kick = Math.max(0, this.kick - dt * 5);
    this.shift = Math.max(0, this.shift - dt * 180);
    this.particles = this.particles.filter(p => (p.life += dt) < p.max && p.y < F.height + 30);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.falling ? 660 : 260) * dt;
    }
    this.rings = this.rings.filter(p => (p.life += dt) < .36);
    this.labels = this.labels.filter(p => (p.life += dt) < 1.05);
  }

  backdrop() {
    const { ctx, background } = this;
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(F.width / background.naturalWidth, F.height / background.naturalHeight);
      const width = background.naturalWidth * scale;
      const height = background.naturalHeight * scale;
      ctx.drawImage(background, (F.width - width) / 2, (F.height - height) / 2, width, height);
    } else {
      ctx.fillStyle = this.fallback;
      ctx.fillRect(0, 0, F.width, F.height);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, F.height);
    shade.addColorStop(0, '#0a263ff5');
    shade.addColorStop(.17, '#12435b90');
    shade.addColorStop(.67, '#12556b55');
    shade.addColorStop(1, '#143449df');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, F.width, F.height);

    ctx.fillStyle = '#e7ffec';
    for (const p of this.dust) {
      const time = this.reducedMotion.matches ? 0 : this.time;
      ctx.globalAlpha = .22 + Math.sin(time * 1.3 + p.y) * .13;
      circle(ctx, p.x + Math.sin(time + p.y) * 7, (p.y - time * p.speed % F.height + F.height) % F.height, p.size);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  cabinet(game) {
    const { ctx } = this;
    const slide = this.reducedMotion.matches ? 0 : this.shift;
    const y = F.firstY + game.offset - slide - 25;
    roundRect(ctx, 7, 63, F.width - 14, F.floor - 56, 17);
    ctx.fillStyle = '#0e39432d';
    ctx.fill();
    ctx.strokeStyle = '#edfff58c';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#153c52a6';
    ctx.fillRect(7, 78, 9, F.floor - 80);
    ctx.fillRect(F.width - 16, 78, 9, F.floor - 80);
    for (let row = 0; row < 15; row++) {
      ctx.fillStyle = row % 3 === 0 ? '#e1ffeba0' : '#e1ffeb49';
      const tick = 86 + row * 32;
      ctx.fillRect(9, tick, 5, 1);
      ctx.fillRect(F.width - 14, tick, 5, 1);
    }
    roundRect(ctx, 15, y, F.width - 30, 9, 4);
    const rail = ctx.createLinearGradient(0, y, 0, y + 9);
    rail.addColorStop(0, '#b4eef0');
    rail.addColorStop(.45, '#457f89');
    rail.addColorStop(1, '#12394b');
    ctx.fillStyle = rail;
    ctx.fill();

    const danger = game.offset + F.firstY + (Math.max(0, ...[...game.board.values()].map(b => b.row))) * F.rowPitch + F.radius;
    ctx.strokeStyle = danger > F.floor - F.rowPitch * 2 ? '#ffc099' : '#efffed91';
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(17, F.floor);
    ctx.lineTo(F.width - 17, F.floor);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  guide(game) {
    const { ctx } = this;
    const { points, landing } = game.trace();
    ctx.lineCap = 'round';
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1];
      const to = points[i];
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.hypot(dx, dy);
      for (let along = i === 1 ? 24 : 7; along < distance - 4; along += 13) {
        const fraction = along / distance;
        ctx.fillStyle = i === 1 ? '#effff4cb' : '#effff48c';
        circle(ctx, from.x + dx * fraction, from.y + dy * fraction, i === 1 ? 2 : 1.5);
        ctx.fill();
      }
    }
    if (landing) {
      ctx.globalAlpha = .48;
      this.bubble(game.current, landing.x, landing.y);
      ctx.globalAlpha = 1;
      circle(ctx, landing.x, landing.y, F.radius);
      ctx.strokeStyle = '#effff4f0';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  cannon(game) {
    const { ctx } = this;
    const title = game.phase === 'ready';
    const angle = title && !this.reducedMotion.matches ? Math.sin(this.time * 1.2) * .16 : game.angle;
    ctx.save();
    ctx.translate(F.cannonX, F.cannonY);
    ctx.beginPath();
    ctx.ellipse(0, 20, 53, 13, 0, 0, TAU);
    ctx.fillStyle = '#09263c85';
    ctx.fill();
    ctx.rotate(angle);
    ctx.translate(0, this.reducedMotion.matches ? 0 : this.kick * 7);
    roundRect(ctx, -23, -49, 46, 57, 13);
    const barrel = ctx.createLinearGradient(-23, 0, 23, 0);
    barrel.addColorStop(0, '#194351');
    barrel.addColorStop(.26, '#4998a4');
    barrel.addColorStop(.48, '#a5e3db');
    barrel.addColorStop(.68, '#438c98');
    barrel.addColorStop(1, '#153c50');
    ctx.fillStyle = barrel;
    ctx.fill();
    ctx.strokeStyle = '#193645';
    ctx.lineWidth = 2;
    ctx.stroke();
    roundRect(ctx, -25, -46, 50, 13, 5);
    ctx.fillStyle = '#26566b';
    ctx.fill();
    ctx.strokeStyle = '#a9e3da';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (!game.projectile) this.bubble(game.current, 0, -F.muzzle);
    ctx.restore();

    ctx.save();
    ctx.translate(F.cannonX, F.cannonY);
    const base = ctx.createLinearGradient(0, -20, 0, 24);
    base.addColorStop(0, '#b4f2dc');
    base.addColorStop(.45, '#5298a1');
    base.addColorStop(1, '#1a435e');
    roundRect(ctx, -41, 3, 82, 23, 9);
    ctx.fillStyle = base;
    ctx.fill();
    ctx.strokeStyle = '#c6fbedac';
    ctx.stroke();
    circle(ctx, 0, 0, 19);
    ctx.fillStyle = base;
    ctx.fill();
    ctx.stroke();
    circle(ctx, 0, 0, 10);
    ctx.fillStyle = '#244c62';
    ctx.fill();
    circle(ctx, 0, 0, 5);
    ctx.fillStyle = '#ffc88a';
    ctx.fill();
    ctx.restore();

    if (game.next) {
      const nextX = F.cannonX + 90;
      const nextY = F.cannonY - 20;
      roundRect(ctx, nextX - 26, nextY, 52, 57, 12);
      ctx.fillStyle = '#153b50da';
      ctx.fill();
      ctx.strokeStyle = '#cee8e458';
      ctx.stroke();
      this.bubble(game.next, nextX, nextY + 20, .72);
      ctx.fillStyle = '#d4efea';
      ctx.font = '800 9px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('NEXT', nextX, nextY + 45);
    }
  }

  effects() {
    const { ctx } = this;
    for (const ring of this.rings) {
      ctx.globalAlpha = 1 - ring.life / .36;
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE[ring.color].light;
      circle(ctx, ring.x, ring.y, 16 + ring.life * 66);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, (1 - p.life / p.max) * 2);
      if (p.falling) this.bubble(p.color, p.x, p.y, .93);
      else {
        ctx.fillStyle = PALETTE[p.color].light;
        circle(ctx, p.x, p.y, p.size * (1 - p.life / p.max));
        ctx.fill();
      }
    }
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, (1 - label.life / 1.05) * 2.8);
      ctx.fillStyle = label.color;
      ctx.strokeStyle = '#102438';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.textAlign = 'center';
      const y = label.y - label.life * 47 - 12;
      ctx.font = '950 24px system-ui';
      ctx.strokeText(label.text, label.x, y);
      ctx.fillText(label.text, label.x, y);
      if (label.sub) {
        ctx.font = '900 12px system-ui';
        ctx.strokeText(label.sub, label.x, y + 17);
        ctx.fillText(label.sub, label.x, y + 17);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game) {
    const { ctx } = this;
    this.backdrop();
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(random(-1, 1) * this.shake, random(-1, 1) * this.shake * .6);
    }
    this.cabinet(game);
    const shift = this.reducedMotion.matches ? 0 : this.shift;
    for (const bubble of game.board.values()) {
      const { x, y } = center(bubble.row, bubble.col, game.offset - shift);
      this.bubble(bubble.color, x, y);
    }
    if (game.phase === 'playing' && !game.projectile) this.guide(game);
    if (game.projectile) this.bubble(game.projectile.color, game.projectile.x, game.projectile.y);
    this.cannon(game);
    this.effects();
    ctx.restore();
  }
}
