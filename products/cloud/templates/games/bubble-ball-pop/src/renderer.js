import { PALETTE, TRAY, VIEW } from './config.js';

const TAU = Math.PI * 2;
const circle = (ctx, x, y, r) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
};
const rounded = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
};

function orbSprite(palette) {
  const art = document.createElement('canvas');
  art.width = art.height = 192;
  const ctx = art.getContext('2d');
  ctx.translate(96, 96);
  ctx.scale(3.45, 3.45);

  const shade = ctx.createRadialGradient(-9, -12, 1, 0, 0, 25);
  for (const [position, color] of [[0, palette.light], [.28, palette.mid], [.64, palette.base], [1, palette.dark]]) {
    shade.addColorStop(position, color);
  }
  circle(ctx, 0, 0, 24);
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.strokeStyle = palette.light + '8c';
  ctx.lineWidth = 0.7;
  ctx.stroke();

  const glow = ctx.createLinearGradient(0, 5, 0, 24);
  glow.addColorStop(0, palette.mid + '00');
  glow.addColorStop(1, palette.light + 'c0');
  ctx.beginPath();
  ctx.ellipse(2, 5, 16, 17.6, -0.18, 0.06, Math.PI - 0.1);
  ctx.fillStyle = glow;
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(-7.4, -13.7, 10.9, 4.8, -0.45, 0, TAU);
  const gloss = ctx.createLinearGradient(0, -19, 0, -9);
  gloss.addColorStop(0, '#ffffffed');
  gloss.addColorStop(1, '#ffffff08');
  ctx.fillStyle = gloss;
  ctx.fill();
  circle(ctx, -14, -8.3, 1.65);
  ctx.fillStyle = '#ffffffb0';
  ctx.fill();

  ctx.translate(1, 2);
  ctx.fillStyle = palette.dark + 'ab';
  ctx.strokeStyle = palette.dark + 'ab';
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  switch (palette.symbol) {
    case 'heart':
      ctx.moveTo(0, 7);
      ctx.bezierCurveTo(-17, -2, -5, -12, 0, -5);
      ctx.bezierCurveTo(5, -12, 17, -2, 0, 7);
      ctx.fill();
      break;
    case 'sun':
      circle(ctx, 0, 0, 4);
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        ctx.moveTo(Math.cos(a) * 6.3, Math.sin(a) * 6.3);
        ctx.lineTo(Math.cos(a) * 8.1, Math.sin(a) * 8.1);
      }
      ctx.stroke();
      break;
    case 'leaf':
      ctx.moveTo(-6, 5);
      ctx.quadraticCurveTo(-9, -6, 7, -8);
      ctx.quadraticCurveTo(7, 7, -4, 6);
      ctx.fill();
      ctx.strokeStyle = palette.light + '9c';
      ctx.beginPath();
      ctx.moveTo(-7, 7);
      ctx.lineTo(3, -3);
      ctx.stroke();
      break;
    case 'wave':
      for (const y of [-3, 3]) {
        ctx.moveTo(-8, y + 1);
        ctx.bezierCurveTo(-2, y - 7, 2, y + 7, 8, y - 1);
      }
      ctx.stroke();
      break;
    case 'gem':
      ctx.moveTo(0, -8);
      ctx.quadraticCurveTo(2, -3, 8, 0);
      ctx.quadraticCurveTo(2, 3, 0, 8);
      ctx.quadraticCurveTo(-2, 3, -8, 0);
      ctx.quadraticCurveTo(-2, -3, 0, -8);
      ctx.fill();
      break;
  }
  return art;
}

