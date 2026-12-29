import { FELTS, POCKETS, TABLE } from './config.js';
import { traceAim } from './game.js';

const { width: W, height: H, left, right, top, bottom, radius } = TABLE;
const TAU = Math.PI * 2;

function linear(ctx, x, y, endX, endY, colors) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}

function radial(ctx, x, y, inside, outside, stops, endX = x, endY = y) {
  const gradient = ctx.createRadialGradient(x, y, inside, endX, endY, outside);
  for (const [position, color] of stops) gradient.addColorStop(position, color);
  return gradient;
}

function rounded(ctx, x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function circle(ctx, x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function line(ctx, x, y, endX, endY, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function texture(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function diamond(ctx, x, y, size, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 1.38, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * 1.38, y);
  ctx.closePath();
  ctx.fill();
}

function drawTable(ctx, palette) {
  ctx.shadowColor = '#020705dd';
  ctx.shadowOffsetY = 18;
  ctx.shadowBlur = 26;
  rounded(ctx, 24, 14, 912, 484, 40, '#130d0b');
  ctx.shadowColor = 'transparent';
  rounded(ctx, 24, 12, 912, 483, 40, linear(ctx, 0, 12, 0, 495, ['#ad7855', '#573527', '#ab7150', '#42261e']));
  rounded(ctx, 27, 16, 906, 474, 36, linear(ctx, 0, 16, 0, 490, ['#5e352a', '#3b231e', '#5a3429', '#2a1915']));
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 29; i++) {
    const y = 20 + i % 5 * 5;
    for (const side of [y, H - y - 20]) {
      ctx.strokeStyle = i % 2 ? '#f8bc7732' : '#170c1055';
      ctx.lineWidth = i % 3 ? .65 : 1.4;
      ctx.beginPath();
      ctx.moveTo(26, side + (i * 13 % 9));
      ctx.bezierCurveTo(200 + i * 8, side + 27 - i, 600 + i * 6, side - 12 + i, 938, side + i % 12);
      ctx.stroke();
    }
  }
  ctx.restore();
  rounded(ctx, 47, 38, 866, 444, 25, linear(ctx, 0, 38, 0, 482, ['#b08956', '#5a472a', '#af874f']));
  rounded(ctx, 50, 41, 860, 438, 24, '#152a20');
  rounded(ctx, 53, 44, 854, 432, 22, linear(ctx, 19, 38, 700, 510, [palette[0], palette[2], palette[1], palette[2]]));
  rounded(ctx, left, top, right - left, bottom - top, 5,
    radial(ctx, 428, 138, 18, 644, [[0, palette[0]], [.59, palette[1]], [1, palette[2]]], 486, 262));
  ctx.save();
  ctx.clip();
  let seed = 61591;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 16500; i++) {
    ctx.fillStyle = i % 2 ? '#f0f4d518' : '#051d1628';
    ctx.fillRect(left + rand() * (right - left), top + rand() * (bottom - top), .45 + rand() * 1.4, .65);
  }
  const glow = radial(ctx, 700, 120, 5, 540, [[0, '#d2e9ae25'], [1, '#b1d9a300']]);
  ctx.fillStyle = glow;
  ctx.fillRect(left, top, right - left, bottom - top);
  ctx.restore();

  line(ctx, left + 4, top + 1, right - 4, top + 1, '#081b14a8', 3);
  line(ctx, left + 4, bottom - 1, right - 4, bottom - 1, '#b6e0a54b', 2);
  line(ctx, left + 1, top + 5, left + 1, bottom - 5, '#08221888', 3);
  line(ctx, right - 1, top + 5, right - 1, bottom - 5, '#061b1477', 3);

  ctx.strokeStyle = '#ead5a42a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(263, top + 4);
  ctx.lineTo(263, bottom - 4);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(263, H / 2, 65, Math.PI / 2, 1.5 * Math.PI);
  ctx.stroke();
  for (const x of [263, 692]) circle(ctx, x, H / 2, 2.4, '#eedcb580');

  for (const x of [155, 262, 369, 591, 698, 805]) {
    diamond(ctx, x, 30, 3.7, '#e5c894');
    diamond(ctx, x, 487, 3.7, '#dbad78');
  }
  for (const y of [157, 260, 363]) {
    diamond(ctx, 37, y, 3.2, '#e5c894');
    diamond(ctx, 923, y, 3.2, '#dbad78');
  }
  for (const pocket of POCKETS) {
    const { x, y, radius: r } = pocket;
    circle(ctx, x, y + 1, r + 6, '#342920');
    circle(ctx, x, y, r + 4, linear(ctx, x, y - r, x, y + r, ['#b17e56', '#69523c', '#27221a']));
    circle(ctx, x, y, r + 1, radial(ctx, x, y + 5, 2, r + 3, [[0, '#030806'], [.69, '#070e0a'], [1, '#22261b']]));
    ctx.strokeStyle = '#d2a36e69';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r + 4, Math.PI * 1.13, Math.PI * 1.87);
    ctx.stroke();
  }
  rounded(ctx, 432, 493, 96, 7, 3, '#32221c');
  rounded(ctx, 439, 494, 82, 3, 1.5, '#ba8e539c');
}

