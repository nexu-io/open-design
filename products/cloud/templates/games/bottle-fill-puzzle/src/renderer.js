import { FIELD, INK, PIECES, SHOWCASE } from './config.js';
import { jarWidth } from './game.js';

const { width, height, rim, floor, spawn } = FIELD;
const center = width / 2;
const tau = Math.PI * 2;
const fade = (color, alpha) => color + Math.round(alpha * 255).toString(16).padStart(2, '0');
const rand = (index, salt) => ((Math.sin(index * 127.1 + salt * 311.7) * 43758.5453) % 1 + 1) % 1;

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x, y, toX, toY, color, size = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.stroke();
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, fade(color.slice(0, 7), 0));
  ellipse(ctx, x, y, radius, radius, gradient);
}

function pieceOutline(ctx, art, radius) {
  ctx.beginPath();
  if (art === 'bar') {
    ctx.roundRect(-35, -16, 70, 32, 16);
  } else if (art === 'bean') {
    ctx.moveTo(-35, 11);
    ctx.bezierCurveTo(-43, -6, -29, -17, -13, -17);
    ctx.bezierCurveTo(-4, -25, 7, -25, 17, -15);
    ctx.bezierCurveTo(39, -17, 45, 10, 25, 18);
    ctx.bezierCurveTo(16, 21, 7, 17, 2, 14);
    ctx.bezierCurveTo(-9, 12, -21, 27, -35, 11);
  } else if (art === 'bloom') {
    ctx.moveTo(0, 21);
    ctx.bezierCurveTo(-19, 28, -36, 14, -25, -5);
    ctx.bezierCurveTo(-20, -12, -16, -10, -15, -15);
    ctx.bezierCurveTo(-12, -32, 12, -32, 15, -15);
    ctx.bezierCurveTo(16, -10, 20, -12, 25, -5);
    ctx.bezierCurveTo(36, 14, 19, 28, 0, 21);
  } else {
    ctx.arc(0, 0, radius, 0, tau);
  }
  ctx.closePath();
}

function leaf(ctx, x, y, scale, turn) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(scale, scale);
  const tint = ctx.createLinearGradient(0, -10, 0, 2);
  tint.addColorStop(0, '#dbfd94');
  tint.addColorStop(1, '#408758');
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(4, -12, 16, -8);
  ctx.quadraticCurveTo(12, 1, 0, 0);
  ctx.fillStyle = tint;
  ctx.fill();
  line(ctx, 2, -1, 12, -6, '#edf5bd99', 0.7);
  ctx.restore();
}