const HERO = [
  [76, 288, 21, 'Y'], [323, 255, 26, 'P'],
  [104, 355, 52, 'R'], [298, 348, 57, 'G'],
  [199, 301, 79, 'B'], [246, 388, 21, 'Y'],
].map(([x, y, r, color]) => ({ x, y, r, color }));

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.sprites = Object.fromEntries(Object.entries(PALETTE).map(([color, palette]) => [color, orbSprite(palette)]));
    this.trayDots = new Path2D();
    for (let x = TRAY.left + 20; x < TRAY.right; x += 15) {
      for (let y = TRAY.top + 35; y < TRAY.floor; y += 15) this.trayDots.rect(x, y, 1, 1);
    }
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.shake = 0;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(height * this.dpr));
    this.scale = width / VIEW.width || 1;
    this.height = height / this.scale;
    this.offset = (this.height - VIEW.height) / 2;
  }

  point(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left) / this.scale, y: (clientY - rect.top) / this.scale - this.offset };
  }

  reset() {
    this.particles.length = 0;
    this.rings.length = 0;
    this.labels.length = 0;
    this.shake = 0;
  }

  react(event) {
    if (event.type !== 'pop') return;
    const { group, points, chain } = event;
    const color = PALETTE[group[0].color].light;
    this.shake = this.reduced.matches ? 0 : Math.min(6, 2 + group.length * .42);
    let x = 0;
    let y = 0;
    for (const ball of group) {
      x += ball.x;
      y += ball.y;
      this.rings.push({ x: ball.x, y: ball.y, life: .32, color });
      const count = this.reduced.matches ? 3 : 9;
      for (let i = 0; i < count; i++) {
        const angle = (i + Math.random()) * TAU / count;
        const speed = 38 + Math.random() * 205;
        this.particles.push({
          x: ball.x, y: ball.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
          r: 1.1 + Math.random() * 4.2, life: .38 + Math.random() * .45,
          color: i % 2 ? color : PALETTE[ball.color].mid, spark: i % 3 === 0,
        });
      }
    }
    this.labels.push({
      x: Math.min(329, Math.max(76, x / group.length)),
      y: Math.max(TRAY.top + 47, y / group.length - 10), points, chain, life: 1,
    });
  }

  draw(game, dt, time, highlighted) {
    const { ctx } = this;
    const factor = this.dpr * this.scale;
    ctx.setTransform(factor, 0, 0, factor, 0, 0);
    this.drawBackground(game.phase === 'title');
    ctx.translate(0, this.offset);
    if (game.phase === 'title') {
      this.drawHero(time);
      return;
    }
    this.shake = Math.max(0, this.shake - dt * 21);
    if (game.phase !== 'paused') {
      ctx.translate(Math.sin(time * 91) * this.shake, Math.cos(time * 77) * this.shake * .5);
    }
    this.drawTray();
    for (const ball of game.balls) {
      const wiggle = Math.sin(ball.wobble * 75) * ball.wobble * 12;
      if (highlighted.has(ball.id)) {
        circle(ctx, ball.x, ball.y, TRAY.radius + 2.4);
        ctx.strokeStyle = '#e8fff1e0';
        ctx.lineWidth = 1.55;
        ctx.stroke();
      }
      this.drawOrb(ball.x + wiggle, ball.y, TRAY.radius, ball.color);
    }
    this.drawEffects(dt);
  }

  drawBackground(title) {
    const { ctx, background, height } = this;
    const gradient = ctx.createLinearGradient(0, 0, VIEW.width, height);
    gradient.addColorStop(0, '#2e9290');
    gradient.addColorStop(.56, '#145c74');
    gradient.addColorStop(1, '#0b344c');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, VIEW.width, height);
    if (background.complete && background.naturalWidth) {
      const cover = Math.max(VIEW.width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * cover;
      const h = background.naturalHeight * cover;
      ctx.drawImage(background, (VIEW.width - w) / 2, (height - h) / 2, w, h);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, height);
    tint.addColorStop(0, '#042d4090');
    tint.addColorStop(.39, title ? '#16676d18' : '#0c566258');
    tint.addColorStop(.73, title ? '#1050607a' : '#10506062');
    tint.addColorStop(1, '#082d43e8');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, VIEW.width, height);
  }

  drawHero(time) {
    const { ctx } = this;
    const t = this.reduced.matches ? 0 : time;
    const halo = ctx.createRadialGradient(201, 304, 35, 201, 304, 184);
    halo.addColorStop(0, '#fcffd3a8');
    halo.addColorStop(.52, '#cbffdb60');
    halo.addColorStop(1, '#cbffdb00');
    ctx.fillStyle = halo;
    ctx.fillRect(15, 115, 375, 380);

    ctx.save();
    ctx.translate(202, 330);
    ctx.rotate(-.23);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 172 + i * 6, 42 + i * 8, 0, Math.PI * .05, Math.PI * 1.83);
      ctx.lineWidth = i === 0 ? 1.7 : .7;
      ctx.strokeStyle = i === 0 ? '#f6ffdcac' : '#edffdf62';
      ctx.stroke();
    }
    ctx.restore();
    HERO.forEach((ball, i) => {
      this.drawOrb(ball.x + Math.sin(t * 1.35 + i) * 3, ball.y + Math.sin(t * 1.9 + i * 1.4) * 7, ball.r, ball.color);
    });
    for (let i = 0; i < 18; i++) {
      const x = 28 + (i * 119) % 346;
      const y = 207 + (i * 71) % 203;
      const r = (i % 4 === 0 ? 8 : 3) * (.75 + .24 * Math.sin(t * 2.2 + i));
      this.star(x, y, r, i % 2 ? '#fffbce' : '#d7fff2');
    }
  }

  drawTray() {
    const { ctx } = this;
    const { left, right, top, floor } = TRAY;
    const w = right - left;
    const h = floor - top + 7;
    const interior = ctx.createLinearGradient(0, top, 0, floor);
    interior.addColorStop(0, '#16505ee7');
    interior.addColorStop(.57, '#104451f2');
    interior.addColorStop(1, '#092c40f7');
    rounded(ctx, left - 4, top - 3, w + 8, h + 4, 25);
    ctx.fillStyle = '#052e4277';
    ctx.fill();
    rounded(ctx, left, top, w, h, 21);
    ctx.fillStyle = interior;
    ctx.fill();
    ctx.strokeStyle = '#a3f2e786';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#c1ffe222';
    ctx.fill(this.trayDots);
    ctx.fillStyle = '#d7ffee22';
    ctx.fillRect(left, top + 22, w, 1);
    ctx.beginPath();
    ctx.moveTo(left + 14, top + 21);
    ctx.lineTo(left + 14, floor - 12);
    ctx.moveTo(right - 14, top + 21);
    ctx.lineTo(right - 14, floor - 12);
    ctx.strokeStyle = '#91f9da20';
    ctx.stroke();
    ctx.restore();
  }

  drawOrb(x, y, radius, color) {
    const { ctx } = this;
    const size = radius * 2 / (48 / (192 / 3.45));
    ctx.beginPath();
    ctx.ellipse(x + radius * .09, y + radius * .43, radius * .94, radius * .82, 0, 0, TAU);
    ctx.fillStyle = '#04172d73';
    ctx.fill();
    ctx.drawImage(this.sprites[color], x - size / 2, y - size / 2, size, size);
  }

  star(x, y, r, color) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x + 1, y - 1, x + r, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + r);
    ctx.quadraticCurveTo(x - 1, y + 1, x - r, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - r);
    ctx.fillStyle = color;
    ctx.fill();
  }

  drawEffects(dt) {
    const { ctx } = this;
    for (const ring of this.rings) {
      ring.life -= dt;
      if (ring.life <= 0) continue;
      ctx.globalAlpha = ring.life * 1.7;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = ring.color;
      circle(ctx, ring.x, ring.y, 16 + (1 - ring.life / .32) * 29);
      ctx.stroke();
    }
    this.rings = this.rings.filter((ring) => ring.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2.4);
      if (p.spark) {
        this.star(p.x, p.y, p.r * 1.65, p.color);
      } else {
        circle(ctx, p.x, p.y, p.r);
        ctx.fillStyle = p.color;
        ctx.fill();
      }
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const label of this.labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      label.y -= 44 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 3.3);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#093e52';
      ctx.fillStyle = '#f4ffcf';
      ctx.font = '900 24px system-ui';
      const text = '+' + label.points;
      ctx.strokeText(text, label.x, label.y);
      ctx.fillText(text, label.x, label.y);
      if (label.chain > 1) {
        ctx.font = '900 14px system-ui';
        ctx.fillStyle = '#b6ffe8';
        const combo = 'CHAIN ×' + label.chain;
        ctx.strokeText(combo, label.x, label.y + 20);
        ctx.fillText(combo, label.x, label.y + 20);
      }
    }
    this.labels = this.labels.filter((label) => label.life > 0);
    ctx.globalAlpha = 1;
  }
}
