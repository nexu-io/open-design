import { FIELD, PALETTE, RULES, SPECTRUM } from './config.js';

const TAU = Math.PI * 2;
const BOUQUET = [
  [68, 275, 1.20, -.30, 'Y'], [321, 278, 1.35, .28, 'B'],
  [112, 355, 1.43, -.32, 'V'], [285, 355, 1.50, .32, 'T'],
  [167, 258, 1.35, -.22, 'T'], [245, 252, 1.3, .23, 'P'],
  [204, 385, 1.38, .06, 'Y'], [62, 397, .66, -.26, 'T'], [341, 395, .72, .18, 'V'],
  [203, 312, 2.08, -.10, 'R'],
];

function ellipse(ctx, x, y, rx, ry, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
}

function sparkle(ctx, x, y, size) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .16, y - size * .16, x + size, y);
  ctx.quadraticCurveTo(x + size * .16, y + size * .16, x, y + size);
  ctx.quadraticCurveTo(x - size * .16, y + size * .16, x - size, y);
  ctx.quadraticCurveTo(x - size * .16, y - size * .16, x, y - size);
  ctx.fill();
}

function balloonPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(0, -27);
  ctx.bezierCurveTo(16, -27, 24, -18, 23, -5);
  ctx.bezierCurveTo(23, 10, 10, 22, 0, 25);
  ctx.bezierCurveTo(-10, 22, -23, 10, -23, -5);
  ctx.bezierCurveTo(-24, -18, -16, -27, 0, -27);
  ctx.closePath();
}

function stamp(ctx, kind) {
  ctx.save();
  ctx.translate(1, 3);
  ctx.fillStyle = '#ffffffc9';
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 1.75;
  ctx.lineCap = 'round';
  ctx.beginPath();
  switch (kind) {
    case 'heart':
      ctx.moveTo(0, 6);
      ctx.bezierCurveTo(-15, -4, -4, -11, 0, -5);
      ctx.bezierCurveTo(4, -11, 15, -4, 0, 6);
      ctx.fill();
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const angle = i * TAU / 10 - Math.PI / 2;
        const radius = i % 2 ? 3.3 : 7;
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      ctx.closePath();
      ctx.fill();
      break;
    case 'diamond':
      ctx.moveTo(0, -7);
      ctx.lineTo(5.5, 0);
      ctx.lineTo(0, 7);
      ctx.lineTo(-5.5, 0);
      ctx.fill();
      break;
    case 'ring':
      ctx.arc(0, 0, 5.3, 0, TAU);
      ctx.stroke();
      break;
    case 'moon':
      ctx.arc(0, 0, 6.5, -.9, 3.65);
      ctx.quadraticCurveTo(-2, 6, 4, -5);
      ctx.fill();
      break;
    case 'rainbow':
      for (const radius of [8, 5]) {
        ctx.beginPath();
        ctx.arc(0, 3, radius, Math.PI, TAU);
        ctx.stroke();
      }
      break;
  }
  ctx.restore();
}