function drawBall(ctx, ball) {
  const { x, y, number, color, spin } = ball;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, .55);
  circle(ctx, 3, 10, radius + 4, radial(ctx, 3, 10, 1, radius + 4, [[0, '#020906b5'], [1, '#02090600']]));
  ctx.restore();
  circle(ctx, x, y, radius, color);
  ctx.save();
  ctx.clip();
  if (number > 8) {
    ctx.fillStyle = '#f2e4cc';
    ctx.fillRect(x - radius, y - radius, radius * 2, 5);
    ctx.fillRect(x - radius, y + radius - 5, radius * 2, 5);
  }
  const spotX = x + Math.sin(spin) * 4;
  const spotY = y + 1.2 + Math.cos(spin) * 1.3;
  if (number) {
    circle(ctx, spotX, spotY, 4.6, '#fff2db');
    ctx.font = '800 6.6px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#192521';
    ctx.fillText(number, spotX, spotY + .15);
  }
  circle(ctx, x, y, radius, radial(ctx, x - 3.8, y - 4.9, 0, radius * 1.42,
    [[0, '#fffde8c5'], [.27, '#ffffff24'], [.55, '#ffffff00'], [.87, '#0309074e'], [1, '#020604ad']]));
  ctx.restore();
  circle(ctx, x - 4.3, y - 5.2, 1.65, '#fff8ddad');
}

function drawAim(ctx, game, time, preview) {
  const { cue, power, angle } = game;
  const { dx, dy, x, y, target, vertical } = traceAim(game);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 2, top - 2, right - left + 4, bottom - top + 4);
  ctx.clip();
  ctx.setLineDash([4, 7]);
  const guide = linear(ctx, cue.x, cue.y, x, y, ['#fce5a686', '#fce5a6db']);
  line(ctx, cue.x + dx * 15, cue.y + dy * 15, x, y, guide, 1.7);
  ctx.setLineDash([]);
  ctx.strokeStyle = '#fff0bc9b';
  ctx.lineWidth = 1.4;
  if (target?.number) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.stroke();
    const angleOut = Math.atan2(target.y - y, target.x - x);
    const nx = Math.cos(angleOut), ny = Math.sin(angleOut);
    line(ctx, target.x + nx * 15, target.y + ny * 15, target.x + nx * 75, target.y + ny * 75, '#f9de859c', 1.5);
  } else if (!target) {
    const nx = vertical ? -dx : dx, ny = vertical ? dy : -dy;
    ctx.setLineDash([3, 7]);
    line(ctx, x, y, x + nx * 88, y + ny * 88, '#f9de8577', 1.5);
  }
  ctx.restore();

  ctx.save();
  ctx.translate(cue.x, cue.y);
  ctx.rotate(angle);
  const pull = 16 + power * 23 + (preview ? Math.sin(time * 2.6) * 4 : 0);
  const length = Math.min(255, 125 + power * 125);
  ctx.shadowColor = '#06120fdd';
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 7;
  rounded(ctx, -pull - length, -4, length, 8, 3, linear(ctx, 0, -4, 0, 4, ['#e6b881', '#9c603e', '#4c2722']));
  ctx.shadowColor = 'transparent';
  rounded(ctx, -pull - length * .68, -2.5, length * .68, 5, 1.8, linear(ctx, 0, -2.5, 0, 2.5, ['#ffe8b3', '#d5a164', '#825331']));
  rounded(ctx, -pull - 7, -2.6, 7, 5.2, 1, '#e9dcba');
  rounded(ctx, -pull - 2, -2.6, 2.5, 5.2, .6, '#709a8c');
  for (let i = 1; i <= 3; i++) line(ctx, -pull - length + i * 6, -3.3, -pull - length + i * 6, 3.3, '#e2bb8095');
  ctx.restore();
}

