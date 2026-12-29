import { ITEMS, SHAPES, VIEW } from './config.js';

const { width: W, height: H, ground: G } = VIEW;
const TAU = Math.PI * 2;
const randomBetween = (a, b) => a + Math.random() * (b - a);
const hash = n => ((Math.sin(n * 127.1 + 31.7) * 43758.5453) % 1 + 1) % 1;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.clock = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  round(x, y, width, height, radius, fill, stroke, lineWidth = 1) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, width, height, radius);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = lineWidth;
      c.stroke();
    }
  }

  oval(x, y, rx, ry, fill, rotation = 0) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, rotation, 0, TAU);
    c.fillStyle = fill;
    c.fill();
  }

  line(x, y, endX, endY, color, width) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(endX, endY);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.stroke();
  }

  gradient(top, bottom, ...colors) {
    const gradient = this.ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }

  polygon(points, fill, stroke, width = 1) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(...points[0]);
    for (const point of points.slice(1)) c.lineTo(...point);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.lineJoin = 'round';
      c.stroke();
    }
  }

  sparkle(x, y, size, color) {
    this.polygon([[x - size, y], [x - size * 0.25, y - size * 0.24], [x, y - size * 1.3],
      [x + size * 0.25, y - size * 0.24], [x + size, y], [x + size * 0.25, y + size * 0.24],
      [x, y + size * 1.3], [x - size * 0.25, y + size * 0.24]], color);
  }

  effects(event) {
    if (event.kind === 'start') {
      this.particles.length = 0;
      this.labels.length = 0;
      this.shake = 0;
      return;
    }
    if (event.text) this.labels.push({ ...event, life: 0.82, max: 0.82 });
    if (event.kind === 'hit') this.shake = 0.3;
    if (event.kind === 'smash' || event.heavy) this.shake = Math.max(this.shake, 0.14);
    const palettes = {
      jump: ['#f6d997', '#fff3cc'], airJump: ['#fff7cf', '#b5efc2'],
      land: ['#c7ad75', '#eff3b5'], hit: ['#ffd2a1', '#ff8a76'],
      smash: ['#d58a4e', '#a25732', '#ffdb99'], dash: ['#e9febc', '#ffd07d'],
      victory: ['#ffcd67', '#b0f2c0', '#ff9c95', '#fff2a7'],
    };
    const colors = palettes[event.kind] || [event.color || '#a7f1d0', '#fff4ad'];
    const count = event.kind === 'victory' ? 48 : event.kind === 'smash' ? 18 : event.kind === 'land' ? 5 : 10;
    for (let i = 0; i < count; i++) {
      const life = randomBetween(0.27, event.kind === 'victory' ? 1.45 : 0.68);
      this.particles.push({
        x: event.x + randomBetween(-12, 12), y: event.y, vx: randomBetween(-210, 160),
        vy: randomBetween(-255, 10), life, max: life, color: colors[i % colors.length],
        size: randomBetween(1.5, event.kind === 'smash' ? 6.5 : 4.8),
      });
    }
  }

  advance(dt) {
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 340 * dt;
    }
    for (const label of this.labels) {
      label.life -= dt;
      label.y -= 47 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.labels = this.labels.filter(label => label.life > 0);
  }

  backdrop(camera, tint) {
    const c = this.ctx;
    c.fillStyle = this.gradient(0, H, '#a4d6d1', '#fff0bd', '#4d917a');
    c.fillRect(0, 0, W, H);
    if (this.background.complete && this.background.naturalWidth) {
      const image = this.background;
      const shift = Math.sin(camera * 0.0023) * 52;
      c.drawImage(image, 0, image.height * 0.237, image.width, image.height * 0.62, -74 + shift, 0, W + 148, H);
    }
    c.globalAlpha = 0.17;
    c.fillStyle = this.gradient(15, H, tint, '#00000000', '#154d38');
    c.fillRect(0, 0, W, H);
    c.globalAlpha = 1;

    for (let i = 0; i < 28; i++) {
      const x = ((hash(i) * W + this.clock * (8 + i % 5) - camera * 0.15) % W + W) % W;
      const y = 78 + hash(i + 21) * 460 + Math.sin(this.clock * 1.55 + i) * 19;
      c.globalAlpha = 0.42 + Math.sin(i + this.clock * 2.2) * 0.22;
      this.sparkle(x, y, 1.6 + hash(i + 58) * 3.4, '#fff2a3');
    }
    c.globalAlpha = 1;
  }

  water(camera) {
    const c = this.ctx;
    c.fillStyle = this.gradient(G + 36, H, '#77c8bc', '#368f91', '#174c58');
    c.fillRect(0, G + 40, W, H - G - 40);
    for (let i = 0; i < 38; i++) {
      const x = ((hash(i + 80) * (W + 120) - camera * 0.89 + this.clock * (12 + i % 5)) % (W + 120) + W + 120) % (W + 120) - 50;
      const y = G + 46 + hash(i + 13) * 119;
      this.line(x, y, x + 18 + hash(i + 26) * 82, y, i % 3 === 0 ? '#cdf3c086' : '#6ed5c25e', 1.5 + i % 3);
    }
  }

  grass(x, y, seed) {
    const size = 0.64 + hash(seed + 7) * 0.62;
    const color = seed % 2 === 0 ? '#a1cd55' : '#568e44';
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(size, size);
    this.polygon([[-8, 0], [-11, -9], [-4, -6], [-2, -17], [2, -8], [9, -12], [6, 0]], color);
    if (seed % 5 === 0) {
      this.line(2, -4, 10, -21, '#327e47', 2);
      for (let i = 0; i < 5; i++) this.oval(10 + Math.cos(i * TAU / 5) * 3, -22 + Math.sin(i * TAU / 5) * 3, 2.6, 2.6, seed % 2 ? '#ffd174' : '#f8ad96');
      this.oval(10, -22, 2, 2, '#fff3b4');
    }
    c.restore();
  }

  trailSurfaces(platforms) {
    const merged = [];
    for (const tile of platforms) {
      if (tile.kind !== 'ground') continue;
      const last = merged.at(-1);
      if (last && last.end === tile.start) last.end = tile.end;
      else merged.push({ ...tile });
    }
    return [...merged, ...platforms.filter(tile => tile.kind !== 'ground')];
  }

  surface(tile, camera) {
    const start = tile.start - camera;
    const end = tile.end - camera;
    if (end < -50 || start > W + 50) return;
    const y = tile.y;
    const c = this.ctx;
    if (tile.kind === 'bridge') {
      this.line(start - 7, y + 17, end + 7, y + 17, '#704733', 10);
      for (let x = start + 8; x < end; x += 24) {
        this.round(x - 7, y - 3, Math.min(23, end - x + 8), 20, 4, this.gradient(y, y + 19, '#f6ca79', '#b67442'), '#824e32', 2);
        this.oval(x - 2, y + 4, 1.8, 1.8, '#76422d');
      }
      for (const x of [start + 12, (start + end) / 2, end - 12]) {
        this.round(x - 6, y + 10, 13, 66, 4, '#945b39', '#653c30', 3);
        this.line(x - 1, y + 20, x - 1, y + 67, '#d19556', 2);
      }
      return;
    }

    const ledge = tile.kind === 'ledge';
    const a = Math.max(-100, start);
    const b = Math.min(W + 100, end);
    const depth = ledge ? 50 : 209;
    this.polygon([[a, y], [b, y], [b + 6, y + 19], [b - 10, y + depth],
      [a + 13, y + depth], [a - 8, y + 21]], this.gradient(y, y + depth, '#9c673e', '#643f34', '#332e2c'));
    c.save();
    c.clip();
    const from = Math.ceil((Math.max(tile.start, camera - 30)) / 31);
    const to = Math.floor(Math.min(tile.end, camera + W + 30) / 31);
    for (let i = from; i <= to; i++) {
      const x = i * 31 - camera + hash(i) * 12;
      const offset = (hash(i + 71) * 0.68 + 0.17) * depth;
      this.oval(x, y + offset, 5 + hash(i + 12) * 19, 2 + hash(i + 19) * 8, '#e2a46635', -0.26);
      this.line(x - 9, y + offset + 10, x - 4, y + offset + 10, '#3b312e4d', 2);
      if (i % 5 === 0) {
        this.oval(x + 6, y + offset + 26, 12, 6, '#d9b58352', -0.4);
        this.oval(x + 5, y + offset + 24, 8, 2, '#f5d5a84f', -0.4);
      }
    }
    c.restore();
    this.round(a - 3, y - 5, b - a + 6, ledge ? 16 : 23, [6, 9, 8, 12],
      this.gradient(y - 5, y + 21, '#deeb82', '#8abb4d', '#477845'));
    for (let i = from; i <= to; i++) {
      const x = i * 31 - camera + 2;
      this.oval(x, y + 15, 8 + hash(i + 9) * 10, 3 + hash(i + 14) * 4, '#557940');
      if (i % 3 !== 0 && x < b - 6) this.grass(x, y - 4, i);
    }
  }

  jar() {
    const c = this.ctx;
    c.save();
    c.rotate(-0.13);
    this.round(-15, -11, 30, 28, 8, this.gradient(-12, 17, '#ffda75', '#e49b2f', '#b36326'), '#754229', 2);
    this.round(-14, -17, 28, 8, 3, this.gradient(-17, -9, '#ffe3a7', '#ce8540'), '#754229', 2);
    this.oval(-8, 0, 2.5, 7, '#fff1b3', 0.1);
    this.oval(2, 5, 8, 7, '#fff0b2');
    this.polygon([[2, 0], [6, 5], [5, 8], [2, 10], [-1, 8], [-2, 5]], '#c27a28');
    c.restore();
  }

  comb(scale = 1) {
    const c = this.ctx;
    const points = Array.from({ length: 6 }, (_, i) => [Math.cos(i * TAU / 6) * 13 * scale, Math.sin(i * TAU / 6) * 13 * scale]);
    this.polygon(points, this.gradient(-12, 12, '#fff6a4', '#ffd461', '#d89438'), '#a96328', 1.7);
    c.save();
    c.scale(scale, scale);
    this.polygon([[-7, 0], [-4, -6], [4, -6], [7, 0], [4, 6], [-4, 6]], '#f7b642', '#fff6aa', 1.5);
    c.restore();
  }

  boost(kind) {
    const c = this.ctx;
    const color = ITEMS[kind].color;
    this.oval(0, 0, 28, 28, color + '36');
    this.oval(0, 0, 19, 19, color);
    c.beginPath();
    c.arc(0, 0, 23, this.clock * 2, this.clock * 2 + Math.PI * 1.6);
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.stroke();
    if (kind === 'magnet') {
      c.beginPath();
      c.arc(0, -2, 7, 0, Math.PI);
      c.lineWidth = 5;
      c.lineCap = 'square';
      c.strokeStyle = '#673b77';
      c.stroke();
      this.line(-7, -2, -7, -8, '#fff2ee', 4);
      this.line(7, -2, 7, -8, '#fff2ee', 4);
    } else if (kind === 'shield') {
      this.polygon([[-9, -7], [0, -10], [9, -7], [7, 4], [0, 10], [-7, 4]], '#287b73');
      this.sparkle(-2, -2, 4, '#defff1');
    } else {
      this.polygon([[3, -13], [-8, 2], [-1, 2], [-4, 12], [9, -3], [2, -3]], '#a94e26');
    }
  }

  prop(object, x, worldY) {
    const c = this.ctx;
    const kind = object.kind;
    const bob = ITEMS[kind] ? Math.sin(this.clock * 4.5 + object.x * 0.027) * 4 : 0;
    c.save();
    c.translate(x, worldY + bob);
    if (ITEMS[kind]) {
      if (kind === 'jar') this.jar();
      else if (kind === 'comb') this.comb();
      else this.boost(kind);
      if (kind === 'jar' || kind === 'comb') this.sparkle(15, -14, 4 + Math.sin(this.clock * 6 + x) * 2, '#fff4b1');
    } else if (kind === 'spring') {
      this.oval(0, -3, 27, 6, '#3458384f');
      this.round(-7, -21, 14, 22, 6, '#fff1c4', '#a16a57', 2);
      const y = -13 - Math.sin(this.clock * 4 + x * 0.02) * 2;
      this.oval(0, y, 26, 5, '#a34648');
      c.beginPath();
      c.ellipse(0, y, 26, 20, 0, Math.PI, TAU);
      c.closePath();
      c.fillStyle = this.gradient(y - 20, y, '#ffad8b', '#e46e63', '#bf4c52');
      c.fill();
      this.oval(-12, y - 8, 5.5, 3.5, '#fff3d9', -0.4);
      this.oval(5, y - 13, 7, 4, '#fff3d9', 0.2);
      this.oval(15, y - 4, 4, 2.5, '#fff3d9');
    } else if (kind === 'log') {
      const { width } = SHAPES.log;
      this.round(-width / 2, -30, width, 30, 12, this.gradient(-30, 0, '#ac7445', '#733f2e'), '#583728', 3);
      for (let i = 0; i < 3; i++) this.line(-20 + i * 3, -23 + i * 7, 10, -23 + i * 7, '#d69255', 2);
      this.oval(16, -15, 13, 15, '#754330');
      this.oval(16, -15, 10, 12, '#efbd77');
      this.oval(16, -15, 6, 8, '#b97548');
      this.oval(16, -15, 4, 5, '#e5a96b');
      this.oval(-13, -31, 11, 4, '#9cc85a');
    } else if (kind === 'crate') {
      this.round(-19, -37, 38, 37, 4, this.gradient(-38, 0, '#f8c27c', '#b2683e'), '#694331', 2.8);
      this.round(-14, -32, 28, 27, 2, '#c7854b', '#9e5937', 1.5);
      this.line(-13, -7, 13, -30, '#f7bb72', 6);
      for (const ax of [-13, 13]) for (const ay of [-31, -6]) this.oval(ax, ay, 1.8, 1.8, '#694331');
    } else if (kind === 'bee') {
      const flap = 4 + 7 * Math.abs(Math.sin(this.clock * 35));
      this.oval(1, -9, 6, flap, '#eefdebcc', -0.46);
      this.oval(10, -8, 6, flap, '#eefdebb5', 0.43);
      this.polygon([[12, -4], [23, 2], [12, 6]], '#593d32');
      this.oval(0, 0, 18, 11, '#684631');
      this.oval(-1, -1, 15.5, 8.8, this.gradient(-9, 9, '#fff198', '#eea639'));
      this.oval(6, 0, 3, 9, '#684631', 0.12);
      this.oval(13, 0, 2.5, 6.5, '#684631', 0.18);
      this.line(-11, -6, -14, -12, '#684631', 1.7);
      this.oval(-15, -12, 2, 2, '#684631');
      this.oval(-11, -1, 2.4, 3, '#3e2e2c');
      this.oval(-11.5, -2, 0.8, 0.8, '#fff9cd');
      this.oval(-12, 4, 2.5, 1.5, '#f78c6c');
    }
    c.restore();
  }

  bear(x, y, scale, phase, pose) {
    const c = this.ctx;
    const { airborne, dash, hurt, shield, rush, vy = 0 } = pose;
    const swing = Math.sin(phase);
    const bob = airborne ? 0 : -Math.abs(Math.sin(phase)) * 3;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    if (!airborne) this.oval(0, -1, 26, 5, '#2c494052');
    c.translate(0, bob);
    c.rotate(dash ? 0.25 : airborne ? Math.max(-0.2, Math.min(0.24, vy / 2600)) : 0.08);
    if (hurt) c.globalAlpha = 0.52;
    if (shield || rush) {
      this.oval(0, -33, 43, 42, (shield ? '#9cffde' : '#ffda74') + '36');
      c.beginPath();
      c.ellipse(0, -33, 43, 42, 0, this.clock * 3, this.clock * 3 + Math.PI * 1.8);
      c.lineWidth = 1.6;
      c.strokeStyle = shield ? '#b1ffe1' : '#ffe184';
      c.stroke();
    }

    const coat = this.gradient(-71, -8, '#e6a969', '#bb7748', '#9b5839');
    const dark = '#724633';
    const leg = (side, offset, fill) => {
      const foot = airborne ? (side === 1 ? 11 : -8) : offset;
      const rise = airborne ? (side === 1 ? 10 : 5) : Math.max(0, side * swing * 7);
      c.beginPath();
      c.moveTo(side * 9, -23);
      c.quadraticCurveTo(foot - 2, -13 - rise, foot, -6 - rise);
      c.lineCap = 'round';
      c.strokeStyle = dark;
      c.lineWidth = 13;
      c.stroke();
      c.strokeStyle = fill;
      c.lineWidth = 10;
      c.stroke();
      this.oval(foot + 3, -6 - rise, 7.4, 5.7, fill, -0.08);
      this.oval(foot + 6, -7 - rise, 3.5, 2, '#e4aa75');
    };

    leg(-1, -swing * 19, '#a16a45');
    this.oval(-17, -26, 10, 9, dark, -0.23);
    this.oval(-18, -28, 8, 6.5, '#cb8d57', -0.23);
    this.oval(-3, -26, 23, 20, dark, -0.38);
    this.oval(-3, -27, 21, 18, coat, -0.38);
    this.oval(6, -24, 13, 14, '#e9b578', -0.38);

    c.beginPath();
    c.moveTo(1, -42);
    c.quadraticCurveTo(-15, -34, -25, -40 + swing * 4);
    c.quadraticCurveTo(-36, -45, -44 - (dash ? 12 : 0), -57 + Math.sin(phase * 0.9) * 4);
    c.quadraticCurveTo(-31, -52, -22, -52);
    c.lineTo(-2, -47);
    c.fillStyle = '#ec664d';
    c.fill();
    this.line(-36, -51 + Math.sin(phase * 0.9) * 2, -26, -47, '#ffab76', 2.1);

    leg(1, swing * 19, '#bd814e');
    const pawX = dash ? 26 : 6 - swing * 12;
    const pawY = dash ? -33 : -20 + swing * 5;
    this.line(5, -32, pawX, pawY, dark, 12);
    this.line(5, -32, pawX, pawY, '#ce8d55', 9.5);
    this.oval(pawX + 1, pawY + 0.5, 6, 5.6, '#dea16b');
    this.round(-15, -45, 35, 11, 5, this.gradient(-45, -34, '#ff9871', '#d44d43'), '#993d37', 1.3);

    for (const [ex, ey, r] of [[-11, -65, 11], [22, -66, 9]]) {
      this.oval(ex, ey, r, r, dark);
      this.oval(ex, ey - 0.6, r - 1.6, r - 1.6, '#dda06a');
      this.oval(ex + 0.5, ey + 0.5, r * 0.52, r * 0.54, '#b77461');
    }
    this.oval(7, -53, 26, 22, dark, -0.04);
    this.oval(7, -54, 24.6, 20.4, coat, -0.04);
    this.oval(4, -66, 12, 3.5, '#ffcd8b80', -0.13);
    this.oval(19, -46, 14.5, 10.1, '#f4cb93', -0.09);
    this.oval(-4, -44, 5.3, 3.2, '#ed9777');
    this.oval(0, -53, 4.2, 5.9, '#442e29');
    this.oval(21, -56, 3.2, 4.9, '#442e29');
    this.oval(1.3, -55, 1.5, 1.8, '#fff4d4');
    this.oval(22, -57.4, 1.1, 1.35, '#fff4d4');
    this.oval(24, -48, 5.5, 3.5, '#51332a', -0.15);
    this.oval(25, -49, 2, 1, '#a57156');
    c.beginPath();
    c.moveTo(14, -44);
    c.quadraticCurveTo(17, -37, 24, -44);
    c.strokeStyle = '#663c31';
    c.lineWidth = 1.6;
    c.stroke();
    c.restore();
  }

  finish(x) {
    if (x < -100 || x > W + 100) return;
    this.round(x - 10, G - 154, 19, 154, 6, '#a57248', '#6e4d35', 3);
    this.round(x - 46, G - 142, 107, 57, 8, this.gradient(G - 142, G - 85, '#fff2ad', '#efa957'), '#865333', 4);
    this.polygon([[x - 20, G - 118], [x + 21, G - 118], [x + 21, G - 127], [x + 38, G - 113], [x + 21, G - 99], [x + 21, G - 107], [x - 20, G - 107]], '#9b532e');
  }

  foreground(camera) {
    const start = Math.floor(camera * 1.18 / 88);
    for (let i = start; i < start + 17; i++) {
      const x = i * 88 - camera * 1.18;
      const y = H + 7 + hash(i + 400) * 25;
      for (let j = 0; j < 3; j++) {
        const angle = (j - 1) * 0.65 + Math.sin(this.clock * 1.6 + i) * 0.1;
        this.oval(x + (j - 1) * 20, y - 16, 11 + hash(i + j) * 8, 32 + hash(i + j + 30) * 17, '#244b37', angle);
        this.oval(x + (j - 1) * 20 - 4, y - 20, 4, 23, '#3f6744', angle);
      }
    }
  }

  titleScene(camera, compact) {
    const t = this.clock;
    const heroX = compact ? 1010 : 954;
    const trail = 548;
    this.surface({ start: -200 + camera, end: 783 + camera, y: trail, kind: 'ground' }, camera);
    this.surface({ start: 783 + camera, end: 1119 + camera, y: trail, kind: 'bridge' }, camera);
    this.surface({ start: 1119 + camera, end: 1450 + camera, y: trail, kind: 'ground' }, camera);
    this.prop({ kind: 'spring', x: 721 }, 721, trail);
    this.prop({ kind: 'crate', x: 1187 }, 1187, trail);
    for (const [kind, x, y, scale] of [['jar', 785, 460, 1.5], ['comb', 839, 411, 1.32], ['bee', 1114, 334, 1.45], ['comb', 1162, 444, 1.32]]) {
      this.ctx.save();
      this.ctx.translate(x + Math.sin(t * 2 + x) * 7, y + Math.sin(t * 2.6 + x) * 8);
      this.ctx.scale(scale, scale);
      this.prop({ kind, x }, 0, 0);
      this.ctx.restore();
    }
    const halo = this.ctx.createRadialGradient(heroX, 430, 18, heroX, 430, 156);
    halo.addColorStop(0, '#ffebad77');
    halo.addColorStop(1, '#fff1ac00');
    this.ctx.fillStyle = halo;
    this.ctx.fillRect(heroX - 156, 274, 312, 312);
    this.bear(heroX, trail - Math.max(0, Math.sin(t * 2.65)) ** 5 * 46, compact ? 2.2 : 2.55,
      t * 13, { airborne: Math.sin(t * 2.65) > 0.42, vy: -120 });
  }

  draw(game, compact) {
    const c = this.ctx;
    const title = game.state === 'title';
    const camera = title ? Math.sin(this.clock * 0.58) * 93 : game.camera;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.backdrop(camera, game.stage.tint);
    c.save();
    if (!title && this.shake > 0) c.translate(Math.sin(this.clock * 94) * this.shake * 21, Math.cos(this.clock * 72) * this.shake * 12);
    this.water(camera);
    if (title) {
      this.titleScene(camera, compact);
    } else {
      for (const tile of this.trailSurfaces(game.platforms)) this.surface(tile, camera);
      if (Number.isFinite(game.finish)) this.finish(game.finish - camera);
      for (const object of game.objects) {
        const x = object.x - camera;
        if (!object.used && x > -55 && x < W + 55) this.prop(object, x, game.objectY(object));
      }
      const p = game.player;
      if (p.dash > 0 || p.fallingFast || game.boosts.rush > 0) {
        for (let i = 0; i < 5; i++) {
          const stretch = (this.clock * 235 + i * 31) % 113;
          this.line(p.x - camera - 35 - stretch, p.y - 18 - i * 8, p.x - camera - 15 - stretch,
            p.y - 18 - i * 8, '#ffe899a0', 2 + i % 3);
        }
      }
      if (p.y < H + 60) this.bear(p.x - camera, p.y, 1.12, game.time * 21, {
        airborne: !p.grounded, dash: p.dash > 0 || p.fallingFast, vy: p.vy,
        hurt: game.invuln > 0 && Math.floor(game.invuln * 18) % 2 === 0,
        shield: game.boosts.shield > 0, rush: game.boosts.rush > 0,
      });
      for (const p of this.particles) {
        c.globalAlpha = Math.min(1, p.life / p.max * 1.8);
        this.sparkle(p.x - camera, p.y, p.size, p.color);
      }
      c.globalAlpha = 1;
      c.font = '800 24px system-ui';
      c.textAlign = 'center';
      c.lineWidth = 5;
      c.strokeStyle = '#523b31';
      c.lineJoin = 'round';
      for (const label of this.labels) {
        c.globalAlpha = Math.min(1, label.life * 4);
        c.fillStyle = label.color;
        const x = Math.max(65, label.x - camera);
        c.strokeText(label.text, x, label.y);
        c.fillText(label.text, x, label.y);
      }
      c.globalAlpha = 1;
    }
    this.foreground(camera);
    c.restore();
  }
}
