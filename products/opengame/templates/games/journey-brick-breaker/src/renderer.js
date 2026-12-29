import { COLORS, FIELD, POWERS, RULES } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = 2 * Math.PI;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function linear(ctx, x, y, endX, endY, stops) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  return gradient;
}

function shape(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function disk(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function diamond(ctx, x, y, w, h, fill) {
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x - w, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function cloudPath(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(-94, 8);
  ctx.bezierCurveTo(-70, 5, -66, -1, -48, -1);
  ctx.bezierCurveTo(-54, -15, -32, -25, -19, -17);
  ctx.bezierCurveTo(-13, -39, 20, -34, 26, -14);
  ctx.bezierCurveTo(45, -22, 61, -9, 57, -2);
  ctx.quadraticCurveTo(79, -4, 88, 6);
  ctx.quadraticCurveTo(69, 17, 33, 15);
  ctx.quadraticCurveTo(10, 22, -22, 15);
  ctx.quadraticCurveTo(-65, 16, -94, 8);
  ctx.closePath();
  ctx.restore();
}

function mountains(ctx, base, points, top, bottom) {
  const pitch = W / (points.length - 1);
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, base + points[0]);
  for (let index = 1; index < points.length; index++) {
    const x = index * pitch;
    const previous = base + points[index - 1];
    const y = base + points[index];
    ctx.bezierCurveTo(x - pitch * .65, previous, x - pitch * .32, y, x, y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, 0, base - 120, 0, H, [[0, top], [1, bottom]]);
  ctx.fill();
}

function seal(ctx, brick) {
  const { x, y, color, hp } = brick;
  const w = RULES.brickWidth;
  const h = RULES.brickHeight;
  const [light, middle, dark] = COLORS[color];
  const damaged = color === 'A' && hp === 1;
  shape(ctx, x, y + 3, w, h, 5, '#0e071baf');
  shape(ctx, x, y, w, h, 5,
    linear(ctx, 0, y, 0, y + h, [[0, light], [.19, middle], [.62, middle], [1, dark]]), dark);
  shape(ctx, x + 2, y + 2, w - 4, h - 5, 3, '#ffefcf09', '#fff3d73c');
  shape(ctx, x + 6, y + 2, w - 12, 1.3, .65, '#fff4d4ae');
  const cx = x + w / 2;
  const cy = y + h / 2;
  diamond(ctx, cx, cy, 7, 6, dark);
  diamond(ctx, cx, cy - .5, color === 'A' ? 4.5 : 2.4, 3.2, light);
  if (brick.drop) {
    disk(ctx, x + w - 7, cy, 2.1, '#fff6cb');
    disk(ctx, x + 7, cy, 2.1, '#fff6cb');
  }
  if (damaged) {
    ctx.beginPath();
    ctx.moveTo(x + 28, y + 1);
    ctx.lineTo(x + 25, y + 7);
    ctx.lineTo(x + 31, y + 11);
    ctx.lineTo(x + 27, y + 19);
    ctx.strokeStyle = '#4a294f';
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = document.createElement('canvas');
    this.background.width = W * 2;
    this.background.height = H * 2;
    this.backgroundImage = new Image();
    this.backgroundImage.onload = () => this.paintBackground();
    this.backgroundImage.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.trails = new Map();
    this.shake = 0;
    this.time = 0;
    this.stars = Array.from({ length: 45 }, (_, i) => ({
      x: 20 + ((i * 101.47) % (W - 40)), y: 70 + ((i * 71.81) % 540), phase: i * 2.19,
    }));
    this.paintBackground();
    this.resize();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(bounds.width * dpr));
    const height = Math.max(1, Math.round(bounds.height * dpr));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  paintBackground() {
    const ctx = this.background.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#291735'], [.48, '#4f2e53'], [1, '#151328']]);
    ctx.fillRect(0, 0, W, H);
    const image = this.backgroundImage;
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.globalAlpha = .27;
      ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = glow(ctx, W / 2, 241, 305, '#c56c7957');
    ctx.fillRect(0, 0, W, H);
    mountains(ctx, 486, [42, 10, -34, -112, -50, -18, -79, -93, -50, -37, -94, -66, -19, 35], '#74466388', '#2f254b');
    mountains(ctx, 533, [-16, -82, -55, -24, -43, 21, 18, 22, -15, -34, -11, -63, -95, -68], '#462d55cf', '#181833');
    for (const [x, y, scale] of [[0, 483, .94], [254, 507, 1.36], [386, 467, .82]]) {
      cloudPath(ctx, x, y, scale);
      ctx.fillStyle = linear(ctx, 0, y - 32, 0, y + 24, [[0, '#e5a1a743'], [1, '#814f7850']]);
      ctx.fill();
    }
    mountains(ctx, 582, [-37, -46, -6, 13, -4, 17, 25, 11, 30, -6, 3, -14, -47, -21], '#242341dc', '#151327');
    ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#100c1d96'], [.18, '#100c1d00'], [.8, '#17112300'], [1, '#110c1ee0']]);
    ctx.fillRect(0, 0, W, H);

    ctx.lineWidth = 1;
    shape(ctx, 8, 8, W - 16, H - 16, 18, 'transparent', '#fac07c49');
    for (const x of [15, W - 15]) {
      ctx.beginPath();
      ctx.moveTo(x, 99);
      ctx.lineTo(x, 635);
      ctx.strokeStyle = linear(ctx, 0, 99, 0, 635, [[0, '#fac07c13'], [.36, '#fac07c42'], [.85, '#fac07c34'], [1, '#fac07c00']]);
      ctx.stroke();
      diamond(ctx, x, 105, 2, 4, '#e3a86b');
    }
    diamond(ctx, W / 2, 690, 4, 3, '#e3a86b79');
  }

  resetEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.trails.clear();
    this.shake = 0;
  }

  react(event) {
    const { type, x, y } = event;
    const color = COLORS[event.color]?.[0] ?? POWERS[event.power]?.color ?? '#ffdc91';
    if (type === 'break') {
      this.popups.push({ x, y, color, age: 0, text: event.combo >= 2 ? '+' + event.points + '  ×' + event.combo : '+' + event.points });
      this.shake = Math.min(5, this.shake + (event.combo >= 3 ? 2.4 : 1.1));
    }
    if (type === 'power') this.popups.push({ x, y: y - 20, color, age: 0, text: POWERS[event.power].name });
    if (type === 'miss') this.shake = 4;
    const counts = { break: 15, chip: 8, paddle: 7, wall: 3, launch: 9, power: 22, ward: 18, miss: 18, victory: 54 };
    const count = counts[type] || 0;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 24 + Math.random() * 110;
      this.particles.push({
        x: x ?? W / 2 + (Math.random() - .5) * 220, y: y ?? 230 + Math.random() * 210,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        life: .29 + Math.random() * .45, age: 0, size: 1 + Math.random() * 3, angle, color,
      });
    }
    if (this.particles.length > 250) this.particles.splice(0, this.particles.length - 250);
  }

  drawTitle(ctx, time) {
    const x = W / 2;
    const y = 200;
    ctx.fillStyle = glow(ctx, x, y, 143, '#ffae7080');
    ctx.fillRect(x - 143, y - 143, 286, 286);
    disk(ctx, x, y, 87, linear(ctx, 0, y - 87, 0, y + 87, [[0, '#ffd59c'], [.46, '#eea06e'], [1, '#9b4c69']]));
    for (const radius of [88, 99, 109]) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.strokeStyle = radius === 88 ? '#fff0afbe' : '#ffd99550';
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(time * .13);
    for (let i = 0; i < 8; i++) {
      ctx.rotate(TAU / 8);
      diamond(ctx, 109, 0, 4, 2, i % 2 ? '#fac785a2' : '#fff0b9');
    }
    ctx.restore();

    for (const [cloudX, cloudY, scale, ink] of [
      [84, 250, .74, '#6d486f'], [312, 240, .75, '#98617d'], [151, 277, .98, '#db8e90'], [297, 277, .87, '#b4718b'],
    ]) {
      cloudPath(ctx, cloudX + Math.sin(time * .75 + cloudX) * 8, cloudY, scale);
      ctx.fillStyle = linear(ctx, 0, cloudY - 28, 0, cloudY + 20, [[0, '#ffd3a7'], [.7, ink], [1, '#503252']]);
      ctx.fill();
      ctx.strokeStyle = '#ffdbb05d';
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(x, y + Math.sin(time * 1.7) * 4);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const band = new Path2D();
    band.moveTo(-78, 11);
    band.bezierCurveTo(-85, -13, -69, -30, -53, -24);
    band.bezierCurveTo(-35, -17, -45, 4, -56, -3);
    band.bezierCurveTo(-63, -7, -57, -14, -52, -10);
    band.moveTo(-78, 11);
    band.quadraticCurveTo(-61, 43, 0, 30);
    band.quadraticCurveTo(61, 43, 78, 11);
    band.bezierCurveTo(85, -13, 69, -30, 53, -24);
    band.bezierCurveTo(35, -17, 45, 4, 56, -3);
    band.bezierCurveTo(63, -7, 57, -14, 52, -10);
    const bandGold = linear(ctx, 0, -30, 0, 44, [[0, '#fff0ba'], [.27, '#ffe3a2'], [.55, '#edaa55'], [.84, '#ffdb89'], [1, '#c8844b']]);
    ctx.shadowColor = '#4d244c';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.lineWidth = 16;
    ctx.strokeStyle = '#71374e';
    ctx.stroke(band);
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.lineWidth = 11;
    ctx.strokeStyle = bandGold;
    ctx.stroke(band);
    ctx.translate(0, -2.4);
    ctx.strokeStyle = '#fff4cda1';
    ctx.lineWidth = 2;
    ctx.stroke(band);
    ctx.translate(0, 2.4);
    diamond(ctx, 0, 23, 19, 25, '#683650');
    diamond(ctx, 0, 21, 16, 22, bandGold);
    diamond(ctx, 0, 20, 10, 14, linear(ctx, 0, 6, 0, 34, [[0, '#ffe8c8'], [.24, '#fa8b86'], [1, '#a6345b']]));
    diamond(ctx, -2, 14, 3, 5, '#fff4d3');
    diamond(ctx, 0, -31, 5, 9, '#fff2bc');
    for (const side of [-1, 1]) {
      diamond(ctx, side * 34, 22, 3, 5, '#ffe6aa');
      diamond(ctx, side * 81, -40, 3.5, 6, '#ffe6aa');
    }
    ctx.restore();
  }

  drawPaddle(ctx, game, time) {
    const x = game.x;
    const y = RULES.paddleY;
    const w = game.width;
    ctx.fillStyle = glow(ctx, x, y + 12, w * .92, '#68ffd345');
    ctx.fillRect(x - w, y - 26, w * 2, 88);
    ctx.save();
    ctx.translate(x, y + 9);
    ctx.scale(w / 182, .54);
    cloudPath(ctx, 0, 0, 1);
    ctx.shadowColor = '#070c21';
    ctx.shadowOffsetY = 7;
    ctx.shadowBlur = 12;
    ctx.fillStyle = linear(ctx, 0, -27, 0, 18, [[0, '#fff6d5'], [.35, '#bcfce6'], [.65, '#64cfbd'], [1, '#4178a3']]);
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#defee4';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
    shape(ctx, x - w * .41, y - 1, w * .82, 3, 1.5, '#ffefba');
    diamond(ctx, x, y + 8, 5, 5, '#fff3bd');
    if (game.ward) {
      const wardY = y + 30;
      ctx.strokeStyle = linear(ctx, FIELD.left, wardY, FIELD.right, wardY,
        [[0, '#fff1a700'], [.22, '#ffe192'], [.5, '#fff5c4'], [.78, '#ffe192'], [1, '#fff1a700']]);
      ctx.lineWidth = 2 + Math.sin(time * 5) * .5;
      ctx.beginPath();
      ctx.moveTo(FIELD.left, wardY + 5);
      ctx.quadraticCurveTo(W / 2, wardY - 5, FIELD.right, wardY + 5);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  drawOrb(ctx, ball, moving, time) {
    let trail = this.trails.get(ball);
    if (!trail) {
      trail = [];
      this.trails.set(ball, trail);
    }
    if (moving && ball.served && time - (trail[0]?.time ?? -1) >= .016) {
      trail.unshift({ x: ball.x, y: ball.y, time });
      if (trail.length > 8) trail.pop();
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      const alpha = Math.max(0, 1 - (time - trail[i].time) * 9) * .5;
      ctx.globalAlpha = alpha;
      disk(ctx, trail[i].x, trail[i].y, 5.7 - i * .52, '#ffba77');
    }
    ctx.globalAlpha = 1;
    disk(ctx, ball.x, ball.y, 21, glow(ctx, ball.x, ball.y, 21, '#ffb66fb6'));
    disk(ctx, ball.x, ball.y, RULES.radius, linear(ctx, ball.x - 3, ball.y - 5, ball.x + 4, ball.y + 5, [[0, '#ffffef'], [.42, '#ffe7a3'], [1, '#ef8d54']]));
    disk(ctx, ball.x - 2, ball.y - 2.5, 1.8, '#fffef0');
  }

  drawScroll(ctx, scroll, time) {
    const { x, y, power } = scroll;
    const color = POWERS[power].color;
    disk(ctx, x, y, 22, glow(ctx, x, y, 22, color + '72'));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(time * 5 + x) * .16);
    shape(ctx, -8, -8, 16, 16, 2, linear(ctx, 0, -8, 0, 8, [[0, '#fff1c6'], [1, '#b6806c']]), '#613b58');
    shape(ctx, -10, -9, 20, 3, 1.5, color);
    shape(ctx, -10, 6, 20, 3, 1.5, color);
    if (power === 'echo') {
      disk(ctx, -2.4, 0, 2.4, '#6b4264');
      disk(ctx, 2.4, 0, 2.1, '#b67b98');
    } else if (power === 'ward') diamond(ctx, 0, 0, 3, 4, '#6b4264');
    else shape(ctx, -4, -1.5, 8, 3, 1.5, '#6b4264');
    ctx.restore();
  }

  drawEffects(ctx, dt) {
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 90 * dt;
      ctx.globalAlpha = Math.max(0, 1 - particle.age / particle.life);
      diamond(ctx, particle.x, particle.y, particle.size * .75, particle.size, particle.color);
    }
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    ctx.font = '800 13px system-ui';
    ctx.textAlign = 'center';
    for (const popup of this.popups) {
      popup.age += dt;
      ctx.globalAlpha = Math.max(0, 1 - popup.age / .85);
      ctx.fillStyle = popup.color;
      ctx.shadowColor = '#110d23';
      ctx.shadowBlur = 5;
      ctx.fillText(popup.text, Math.min(W - 48, Math.max(48, popup.x)), popup.y - 9 - popup.age * 44);
    }
    this.popups = this.popups.filter(popup => popup.age < .85);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const paused = game.phase === 'paused';
    if (!paused) this.time += dt;
    const time = this.time;
    const ambient = reducedMotion.matches ? 0 : time;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.background, 0, 0, W, H);
    for (const star of this.stars) {
      const shimmer = .33 + Math.sin(ambient * 1.4 + star.phase) * .24;
      ctx.globalAlpha = shimmer;
      diamond(ctx, star.x + Math.sin(ambient * .28 + star.phase) * 6, star.y, 1.3, 2.1, '#ffdc9c');
    }
    ctx.globalAlpha = 1;
    if (game.phase === 'title') {
      this.drawTitle(ctx, ambient);
      return;
    }
    ctx.fillStyle = '#0e0a1c44';
    ctx.fillRect(16, FIELD.top, W - 32, 546);
    ctx.strokeStyle = '#eeb9834f';
    ctx.beginPath();
    ctx.moveTo(FIELD.left, FIELD.top);
    ctx.lineTo(FIELD.right, FIELD.top);
    ctx.stroke();
    diamond(ctx, W / 2, FIELD.top, 4, 3, '#e3a86ba9');

    ctx.save();
    if (!reducedMotion.matches && this.shake > 0.03) {
      ctx.translate(Math.sin(time * 99) * this.shake, Math.cos(time * 87) * this.shake * .55);
      this.shake *= Math.exp(-dt * 17);
    }
    for (const brick of game.bricks) if (brick.hp) seal(ctx, brick);
    for (const scroll of game.scrolls) this.drawScroll(ctx, scroll, ambient);
    this.drawPaddle(ctx, game, ambient);
    for (const ball of game.balls) this.drawOrb(ctx, ball, !paused, time);
    for (const ball of this.trails.keys()) if (!game.balls.includes(ball)) this.trails.delete(ball);
    this.drawEffects(ctx, paused ? 0 : dt);
    ctx.restore();
  }
}
