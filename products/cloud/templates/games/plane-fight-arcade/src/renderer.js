import { FIELD, PALETTE } from './config.js';

const { width, height } = FIELD;
const TAU = Math.PI * 2;
const paint = (ctx, top, bottom, stops) => {
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
};

const shapes = {
  wing: new Path2D('M 5 -17 L 27 9 L 32 26 L 18 23 L 7 16 Z'),
  wingInset: new Path2D('M 11 -4 L 26 12 L 28 20 L 17 16 Z'),
  tail: new Path2D('M 8 12 L 17 27 L 12 25 L 6 21 Z'),
  fuselage: new Path2D('M 0 -36 Q 8 -28 10 -6 L 10 16 L 5 25 H -5 L -10 16 V -6 Q -8 -28 0 -36 Z'),
  cockpit: new Path2D('M 0 -24 Q 5 -20 5 -9 Q 0 -4 -5 -9 Q -5 -19 0 -24 Z'),
  enemyWing: new Path2D('M 0 -9 L 15 -15 L 23 -10 L 20 4 L 8 16 L 0 20 Z'),
  enemyHull: new Path2D('M 0 22 L -8 9 L -9 -9 L -4 -17 H 4 L 9 -9 L 8 9 Z'),
  carrierWing: new Path2D('M 12 -30 L 55 -22 L 79 -2 L 80 13 L 67 26 L 34 30 L 18 39 Z'),
  carrierInset: new Path2D('M 26 -22 L 51 -16 L 70 1 L 71 10 L 61 19 L 37 23 Z'),
  carrierHull: new Path2D('M 0 -53 L 21 -41 L 28 -15 L 26 22 L 12 45 L 0 52 L -12 45 L -26 22 L -28 -15 L -21 -41 Z'),
  carrierCore: new Path2D('M 0 -33 L 13 -23 L 16 9 L 8 28 L 0 34 L -8 28 L -16 9 L -13 -23 Z'),
};

