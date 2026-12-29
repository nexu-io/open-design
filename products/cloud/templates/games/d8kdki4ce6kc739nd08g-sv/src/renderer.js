import { COLORS, HOLES, TARGET, VIEW, formatPoints } from './config.js';
import { exposure } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.hammers = [];
    this.shake = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
    this.ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
  }

  linear(y0, y1, colors) {
    const fill = this.ctx.createLinearGradient(0, y0, 0, y1);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  ellipse(x, y, rx, ry, fill, angle = 0) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, angle, 0, TAU);
    c.fillStyle = fill;
    c.fill();
  }

  round(x, y, w, h, radius, fill) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fillStyle = fill;
    c.fill();
  }

  star(x, y, size, color, angle = 0) {
    const c = this.ctx;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = angle + i * Math.PI / 4;
      const length = i % 2 ? size * 0.29 : size;
      c.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length);
    }
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  backdrop(time) {
    const c = this.ctx;
    c.fillStyle = this.linear(0, H, ['#144852', '#3b9c9d', '#f4cb8d']);
    c.fillRect(0, 0, W, H);
    if (this.bg.naturalWidth) {
      const scale = Math.max(W / this.bg.naturalWidth, H / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      c.drawImage(this.bg, (W - w) / 2, (H - h) / 2, w, h);
    }
    c.fillStyle = this.linear(0, H, [
      'rgba(4,28,36,.87)', 'rgba(9,57,63,.53)', 'rgba(11,80,73,.23)', 'rgba(5,36,44,.79)',
    ]);
    c.fillRect(0, 0, W, H);
    const shade = c.createRadialGradient(195, 350, 80, 195, 350, 340);
    shade.addColorStop(0, '#092b3300');
    shade.addColorStop(1, '#09222a77');
    c.fillStyle = shade;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 21; i++) {
      const x = (i * 73 + 17) % W;
      const y = 92 + (i * 97 + 15) % 555 + Math.sin(time * 1.4 + i) * 6;
      c.globalAlpha = 0.25 + 0.23 * Math.sin(time * 1.7 + i);
      const size = i % 5 === 0 ? 4 : 1.35;
      this.star(x, y, size, COLORS.cream);
    }
    c.globalAlpha = 1;
  }

  grass(x, y, angle, size) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(size, size);
    for (const [bend, length, color] of [[-24, 24, '#398774'], [18, 27, '#57ae76'], [-4, 35, '#87c685']]) {
      c.beginPath();
      c.moveTo(0, 1);
      c.quadraticCurveTo(bend * 0.18 - 7, -length * 0.65, bend, -length);
      c.quadraticCurveTo(bend * 0.64 + 6, -length * 0.35, 0, 1);
      c.fillStyle = color;
      c.fill();
    }
    c.restore();
  }

  hole(x, y) {
    this.ellipse(x, y + 8, 47, 24, '#6b342b38');
    this.ellipse(x, y + 3, 47, 22, this.linear(y - 18, y + 25, ['#ab633f', '#fac783', '#c17b50']));
    this.ellipse(x, y - 2, 44, 19.5, this.linear(y - 22, y + 17, ['#ffe3a9', '#f5b574', '#bd744e']));
    this.ellipse(x, y - 1, 37, 14, this.linear(y - 15, y + 13, ['#371e21', '#693827', '#9a5d3a']));
    this.ellipse(x - 20, y + 14, 9, 1.5, '#ffebba9c', 0.22);
  }

  lip(x, y) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x - 43, y + 2);
    c.bezierCurveTo(x - 26, y + 15, x + 26, y + 17, x + 43, y + 2);
    c.bezierCurveTo(x + 42, y + 26, x - 42, y + 29, x - 43, y + 2);
    c.fillStyle = this.linear(y + 5, y + 23, ['#ffeead', '#e9a064', '#ac6748']);
    c.fill();
    this.ellipse(x - 22, y + 13, 9, 1.2, '#fff0bf', 0.23);
  }

  crown() {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(-19, -62);
    c.lineTo(-24, -83);
    c.lineTo(-11, -76);
    c.lineTo(0, -90);
    c.lineTo(11, -76);
    c.lineTo(24, -83);
    c.lineTo(19, -62);
    c.quadraticCurveTo(0, -57, -19, -62);
    c.fillStyle = this.linear(-89, -59, ['#fff2a9', '#ffd257', '#d97e26']);
    c.strokeStyle = '#8a492e';
    c.lineWidth = 2.2;
    c.stroke();
    c.fill();
    this.star(0, -73, 6, '#f2686d');
    for (const [x, y] of [[-24, -83], [0, -90], [24, -83]]) this.ellipse(x, y, 3, 3, '#fff4b7');
  }

  mouse(x, y, size, kind, time, spent = false, mascot = false) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(size, size);
    const royal = kind === 'crown';
    const fur = royal ? COLORS.royal : COLORS.mouse;
    if (mascot) {
      c.beginPath();
      c.moveTo(23, -16);
      c.bezierCurveTo(65, -12, 68, -59, 53, -57);
      c.strokeStyle = '#ab83b1';
      c.lineWidth = 4.5;
      c.lineCap = 'round';
      c.stroke();
    }
    this.ellipse(0, -3, 25, 24, this.linear(-28, 19, fur));
    for (const side of [-1, 1]) {
      this.ellipse(side * 25, -50, 17, 20, this.linear(-72, -28, [fur[0], fur[1], fur[2]]), side * 0.43);
      this.ellipse(side * 26, -51, 10.8, 13.6, this.linear(-66, -39, ['#fbd1cb', '#d485a4', '#9f607f']), side * 0.42);
      this.ellipse(side * 29, -58, 3, 4.2, '#ffe4dc92', side * 0.38);
    }
    this.ellipse(0, -35, 31, 28, this.linear(-65, -7, fur));
    this.ellipse(-10, -55, 12, 3, '#ffffff30', -0.22);
    if (mascot) {
      this.ellipse(34, -47, 10, 3.5, '#e16e57', 0.52);
      this.ellipse(32, -53, 10, 3.5, '#fa9676', -0.14);
      this.round(-29, -53, 58, 9, 4.5, this.linear(-54, -43, ['#ffaf82', '#e46058', '#ac4558']));
      this.star(9, -48, 3.2, COLORS.cream);
    }
    this.ellipse(-12, -24, 14, 11, this.linear(-35, -12, ['#fff0de', '#ead5ed']));
    this.ellipse(12, -24, 14, 11, this.linear(-35, -12, ['#fff0de', '#ead5ed']));
    for (const side of [-1, 1]) {
      const eye = side * 12;
      const blink = spent || (time + (side + 1) * 0.018) % 4.1 > 3.98;
      this.ellipse(eye, -36, 6.2, blink ? 1.3 : 8.1, '#fff9ec');
      this.ellipse(eye + 0.8, -35.8, 3.7, blink ? 0.9 : 5.9, '#29283e');
      if (!blink) this.ellipse(eye - 0.6, -38.5, 1.5, 1.7, '#ffffff');
      this.ellipse(side * 22, -27, 4.7, 2.6, '#ee99ad9c', side * -0.12);
      c.beginPath();
      c.moveTo(side * 21, -25);
      c.lineTo(side * 36, -29);
      c.moveTo(side * 23, -22);
      c.lineTo(side * 37, -22);
      c.strokeStyle = '#614d79';
      c.lineWidth = 0.85;
      c.stroke();
    }
    this.ellipse(0, -18.4, 7.5, 5.8, '#663650');
    this.round(-3.8, -22.4, 7.6, 4.8, 1.6, '#fffaf2');
    this.ellipse(0, -27.2, 5.5, 3.7, this.linear(-31, -23, ['#ffc5bc', '#cf7291', '#9c4f78']));
    for (const side of [-1, 1]) {
      this.ellipse(side * 19, -4, 7.2, 5.1, this.linear(-9, 3, [fur[0], fur[1], fur[2]]), side * 0.21);
    }
    if (royal) this.crown();
    c.restore();
  }

  banana(x, y, size, angle, decoy = false) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(size, size);
    this.round(-4, -46, 8, 14, 2.5, '#7d6837');
    c.beginPath();
    c.moveTo(-5, -39);
    c.bezierCurveTo(-13, -21, -9, -6, 13, -3);
    c.bezierCurveTo(30, 0, 39, -14, 40, -23);
    c.bezierCurveTo(31, -14, 14, -13, 9, -25);
    c.quadraticCurveTo(5, -33, 3, -40);
    c.closePath();
    c.strokeStyle = '#814c2b';
    c.lineWidth = 2.2;
    c.stroke();
    c.fillStyle = this.linear(-39, -2, ['#ffffa6', '#ffdc5e', '#e99031']);
    c.fill();
    c.beginPath();
    c.moveTo(-2, -34);
    c.bezierCurveTo(-10, -11, 16, 2, 33, -14);
    c.strokeStyle = '#fff5a8';
    c.lineWidth = 2.4;
    c.stroke();
    this.ellipse(39, -21.8, 2.6, 3.2, '#774338', 0.7);
    if (decoy) {
      this.ellipse(23, -27, 10.7, 10.7, '#a03946');
      this.ellipse(23, -28, 9.2, 9.2, '#fa7473');
      this.round(22, -34, 2.3, 7.2, 1, '#fff1ce');
      this.ellipse(23.15, -24, 1.25, 1.25, '#fff1ce');
    }
    c.restore();
  }

  sandBoard() {
    this.round(15, 216, 360, 349, 39, '#09292c5c');
    this.round(17, 205, 356, 350, 38, this.linear(205, 557, COLORS.turf));
    this.round(21, 203, 348, 340, 35, '#a0d2a0');
    this.round(24, 205, 342, 333, 32, this.linear(205, 540, COLORS.sand));
    this.round(29, 211, 332, 322, 28, this.linear(211, 537, ['#ffdda1', '#f3bd7c', '#e8a571']));
    for (let i = 0; i < 125; i++) {
      const x = 37 + (i * 73) % 316;
      const y = 222 + (i * 53) % 302;
      const r = i % 11 === 0 ? 2.1 : 0.85;
      this.ellipse(x, y, r * 1.4, r, i % 2 ? '#884a3529' : '#fff0ba99', 0.15);
    }
    for (const [x, y, angle, size] of [
      [34, 234, -0.25, 0.66], [358, 232, 0.26, 0.76], [27, 368, 0.15, 0.44],
      [367, 429, -0.26, 0.5], [38, 538, -0.38, 0.92], [350, 540, 0.35, 0.68],
    ]) this.grass(x, y, angle, size);
  }

  playfield(game, time) {
    const c = this.ctx;
    this.sandBoard();
    HOLES.forEach(({ x, y }, i) => {
      this.hole(x, y);
      const target = game.targets[i];
      if (!target) return;
      const amount = exposure(target);
      const offset = (TARGET.heights[target.kind] + 8) * (1 - amount);
      c.save();
      c.beginPath();
      c.rect(x - 52, y - 89, 104, 97);
      c.clip();
      if (target.kind === 'decoy') {
        this.banana(x - 9, y + offset, 1.13, -0.19 + Math.sin(time * 5) * 0.08, true);
      } else {
        const royal = target.kind === 'crown';
        if (royal && amount > 0.6) {
          this.ellipse(x, y - 31, 39, 37, '#ffeb922f');
          this.star(x + 36, y - 47, 5, '#fff5ae', time);
        }
        this.mouse(x, y + offset + 1, royal ? 0.92 : 1.02, target.kind, time + i * 0.41, target.spent);
      }
      c.restore();
      this.lip(x, y);
    });
  }

  titleArt(time) {
    const c = this.ctx;
    const glow = c.createRadialGradient(195, 341, 32, 195, 341, 148);
    glow.addColorStop(0, '#fff3a8c2');
    glow.addColorStop(0.58, '#a7efbc77');
    glow.addColorStop(1, '#a7efbc00');
    c.fillStyle = glow;
    c.fillRect(38, 210, 314, 248);
    c.save();
    c.translate(195, 352);
    c.scale(2.2, 2.2);
    this.hole(0, 16);
    this.grass(-48, 33, -0.68, 0.7);
    this.grass(47, 34, 0.58, 0.78);
    const bob = Math.sin(time * 2.75) * 2;
    this.mouse(0, 7 + bob, 1.07, 'mouse', time, false, true);
    this.lip(0, 16);
    this.banana(-50, 32, 0.75, -0.5);
    this.banana(42, 32, 0.8, 0.36);
    this.banana(43, 29, 0.68, 0.06);
    c.restore();
    this.star(68, 339 + Math.sin(time * 2.3) * 4, 8, '#fff1b2', 0.15);
    this.star(312, 315 + Math.sin(time * 2.4) * 5, 11, '#fff1b2', -0.15);
    this.star(288, 280, 4, '#e6ffcf');
  }

  impact({ x, y, points, kind, combo }) {
    const red = kind === 'decoy';
    const royal = kind === 'crown';
    const color = red ? COLORS.coral : royal ? COLORS.gold : COLORS.mint;
    const count = this.reduced.matches ? 4 : royal ? 24 : 13;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * TAU + Math.random() * 0.37;
      const speed = 48 + Math.random() * (royal ? 170 : 123);
      this.particles.push({
        x, y: y - 24, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 54,
        size: 2 + Math.random() * 4, life: 0.43 + Math.random() * 0.27, age: 0,
        color: i % 3 ? color : COLORS.cream,
      });
    }
    this.labels.push({ x, y: y - 36, text: formatPoints(points), combo, color, age: 0, royal });
    this.hammers.push({ x, y: y - 22, age: 0 });
    if (!this.reduced.matches) this.shake = royal ? 5 : 2.5;
  }

  hammer(x, y, progress) {
    const c = this.ctx;
    c.save();
    c.translate(x + 13, y - 11);
    c.rotate(-1.28 + Math.sin(Math.min(1, progress) * Math.PI) * 1.8);
    this.round(1, -4, 45, 9, 4, this.linear(-4, 5, ['#ffd78d', '#b9653f', '#82442f']));
    this.round(-14, -20, 26, 39, 8, this.linear(-20, 19, ['#ffedaa', '#eabb71', '#a65536']));
    this.round(-15, -19, 28, 7, 3, '#fff0b1');
    this.round(-15, 12, 28, 7, 3, '#b66943');
    c.restore();
  }

  effects(dt) {
    const c = this.ctx;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 245 * dt;
      c.globalAlpha = Math.max(0, 1 - p.age / p.life);
      this.star(p.x, p.y, p.size, p.color, p.age * 3.5);
    }
    for (const hammer of this.hammers) {
      hammer.age += dt;
      const progress = hammer.age / 0.24;
      c.globalAlpha = Math.max(0, 1 - progress);
      this.hammer(hammer.x, hammer.y, progress);
    }
    c.textAlign = 'center';
    for (const label of this.labels) {
      label.age += dt;
      c.globalAlpha = Math.max(0, Math.min(1, (0.85 - label.age) / 0.26));
      const y = label.y - label.age * 51;
      const font = label.royal ? 36 : 27;
      c.font = '900 ' + font + 'px system-ui';
      c.lineWidth = 5;
      c.lineJoin = 'round';
      c.strokeStyle = COLORS.ink;
      c.fillStyle = label.color;
      c.strokeText(label.text, label.x, y);
      c.fillText(label.text, label.x, y);
      if (label.combo >= 3) {
        c.font = '800 11px system-ui';
        const text = label.combo + ' HIT COMBO';
        c.strokeText(text, label.x, y + 15);
        c.fillText(text, label.x, y + 15);
      }
    }
    c.globalAlpha = 1;
    this.particles = this.particles.filter(p => p.age < p.life);
    this.labels = this.labels.filter(p => p.age < 0.85);
    this.hammers = this.hammers.filter(p => p.age < 0.24);
  }

  draw(game, time, dt) {
    const c = this.ctx;
    if (this.reduced.matches) time = 0;
    this.backdrop(time);
    if (game.phase === 'title') {
      this.titleArt(time);
      return;
    }
    c.save();
    if (this.shake > 0) {
      c.translate(Math.sin(time * 170) * this.shake, Math.cos(time * 145) * this.shake * 0.48);
      this.shake = Math.max(0, this.shake - dt * 26);
    }
    this.playfield(game, game.phase === 'playing' ? time : 0);
    this.effects(game.phase === 'paused' ? 0 : dt);
    c.restore();
  }
}
