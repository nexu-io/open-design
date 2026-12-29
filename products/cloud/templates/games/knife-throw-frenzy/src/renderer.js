import { FIELD, PALETTES } from './config.js';
import { rotationAt } from './game.js';

const { width: W, height: H, x: X, y: Y, radius: R } = FIELD;
const TAU = Math.PI * 2;

function gradient(ctx, x0, y0, x1, y1, stops) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function circle(ctx, x, y, radius, fill, stroke, line = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = line;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function shape(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = .8;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  return { canvas, ctx };
}

function wheelArt(stage) {
  const { canvas, ctx } = surface(240, 240);
  const palette = PALETTES[stage.palette];
  const { face, ring, bark } = palette;
  ctx.translate(120, 120);
  const edge = gradient(ctx, -R, -R, R, R, [[0, ring], [.24, bark], [.46, face[1]], [.68, '#321a16'], [1, ring]]);
  circle(ctx, 0, 0, R, edge, '#381e18', 2);
  circle(ctx, 0, 0, R - 4, null, stage.boss ? '#ffe8ae' : '#f7bb806e', 1.4);

  const rim = stage.boss ? R - 13 : R - 8;
  const wood = ctx.createRadialGradient(-19, -38, 6, 0, 0, rim + 11);
  face.forEach((color, index) => wood.addColorStop(index * .5, color));
  circle(ctx, 0, 0, rim, wood, '#51291b', 2.2);
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 83; i += 1) {
    const y = -100 + i * 2.55 + Math.sin(i * 14.6) * 3;
    ctx.beginPath();
    ctx.moveTo(-104, y);
    ctx.bezierCurveTo(-52, y + Math.sin(i * 8) * 16, 43, y + Math.cos(i * 4) * 15, 104, y + Math.sin(i) * 13);
    ctx.lineWidth = i % 9 === 0 ? 1.6 : .55;
    ctx.strokeStyle = i % 3 === 0 ? '#ffcf8d46' : '#47241942';
    ctx.stroke();
  }
  ctx.translate(-37, 24);
  ctx.rotate(-.33);
  for (let i = 1; i < 5; i += 1) {
    ctx.beginPath();
    ctx.ellipse(0, 0, 6 + i * 5, 2 + i * 2.5, 0, -.56, 5.45);
    ctx.strokeStyle = i % 2 ? '#612e2369' : '#ffcc8b64';
    ctx.stroke();
  }
  ctx.restore();

  circle(ctx, 0, 0, rim - 5, null, '#f8bf8068', 1);
  circle(ctx, 0, 0, rim - 8, null, '#4b251f70', 1.5);
  for (let i = 0; i < (stage.boss ? 12 : 4); i += 1) {
    const angle = i * TAU / (stage.boss ? 12 : 4) + Math.PI / 4;
    const radius = stage.boss ? R - 7 : R - 20;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    circle(ctx, x, y + .8, 3.1, '#431f18');
    circle(ctx, x, y, 2.4, ring);
    circle(ctx, x - .6, y - .65, .85, '#fff0c4');
  }

  const hub = stage.boss ? 32 : 25;
  circle(ctx, 0, 2, hub + 1, '#371c1860');
  circle(ctx, 0, 0, hub, gradient(ctx, 0, -hub, 0, hub, [[0, ring], [.4, face[1]], [1, bark]]), '#4b2419', 1.6);
  circle(ctx, 0, 0, hub - 4, '#51271e', '#f6bb7dba', .9);
  circle(ctx, 0, 0, hub - 7, null, '#ae6849', .9);
  const sigil = stage.boss
    ? [[0, -15], [5, -5], [14, -8], [10, 9], [-10, 9], [-14, -8], [-5, -5]]
    : [[0, -14], [8, 0], [0, 13], [-8, 0]];
  shape(ctx, sigil, palette.ring, '#ffd9a2');
  if (!stage.boss) shape(ctx, [[0, -8], [4, 0], [0, 7], [-4, 0]], '#873b2c');
  return canvas;
}

function knife(ctx, obstacle) {
  const metal = gradient(ctx, -9, 6, 10, 45, [[0, '#fff8dc'], [.28, '#edf5f0'], [.52, '#a0bac0'], [.8, '#45636c'], [1, '#d2ded6']]);
  const grip = gradient(ctx, -7, 0, 7, 0, [[0, '#40242a'], [.36, obstacle ? '#6f4941' : '#bd4b36'], [1, '#321b21']]);
  shape(ctx, [[0, 0], [8.3, 16], [7, 43], [-7, 43], [-8.3, 16]], metal, '#f8e8c9');
  shape(ctx, [[0, 3], [1.6, 17], [1.4, 41], [-6.6, 41], [-6.9, 17]], '#fff9e1b5');
  shape(ctx, [[2, 19], [7, 17], [6, 41], [2, 41]], '#30454d74');
  shape(ctx, [[-10, 41], [10, 41], [9, 46], [-9, 46]], '#e9b87c', '#8a5237');
  shape(ctx, [[-6.4, 46], [6.4, 46], [5.4, 69], [2.6, 71], [-2.6, 71], [-5.4, 69]], grip, '#2d171a');
  for (let y = 52; y < 68; y += 5) {
    shape(ctx, [[-5, y], [5, y - 1.5], [5, y], [-5, y + 1.5]], '#fbd9ad48');
  }
  circle(ctx, 0, 66, 1.6, '#ffd395');
}