export function drawPiece(ctx, id, x, y, angle = 0, scale = 1, shadow = true) {
  const { art, hues, circles } = PIECES[id];
  const radius = circles.length === 1 ? circles[0][2] : 33;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  const tint = ctx.createRadialGradient(-radius * 0.42, -radius * 0.52, 0, 3, 4, radius * 1.15);
  tint.addColorStop(0, hues[0]);
  tint.addColorStop(0.51, hues[1]);
  tint.addColorStop(1, hues[2]);
  pieceOutline(ctx, art, radius);
  if (shadow) {
    ctx.shadowColor = '#173f3552';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
  }
  ctx.fillStyle = tint;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = fade(hues[2], 0.35);
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.save();
  ctx.clip();
  if (art === 'orange' || art === 'lime') {
    const inset = radius * 0.79;
    ellipse(ctx, 0, -0.3, inset, inset, fade(hues[0], 0.87));
    const flesh = ctx.createRadialGradient(-inset * 0.35, -inset * 0.43, 0, 2, 4, inset * 1.18);
    flesh.addColorStop(0, hues[0]);
    flesh.addColorStop(0.56, hues[1]);
    flesh.addColorStop(1, hues[2]);
    for (let i = 0; i < 9; i++) {
      const start = i * tau / 9;
      ctx.beginPath();
      ctx.moveTo(Math.cos(start + 0.3) * 3, Math.sin(start + 0.3) * 3);
      ctx.arc(0, 0, inset - 2, start + 0.039, start + tau / 9 - 0.039);
      ctx.closePath();
      ctx.fillStyle = flesh;
      ctx.fill();
    }
    ellipse(ctx, 0, 0, 2.7, 2.7, hues[0]);
    for (let i = 0; i < 30; i++) {
      const a = rand(i, 1) * tau;
      const d = Math.sqrt(rand(i, 4)) * (inset - 3);
      ellipse(ctx, Math.cos(a) * d, Math.sin(a) * d, 0.9, 0.45, '#fffce953', a);
    }
  } else if (art === 'bar' || art === 'bean') {
    ctx.lineCap = 'round';
    if (art === 'bar') {
      for (let i = -2; i <= 2; i++) {
        line(ctx, i * 13 - 8, 21, i * 13 + 8, -21, '#fff4b767', 5.5);
        line(ctx, i * 13 - 5, 21, i * 13 + 11, -21, '#fff9d18c', 1);
      }
    } else {
      line(ctx, -27, 8, 28, 8, '#147c7446', 1.6);
      for (const x of [-17, 0, 17]) {
        ellipse(ctx, x, 0, 3, 3, '#208b7972');
        ellipse(ctx, x - 0.7, -0.8, 1.2, 1, '#ebffe3be');
      }
    }
  } else if (art === 'berry') {
    ctx.save();
    ctx.translate(4, -1);
    ctx.rotate(0.2);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = i * tau / 10;
      const size = i % 2 ? 2.3 : 5.3;
      ctx.lineTo(Math.cos(a) * size, Math.sin(a) * size);
    }
    ctx.closePath();
    ctx.fillStyle = '#42408ca8';
    ctx.fill();
    ellipse(ctx, 0, 0, 1.6, 1.6, '#756bc4');
    ctx.restore();
  } else {
    if (art === 'bloom') {
      for (const [bx, by] of circles) {
        const sheen = ctx.createRadialGradient(bx - 4, by - 7, 0, bx, by, 15);
        sheen.addColorStop(0, '#ffe0ce99');
        sheen.addColorStop(0.58, '#ffabc63d');
        sheen.addColorStop(1, '#9d225434');
        ellipse(ctx, bx, by, 14, 14, sheen);
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(7, -radius + 2);
      ctx.bezierCurveTo(-10, -radius / 3, 11, radius / 2, 1, radius);
      ctx.strokeStyle = fade(hues[2], 0.32);
      ctx.lineWidth = 2.3;
      ctx.stroke();
    }
    for (let i = 0; i < 22; i++) {
      const a = rand(i, 7) * tau;
      const d = Math.sqrt(rand(i, 6)) * (radius - 1);
      ellipse(ctx, Math.cos(a) * d, Math.sin(a) * d, 0.8, 0.65, '#fff5d961');
    }
  }
  ellipse(ctx, -radius * 0.39, -radius * 0.51, radius * 0.24, radius * 0.072, '#fffdf58f', -0.58);
  ellipse(ctx, -radius * 0.61, -radius * 0.33, radius * 0.065, radius * 0.043, '#ffffffa4', -0.65);
  ctx.restore();

  if (art === 'peach' || art === 'plum') leaf(ctx, 3, -radius + 3, art === 'plum' ? 0.83 : 0.66, -0.22);
  ctx.restore();
}

function glassPath(ctx, level) {
  const points = [
    ...level.widths.map(([y, w]) => [center - w / 2, y]),
    ...level.widths.slice().reverse().map(([y, w]) => [center + w / 2, y]),
  ];
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [beforeX, beforeY] = points[i - 1];
    const [afterX, afterY] = points[i + 1];
    ctx.lineTo(x + (beforeX - x) * 0.16, y + (beforeY - y) * 0.16);
    ctx.quadraticCurveTo(x, y, x + (afterX - x) * 0.16, y + (afterY - y) * 0.16);
  }
  ctx.lineTo(...points.at(-1));
  ctx.closePath();
}