export class Renderer {
  constructor(canvas, frame) {
    this.canvas = canvas;
    this.frame = frame;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.backdrop = texture(1, 1);
    this.tables = new Map();
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.bg.addEventListener('load', () => this.resize());
    this.bg.src = './assets/bg.jpg';
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.backdrop.width = Math.round(this.width * this.dpr);
    this.canvas.height = this.backdrop.height = Math.round(this.height * this.dpr);
    this.layout();
    const ctx = this.backdrop.getContext('2d');
    ctx.scale(this.dpr, this.dpr);
    const w = this.width, h = this.height;
    ctx.fillStyle = linear(ctx, 0, 0, w, h, ['#1c3129', '#11241e', '#091310']);
    ctx.fillRect(0, 0, w, h);
    if (this.bg.naturalWidth) {
      const scale = Math.max(w / this.bg.naturalWidth, h / this.bg.naturalHeight);
      const iw = this.bg.naturalWidth * scale, ih = this.bg.naturalHeight * scale;
      ctx.globalAlpha = .57;
      ctx.drawImage(this.bg, (w - iw) / 2, (h - ih) * .44, iw, ih);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = radial(ctx, w * .68, h * .48, h * .12, Math.max(w, h) * .66,
      [[0, '#06131003'], [.6, '#06131036'], [1, '#04110eea']]);
    ctx.fillRect(0, 0, w, h);
  }

  layout() {
    const base = this.canvas.getBoundingClientRect();
    const rect = this.frame.getBoundingClientRect();
    this.x = rect.left - base.left;
    this.y = rect.top - base.top;
    this.scale = Math.max(.01, rect.width / W);
  }

  point(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left - this.x) / this.scale, y: (clientY - rect.top - this.y) / this.scale };
  }

  clearEffects() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.shake = 0;
  }

  effect(event) {
    const burst = event.type === 'pot' || event.type === 'scratch' || event.type === 'victory';
    if (event.text) this.labels.push({ ...event, life: 1.22 });
    if (event.type === 'clack' && event.strength < .47) return;
    if (this.reduceMotion) return;
    if (burst) this.shake = event.type === 'victory' ? 6 : 3.4;
    const count = burst ? (event.type === 'victory' ? 42 : 23) : 6;
    if (!burst && event.type !== 'strike' && event.type !== 'clack') return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU, speed = 30 + Math.random() * (burst ? 158 : 44);
      this.particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20,
        life: .28 + Math.random() * .56, color: i % 3 ? event.color : '#ffdd93', size: 1 + Math.random() * 2.5 });
    }
  }

  draw(game, dt, time) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    const preview = game.phase === 'title';
    const float = preview && !this.reduceMotion ? Math.sin(time * 1.18) * 4 : 0;
    this.shake *= Math.exp(-16 * dt);
    ctx.save();
    ctx.translate(this.x + Math.sin(time * 130) * this.shake, this.y + float + Math.cos(time * 108) * this.shake * .55);
    ctx.scale(this.scale, this.scale);
    const felt = game.stage.felt;
    if (!this.tables.has(felt)) {
      const surface = texture(W * 2, H * 2);
      const table = surface.getContext('2d');
      table.scale(2, 2);
      drawTable(table, FELTS[felt]);
      this.tables.set(felt, surface);
    }
    ctx.drawImage(this.tables.get(felt), 0, 0, W, H);
    if (preview && !this.reduceMotion) {
      const sweep = 440 + Math.sin(time * .48) * 230;
      ctx.save();
      rounded(ctx, left, top, right - left, bottom - top, 6,
        radial(ctx, sweep, 151, 10, 315, [[0, '#f6df9d21'], [1, '#f6df9d00']]));
      ctx.restore();
    }
    if (game.canShoot || preview) drawAim(ctx, game, time, preview && !this.reduceMotion);
    for (const ball of game.balls) if (!ball.pocketed) drawBall(ctx, ball);
    this.drawEffects(ctx, dt);
    ctx.restore();
  }

  drawEffects(ctx, dt) {
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 95 * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      diamond(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    this.particles = this.particles.filter(particle => particle.life > 0);
    for (const label of this.labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.font = '800 29px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#0b2117';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.fillStyle = label.type === 'scratch' ? '#ffab9c' : '#ffe4a5';
      const x = Math.max(89, Math.min(W - 89, label.x));
      const y = Math.max(38, label.y - 23 - (this.reduceMotion ? 0 : (1.22 - label.life) * 37));
      ctx.strokeText(label.text, x, y);
      ctx.fillText(label.text, x, y);
    }
    this.labels = this.labels.filter(label => label.life > 0);
    ctx.globalAlpha = 1;
  }
}
