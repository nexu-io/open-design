import { FIELD, PALETTE } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, ...colors) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function halo(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ellipse(ctx, x, y, radius, radius, fill);
}

function polygon(ctx, x, y, radius, sides = 6, rotation = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + i / sides * TAU;
    ctx.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  }
  ctx.closePath();
}

function line(ctx, points, color, size = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

function ring(ctx, x, y, radius, color, thickness = 1, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = color;
  ctx.lineWidth = thickness;
  ctx.stroke();
}

function wing(ctx, side, flap) {
  ctx.save();
  ctx.scale(1, side);
  ctx.rotate(-.12 + flap * .18);
  ctx.scale(1, .88 + flap * .18);
  ctx.beginPath();
  ctx.moveTo(7, 2);
  ctx.bezierCurveTo(12, 10, 9, 28, -9, 33);
  ctx.bezierCurveTo(-26, 37, -28, 24, -15, 13);
  ctx.quadraticCurveTo(-4, 4, 7, 2);
  ctx.fillStyle = gradient(ctx, -12, 1, -8, 36, '#ad9fff8c', '#f3dcffdb', '#f8f0ff76');
  ctx.fill();
  ctx.strokeStyle = '#fff1ddbb';
  ctx.lineWidth = .8;
  ctx.stroke();
  line(ctx, [[2, 7], [-10, 18], [-19, 28]], '#fff5fcc7', .75);
  line(ctx, [[-10, 18], [-11, 29], [-15, 33]], '#fff5fc9c', .65);
  line(ctx, [[-10, 18], [-18, 20], [-24, 25]], '#fff5fc9c', .65);
  ctx.restore();
}

function bee(ctx, x, y, angle, size, time, hurt = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ellipse(ctx, 0, 5, 29, 20, '#160a2661');
  const flap = Math.sin(time * 37);
  wing(ctx, 1, flap);
  wing(ctx, -1, -flap);
  ctx.beginPath();
  ctx.moveTo(-34, 0);
  ctx.quadraticCurveTo(-24, -7, -19, -6);
  ctx.lineTo(-19, 6);
  ctx.quadraticCurveTo(-27, 6, -34, 0);
  ctx.fillStyle = '#ffe4a3';
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(8, -10);
  ctx.bezierCurveTo(-2, -20, -24, -14, -28, 0);
  ctx.bezierCurveTo(-24, 14, -2, 20, 8, 10);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, 0, -18, 0, 18, '#fff5ab', '#ffc548', '#ec7b27', '#822c29');
  ctx.fill();
  ctx.strokeStyle = '#4e2931';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.clip();
  for (const offset of [-16, -4]) {
    ctx.beginPath();
    ctx.moveTo(offset, -17);
    ctx.quadraticCurveTo(offset - 8, 1, offset - 2, 18);
    ctx.lineTo(offset + 5, 18);
    ctx.quadraticCurveTo(offset - 1, 0, offset + 7, -17);
    ctx.fillStyle = gradient(ctx, 0, -14, 0, 14, '#6c4350', '#302034', '#210f25');
    ctx.fill();
  }
  ellipse(ctx, -15, -7, 8, 2.2, '#fff5af86', -.23);
  ctx.restore();

  for (const side of [-1, 1]) {
    line(ctx, [[11, side * 8], [19, side * 13], [25, side * 13]], '#44263c', 2.8);
    line(ctx, [[16, side * 11], [20, side * 13], [25, side * 13]], '#f9c777', .9);
    ellipse(ctx, 25, side * 13, 2, 2, '#ffda7e');
  }
  ellipse(ctx, 10, 0, 13.6, 13.3, '#4a2739');
  ellipse(ctx, 10.4, -.8, 12.6, 11.8, gradient(ctx, 3, -13, 19, 12, '#fff5bb', hurt ? '#ff6f75' : '#ffba47', '#b45630'));
  ellipse(ctx, 6.4, -7.6, 6.3, 2.4, '#fff1ab', -.4);
  for (const side of [-1, 1]) {
    ellipse(ctx, 16, side * 5.5, 5.15, 3.65, '#54294a', side * .19);
    ellipse(ctx, 16.8, side * 5.5, 4.1, 2.65, '#211428', side * .19);
    ellipse(ctx, 18.1, side * 5.5 - 1, 1.5, .85, '#fff8e6');
  }
  ctx.restore();
}