function rimArc(ctx, span, start, end, color, thickness, offset = 0) {
  ctx.beginPath();
  ctx.ellipse(center, rim + offset, span, 10, 0, start, end);
  ctx.lineWidth = thickness;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function glassBack(ctx, level) {
  const half = jarWidth(level, rim) / 2;
  ctx.save();
  ctx.shadowColor = '#315d505c';
  ctx.shadowBlur = 23;
  ellipse(ctx, center, floor + 10, jarWidth(level, floor) / 2 + 13, 9, '#315d5052');
  ctx.restore();
  ellipse(ctx, center, floor + 6, jarWidth(level, floor) / 2 + 3, 5, '#34776948');

  const tint = ctx.createLinearGradient(center - 120, rim, center + 120, floor);
  tint.addColorStop(0, '#fcfff7d8');
  tint.addColorStop(0.44, '#ecfff4b0');
  tint.addColorStop(1, '#72c1a991');
  glassPath(ctx, level);
  ctx.fillStyle = tint;
  ctx.fill();

  const well = ctx.createLinearGradient(0, rim - 10, 0, rim + 10);
  well.addColorStop(0, '#478e7d4a');
  well.addColorStop(1, '#f0fff2c7');
  ellipse(ctx, center, rim, half + 3, 10, well);
  rimArc(ctx, half + 3, Math.PI, tau, '#2f89787a', 3);
  rimArc(ctx, half + 4, Math.PI, tau, '#f6fff1', 1.7, -2);
}

function glassFront(ctx, level, over, isTitle) {
  const mouth = jarWidth(level, rim) / 2;
  const widest = Math.max(...level.widths.map(([, w]) => w)) / 2;
  const side = ctx.createLinearGradient(center - widest, 0, center + widest, 0);
  side.addColorStop(0, '#3a9f8b83');
  side.addColorStop(0.065, '#e5fff4b8');
  side.addColorStop(0.16, '#effff5a5');
  side.addColorStop(0.24, '#f4fff31a');
  side.addColorStop(0.63, '#f6fff308');
  side.addColorStop(0.85, '#f3fff185');
  side.addColorStop(0.96, '#eefff59e');
  side.addColorStop(1, '#3a9f8ba3');

  glassPath(ctx, level);
  ctx.fillStyle = side;
  ctx.fill();
  ctx.strokeStyle = '#5b9f906f';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.save();
  ctx.clip();
  const base = ctx.createLinearGradient(0, floor - 23, 0, floor + 2);
  base.addColorStop(0, '#eefff500');
  base.addColorStop(0.6, '#dbfff4a8');
  base.addColorStop(1, '#519f8cae');
  ctx.fillStyle = base;
  ctx.fillRect(50, floor - 23, width - 100, 27);
  const left = center - widest + 13;
  ctx.beginPath();
  ctx.moveTo(center - mouth + 11, rim + 18);
  ctx.quadraticCurveTo(center - mouth + 12, rim + 40, left + 1, rim + 62);
  ctx.lineTo(left, floor - 64);
  ctx.strokeStyle = '#fffff0ce';
  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  ctx.stroke();

  for (let i = 0; i < 6; i++) {
    const y = rim + 59 + i * 24;
    const x = center + jarWidth(level, y) / 2 - 18;
    line(ctx, x - (i % 2 ? 6 : 12), y, x, y, '#1f6a614c', 1);
  }
  ctx.restore();

  rimArc(ctx, mouth + 3, 0, Math.PI, '#428b7cad', 5, 2);
  rimArc(ctx, mouth + 4, 0, Math.PI, '#f2fff2', 2.4);
  rimArc(ctx, mouth - 1, 0.12, Math.PI - 0.12, '#fffff4aa', 1, 4);
  if (!isTitle) {
    ctx.save();
    ctx.setLineDash([3, 4]);
    line(ctx, center - mouth - 22, rim, center + mouth + 22, rim,
      over ? '#a33342' : '#397e6f', over ? 1.8 : 1);
    ctx.restore();
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = over ? '#952c3e' : INK.medium;
    ctx.fillText('RIM', center + mouth + 13, rim - 6);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = width * 2;
    this.backdrop.height = height * 2;
    this.built = false;
    this.background.addEventListener('load', () => { this.built = false; });
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.clear();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = null;
    this.aimX = center;
  }

  resize() {
    const ratio = Math.min(devicePixelRatio || 1, 3);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  makeBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const fallback = ctx.createLinearGradient(0, 0, width, height);
    fallback.addColorStop(0, '#fbf2ce');
    fallback.addColorStop(0.57, '#d0e8de');
    fallback.addColorStop(1, '#8eb4aa');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, width, height);
    if (this.background.complete && this.background.naturalWidth) {
      const { naturalWidth: w, naturalHeight: h } = this.background;
      const scale = Math.max(width / w, height / h);
      ctx.drawImage(this.background, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
    }

    const tint = ctx.createLinearGradient(0, 0, width, height);
    tint.addColorStop(0, '#fff1caa6');
    tint.addColorStop(0.48, '#d8f6d8a4');
    tint.addColorStop(1, '#54a68dab');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    glow(ctx, 187, 302, 205, '#fffde8c0');
    glow(ctx, 20, 474, 159, '#6fd0ac64');
    glow(ctx, 383, 195, 147, '#fff6ba86');

    const table = ctx.createLinearGradient(0, 536, 0, height);
    table.addColorStop(0, '#fffff300');
    table.addColorStop(0.30, '#f3fff2a6');
    table.addColorStop(1, '#71b49e97');
    ctx.fillStyle = table;
    ctx.fillRect(0, 536, width, height - 536);
    for (let i = 0; i < 2200; i++) {
      const x = rand(i, 1) * width;
      const y = rand(i, 2) * height;
      ctx.fillStyle = i % 4 ? '#ffffed58' : '#35665428';
      ctx.fillRect(x, y, i % 5 ? 0.65 : 1.25, 0.65);
    }
    this.built = true;
  }

  burst(event) {
    const { type, x, y, id, strength, points, combo } = event;
    const hues = id ? PIECES[id].hues : [INK.pearl, INK.lime, INK.glass];
    const color = type === 'loss' ? INK.coral : hues[1];
    const count = { drop: 6, impact: 8, packed: 11, loss: 24, win: 44 }[type];
    if (type === 'impact' && strength > 165) this.shake = Math.min(3.5, strength / 90);
    if (type === 'loss' || type === 'win') {
      this.shake = type === 'loss' ? 7 : 3;
      this.flash = { color: type === 'win' ? INK.lime : INK.coral, life: 0.45 };
    }
    if (type === 'packed') this.popups.push({ x, y, text: '+' + points, combo, life: 0.9 });
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * tau;
      const speed = 22 + Math.random() * (type === 'win' ? 235 : 94);
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 23,
        color: i % 3 ? color : hues[0], size: 1 + Math.random() * 3,
        life: 0.3 + Math.random() * (type === 'win' ? 0.95 : 0.43), spin: angle, shard: type === 'win',
      });
    }
  }

  drawEffects(ctx, dt) {
    const still = this.reduce.matches;
    this.particles = this.particles.filter(p => (p.life -= dt) > 0);
    if (!still) {
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 140 * dt;
        ctx.globalAlpha = Math.min(1, p.life * 3);
        if (p.shard) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.spin + p.life * 6);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size, -p.size / 2, p.size * 2, p.size);
          ctx.restore();
        } else ellipse(ctx, p.x, p.y, p.size, p.size, p.color);
      }
    }
    ctx.globalAlpha = 1;
    this.popups = this.popups.filter(p => (p.life -= dt) > 0);
    for (const p of this.popups) {
      if (!still) p.y -= 25 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.textAlign = 'center';
      ctx.font = '900 18px system-ui, sans-serif';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK.pearl;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = INK.dark;
      ctx.fillText(p.text, p.x, p.y);
      if (p.combo > 1) {
        ctx.font = '800 9px system-ui, sans-serif';
        ctx.strokeText('×' + p.combo + ' COMBO', p.x, p.y + 13);
        ctx.fillText('×' + p.combo + ' COMBO', p.x, p.y + 13);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, time, dt) {
    const ctx = this.ctx;
    const isTitle = game.phase === 'title';
    const still = this.reduce.matches;
    const t = still ? 0 : time;
    this.shake = Math.max(0, this.shake - 18 * dt);
    if (!this.built) this.makeBackdrop();
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, width, height);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (!still && this.shake) ctx.translate(Math.sin(t * 92) * this.shake, Math.cos(t * 79) * this.shake * 0.65);
    const level = isTitle ? { widths: [[rim, 223], [rim + 25, 223], [rim + 58, 261], [floor - 45, 261], [floor, 224]] } : game.level;
    glassBack(ctx, level);

    if (isTitle) {
      for (const [id, x, y, angle] of SHOWCASE) drawPiece(ctx, id, x, y, angle);
      drawPiece(ctx, 'orange', 292, 292 + Math.sin(t * 2.2) * 7, t * 0.25 + 0.4, 0.74);
      drawPiece(ctx, 'lime', 96, 293 + Math.sin(t * 2.4 + 1) * 7, -t * 0.21, 0.78);
      drawPiece(ctx, 'berry', 322, 346 + Math.cos(t * 2) * 5, t * 0.4, 0.65);
      this.sparkles(ctx, t);
    } else {
      for (const body of game.bodies) {
        drawPiece(ctx, body.id, body.x, body.y, body.inverseInertia ? body.angle : (body.x - center) * 0.012);
      }
    }

    glassFront(ctx, level, game.phase === 'gameover', isTitle);
    if (game.canDrop) this.drawAim(ctx, game, t, dt);
    this.drawEffects(ctx, dt);
    ctx.restore();

    if (this.flash) {
      this.flash.life -= dt;
      if (this.flash.life <= 0 || still) this.flash = null;
      else {
        ctx.fillStyle = fade(this.flash.color, this.flash.life * 0.3);
        ctx.fillRect(0, 0, width, height);
      }
    }
  }

  sparkles(ctx, time) {
    const stars = [[76, 365, 7], [316, 380, 6], [51, 436, 5], [336, 475, 7], [136, 277, 4], [249, 287, 4], [305, 530, 4]];
    for (const [x, y, size] of stars) {
      const r = size * (0.85 + 0.2 * Math.sin(time * 2.3 + x));
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.quadraticCurveTo(x + 1, y - 1, x + r, y);
      ctx.quadraticCurveTo(x + 1, y + 1, x, y + r);
      ctx.quadraticCurveTo(x - 1, y + 1, x - r, y);
      ctx.quadraticCurveTo(x - 1, y - 1, x, y - r);
      ctx.fillStyle = '#fffff3e5';
      ctx.fill();
    }
  }

  drawAim(ctx, game, time, dt) {
    this.aimX += (game.aim - this.aimX) * Math.min(1, dt * 34);
    const x = this.aimX;
    ctx.save();
    ctx.setLineDash([3, 5]);
    line(ctx, x, spawn + 11, x, rim - 4, '#4789779c', 1.4);
    ctx.restore();
    const half = jarWidth(game.level, rim) / 2;
    const rail = ctx.createLinearGradient(center - half, 0, center + half, 0);
    rail.addColorStop(0, '#538d7844');
    rail.addColorStop(0.5, '#538d788d');
    rail.addColorStop(1, '#538d7844');
    line(ctx, center - half + 7, spawn + 48, center + half - 7, spawn + 48, rail, 1.7);
    ellipse(ctx, x, spawn + 48, 4, 4, INK.pearl);
    ellipse(ctx, x, spawn + 48, 2.1, 2.1, INK.glass);
    drawPiece(ctx, game.next, x, spawn + Math.sin(time * 3) * 2.5);
  }
}
