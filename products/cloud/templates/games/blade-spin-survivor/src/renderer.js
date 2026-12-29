import { ARENA, HERO, PALETTE, WEAPONS, ENEMIES } from './config.js';
import { bladePose, TAU } from './game.js';

const { width, height } = ARENA;

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, radius, color, edge = '#0000') {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, edge);
  return paint;
}

function metal(ctx, light, mid, dark, span = 17) {
  const paint = ctx.createLinearGradient(-span, -span, span, span);
  paint.addColorStop(0, '#fff');
  paint.addColorStop(0.26, light);
  paint.addColorStop(0.48, mid);
  paint.addColorStop(0.53, dark);
  paint.addColorStop(0.78, mid);
  paint.addColorStop(1, dark);
  return paint;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.clock = 0;
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const { width: cssWidth, height: cssHeight } = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(cssWidth * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(cssHeight * pixelRatio));
  }

  clearEffects() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.rings.length = 0;
    this.shake = 0;
  }

  effects(events, dt) {
    for (const event of events) {
      const { x, y, color, label, type } = event;
      const counts = { slice: 5, kill: 12, burst: 32, hurt: 19, upgrade: 21, gem: 3 };
      let count = counts[type] || 0;
      if (this.reduced) count = Math.min(4, count);
      for (let index = 0; index < count; index++) {
        const angle = Math.random() * TAU;
        const speed = 25 + Math.random() * 170;
        const life = 0.18 + Math.random() * 0.34;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, color });
      }
      if (label) this.labels.push({ x, y, color, label, life: 0.74 });
      if (type === 'burst' || type === 'upgrade' || type === 'hurt') {
        this.rings.push({ x, y, color, life: 0.4, radius: type === 'burst' ? HERO.burstRadius : 53 });
        if (!this.reduced) this.shake = type === 'burst' ? 8 : 4;
      }
    }
    this.particles = this.particles.slice(-360).filter((p) => {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 3;
      p.vy = p.vy * (1 - dt * 3) + 64 * dt;
      p.life -= dt;
      return p.life > 0;
    });
    this.labels = this.labels.slice(-22).filter((p) => (p.life -= dt) > 0);
    this.rings = this.rings.filter((p) => (p.life -= dt) > 0);
    this.shake *= Math.exp(-14 * dt);
  }

  background(hue, title) {
    const ctx = this.ctx;
    const base = ctx.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, '#223a54');
    base.addColorStop(0.54, '#684838');
    base.addColorStop(1, PALETTE.abyss);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (this.image.complete && this.image.naturalWidth) {
      const { naturalWidth: iw, naturalHeight: ih } = this.image;
      const fit = Math.max(this.canvas.width / iw, this.canvas.height / ih);
      const w = iw * fit * width / this.canvas.width;
      const h = ih * fit * height / this.canvas.height;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    const veil = ctx.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, '#09152385');
    veil.addColorStop(0.5, title ? '#131b2b21' : '#101b2eb8');
    veil.addColorStop(1, '#070d19ef');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = gradient(ctx, width / 2, height * 0.48, 250, hue + '24');
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = hue + (title ? '17' : '25');
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (title) {
      for (let x = -600; x < 1000; x += 68) {
        ctx.moveTo(width / 2 + (x - width / 2) * 0.13, 385);
        ctx.lineTo(x, height);
      }
      for (let index = 1; index < 12; index++) {
        const y = 390 + index * index * 2.8;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
    } else {
      for (let x = 15; x < width; x += 30) {
        ctx.moveTo(x, 16);
        ctx.lineTo(x, height - 16);
      }
      for (let y = 16; y < height - 12; y += 30) {
        ctx.moveTo(15, y);
        ctx.lineTo(width - 15, y);
      }
    }
    ctx.stroke();
    ctx.fillStyle = gradient(ctx, width / 2, height * 0.49, 440, '#0000', '#080d19bb');
    ctx.fillRect(0, 0, width, height);

    for (let index = 0; index < 30; index++) {
      const x = (53 * index + Math.sin(this.clock * 0.44 + index) * 11 + width) % width;
      const y = height - (index * 79 + this.clock * (9 + index % 6)) % height;
      ctx.globalAlpha = 0.18 + 0.32 * (1 + Math.sin(index + this.clock)) / 2;
      ellipse(ctx, x, y, index % 4 === 0 ? 1.55 : 0.75, 1, index % 3 === 0 ? hue : PALETTE.gold);
    }
    ctx.globalAlpha = 1;
  }

  actor(x, y, facing, spec, time, hit = false) {
    const ctx = this.ctx;
    const hero = !spec;
    const scale = hero ? 1 : spec.radius / 16;
    const color = hero ? PALETTE.mint : spec.color;
    const heavy = spec?.kind === 'brute' || spec?.kind === 'sentinel';
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(ctx, 0, 9, 24, 13, gradient(ctx, 0, 8, 24, '#020510d8'));
    ctx.rotate(facing + Math.PI / 2);
    ctx.translate(0, Math.sin(time * 8) * 1.5);
    const shell = hit ? color : metal(ctx, color, hero ? '#44798c' : '#6f466f', '#101727');
    const trim = hero ? '#a6d7e2' : '#f6b9d366';
    if (hero) {
      polygon(ctx, [[-8, 1], [9, 0], [15, 21], [0, 16], [-14, 22]], '#112b42', '#477282');
    } else {
      polygon(ctx, [[-12, -4], [-22, -17], [-17, 5], [-10, 11]], shell, trim);
      polygon(ctx, [[12, -4], [22, -17], [17, 5], [10, 11]], shell, trim);
    }
    polygon(ctx, [[-11, -13], [0, -18], [11, -13], [17, -2], [11, 11], [0, 15], [-11, 11], [-17, -2]], shell, trim);
    polygon(ctx, [[-10, -8], [0, -12], [10, -8], [8, 3], [0, 7], [-8, 3]], '#0a1220');
    ctx.shadowBlur = 10;
    ctx.shadowColor = color;
    if (hero) polygon(ctx, [[-8, -5], [8, -5], [5, -1], [-5, -1]], color);
    else {
      polygon(ctx, [[-9, -6], [-2, -3], [-4, 0], [-9, -2]], color);
      polygon(ctx, [[9, -6], [2, -3], [4, 0], [9, -2]], color);
    }
    if (heavy || hero) ellipse(ctx, 0, 9, heavy ? 4.1 : 2.6, 2.1, color);
    ctx.restore();
  }

  weapon(type, pose, scale = 1) {
    const ctx = this.ctx;
    const color = WEAPONS[type].color;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.spin);
    ctx.scale(scale, scale);
    ctx.shadowBlur = 11;
    ctx.shadowColor = color + '9a';
    const shell = metal(ctx, color, '#6b9bae', '#223851');
    if (type === 0) {
      polygon(ctx, [[-6, 12], [-12, 3], [-6, -14], [8, -25], [4, -11], [13, -6], [6, 8]], shell, '#d9fcff');
      polygon(ctx, [[-6, -13], [8, -25], [1, -7], [-5, 1]], '#ecffff');
      polygon(ctx, [[-8, 13], [1, 6], [6, 12], [-3, 20]], '#264456', color);
    } else if (type === 1) {
      polygon(ctx, [[-3, -13], [3, -13], [3, 20], [-3, 20]], '#546476', color);
      polygon(ctx, [[-3, -13], [6, -18], [16, -15], [20, -4], [16, 5], [5, 2], [-3, -4]], shell, '#fff1ce');
      polygon(ctx, [[16, -15], [20, -4], [16, 5], [13, 1], [15, -4], [12, -14]], '#fff2c4');
    } else {
      ctx.rotate(this.clock * 12);
      const teeth = Array.from({ length: 30 }, (_, i) => {
        const angle = i * TAU / 30;
        const r = i % 3 === 1 ? 19 : 14;
        return [Math.cos(angle) * r, Math.sin(angle) * r];
      });
      polygon(ctx, teeth, shell, color);
      ellipse(ctx, 0, 0, 10, 10, '#252645');
      ellipse(ctx, 0, 0, 5, 5, color);
      ellipse(ctx, -1, -1, 2.5, 2.5, '#fff3ff');
    }
    ctx.restore();
  }

  orbit(player, angle, blades, radiusScale = 1) {
    const ctx = this.ctx;
    for (const [index, type] of blades.entries()) {
      const pose = bladePose(player, angle, index, blades.length);
      const radius = (HERO.orbit + (index % 2) * 8) * radiusScale;
      const color = WEAPONS[type].color;
      ctx.lineCap = 'round';
      for (let s = 0; s < 8; s++) {
        ctx.beginPath();
        ctx.arc(player.x, player.y, radius, pose.spin - (s + 1) * 0.16, pose.spin - s * 0.16 + 0.013);
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.85 * (1 - s / 8) ** 2;
        ctx.lineWidth = (4.5 - s * 0.49) * radiusScale;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      this.weapon(type, {
        ...pose, x: player.x + (pose.x - player.x) * radiusScale, y: player.y + (pose.y - player.y) * radiusScale,
      }, Math.sqrt(radiusScale));
    }
  }

  demo(hue) {
    const ctx = this.ctx;
    const p = { x: 195, y: 328 };
    const angle = this.clock * (this.reduced ? 0.35 : 1.5);
    const glow = gradient(ctx, p.x, p.y, 144, hue + '55');
    ellipse(ctx, p.x, p.y, 144, 144, glow);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-angle * 0.36);
    for (const radius of [104, 133]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.setLineDash(radius === 104 ? [20, 5, 2, 5] : [1, 9]);
      ctx.strokeStyle = hue + '83';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    for (let i = 0; i < 7; i++) {
      const spin = i * TAU / 7 - 0.11;
      const distance = 125 + (i % 3) * 19 + Math.sin(this.clock * 2 + i) * 7;
      this.actor(p.x + Math.cos(spin) * distance, p.y + Math.sin(spin) * distance * 0.8,
        spin + Math.PI, i % 3 === 0 ? ENEMIES.brute : ENEMIES.mite, this.clock + i);
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(2.25, 2.25);
    this.actor(0, 0, -1.05, null, this.clock);
    ctx.restore();
    this.orbit(p, angle, [0, 1, 2], 1.53);
  }

  render(game, dt, stick) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    if (game.phase !== 'paused') this.clock += dt;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.background(game.stage.hue, title);
    if (title) {
      this.demo(game.stage.hue);
      return;
    }
    ctx.save();
    ctx.translate(Math.cos(this.clock * 115) * this.shake, Math.sin(this.clock * 127) * this.shake);
    for (const drop of game.drops) {
      const blade = drop.kind === 'blade';
      const color = blade ? PALETTE.gold : PALETTE.mint;
      const y = drop.y + Math.sin(this.clock * 5 + drop.x) * 3;
      ellipse(ctx, drop.x, y, blade ? 19 : 11, blade ? 19 : 11, gradient(ctx, drop.x, y, blade ? 19 : 11, color + '68'));
      ctx.save();
      ctx.translate(drop.x, y);
      if (blade) this.weapon(0, { x: 0, y: 0, spin: 0.6 }, 0.45);
      else {
        polygon(ctx, [[0, -7], [5, -2], [0, 6], [-5, -2]], color, '#d9fff6');
        polygon(ctx, [[0, -7], [0, 6], [-5, -2]], '#32bfb7');
      }
      ctx.restore();
    }

    for (const enemy of game.enemies) {
      if (enemy.warmup > 0) {
        ctx.beginPath();
        ctx.arc(enemy.x, enemy.y, enemy.radius + enemy.warmup * 30, 0, TAU);
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = enemy.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1 - enemy.warmup * 2;
      }
      this.actor(enemy.x, enemy.y, enemy.facing, enemy, this.clock + enemy.seed, enemy.hit > 0.11);
      ctx.globalAlpha = 1;
      const maxHp = ENEMIES[enemy.kind].hp;
      if (maxHp > 1 && enemy.hp < maxHp) {
        ctx.fillStyle = '#081120';
        ctx.fillRect(enemy.x - 15, enemy.y - enemy.radius - 10, 30, 3);
        ctx.fillStyle = enemy.color;
        ctx.fillRect(enemy.x - 15, enemy.y - enemy.radius - 10, 30 * enemy.hp / maxHp, 3);
      }
    }
    const p = game.player;
    ellipse(ctx, p.x, p.y, 55, 55, gradient(ctx, p.x, p.y, 55, '#82fff42a'));
    this.actor(p.x, p.y, p.facing, null, this.clock, p.hurt > 0 && (this.reduced || Math.sin(this.clock * 39) > 0));
    this.orbit(p, game.angle, game.blades);
    this.drawEffects();
    ctx.restore();
    if (stick) {
      ellipse(ctx, stick.x, stick.y, 29, 29, '#0a142880');
      ctx.strokeStyle = '#98e9e572';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ellipse(ctx, stick.x + stick.dx, stick.y + stick.dy, 11, 11, '#89f9e6ab');
    }
  }

  drawEffects() {
    const ctx = this.ctx;
    for (const p of this.rings) {
      const r = p.radius * (1 - p.life / 0.4);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3 + p.life * 12;
      ctx.globalAlpha = p.life * 2;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = p.life / p.max;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
      ctx.stroke();
    }
    ctx.font = '800 13px system-ui';
    ctx.textAlign = 'center';
    for (const p of this.labels) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0a1222';
      ctx.fillStyle = p.color;
      const x = Math.max(47, Math.min(width - 47, p.x));
      const y = p.y - 19 - (0.74 - p.life) * 49;
      ctx.strokeText(p.label, x, y);
      ctx.fillText(p.label, x, y);
    }
    ctx.globalAlpha = 1;
  }
}