const drift = Array.from({ length: 44 }, (_, i) => ({
  x: (i * 113.73) % width,
  y: (i * 71.92) % height,
  speed: 18 + (i * 13) % 79,
  size: 0.45 + (i % 5) * 0.27,
}));

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
    this.reset();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    this.canvas.height = Math.max(1, Math.round(bounds.height * dpr));
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.banner = null;
    this.shake = 0;
    this.flash = 0;
  }

  consume(event) {
    const { type, x, y, color = PALETTE.pilot, text, boss } = event;
    switch (type) {
      case 'spark':
        this.spray(x, y, color, 3, 58);
        break;
      case 'burst':
        this.spray(x, y, color, boss ? 64 : 19, boss ? 220 : 126);
        this.spray(x, y, '#fff1bf', boss ? 27 : 6, 155);
        this.rings.push({ x, y, color, life: 0.53, duration: 0.53, radius: boss ? 130 : 39 });
        this.shake = Math.max(this.shake, boss ? 12 : 3);
        break;
      case 'hit':
        this.spray(x, y, PALETTE.enemy, 27, 145);
        this.shake = 9;
        this.flash = 0.22;
        break;
      case 'bomb':
        this.spray(x, y, PALETTE.bomb, 43, 260);
        this.rings.push({ x, y, color: PALETTE.bomb, life: 0.71, duration: 0.71, radius: 730 });
        this.shake = 13;
        this.flash = 0.36;
        break;
      case 'pickup':
        this.spray(x, y, color, 17, 100);
        this.rings.push({ x, y, color, life: 0.45, duration: 0.45, radius: 45 });
        break;
      case 'popup':
        this.popups.push({ x: Math.max(57, Math.min(width - 57, x)),
          y: Math.max(105, y), color, text, life: 0.85 });
        break;
      case 'stage':
      case 'warning':
        this.banner = { text, warning: type === 'warning', life: 2.2 };
        break;
    }
  }

  spray(x, y, color, count, speed) {
    for (let i = 0; i < count && this.particles.length < 380; i++) {
      const angle = Math.random() * TAU;
      const velocity = speed * (0.25 + Math.random() * 0.75);
      const life = 0.19 + Math.random() * 0.48;
      this.particles.push({ x, y, color, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        life, duration: life, size: 1 + Math.random() * 2.9 });
    }
  }

  update(dt) {
    this.shake = Math.max(0, this.shake - dt * 34);
    this.flash = Math.max(0, this.flash - dt);
    if (this.banner) this.banner.life -= dt;
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 32 * dt;
      particle.life -= dt;
    }
    for (const popup of this.popups) {
      popup.y -= 34 * dt;
      popup.life -= dt;
    }
    for (const ring of this.rings) ring.life -= dt;
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
    this.rings = this.rings.filter(ring => ring.life > 0);
  }

  sky(time, tint) {
    const ctx = this.ctx;
    const bg = this.background;
    if (bg.naturalWidth) {
      const scale = Math.max(width / bg.naturalWidth, height / bg.naturalHeight) * 1.045;
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (width - w) / 2 + Math.sin(time * 0.24) * 10, (height - h) / 2, w, h);
    } else {
      ctx.fillStyle = paint(ctx, 0, height, [[0, '#131d47'], [0.49, '#955381'], [0.7, '#e5a171'], [1, '#151d41']]);
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = paint(ctx, 0, height, [[0, '#08112d80'], [0.51, '#121b3822'], [1, '#080f22d9']]);
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 0.27;
    for (const star of drift) {
      const y = (star.y + time * star.speed) % height;
      ctx.fillStyle = star.size > 1.3 ? tint : '#cefaff';
      ctx.fillRect(star.x, y, star.size, star.size * 1.8);
    }
    ctx.globalAlpha = 1;
  }

  radar(time, tint) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(width / 2, 326);
    ctx.strokeStyle = tint;
    ctx.globalAlpha = 0.27;
    for (const radius of [69, 101]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < 48; i++) {
      const angle = i * TAU / 48;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * 104, Math.sin(angle) * 104);
      ctx.lineTo(Math.cos(angle) * (i % 4 ? 107 : 112), Math.sin(angle) * (i % 4 ? 107 : 112));
      ctx.stroke();
    }
    ctx.rotate(time * 0.38);
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, 101, 0, 0.68);
    ctx.arc(0, 0, 101, Math.PI, Math.PI + 0.68);
    ctx.stroke();
    ctx.restore();
  }

  jet(x, y, scale, time, bank = 0, shield = 0) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(bank * 0.19);
    ctx.scale(scale * (1 - Math.abs(bank) * 0.13), scale);
    ctx.fillStyle = '#14243d65';
    ctx.beginPath();
    ctx.ellipse(2, 24, 31, 11, 0, 0, TAU);
    ctx.fill();

    const flicker = 4 * Math.sin(time * 39) + 2 * Math.cos(time * 61);
    const exhaust = paint(ctx, 16, 57 + flicker, [[0, '#f9ffff'], [0.24, '#8ffcff'], [0.61, '#2bc0ffbf'], [1, '#4387ff00']]);
    ctx.fillStyle = exhaust;
    ctx.beginPath();
    ctx.moveTo(-7, 19);
    ctx.quadraticCurveTo(-7, 40, 0, 59 + flicker);
    ctx.quadraticCurveTo(7, 40, 7, 19);
    ctx.fill();

    const wingMetal = paint(ctx, -20, 27, [[0, '#f1fcff'], [0.47, '#a6d1e7'], [0.74, '#4a769c'], [1, '#172e52']]);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.fillStyle = wingMetal;
      ctx.fill(shapes.wing);
      ctx.strokeStyle = '#cbeafe';
      ctx.lineWidth = 0.62;
      ctx.stroke(shapes.wing);
      ctx.fillStyle = '#1a5278';
      ctx.fill(shapes.wingInset);
      ctx.fillStyle = '#69f0fc';
      ctx.fillRect(22, 13, 4, 1.8);
      ctx.fillStyle = '#7faecb';
      ctx.fill(shapes.tail);
      ctx.restore();
    }

    ctx.fillStyle = paint(ctx, -36, 25, [[0, '#fff'], [0.32, '#ddefff'], [0.67, '#6a97b7'], [1, '#294061']]);
    ctx.fill(shapes.fuselage);
    ctx.strokeStyle = '#dff8ff';
    ctx.lineWidth = 0.68;
    ctx.stroke(shapes.fuselage);
    ctx.fillStyle = paint(ctx, -24, -6, [[0, '#a5faff'], [0.35, '#55bedb'], [0.39, '#2580a8'], [1, '#101c38']]);
    ctx.fill(shapes.cockpit);
    ctx.fillStyle = '#c9ffff';
    ctx.fillRect(-0.6, -1, 1.2, 17);
    if (shield > 0) {
      ctx.globalAlpha = 0.45 + Math.sin(time * 22) * 0.2;
      ctx.strokeStyle = PALETTE.pilot;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(0, -2, 35, 38, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  enemy(enemy) {
    const ctx = this.ctx;
    const boss = enemy.type === 'boss';
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    if (!boss) {
      const scale = enemy.type === 'gunship' ? 1.02 : enemy.type === 'sweep' ? 0.81 : 0.61;
      ctx.scale(scale, scale);
      ctx.rotate(Math.sin(enemy.age * 2 + enemy.home) * 0.14);
    }
    const color = enemy.flash > 0 ? '#fff1e4' : enemy.color;
    const metal = paint(ctx, -44, 43, [[0, '#d6d3eb'], [0.32, color], [0.57, '#553c64'], [1, '#202139']]);
    ctx.shadowColor = '#0b112b95';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 6;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.fillStyle = metal;
      ctx.fill(boss ? shapes.carrierWing : shapes.enemyWing);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      if (boss) {
        ctx.fillStyle = '#261e40';
        ctx.fill(shapes.carrierInset);
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.7;
        ctx.stroke(shapes.carrierInset);
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i === enemy.volley % 4 ? '#fff0c9' : color;
          ctx.fillRect(41 + i * 6, -6 + i * 3, 3, 8);
        }
        ctx.fillStyle = '#f8dce6';
        ctx.fillRect(49, 22, 13, 3);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(13, -4, 6, 3);
      }
      ctx.restore();
    }
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = metal;
    ctx.fill(boss ? shapes.carrierHull : shapes.enemyHull);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.9;
    ctx.stroke(boss ? shapes.carrierHull : shapes.enemyHull);
    ctx.fillStyle = '#22223d';
    if (boss) {
      ctx.fill(shapes.carrierCore);
      const core = ctx.createRadialGradient(0, 4, 1, 0, 4, 15);
      core.addColorStop(0, '#fff4dc');
      core.addColorStop(0.35, color);
      core.addColorStop(1, color + '00');
      ctx.fillStyle = core;
      ctx.fillRect(-15, -11, 30, 30);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(0, 4, 9, 0, TAU);
      ctx.stroke();
    } else {
      ctx.fillRect(-3, 1, 6, 9);
      ctx.fillStyle = '#ffe3c7';
      ctx.fillRect(-1.4, 3, 2.8, 5);
    }
    ctx.restore();
  }

  pickup(item, time) {
    const ctx = this.ctx;
    const color = PALETTE[item.type];
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(0.12 * Math.sin(time * 5));
    ctx.shadowColor = color;
    ctx.shadowBlur = 13;
    ctx.fillStyle = '#102b46';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-10, -10, 20, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    ctx.font = '900 13px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText({ spread: 'W', bomb: 'B', repair: '+' }[item.type], 0, 0);
    ctx.restore();
  }

  effects() {
    const ctx = this.ctx;
    for (const ring of this.rings) {
      const progress = 1 - ring.life / ring.duration;
      ctx.globalAlpha = (1 - progress) * 0.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.5 - progress;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 6 + progress * ring.radius, 0, TAU);
      ctx.stroke();
    }
    for (const particle of this.particles) {
      ctx.globalAlpha = particle.life / particle.duration;
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = particle.size;
      ctx.beginPath();
      ctx.moveTo(particle.x, particle.y);
      ctx.lineTo(particle.x - particle.vx * 0.025, particle.y - particle.vy * 0.025);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '850 13px system-ui';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#101a31';
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.fillStyle = popup.color;
      ctx.strokeText(popup.text, popup.x, popup.y);
      ctx.fillText(popup.text, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, time) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    const motion = !this.reducedMotion.matches;
    this.sky(motion ? time : 0, game.stage.tint);
    if (game.phase === 'title') {
      const idleTime = motion ? time : 0;
      this.radar(idleTime, game.stage.tint);
      this.jet(width / 2, 324 + Math.sin(idleTime * 1.9) * 5, 2.22, idleTime, Math.sin(idleTime * 0.9) * 0.23);
      return;
    }

    ctx.save();
    if (motion && this.shake) ctx.translate(Math.sin(time * 131) * this.shake, Math.cos(time * 103) * this.shake * 0.54);
    for (const shot of game.shots) {
      ctx.fillStyle = '#3ce6ff65';
      ctx.fillRect(shot.x - 2.8, shot.y - 7, 5.6, 18);
      ctx.fillStyle = '#ceffff';
      ctx.fillRect(shot.x - 1.25, shot.y - 8, 2.5, 11);
    }
    for (const enemy of game.enemies) this.enemy(enemy);
    for (const item of game.pickups) this.pickup(item, time);
    for (const bullet of game.hazards) {
      ctx.fillStyle = bullet.color + '35';
      ctx.beginPath();
      ctx.arc(bullet.x, bullet.y, bullet.radius + 3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = bullet.color;
      ctx.beginPath();
      ctx.arc(bullet.x, bullet.y, bullet.radius, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff0ea';
      ctx.beginPath();
      ctx.arc(bullet.x, bullet.y, bullet.radius * 0.47, 0, TAU);
      ctx.fill();
    }
    const { x, y, bank, shield, hull } = game.player;
    if (hull > 0) this.jet(x, y, 0.71, time, bank, shield);
    this.effects();
    ctx.restore();

    if (motion && this.flash > 0) {
      ctx.fillStyle = 'rgba(255, 230, 195, ' + this.flash + ')';
      ctx.fillRect(0, 0, width, height);
    }
    if (this.banner?.life > 0 && game.phase === 'playing') {
      const { life, text, warning } = this.banner;
      ctx.globalAlpha = Math.min(1, life * 2.5, (2.2 - life) * 6);
      ctx.fillStyle = '#08132cdd';
      ctx.fillRect(0, 257, width, 64);
      ctx.fillStyle = warning ? PALETTE.bomb : PALETTE.pilot;
      ctx.fillRect(108, 258, 144, 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '800 10px system-ui';
      ctx.fillText(warning ? 'AIRSHIP INBOUND' : 'STAGE ' + (game.level + 1), width / 2, 278);
      ctx.font = '900 19px system-ui';
      ctx.fillStyle = '#fff';
      ctx.fillText(text, width / 2, 302);
      ctx.globalAlpha = 1;
    }
  }
}