function backdrop(image, title) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = gradient(ctx, 0, 0, W * .3, H, '#231731', '#43314d', '#9b4f4e', '#dc8a4f');
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.fillStyle = title
    ? gradient(ctx, 0, 0, 0, H, '#140f2b47', '#23153462', '#63364848')
    : gradient(ctx, 0, 0, 0, H, '#121024cc', '#251833c9', '#31172be8');
  ctx.fillRect(0, 0, W, H);

  for (let row = -1; row < 15; row++) {
    for (let col = -1; col < 10; col++) {
      const cx = col * 65 + (row % 2) * 32.5;
      const cy = row * 56;
      const edge = Math.abs(cx - W / 2) / (W / 2);
      polygon(ctx, cx, cy, 33);
      ctx.fillStyle = (row * 7 + col * 11) % 9 === 0 ? '#ffd58417' : '#2a173712';
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 206, 146, ${(title ? .045 : .078) + edge * .05})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  const vignette = ctx.createRadialGradient(W / 2, H / 2, 175, W / 2, H / 2, 445);
  vignette.addColorStop(0, '#160b1d00');
  vignette.addColorStop(1, '#100c1bc9');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.banner = null;
    this.image = new Image();
    this.image.onload = () => this.buildBackdrops();
    this.image.src = './assets/bg.jpg';
    this.buildBackdrops();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
  }

  buildBackdrops() {
    this.scenes = [backdrop(this.image, false), backdrop(this.image, true)];
  }

  resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const box = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(box.width * ratio));
    this.canvas.height = Math.max(1, Math.round(box.height * ratio));
  }

  clear() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.shake = 0;
    this.banner = null;
  }

  burst(x, y, color, count, speed, direction) {
    for (let i = 0; i < count && this.particles.length < 260; i++) {
      const angle = direction === undefined ? Math.random() * TAU : direction + (Math.random() - .5) * 1.6;
      const velocity = speed * (.28 + Math.random() * .72);
      const life = .18 + Math.random() * .37;
      this.particles.push({ x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, life, max: life, color, size: 1.2 + Math.random() * 3 });
    }
  }

  events(events) {
    for (const event of events) {
      const { x, y, text, type } = event;
      switch (type) {
        case 'fire': this.burst(x, y, PALETTE.gold, 4, 100, event.angle); break;
        case 'hit': this.burst(x, y, event.color, 5, 80); break;
        case 'defeat':
          this.burst(x, y, event.color, 13, 150);
          this.burst(x, y, PALETTE.gold, 5, 110);
          this.labels.push({ x, y, text: event.combo >= 3 ? text + '  ×' + event.combo : text, life: .85 });
          this.shake = Math.max(this.shake, 1.8);
          break;
        case 'collect': this.burst(x, y, PALETTE.cyan, 6, 95); break;
        case 'hurt':
        case 'loss':
          this.burst(x, y, '#ff8587', 22, 185);
          this.shake = 8;
          break;
        case 'upgrade':
        case 'level': this.burst(x, y, PALETTE.cyan, 20, 160); break;
        case 'wave': this.banner = { text, life: 1.55 }; break;
        case 'win': this.burst(x, y, PALETTE.gold, 42, 240); break;
      }
    }
  }

  frame(dt, time, game, stick) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    const title = game.phase === 'title';
    const motionTime = this.reducedMotion.matches ? 0 : time;
    ctx.drawImage(this.scenes[Number(title)], 0, 0);
    this.embers(motionTime, title);
    if (title) {
      this.title(motionTime, game.stage.accent);
      return;
    }
    this.field(game.stage.accent);
    ctx.save();
    if (!this.reducedMotion.matches && this.shake > .1) {
      ctx.translate(Math.sin(time * 91) * this.shake, Math.cos(time * 81) * this.shake * .57);
    }
    this.shake *= Math.exp(-dt * 16);
    this.actors(motionTime, game);
    this.effects(dt);
    ctx.restore();
    if (stick && game.phase === 'playing') this.stick(stick);
    if (this.banner && this.banner.life > 0) {
      this.banner.life -= dt;
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.banner.life * 2.5);
      halo(ctx, W / 2, 289, 96, '#26132d9c');
      ctx.font = '900 italic 29px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = PALETTE.light;
      ctx.fillText(this.banner.text, W / 2, 300);
      ctx.restore();
    }
  }

  embers(time, title) {
    const ctx = this.ctx;
    for (let i = 0; i < 36; i++) {
      const y = H - ((i * 61 + time * (10 + i % 6)) % H);
      const x = 10 + (i * 127 % 430) + Math.sin(i + time * .55) * 12;
      const alpha = .16 + (Math.sin(i * 2 + time * 1.6) + 1) * .22;
      ctx.globalAlpha = alpha;
      const r = i % 7 === 0 ? 2.5 : 1.25;
      ellipse(ctx, x, y, r, r, i % 6 === 0 ? '#f2a7f8' : title ? '#ffda96' : '#c7a2a8');
    }
    ctx.globalAlpha = 1;
  }

  title(time, accent) {
    const ctx = this.ctx;
    const x = W / 2;
    const y = 365;
    halo(ctx, x, y, 182, '#ffab647a');
    polygon(ctx, x, y, 134, 6, Math.PI / 6);
    ctx.fillStyle = '#2d1e4457';
    ctx.fill();
    ctx.strokeStyle = '#ffca816f';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ring(ctx, x, y, 114, '#ffcf8c38');
    ring(ctx, x, y, 105, '#ffe7aa4d');
    ring(ctx, x, y, 117, accent, 1.6, time * .28, time * .28 + .85);
    ring(ctx, x, y, 117, accent, 1.6, time * .28 + Math.PI, time * .28 + Math.PI + .85);
    for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12;
      const r = i % 2 ? 122 : 132;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      polygon(ctx, px, py, i % 2 ? 2 : 4, 4, 0);
      ctx.fillStyle = i % 2 ? '#ffdea66d' : accent;
      ctx.fill();
    }
    const drift = Math.sin(time * 1.75) * 7;
    bee(ctx, x, y + drift, -.48 + Math.sin(time * 1.3) * .09, 3.46, time);
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4 + time * (.45 + i % 3 * .12);
      const r = 82 + (i * 17 % 58);
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r * .86;
      halo(ctx, px, py, 8, '#fff0a66f');
      polygon(ctx, px, py, 2.8, 4, 0);
      ctx.fillStyle = '#fff1bf';
      ctx.fill();
    }
  }

  field(accent) {
    const ctx = this.ctx;
    const { left, top, right, bottom } = FIELD;
    const edge = 13;
    const corners = [[left, top, 1, 1], [right, top, -1, 1], [right, bottom, -1, -1], [left, bottom, 1, -1]];
    ctx.save();
    ctx.globalAlpha = .22;
    ctx.strokeStyle = accent;
    ctx.strokeRect(left, top, right - left, bottom - top);
    ctx.globalAlpha = .75;
    for (const [x, y, dx, dy] of corners) line(ctx, [[x, y + edge * dy], [x, y], [x + edge * dx, y]], accent, 2);
    ctx.restore();
  }

  actors(time, game) {
    const ctx = this.ctx;
    for (const orb of game.orbs.items) {
      const pulse = 1 + Math.sin(time * 5 + orb.x * .04) * .14;
      halo(ctx, orb.x, orb.y, orb.radius * 3.3, '#58ffe488');
      polygon(ctx, orb.x, orb.y, orb.radius * pulse, 6, time * .6);
      ctx.fillStyle = gradient(ctx, orb.x, orb.y - 6, orb.x + 3, orb.y + 6, '#e0fff7', '#7bffe7', '#228c99');
      ctx.fill();
      ellipse(ctx, orb.x - 1.6, orb.y - 2, 1.75, 1.5, '#f0fff6');
    }
    for (const enemy of game.enemies.items) this.enemy(enemy, time);
    for (const shot of game.shots.items) {
      ctx.save();
      ctx.translate(shot.x, shot.y);
      ctx.rotate(shot.angle);
      const r = shot.radius;
      ellipse(ctx, -r, 0, r * 4, r * 1.3, gradient(ctx, -r * 4, 0, r * 2, 0, '#ff8d2500', '#ffa63fa0', '#ffd15b'));
      ellipse(ctx, 0, 0, r * 1.5, r * .8, '#fff0a1');
      ellipse(ctx, r * .5, -r * .18, r * .64, r * .29, '#fffdf2');
      ctx.restore();
    }
    const p = game.player;
    if (game.aim) {
      const { x, y } = game.aim;
      ring(ctx, x, y, 10, '#ffdf9a96', 1.2);
      ellipse(ctx, x, y, 1.9, 1.9, '#ffe8af');
    }
    if (p.hp > 0) {
      halo(ctx, p.x, p.y, 43, '#ffbe5973');
      if (p.invulnerable > 0) ring(ctx, p.x, p.y, 27, '#ffb386a3', 1.6);
      bee(ctx, p.x, p.y, p.angle, .86, time, p.invulnerable > .62);
    }
  }

  enemy(enemy, time) {
    const ctx = this.ctx;
    const { x, y, angle, radius: r, info, entry, flash } = enemy;
    if (entry > 0) {
      halo(ctx, x, y, r * 2.1, info.mid + '92');
      ring(ctx, x, y, r + entry * 31, info.light, 1.2, time * 4, time * 4 + 5.25);
      ctx.globalAlpha = .42;
    }
    if (info.dash && enemy.dashClock < .5) {
      ring(ctx, x, y, r + 5, '#ffc589', 1.7);
      line(ctx, [[x, y], [x + Math.cos(angle) * r * 3.5, y + Math.sin(angle) * r * 3.5]], '#ffab727d', 1.2);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const flap = Math.sin(time * 22 + x) * .18;
    ellipse(ctx, 0, 3, r * 1.28, r, '#160c226e');
    if (enemy.type === 'husk') {
      for (const side of [-1, 1]) {
        for (const leg of [-.56, 0, .54]) {
          line(ctx, [[leg * r, side * r * .42], [(leg - .24) * r, side * r * .94], [(leg - .55) * r, side * r * 1.03]], info.mid, 2.5);
        }
      }
    } else {
      for (const side of [-1, 1]) {
        ellipse(ctx, -r * .28, side * r * .77, r * .79, r * .32, info.light + '7b', side * (.55 + flap));
        ellipse(ctx, -r * .4, side * r * .84, r * .52, r * .12, '#ffedfb58', side * (.55 + flap));
      }
    }
    ellipse(ctx, -r * .12, 0, r * 1.12, r * .79, info.dark);
    ellipse(ctx, -r * .19, -r * .04, r * 1.02, r * .68,
      flash > 0 ? '#fff0d2' : gradient(ctx, 0, -r, r * .24, r, info.light, info.mid, info.dark));
    line(ctx, [[-r * .84, 0], [r * .26, 0]], info.dark + 'bf', 1.4);
    ellipse(ctx, -r * .45, -r * .34, r * .32, r * .115, '#fff2ee80');
    ellipse(ctx, r * .61, 0, r * .43, r * .52, info.dark);
    for (const side of [-1, 1]) {
      line(ctx, [[r * .78, side * r * .29], [r * 1.16, side * r * .58]], info.light, 1.15);
      ellipse(ctx, r * .76, side * r * .21, r * .16, r * .105, info.light, side * .2);
    }
    if (enemy.type === 'monarch') {
      polygon(ctx, -r * .31, 0, r * .37, 4, 0);
      ctx.fillStyle = '#ffdc87';
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    if (enemy.hp < enemy.maxHp && r >= 16) {
      ctx.fillStyle = '#190e22';
      ctx.fillRect(x - r, y - r - 7, r * 2, 3);
      ctx.fillStyle = info.light;
      ctx.fillRect(x - r, y - r - 7, r * 2 * enemy.hp / enemy.maxHp, 3);
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = p.life / p.max;
      ellipse(ctx, p.x, p.y, p.size, p.size * .61, p.color, Math.atan2(p.vy, p.vx));
    }
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const label = this.labels[i];
      label.life -= dt;
      if (label.life <= 0) {
        this.labels.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.textAlign = 'center';
      ctx.font = '900 18px system-ui';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#32162d';
      ctx.fillStyle = '#ffe79a';
      const y = label.y - 11 - (1 - label.life) * 42;
      ctx.strokeText(label.text, label.x, y);
      ctx.fillText(label.text, label.x, y);
    }
    ctx.globalAlpha = 1;
  }

  stick({ x, y, dx, dy, active }) {
    const ctx = this.ctx;
    ellipse(ctx, x, y, 39, 39, '#21162ca3');
    ring(ctx, x, y, 39, '#ffd4916d', 1.5);
    ring(ctx, x, y, 29, '#ffd49128');
    ellipse(ctx, x + dx * 30, y + dy * 30, 16, 16, active ? '#ffc677be' : '#ffd99969');
    ring(ctx, x + dx * 30, y + dy * 30, 16, '#ffebaf9c');
  }
}
