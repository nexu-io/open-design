'use strict';

const TAU = Math.PI * 2;
const FILM = ['#ffc5e9', '#c9b7ff', '#9defff', '#c7fff0', '#fff1ba', '#ffc5e9'];

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function linear(ctx, x, y, endX, endY, colors) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}

function gemMark(ctx, mark) {
  ctx.beginPath();
  if (mark === 'heart') {
    ctx.moveTo(0, 9);
    ctx.bezierCurveTo(-23, -7, -7, -17, 0, -7);
    ctx.bezierCurveTo(7, -17, 23, -7, 0, 9);
  } else if (mark === 'drop') {
    ctx.moveTo(0, -13);
    ctx.bezierCurveTo(5, -7, 12, 0, 9, 6);
    ctx.bezierCurveTo(5, 15, -10, 13, -10, 3);
    ctx.quadraticCurveTo(-10, -2, 0, -13);
  } else if (mark === 'leaf') {
    ctx.moveTo(-9, 9);
    ctx.quadraticCurveTo(-13, -11, 12, -11);
    ctx.quadraticCurveTo(11, 12, -9, 9);
  } else if (mark === 'star') {
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 - Math.PI / 2;
      const r = i % 2 ? 5.5 : 13;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
  } else {
    ctx.moveTo(7, -12);
    ctx.bezierCurveTo(-19, -14, -15, 15, 4, 12);
    ctx.quadraticCurveTo(11, 10, 12, 4);
    ctx.quadraticCurveTo(-5, 9, 7, -12);
  }
  ctx.closePath();
}

function bubbleSprite(color, marked) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 152;
  const ctx = sprite.getContext('2d');
  ctx.translate(76, 76);
  const body = ctx.createRadialGradient(-20, -26, 2, 0, 0, 63);
  body.addColorStop(0, '#ffffff');
  body.addColorStop(.23, color.light);
  body.addColorStop(.68, color.body + (marked ? 'ed' : '83'));
  body.addColorStop(.92, color.deep + (marked ? 'ea' : 'a3'));
  body.addColorStop(1, color.light);
  ctx.shadowColor = color.deep + '90';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  ellipse(ctx, 0, 0, 62, 62, body);
  ctx.shadowColor = 'transparent';

  ctx.beginPath();
  ctx.arc(0, 0, 58.5, 0, TAU);
  ctx.lineWidth = 5;
  ctx.strokeStyle = linear(ctx, -48, -51, 52, 53, FILM);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 52, .18, 1.57);
  ctx.strokeStyle = '#fbffffac';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ellipse(ctx, -25, -31, 19, 8, '#ffffffed', -.55);
  ellipse(ctx, -44, -15, 4, 6, '#ffffffc5', .25);
  ellipse(ctx, 33, 36, 8, 3, '#fffbe6c5', -.6);

  if (marked) {
    ctx.translate(2, 6);
    gemMark(ctx, color.mark);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffffae';
    ctx.fillStyle = color.deep;
    ctx.stroke();
    ctx.fill();
  }
  return sprite;
}

class BubbleRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = FIELD.width;
    this.backdrop.height = FIELD.height;
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.paintBackdrop();
    this.sprites = Object.fromEntries(Object.entries(COLORS).map(([id, color]) =>
      [id, [bubbleSprite(color, false), bubbleSprite(color, true)]]));
    this.time = 0;
    this.clearEffects();
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  clearEffects() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = 0;
  }

  paintBackdrop() {
    const { width: w, height: h } = FIELD;
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = linear(ctx, 0, 0, w, h, ['#69d3e3', '#cbf5e0', '#69d4d3', '#118ba8']);
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * scale;
      const ih = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const light = ctx.createRadialGradient(204, 266, 38, 216, 350, 470);
    light.addColorStop(0, '#e9fffbd0');
    light.addColorStop(.63, '#4eb9c208');
    light.addColorStop(1, '#07526969');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
  }

  bubble(color, x, y, radius, marked = true) {
    const size = radius * 2.45;
    this.ctx.drawImage(this.sprites[color][Number(marked)], x - size / 2, y - size / 2, size, size);
  }

  sparkle(x, y, size, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const r = size * (i % 2 ? .19 : 1);
      ctx.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
    }
    ctx.fillStyle = color;
    ctx.fill();
  }

  atmosphere(title) {
    const t = this.reduceMotion.matches ? 0 : this.time;
    const ctx = this.ctx;
    const colors = ['B', 'P', 'Y', 'G', 'V'];
    ctx.globalAlpha = title ? .58 : .25;
    for (let i = 0; i < 22; i++) {
      const y = 680 - ((t * (11 + i % 5 * 4) + i * 101) % 730);
      const x = 18 + (i * 97) % 390 + Math.sin(t + i) * 9;
      this.bubble(colors[i % colors.length], x, y, 4 + (i * 17) % 20, false);
    }
    ctx.globalAlpha = 1;
    if (!title) return;
    const ornaments = [
      [74, 147, 52, 'P'], [159, 105, 20, 'Y'], [327, 120, 60, 'B'],
      [394, 230, 32, 'V'], [46, 392, 47, 'B'], [349, 390, 54, 'P'],
      [279, 450, 23, 'G'], [104, 454, 29, 'Y'], [212, 143, 17, 'V'],
    ];
    ornaments.forEach(([x, y, r, color], i) =>
      this.bubble(color, x + Math.sin(t * .7 + i) * 6, y + Math.cos(t + i) * 8, r, false));
    [[49,91,11],[190,67,8],[354,175,13],[386,321,15],[84,340,9],[154,414,13],[328,476,8]].forEach(
      ([x, y, size], i) => this.sparkle(x, y, size * (.8 + .2 * Math.sin(t * 2 + i)), '#fffde8'));
  }

  tub() {
    const ctx = this.ctx;
    const time = this.reduceMotion.matches ? 0 : this.time;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-42, 653);
    ctx.bezierCurveTo(53, 608, 379, 608, 474, 653);
    ctx.quadraticCurveTo(442, 785, 380, 810);
    ctx.lineTo(52, 810);
    ctx.quadraticCurveTo(-10, 785, -42, 653);
    ctx.closePath();
    ctx.fillStyle = linear(ctx, 0, 623, 0, 770, ['#fffff5', '#a2e3e5', '#eafefb', '#589db5']);
    ctx.shadowColor = '#135e8077';
    ctx.shadowBlur = 22;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ellipse(ctx, 216, 655, 272, 46, '#e7fffd');
    ellipse(ctx, 216, 658, 250, 33,
      linear(ctx, 0, 626, 0, 690, ['#1a91ae', '#51cac9', '#d5ffef']));
    for (let i = 0; i < 6; i++) {
      const y = 639 + i * 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 432; x += 6) {
        ctx.lineTo(x, y + Math.sin(x / (22 + i * 3) + time * 1.4 + i) * (2 + i * .4));
      }
      ctx.strokeStyle = '#e3fff48f';
      ctx.lineWidth = i % 2 + .4;
      ctx.stroke();
    }
    for (let i = 0; i < 28; i++) {
      const x = i * 16 + Math.sin(i * 14) * 6;
      const y = 674 - Math.sin(i / 27 * Math.PI) * 10 + Math.sin(i * 9 + time) * 3;
      const r = 4 + i * 13 % 9;
      ellipse(ctx, x, y + 2, r, r * .63, '#78cdd1');
      ellipse(ctx, x, y, r, r * .68, '#eafff8');
      ellipse(ctx, x - 2, y - 2, r * .52, r * .27, '#fff');
    }
    ctx.restore();
  }

  launcher(game) {
    const ctx = this.ctx;
    const { launchX: x, launchY: y } = FIELD;
    ellipse(ctx, x, y + 17, 57, 18, '#286a7b60');
    ellipse(ctx, x, y + 10, 49, 24, linear(ctx, x, y, x, y + 32, ['#dcfff4', '#57bcbf', '#287a9b']));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(game.aim);
    ctx.beginPath();
    ctx.roundRect(-26, -35, 52, 60, 17);
    ctx.fillStyle = linear(ctx, -26, 0, 26, 0, ['#18657c', '#b4f6e5', '#64c5c4', '#1e6c83']);
    ctx.fill();
    ellipse(ctx, 0, -17, 25, 18, '#e9fff2');
    ellipse(ctx, 0, -15, 21, 14, '#205b72');
    ctx.restore();
    if (game.loaded) this.bubble(game.loaded, x, y - 3, 23);
    if (game.next) {
      ellipse(ctx, x - 72, y + 5, 29, 25, '#15485cc9');
      this.bubble(game.next, x - 72, y + 2, 15);
      ctx.fillStyle = '#edfff8';
      ctx.textAlign = 'center';
      ctx.font = '800 8px system-ui';
      ctx.fillText('NEXT', x - 72, y + 22);
    }
  }

  effect(event) {
    if (event.type === 'pop') {
      const { group, points, combo } = event;
      const color = COLORS[group.color];
      const reduced = this.reduceMotion.matches;
      for (const dot of group.dots) {
        const x = group.x + dot.x;
        const y = group.y + dot.y;
        this.rings.push({ x, y, life: .34, color: color.body });
        for (let i = 0; i < (reduced ? 3 : 10); i++) {
          const angle = Math.random() * TAU;
          const speed = 45 + Math.random() * 165;
          this.particles.push({
            x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
            size: 2 + Math.random() * 5, life: .32 + Math.random() * .45,
            color: FILM[i % FILM.length], spark: i % 3 === 0,
          });
        }
      }
      this.labels.push({
        x: clamp(group.x, 60, FIELD.width - 60), y: group.y - 38, life: 1.1,
        text: '+' + points.toLocaleString('en-US'), combo,
      });
      if (!reduced) this.shake = Math.min(6, 2 + combo * .9);
    } else if (event.type === 'miss' || event.type === 'escape') {
      this.rings.push({ x: event.x, y: event.y, life: .22, color: COLORS[event.color].light });
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.rings = this.rings.filter(ring => ring.life > 0);
    for (const ring of this.rings) {
      ring.life -= dt;
      ctx.globalAlpha = clamp(ring.life * 2.8, 0, 1);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 14 + (.34 - ring.life) * 66, 0, TAU);
      ctx.lineWidth = 2;
      ctx.strokeStyle = ring.color;
      ctx.stroke();
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 180;
      ctx.globalAlpha = clamp(p.life * 3, 0, 1);
      if (p.spark) this.sparkle(p.x, p.y, p.size * 1.6, p.color);
      else ellipse(ctx, p.x, p.y, p.size, p.size, p.color);
    }
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    this.labels = this.labels.filter(label => label.life > 0);
    for (const label of this.labels) {
      label.life -= dt;
      if (!this.reduceMotion.matches) label.y -= dt * 42;
      ctx.globalAlpha = clamp(label.life * 3, 0, 1);
      ctx.font = '900 25px system-ui';
      ctx.strokeStyle = '#184b62';
      ctx.fillStyle = '#fff4a5';
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillText(label.text, label.x, label.y);
      if (label.combo > 1) {
        ctx.font = '850 14px system-ui';
        ctx.strokeText('CHAIN ×' + label.combo, label.x, label.y + 19);
        ctx.fillText('CHAIN ×' + label.combo, label.x, label.y + 19);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const { width: w, height: h } = FIELD;
    if (game.phase !== 'paused') this.time += dt;
    ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, w, h);
    const title = game.phase === 'ready';
    this.atmosphere(title);
    this.tub();
    if (title) return;

    ctx.save();
    this.shake = Math.max(0, this.shake - dt * 45);
    if (this.shake) ctx.translate(Math.sin(this.time * 91) * this.shake, Math.cos(this.time * 87) * this.shake * .65);
    if (game.phase === 'playing') {
      ctx.setLineDash([3, 8]);
      ctx.beginPath();
      ctx.moveTo(FIELD.left, FIELD.ceiling);
      ctx.lineTo(FIELD.right, FIELD.ceiling);
      ctx.strokeStyle = '#19667878';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      if (!game.shot && game.loaded) {
        const guide = game.guide();
        ctx.globalAlpha = .72;
        for (const [x, y] of guide.dots) {
          ellipse(ctx, x, y, 3.3, 3.3, '#1c668c');
          ellipse(ctx, x, y, 2, 2, COLORS[game.loaded].light);
        }
        if (guide.hit?.color === game.loaded) this.sparkle(guide.x, guide.y, 8, '#fffbc5');
        ctx.globalAlpha = 1;
      }
    }
    for (const group of game.groups) {
      for (const dot of group.dots) this.bubble(group.color, group.x + dot.x, group.y + dot.y, FIELD.radius);
    }
    if (game.shot) this.bubble(game.shot.color, game.shot.x, game.shot.y, FIELD.shotRadius);
    this.launcher(game);
    this.effects(game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }
}