function makeSprite(color, palette) {
  const sprite = document.createElement('canvas');
  sprite.width = 192;
  sprite.height = 210;
  const ctx = sprite.getContext('2d');
  ctx.scale(3, 3);
  ctx.translate(32, 32);

  ctx.fillStyle = '#20447929';
  ellipse(ctx, 2, 3, 24, 27);
  ctx.fill();
  const latex = ctx.createRadialGradient(-9, -16, 1, 1, 1, 36);
  latex.addColorStop(0, palette.light);
  latex.addColorStop(.48, palette.body);
  latex.addColorStop(.86, palette.shade);
  latex.addColorStop(1, palette.edge);
  ctx.fillStyle = latex;
  balloonPath(ctx);
  ctx.fill();
  ctx.save();
  ctx.clip();

  if (color === 'R') {
    const gradient = ctx.createLinearGradient(-19, -19, 19, 17);
    SPECTRUM.forEach((hue, index) => gradient.addColorStop(index / (SPECTRUM.length - 1), hue));
    ctx.fillStyle = gradient;
    ctx.globalAlpha = .92;
    ctx.fillRect(-25, -28, 50, 55);
    ctx.globalAlpha = 1;
    const shade = ctx.createRadialGradient(-9, -13, 1, -1, -4, 34);
    shade.addColorStop(0, '#fffbd7bd');
    shade.addColorStop(.57, '#ffffff08');
    shade.addColorStop(1, '#69377499');
    ctx.fillStyle = shade;
    ctx.fillRect(-25, -28, 50, 55);
  }

  const shine = ctx.createLinearGradient(-14, -21, 2, 4);
  shine.addColorStop(0, '#ffffffe8');
  shine.addColorStop(.53, '#ffffff61');
  shine.addColorStop(1, '#ffffff05');
  ctx.fillStyle = shine;
  ellipse(ctx, -10, -15, 6, 10, .8);
  ctx.fill();
  ctx.fillStyle = '#ffffffa0';
  ellipse(ctx, -16, -7, 2.2, 3.5, .3);
  ctx.fill();
  ctx.strokeStyle = '#ffffef6e';
  ctx.lineWidth = 1.15;
  ellipse(ctx, 0, -2, 20, 23);
  ctx.stroke();
  stamp(ctx, palette.symbol);
  ctx.restore();

  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = .9;
  balloonPath(ctx);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 23);
  ctx.lineTo(-4, 30);
  ctx.quadraticCurveTo(0, 32, 4, 30);
  ctx.closePath();
  ctx.fillStyle = palette.shade;
  ctx.fill();
  ctx.stroke();
  return sprite;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = new Image();
    this.backdrop.src = new URL('../assets/bg.jpg', import.meta.url);
    this.sprites = Object.fromEntries(Object.entries(PALETTE).map(([color, palette]) => [color, makeSprite(color, palette)]));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
    this.reset();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const cssScale = Math.min(rect.width / FIELD.width, rect.height / FIELD.height) || 1;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.scale = cssScale * dpr;
    this.offsetX = (this.canvas.width / this.scale - FIELD.width) / 2;
    this.offsetY = (this.canvas.height / this.scale - FIELD.height) / 2;
  }

  fromPointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (this.canvas.width / rect.width) / this.scale - this.offsetX,
      y: (event.clientY - rect.top) * (this.canvas.height / rect.height) / this.scale - this.offsetY,
    };
  }

  reset() {
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.reject = null;
    this.shake = 0;
  }

  consume(event) {
    const { type, x, y, balloons } = event;
    if (type === 'miss') {
      this.reject = { id: event.id, life: .36 };
      this.labels.push({ x, y: y - 20, text: 'Find a match', life: .7, total: .7, color: '#31506e', size: 15 });
      return;
    }
    if (type === 'escape') {
      this.scatter(x, y, [PALETTE[event.color].light], 4, 54);
      return;
    }
    if (type === 'charge' || type === 'victory') {
      const victory = type === 'victory';
      this.rings.push({ x, y, max: victory ? 155 : 55, life: .65, total: .65, color: '#fff5a1' });
      this.scatter(x, y, SPECTRUM, victory ? 43 : 18, victory ? 190 : 125);
      return;
    }

    const blast = type === 'blast';
    this.shake = Math.max(this.shake, blast ? .36 : balloons.length >= 4 ? .17 : 0);
    for (const balloon of balloons) {
      const palette = PALETTE[balloon.color];
      this.scatter(balloon.x, balloon.y, [palette.light, palette.body, '#fff5d5'], blast ? 8 : 10, blast ? 170 : 115);
      this.rings.push({ x: balloon.x, y: balloon.y, max: 30, life: .26, total: .26, color: palette.light });
    }
    if (blast) {
      this.rings.push({ x, y, max: RULES.blastRadius, life: .5, total: .5, color: '#ffffe5' });
      this.scatter(x, y, SPECTRUM, 27, 210);
    }
    this.labels.push({
      x, y: y - 17, text: '+' + event.points, life: .85, total: .85, color: '#fff8d8', size: blast ? 33 : 23,
    });
    if (event.combo > 1 || blast) {
      const text = blast ? 'RAINBOW BLAST' : event.combo + '× COMBO';
      this.labels.push({ x, y: y + 4, text, life: .76, total: .76, color: '#ffd079', size: 15 });
    }
    if (this.labels.length > 24) this.labels.splice(0, this.labels.length - 24);
  }

  scatter(x, y, colors, count, speed) {
    const amount = this.reduced.matches ? Math.ceil(count / 3) : count;
    for (let i = 0; i < amount; i++) {
      const angle = i / amount * TAU + Math.random() * .7;
      const force = speed * (.26 + Math.random() * .8);
      const life = .27 + Math.random() * .47;
      this.particles.push({
        x, y, dx: Math.cos(angle) * force, dy: Math.sin(angle) * force,
        color: colors[i % colors.length], size: 1.5 + Math.random() * 4, angle, life, total: life, kind: i % 3,
      });
    }
    if (this.particles.length > 520) this.particles.splice(0, this.particles.length - 520);
  }

  advance(dt) {
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.angle += dt * 5;
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 235 * dt;
    }
    for (const ring of this.rings) ring.life -= dt;
    for (const label of this.labels) {
      label.life -= dt;
      label.y -= (this.reduced.matches ? 8 : 38) * dt;
    }
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.rings = this.rings.filter(ring => ring.life > 0);
    this.labels = this.labels.filter(label => label.life > 0);
    this.shake = Math.max(0, this.shake - dt);
    if (this.reject && (this.reject.life -= dt) <= 0) this.reject = null;
  }

  render(game, clock, highlighted, keyboard) {
    const { ctx, canvas, scale, offsetX, offsetY } = this;
    const time = this.reduced.matches ? 0 : clock;
    const width = canvas.width / scale;
    const height = canvas.height / scale;
    ctx.setTransform(scale, 0, 0, scale, offsetX * scale, offsetY * scale);
    this.drawBackdrop(width, height, time);

    if (game.phase === 'title') {
      this.drawBouquet(time);
      return;
    }
    this.drawField(game, time, highlighted, keyboard);
    this.drawEffects();
  }

  drawBackdrop(width, height, time) {
    const { ctx, backdrop, offsetX, offsetY } = this;
    const x = -offsetX;
    const y = -offsetY;
    if (backdrop.complete && backdrop.naturalWidth) {
      const cover = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const imageWidth = backdrop.naturalWidth * cover;
      const imageHeight = backdrop.naturalHeight * cover;
      ctx.drawImage(backdrop, x + (width - imageWidth) / 2, y + (height - imageHeight) / 2, imageWidth, imageHeight);
    } else {
      const sky = ctx.createLinearGradient(0, y, 0, y + height);
      sky.addColorStop(0, '#63c9e3');
      sky.addColorStop(.58, '#c1f5ec');
      sky.addColorStop(.83, '#74d8d8');
      sky.addColorStop(1, '#ffd0a5');
      ctx.fillStyle = sky;
      ctx.fillRect(x, y, width, height);
    }

    const glow = ctx.createRadialGradient(207, 286, 22, 207, 365, 480);
    glow.addColorStop(0, '#fff8d769');
    glow.addColorStop(.60, '#fff5e417');
    glow.addColorStop(1, '#164d7b38');
    ctx.fillStyle = glow;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = '#ffffe5';
    for (let i = 0; i < 24; i++) {
      const px = (i * 137.5 + 17) % 400;
      const py = (i * 119.7 + 34 - time * (5 + i % 4) % 712 + 712) % 712;
      ctx.globalAlpha = .12 + .29 * (Math.sin(time * 1.7 + i * 3) + 1) / 2;
      sparkle(ctx, px, py, 1.2 + (i % 4) * .9);
    }
    ctx.globalAlpha = 1;
  }

  drawBouquet(time) {
    const { ctx } = this;
    const halo = ctx.createRadialGradient(201, 316, 10, 201, 316, 180);
    halo.addColorStop(0, '#fff8d4c9');
    halo.addColorStop(1, '#ffffff00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 145, FIELD.width, 355);
    BOUQUET.forEach(([x, y, scale, angle, color], index) => {
      const puffX = x + Math.sin(time * 1.25 + index) * 5;
      const puffY = y + Math.cos(time * 1.7 + index * .85) * 8;
      this.drawBalloon(color, puffX, puffY, scale, angle + Math.sin(time + index) * .055, 1, true);
    });
    ctx.fillStyle = '#fff7cb';
    for (const [i, x, y] of [[1, 113, 221], [2, 283, 215], [3, 28, 332], [4, 367, 334], [5, 150, 412], [6, 262, 409], [7, 207, 222]]) {
      sparkle(ctx, x, y, 6 + Math.sin(time * 2 + i) * 2.4);
    }
  }

  drawBalloon(color, x, y, scale, angle, opacity = 1, longTail = false) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    ctx.beginPath();
    ctx.moveTo(0, 29);
    ctx.bezierCurveTo(7, 37, -9, 40, longTail ? 3 : -2, longTail ? 60 : 42);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#274f778c';
    ctx.stroke();
    ctx.drawImage(this.sprites[color], -32, -32, 64, 70);
    ctx.restore();
  }

  drawField(game, time, highlighted, keyboard) {
    const { ctx } = this;
    const { escape, visibleBottom, width } = FIELD;
    ctx.save();
    if (!this.reduced.matches) ctx.translate(Math.sin(time * 94) * this.shake * 17, Math.cos(time * 82) * this.shake * 9);

    const field = ctx.createLinearGradient(0, escape, 0, visibleBottom);
    field.addColorStop(0, '#d5f9f336');
    field.addColorStop(.65, '#effff619');
    field.addColorStop(1, '#ecfffb00');
    ctx.fillStyle = field;
    ctx.beginPath();
    ctx.roundRect(14, escape - 3, width - 28, visibleBottom - escape + 3, 16);
    ctx.fill();
    ctx.beginPath();
    ctx.setLineDash([4, 5]);
    ctx.moveTo(25, escape);
    ctx.lineTo(width - 25, escape);
    ctx.strokeStyle = '#33627c85';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#315675';
    ctx.font = '800 9px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('R I S E   L I N E', 200, escape - 8);

    ctx.beginPath();
    ctx.rect(0, escape - 24, width, visibleBottom - escape + 24);
    ctx.clip();
    const selected = new Set(highlighted);
    for (const balloon of game.balloons) {
      if (balloon.y > visibleBottom + 33) continue;
      const { x, y } = game.position(balloon);
      const rainbow = balloon.color === 'R';
      const opacity = Math.max(0, Math.min(1, (visibleBottom + 18 - y) / 36));
      const tilt = Math.sin(time * 2 + balloon.id) * .11;
      const wobble = this.reject?.id === balloon.id ? Math.sin(this.reject.life * 62) * 7 * this.reject.life : 0;
      const marked = selected.has(balloon);
      if (rainbow || marked) {
        const glow = ctx.createRadialGradient(x, y, 12, x, y, 37);
        glow.addColorStop(0, rainbow ? '#fff188d9' : '#ffffffa6');
        glow.addColorStop(1, '#ffffff00');
        ctx.fillStyle = glow;
        ctx.fillRect(x - 37, y - 37, 74, 74);
      }
      this.drawBalloon(balloon.color, x + wobble, y, marked || rainbow ? 1.10 : 1, tilt, opacity);
      if (rainbow) {
        ctx.fillStyle = '#fffbe1';
        sparkle(ctx, x + 24, y - 18, 5 + Math.sin(time * 6) * 2);
        sparkle(ctx, x - 25, y + 13, 4);
      }
      if (keyboard?.id === balloon.id) {
        ellipse(ctx, x, y - 1, 29, 32);
        ctx.lineWidth = 2.1;
        ctx.strokeStyle = '#173951';
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawEffects() {
    const { ctx } = this;
    for (const ring of this.rings) {
      const progress = 1 - ring.life / ring.total;
      ctx.globalAlpha = .78 * (1 - progress);
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1 + 3 * (1 - progress);
      const radius = 4 + ring.max * progress;
      ellipse(ctx, ring.x, ring.y, radius, radius);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.globalAlpha = Math.min(1, p.life / p.total * 1.55);
      ctx.fillStyle = p.color;
      if (p.kind === 0) sparkle(ctx, 0, 0, p.size * 1.65);
      else if (p.kind === 1) ctx.fillRect(-p.size, -p.size * .45, p.size * 2, p.size * .9);
      else {
        ellipse(ctx, 0, 0, p.size * .53, p.size * .53);
        ctx.fill();
      }
      ctx.restore();
    }
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 3.2);
      ctx.font = '900 ' + label.size + 'px system-ui';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = label.color === '#31506e' ? '#fff3d9' : '#69364e';
      ctx.fillStyle = label.color;
      const x = Math.max(58, Math.min(FIELD.width - 58, label.x));
      ctx.strokeText(label.text, x, label.y);
      ctx.fillText(label.text, x, label.y);
    }
    ctx.globalAlpha = 1;
  }
}