function apple(ctx) {
  ctx.save();
  ctx.shadowColor = '#270c0e88';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  const fill = ctx.createRadialGradient(-5, -5, 1, 0, 1, 15);
  fill.addColorStop(0, '#ffb175');
  fill.addColorStop(.45, '#ee4f45');
  fill.addColorStop(1, '#93192b');
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.bezierCurveTo(13, -16, 17, 1, 8, 9);
  ctx.quadraticCurveTo(4, 13, 0, 9);
  ctx.quadraticCurveTo(-4, 13, -8, 9);
  ctx.bezierCurveTo(-17, 1, -13, -16, 0, -8);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = '#542925';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.quadraticCurveTo(-2, -11, 2, -16);
  ctx.stroke();
  ctx.fillStyle = '#a9cb65';
  ctx.beginPath();
  ctx.ellipse(6, -13, 6, 2.6, -.45, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffe8adbb';
  ctx.beginPath();
  ctx.ellipse(-6, -4, 1.7, 3.4, .42, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backsplash = surface(W, H);
    this.art = new Map();
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.background.addEventListener('load', () => this.paintBackground());
    this.paintBackground();
    this.reset();
    this.resize();
  }

  reset() {
    this.previewTime = 0;
    this.fx = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.recoil = 0;
    this.drop = null;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    this.ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
  }

  paintBackground() {
    const { ctx } = this.backsplash;
    const base = ctx.createRadialGradient(X, 310, 10, X, 310, 440);
    base.addColorStop(0, '#a3643c');
    base.addColorStop(.56, '#694026');
    base.addColorStop(1, '#281914');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);
    if (this.background.naturalWidth) {
      const scale = Math.max(W / this.background.naturalWidth, H / this.background.naturalHeight);
      const width = this.background.naturalWidth * scale;
      const height = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#241410ec'], [.15, '#43241cbd'], [.35, '#6d341470'], [.56, '#48261891'], [.8, '#281916ca'], [1, '#170f10f6']]);
    ctx.fillRect(0, 0, W, H);
    const vignette = ctx.createRadialGradient(X, 305, 105, X, 340, 360);
    vignette.addColorStop(0, '#190e0a00');
    vignette.addColorStop(1, '#150d0ec7');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  react(event) {
    if (event.type === 'throw') return;
    const clash = event.type === 'clash';
    const fruit = event.type === 'apple';
    const clear = event.type === 'clear';
    const colors = clash ? ['#fff4c4', '#ff8c66', '#f84536'] : fruit
      ? ['#ff6052', '#ffd999', '#aec965'] : ['#ffe0a2', '#f8a850', '#a85431'];
    this.shake = clash ? 12 : clear ? 8 : 4;
    this.recoil = 1;
    if (clash) {
      this.flash = .35;
      this.drop = { x: X, y: event.y, velocity: -110, angle: 0 };
    }
    const count = this.motion ? (clear ? 42 : clash || fruit ? 23 : 14) : 5;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 45 + Math.random() * (clear ? 270 : 180);
      const life = .25 + Math.random() * .48;
      this.fx.push({
        x: X + (clear ? (Math.random() - .5) * 155 : 0),
        y: clear ? Y + Math.random() * 88 : event.y,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
        turn: angle, size: 1.3 + Math.random() * 4, life, duration: life,
        color: colors[i % colors.length],
      });
    }
    if (clear) return;
    const label = clash ? 'CLASH' : fruit ? `+${event.points} APPLE` : event.multiplier > 1
      ? `+${event.points}  ×${event.multiplier} COMBO` : `+${event.points}`;
    this.popups.push({ x: X + (fruit ? 54 : -6), y: event.y + (fruit ? 31 : 14), life: .82, label, color: clash ? '#ffc0a6' : fruit ? '#ffd57a' : '#fff0cd' });
  }

  advance(dt) {
    this.previewTime += dt;
    this.shake = Math.max(0, this.shake - dt * 36);
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.recoil = Math.max(0, this.recoil - dt * 5.2);
    if (this.drop) {
      this.drop.velocity += dt * 1200;
      this.drop.y += this.drop.velocity * dt;
      this.drop.x += dt * 205;
      this.drop.angle += dt * 11;
      if (this.drop.y > H + 90) this.drop = null;
    }
    for (const p of this.fx) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 390;
      p.turn += dt * 4;
    }
    this.fx = this.fx.filter((p) => p.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      popup.y += dt * (this.motion ? 34 : 0);
    }
    this.popups = this.popups.filter((p) => p.life > 0);
  }

  draw(game) {
    const ctx = this.ctx;
    const stage = game.stage;
    const preview = game.state === 'title';
    const rotation = preview ? rotationAt(stage, this.previewTime * .50) : game.rotation;
    const centeredY = Y - this.recoil * 3;
    const palette = PALETTES[stage.palette];
    ctx.drawImage(this.backsplash.canvas, 0, 0, W, H);
    ctx.save();
    if (this.motion && this.shake > 0) ctx.translate(Math.sin(this.previewTime * 108) * this.shake, Math.cos(this.previewTime * 96) * this.shake * .48);

    const halo = ctx.createRadialGradient(X, Y, 65, X, Y, 171);
    halo.addColorStop(0, palette.glow + '7c');
    halo.addColorStop(.62, palette.glow + '36');
    halo.addColorStop(1, palette.glow + '00');
    circle(ctx, X, Y, 171, halo);
    ctx.setLineDash([1, 5]);
    circle(ctx, X, Y, 140, null, '#ffdc9a61');
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i += 1) {
      const angle = TAU * i / 4;
      const x = X + Math.cos(angle) * 140;
      const y = Y + Math.sin(angle) * 140;
      shape(ctx, [[x, y - 4], [x + 4, y], [x, y + 4], [x - 4, y]], '#ffd594ac');
    }

    if (!preview && game.state === 'playing') this.drawAim();
    ctx.save();
    ctx.translate(X, centeredY);
    ctx.rotate(rotation);
    for (const blade of game.blades) {
      ctx.save();
      ctx.rotate(blade.angle - Math.PI / 2);
      ctx.translate(0, R - 7);
      ctx.shadowColor = '#32130db8';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 3;
      knife(ctx, blade.obstacle);
      ctx.restore();
    }

    const artId = stage.palette + Boolean(stage.boss);
    if (!this.art.has(artId)) this.art.set(artId, wheelArt(stage));
    ctx.shadowColor = '#24100fbc';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(this.art.get(artId), -120, -120, 240, 240);
    ctx.restore();

    ctx.save();
    ctx.translate(X, centeredY);
    ctx.beginPath();
    ctx.arc(0, 0, R - 3, 0, TAU);
    ctx.clip();
    circle(ctx, 0, 0, R, gradient(ctx, -75, -100, 50, 111, [[0, '#fff1c358'], [.22, '#fff5d51c'], [.5, '#ffffff00'], [.79, '#2a132522'], [1, '#3f1a247c']]));
    ctx.restore();

    for (const position of game.apples) {
      const angle = position + rotation;
      ctx.save();
      ctx.translate(X + Math.cos(angle) * (R + 11), centeredY + Math.sin(angle) * (R + 11));
      ctx.rotate(angle - Math.PI / 2);
      apple(ctx);
      ctx.restore();
    }

    if (!preview && (game.state === 'playing' || game.state === 'paused')) {
      this.drawProjectile(game.flight?.y ?? FIELD.dock, Boolean(game.flight));
    }
    if (this.drop) {
      ctx.save();
      ctx.translate(this.drop.x, this.drop.y);
      ctx.rotate(this.drop.angle);
      knife(ctx, false);
      ctx.restore();
    }

    this.drawEffects();
    ctx.restore();
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,83,53,${this.flash * .37})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  drawAim() {
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([2, 8]);
    ctx.strokeStyle = gradient(ctx, 0, Y + R, 0, FIELD.dock, [[0, '#ffe7aa00'], [.35, '#ffe7aa89'], [1, '#ffe7aa12']]);
    ctx.beginPath();
    ctx.moveTo(X, Y + R + 25);
    ctx.lineTo(X, FIELD.dock - 12);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffddb76c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(X, Y, 123, Math.PI / 2 - .13, Math.PI / 2 + .13);
    ctx.stroke();
    ctx.restore();
  }

  drawProjectile(y, flying) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(X, y);
    if (flying) {
      shape(ctx, [[-8, 25], [8, 25], [3, 124], [-3, 124]], gradient(ctx, 0, 28, 0, 124, [[0, '#fff1a9a4'], [1, '#ffb87100']]));
    } else {
      circle(ctx, 0, 37, 31, null, '#ffd18e47');
      circle(ctx, 0, 37, 36, null, '#ffd18e24');
    }
    ctx.shadowColor = flying ? '#ffc266ab' : '#28100f';
    ctx.shadowBlur = flying ? 13 : 8;
    ctx.shadowOffsetY = flying ? 0 : 5;
    knife(ctx, false);
    ctx.restore();
  }

  drawEffects() {
    const ctx = this.ctx;
    for (const p of this.fx) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.turn);
      ctx.globalAlpha = p.life / p.duration;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * .65);
      ctx.restore();
    }
    for (const popup of this.popups) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, popup.life * 3.5);
      ctx.font = '900 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#321910';
      ctx.lineWidth = 3.5;
      ctx.lineJoin = 'round';
      ctx.strokeText(popup.label, popup.x, popup.y);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, popup.y);
      ctx.restore();
    }
  }
}
