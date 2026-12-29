import { FIELD, PALETTES } from './config.js';

const { width, height, left, right, ceiling, launchX, launchY, radius } = FIELD;
const tau = Math.PI * 2;

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
}

function gradient(ctx, x, y1, y2, colors) {
  const fill = ctx.createLinearGradient(x, y1, x, y2);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function pathTarget(ctx, target, scale = 1) {
  if (target.shape === 'disc') {
    circle(ctx, target.x, target.y, target.size * scale);
    return;
  }
  ctx.beginPath();
  target.points.forEach(({ x, y }, index) => {
    ctx[index ? 'lineTo' : 'moveTo'](target.x + (x - target.x) * scale, target.y + (y - target.y) * scale);
  });
  ctx.closePath();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.trail = [];
    this.shake = 0;
    this.guide = null;
    this.guideAngle = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(this.backdrop.width / width, 0, 0, this.backdrop.height / height, 0, 0);
    this.drawBackdrop(ctx);
  }

  drawBackdrop(ctx) {
    ctx.fillStyle = gradient(ctx, 0, 0, height, ['#172345', '#211630', '#0b1126']);
    ctx.fillRect(0, 0, width, height);
    if (this.bg.naturalWidth) {
      const cover = Math.max(width / this.bg.naturalWidth, height / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * cover;
      const h = this.bg.naturalHeight * cover;
      ctx.drawImage(this.bg, (width - w) / 2, (height - h) / 2, w, h);
    }
    const glow = ctx.createRadialGradient(196, 340, 24, 196, 340, 325);
    glow.addColorStop(0, '#4c467050');
    glow.addColorStop(1, '#06091b40');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#adb6f12f';
    for (let x = 43; x < right - 10; x += 14) {
      for (let y = 119; y < height - 43; y += 14) ctx.fillRect(x, y, 1.05, 1.05);
    }

    ctx.beginPath();
    ctx.moveTo(left, height - 26);
    ctx.lineTo(left, ceiling + 14);
    ctx.quadraticCurveTo(left, ceiling, left + 15, ceiling);
    ctx.lineTo(right - 15, ceiling);
    ctx.quadraticCurveTo(right, ceiling, right, ceiling + 14);
    ctx.lineTo(right, height - 26);
    ctx.strokeStyle = '#080a15';
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = gradient(ctx, 0, ceiling, height, ['#7192c4', '#456787', '#5a4b85', '#bd6a9d']);
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = '#dbedff70';
    ctx.lineWidth = .85;
    ctx.stroke();

    for (const x of [left, right]) {
      for (const y of [153, 342, 541]) {
        ctx.fillStyle = x === left ? '#c98ce7' : '#82f7f4';
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 8;
        ctx.fillRect(x - 1, y, 2, 33);
        ctx.shadowBlur = 0;
      }
    }
  }

  bumper(target, time, attract) {
    const ctx = this.ctx;
    const [light, top, mid, dark] = PALETTES[target.color];
    const { x, y, size, hp, flash } = target;
    ctx.save();
    if (attract && !this.reduced) ctx.translate(0, Math.sin(time * 2.6 + x) * 2.7);
    ctx.translate(0, 5);
    pathTarget(ctx, target);
    ctx.fillStyle = dark;
    ctx.shadowColor = mid;
    ctx.shadowBlur = 13 + flash * 16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.translate(0, -5);
    pathTarget(ctx, target);
    ctx.fillStyle = gradient(ctx, x, y - size, y + size, [top, mid, dark]);
    ctx.fill();
    ctx.strokeStyle = light;
    ctx.lineWidth = 1.15;
    ctx.stroke();

    pathTarget(ctx, target, .79);
    ctx.fillStyle = gradient(ctx, x, y - size, y + size, [light, top, mid, dark]);
    ctx.fill();
    ctx.strokeStyle = '#ffffff65';
    ctx.lineWidth = .75;
    ctx.stroke();

    pathTarget(ctx, target, .79);
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(x - size * .17, y - size * .47, size * .75, size * .35, -.27, 0, tau);
    ctx.fillStyle = '#ffffff45';
    ctx.fill();
    if (flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${flash * .66})`;
      ctx.fillRect(x - size, y - size, size * 2, size * 2);
    }
    ctx.restore();

    ctx.font = `800 ${Math.round(size * .64)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#211639';
    ctx.fillText(String(hp), x, y + 1);
    ctx.restore();
  }

  ring(ring, time) {
    const ctx = this.ctx;
    const { x, y } = ring;
    const pulse = this.reduced ? 0 : Math.sin(time * 4.5 + x) * 2;
    ctx.save();
    circle(ctx, x, y, 19 + pulse);
    ctx.strokeStyle = '#9affdf49';
    ctx.lineWidth = 1;
    ctx.stroke();
    circle(ctx, x, y, 12);
    ctx.fillStyle = '#172a41';
    ctx.fill();
    ctx.strokeStyle = gradient(ctx, x, y - 12, y + 12, ['#efffe6', '#87ffcf', '#2ea597']);
    ctx.lineWidth = 3.2;
    ctx.shadowColor = '#66ffca';
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#c8ffe7';
    ctx.fillRect(x - 4.5, y - .85, 9, 1.7);
    ctx.fillRect(x - .85, y - 4.5, 1.7, 9);
    ctx.restore();
  }

  ball(x, y, r) {
    const ctx = this.ctx;
    const chrome = ctx.createRadialGradient(x - r * .35, y - r * .45, 0, x, y, r);
    chrome.addColorStop(0, '#fff');
    chrome.addColorStop(.32, '#d5ffff');
    chrome.addColorStop(.72, '#7fa0df');
    chrome.addColorStop(1, '#292b62');
    ctx.save();
    circle(ctx, x, y, r);
    ctx.fillStyle = chrome;
    ctx.shadowColor = '#a9dcff';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#f2f8ffca';
    ctx.lineWidth = .7;
    ctx.stroke();
    ctx.restore();
  }

  launcher(ready, time) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(launchX, launchY);
    const pulse = this.reduced ? 0 : Math.sin(time * 4) * 1.5;
    circle(ctx, 0, 0, 26 + pulse);
    ctx.strokeStyle = ready ? '#86fff441' : '#8889ac39';
    ctx.lineWidth = 1;
    ctx.stroke();
    circle(ctx, 0, 0, 20);
    ctx.fillStyle = gradient(ctx, 0, -20, 20, ['#353d68', '#151c38', '#0b1025']);
    ctx.fill();
    ctx.strokeStyle = ready ? '#a1fff2ce' : '#7684b285';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    for (let index = 0; index < 3; index += 1) {
      ctx.fillStyle = ready ? '#82fff1' : '#3b5277';
      ctx.fillRect(-9 + index * 7, 30, 4, 2);
    }
    ctx.restore();
  }

  effect(event) {
    const { type, x, y } = event;
    if (type === 'launch') this.trail.length = 0;
    if (['launch', 'drain', 'rail', 'target', 'ring'].includes(type)) {
      const color = type === 'target' ? PALETTES[event.color][1] : '#9bfff3';
      const amount = type === 'target' ? (event.cleared ? 22 : 12) : type === 'ring' ? 19 : 6;
      if (!this.reduced) {
        for (let index = 0; index < amount; index += 1) {
          const angle = Math.random() * tau;
          const strength = 36 + Math.random() * 170;
          const life = .25 + Math.random() * .39;
          this.particles.push({ x, y, color, vx: Math.cos(angle) * strength, vy: Math.sin(angle) * strength, life, max: life, size: 1.4 + Math.random() * 3.3 });
        }
        this.shake = Math.max(this.shake, type === 'target' ? (event.cleared ? 5 : 2) : type === 'ring' ? 3 : 0);
      }
      if (type === 'target' || type === 'ring') {
        const text = type === 'ring' ? (event.extraBall ? '+1 BALL' : '+150') :
          event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`;
        this.labels.push({ x, y, text, color, life: .83 });
      }
    }
    if (type === 'drain' || type === 'target') this.guide = null;
  }

  draw(game, dt, time) {
    const ctx = this.ctx;
    const attract = game.phase === 'title';
    const fxStep = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - fxStep * 31);
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(time * 144) * this.shake, Math.cos(time * 121) * this.shake * .48);
    for (const target of game.targets) if (target.hp) this.bumper(target, time, attract);
    for (const ring of game.rings) if (!ring.collected) this.ring(ring, time);

    const ready = !game.ball && (attract || game.phase === 'playing');
    this.launcher(ready, time);
    if (ready && !attract) {
      if (!this.guide || this.guideAngle !== game.angle) {
        this.guideAngle = game.angle;
        this.guide = game.guide();
      }
      this.guide.forEach(({ x, y, hit }, index) => {
        circle(ctx, x, y, hit ? 10 : 2.55 - index * .034);
        if (hit) {
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = '#adfff2da';
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(166,255,240,${.85 - index * .015})`;
          ctx.fill();
        }
      });
    }

    if (game.ball) {
      if (!this.reduced && game.phase === 'playing') {
        this.trail.push({ x: game.ball.x, y: game.ball.y });
        if (this.trail.length > 11) this.trail.shift();
      }
      this.trail.forEach(({ x, y }, index) => {
        circle(ctx, x, y, 1.5 + index * .36);
        ctx.fillStyle = `rgba(116,233,255,${(index + 1) * .032})`;
        ctx.fill();
      });
      this.ball(game.ball.x, game.ball.y, radius);
    } else if (ready) {
      this.ball(launchX, launchY, radius + (attract ? 2 : 0));
    }

    for (const spark of this.particles) {
      spark.life -= fxStep;
      if (spark.life <= 0) continue;
      spark.x += spark.vx * fxStep;
      spark.y += spark.vy * fxStep;
      spark.vy += 110 * fxStep;
      ctx.globalAlpha = spark.life / spark.max;
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size, spark.size);
    }
    this.particles = this.particles.filter(spark => spark.life > 0);
    ctx.font = '900 14px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#101328';
    for (const label of this.labels) {
      label.life -= fxStep;
      if (label.life <= 0) continue;
      const y = label.y - 20 - (this.reduced ? 0 : (1 - label.life) * 33);
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text, label.x, y);
      ctx.fillText(label.text, label.x, y);
    }
    this.labels = this.labels.filter(label => label.life > 0);
    ctx.restore();
  }
}
