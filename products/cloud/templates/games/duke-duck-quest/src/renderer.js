import { PALETTES, VIEW } from './config.js';
import { clamp } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const noise = n => ((Math.sin(n * 73.17 + 19.83) * 17941.73) % 1 + 1) % 1;
const ink = '#24362f';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.atmospheres = new Map();
    this.clear();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
  }

  gradient(x, y, ex, ey, stops) {
    const g = this.ctx.createLinearGradient(x, y, ex, ey);
    stops.forEach(([at, color]) => g.addColorStop(at, color));
    return g;
  }

  rounded(x, y, w, h, r, fill, stroke, line = 2) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.stroke(); }
  }

  oval(x, y, rx, ry, fill, stroke, line = 2) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.stroke(); }
  }

  polygon(points, fill, stroke, line = 2) {
    const c = this.ctx;
    c.beginPath();
    points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.lineJoin = 'round'; c.stroke(); }
  }

  star(x, y, radius, fill) {
    this.polygon([[x, y - radius], [x + radius * 0.24, y - radius * 0.25], [x + radius, y],
      [x + radius * 0.24, y + radius * 0.25], [x, y + radius], [x - radius * 0.24, y + radius * 0.25],
      [x - radius, y], [x - radius * 0.24, y - radius * 0.25]], fill);
  }

  backdrop(p, camera, time, palette) {
    const c = this.ctx;
    const hasImage = Boolean(this.background.naturalWidth);
    const cacheId = palette + hasImage;
    let layer = this.atmospheres.get(cacheId);
    if (!layer) {
      layer = document.createElement('canvas');
      layer.width = W;
      layer.height = H;
      const b = layer.getContext('2d');
      const sky = b.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, p.sky);
      sky.addColorStop(0.73, p.light);
      sky.addColorStop(1, p.far);
      b.fillStyle = sky;
      b.fillRect(0, 0, W, H);
      if (hasImage) {
        const img = this.background;
        const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        b.globalAlpha = palette === 'meadow' ? 0.86 : 0.56;
        b.drawImage(img, (W - w) / 2, (H - h) * 0.87, w, h);
        b.globalAlpha = 1;
      }
      const glaze = b.createLinearGradient(0, 0, W, H);
      glaze.addColorStop(0, '#173e4a58');
      glaze.addColorStop(0.47, '#ffffff00');
      glaze.addColorStop(1, p.near + '60');
      b.fillStyle = glaze;
      b.fillRect(0, 0, W, H);
      this.atmospheres.set(cacheId, layer);
    }
    c.drawImage(layer, 0, 0);
    const sun = c.createRadialGradient(1030, 166, 5, 1030, 166, 340);
    sun.addColorStop(0, '#fff2b04d');
    sun.addColorStop(1, '#fff2b000');
    c.fillStyle = sun;
    c.fillRect(540, 0, 740, 535);
    this.hills(482, 56, camera * 0.11, p.far + 'ae', 1.7);
    this.hills(539, 57, camera * 0.21, p.near + '80', 2.3);
    this.hills(627, 74, camera * 0.32, p.near, 4.6);

    for (let i = 0; i < 23; i++) {
      const x = ((noise(i + 9) * W + time * (6 + i % 4) - camera * 0.09) % W + W) % W;
      const y = 80 + noise(i + 45) * 435 + Math.sin(i + time * 0.9) * 12;
      c.globalAlpha = 0.28 + (Math.sin(time * 1.4 + i) + 1) * 0.18;
      if (i % 5 === 0) this.star(x, y, 4, '#fff8ca');
      else this.oval(x, y, 1.8, 1.8, '#fffadc');
    }
    c.globalAlpha = 1;
  }

  hills(y, amplitude, scroll, fill, seed) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W + 32; x += 24) {
      const v = (x + scroll) / 175;
      c.lineTo(x, y + Math.sin(v + seed) * amplitude * 0.54 + Math.sin(v * 1.8 + seed) * amplitude * 0.39);
    }
    c.lineTo(W, H);
    c.fillStyle = fill;
    c.fill();
  }

  reed(x, y, height, color, bend = 1) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x - 3, y);
    c.quadraticCurveTo(x - 5, y - height * 0.57, x + bend * height * 0.4, y - height);
    c.quadraticCurveTo(x + 5, y - height * 0.36, x + 4, y);
    c.fillStyle = color;
    c.fill();
  }

  flower(x, y, size, petal) {
    this.reed(x, y, size * 3, '#3d744b', -0.3);
    const cy = y - size * 2.6;
    for (let i = 0; i < 5; i++) this.oval(x + Math.cos(i * TAU / 5) * size * 0.65,
      cy + Math.sin(i * TAU / 5) * size * 0.65, size * 0.46, size * 0.46, petal);
    this.oval(x, cy, size * 0.45, size * 0.45, '#ffcf58');
  }

  mushroom(x, y, s, warm) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    this.rounded(-4, -21, 8, 21, 4, '#f7d4a4', '#76533b');
    const cap = this.gradient(0, -33, 0, -13, [[0, warm ? '#f8ad66' : '#ffae9b'], [1, warm ? '#aa502e' : '#be5860']]);
    c.beginPath();
    c.moveTo(-17, -16);
    c.bezierCurveTo(-16, -39, 11, -41, 17, -18);
    c.quadraticCurveTo(6, -10, -17, -16);
    c.fillStyle = cap;
    c.fill();
    this.oval(-6, -27, 4, 2.6, '#ffe0ae');
    this.oval(6, -24, 2.8, 2.1, '#ffe0ae');
    c.restore();
  }

  platform(surface, p, camera) {
    const { x, y, w, h, ground } = surface;
    if (x + w < camera - 70 || x > camera + W + 70) return;
    const c = this.ctx;
    const left = Math.max(x, camera - 50);
    const right = Math.min(x + w, camera + W + 50);
    this.rounded(x + 4, y + 8, w, h + 4, ground ? 16 : 10, '#18373464');
    const stone = this.gradient(0, y + 8, 0, y + h, [[0, p.earth], [1, p.deep]]);
    this.rounded(x, y + 4, w, h - 3, ground ? 14 : 9, stone, p.deep, 3);
    c.save();
    c.beginPath();
    c.roundRect(x + 2, y + 8, w - 4, h - 8, 8);
    c.clip();
    for (let row = 0; row < (ground ? 6 : 1); row++) {
      const ry = y + 22 + row * 28;
      const offset = x + (row % 2) * 24;
      for (let col = Math.max(0, Math.floor((left - offset) / 53)); offset + col * 53 < right + 40; col++) {
        const rx = offset + col * 53;
        const n = noise(rx + row * 7);
        this.polygon([[rx + 4, ry + 5], [rx + 11, ry], [rx + 36 + n * 11, ry + 1],
          [rx + 49, ry + 9], [rx + 41, ry + 22], [rx + 6, ry + 24], [rx, ry + 16]],
          n > 0.53 ? '#ffd99117' : '#351f321d', '#382e3638', 1);
        this.rounded(rx + 13, ry + 5, 9 + n * 15, 2, 1, '#ffe4ab27');
      }
    }
    c.restore();

    const turf = this.gradient(0, y - 5, 0, y + 17, [[0, '#e0f59a'], [0.27, p.grass], [0.7, p.grass], [1, p.edge]]);
    const deckHeight = ground ? 15 : 10;
    this.rounded(x, y - 5, w, deckHeight + 4, 7, turf, p.edge, 2);
    this.rounded(x + 7, y - 4, w - 14, 2, 1, '#f2ffd795');
    for (let i = Math.max(0, Math.floor((left - x) / 39)); x + i * 39 < Math.min(right, x + w - 15); i++) {
      const rx = x + i * 39 + 10;
      const n = noise(rx);
      this.oval(rx, y + 7, 4 + n * 5, 2, p.edge + '8a');
      if (ground && n > 0.68) {
        this.reed(rx, y - 1, 9 + n * 7, p.grass, n > 0.85 ? 1 : -1);
        this.reed(rx + 7, y - 2, 10 + n * 7, p.edge, 1);
      }
      if (ground && n > 0.88) this.flower(rx + 12, y - 3, 3.6, i % 3 ? '#ffe99f' : '#f9a899');
    }
  }

  coin(x, y, time, scale = 1) {
    const c = this.ctx;
    c.save();
    c.translate(x, y + Math.sin(time * 3.5 + x * 0.013) * 3 * scale);
    c.scale(scale * (0.76 + Math.sin(time * 4 + x * 0.016) * 0.24), scale);
    this.oval(1.5, 2.5, 13, 15, '#663a262e');
    const fill = this.gradient(0, -14, 0, 15, [[0, '#fff4bb'], [0.44, '#ffd45d'], [1, '#e48a2b']]);
    this.oval(0, 0, 12, 14, fill, '#a85c25', 2);
    this.oval(0, 0, 8.3, 10.3, '#eea935', '#fff3b0', 1.5);
    this.star(0, 0, 6.5, '#fff2ac');
    this.oval(-4, -8, 2.2, 1.3, '#fffde3');
    c.restore();
  }

  spikes(spike) {
    const { x, y, w, h } = spike;
    const count = Math.max(1, Math.round(w / 17));
    const unit = w / count;
    this.rounded(x - 1, y + h - 5, w + 2, 8, 3, '#623f4b', '#4b3541');
    const fill = this.gradient(0, y, 0, y + h, [[0, '#fff6c8'], [0.49, '#eea28e'], [1, '#a75462']]);
    for (let i = 0; i < count; i++) {
      const px = x + i * unit;
      this.polygon([[px, y + h - 2], [px + unit * 0.49, y], [px + unit, y + h - 2]], fill, '#804956', 1.5);
      this.polygon([[px + 3, y + h - 4], [px + unit * 0.48, y + 4], [px + unit * 0.5, y + h - 4]], '#fff1baab');
    }
  }

  duck(x, feet, time, { scale = 1, facing = 1, stride = 0, airborne = false, dashing = false } = {}) {
    const c = this.ctx;
    c.save();
    c.translate(x, feet);
    c.scale(scale * facing, scale);
    if (!airborne) this.oval(0, 0, 24, 5.2, '#25372555');
    c.translate(0, airborne ? 0 : -Math.abs(Math.sin(stride)) * 2 + Math.sin(time * 3.6) * 0.65);
    if (dashing) c.rotate(0.2);
    const foot = n => this.rounded(-10 + n, -7, 19, 7, 4, '#ed8c36', '#773e2e', 1.7);
    foot(7 - Math.sin(stride) * 5);
    foot(-7 + Math.sin(stride) * 5);
    const plumage = this.gradient(0, -47, 0, -6, [[0, '#fff5b1'], [0.42, '#ffdb65'], [0.81, '#f8b642'], [1, '#ee9335']]);
    c.beginPath();
    c.moveTo(-21, -17);
    c.quadraticCurveTo(-29, -22, -28, -31);
    c.lineTo(-15, -26);
    c.quadraticCurveTo(-8, -32, 8, -30);
    c.bezierCurveTo(32, -25, 26, -6, 8, -4);
    c.quadraticCurveTo(-13, -2, -21, -17);
    c.fillStyle = plumage;
    c.fill();
    c.strokeStyle = '#784827';
    c.lineWidth = 2.2;
    c.stroke();
    this.oval(8, -36, 18, 17, plumage, '#784827', 2);
    this.polygon([[-3, -49], [-8, -56], [1, -54], [7, -58], [10, -51]], '#ffe58c', '#784827', 1.8);
    this.oval(3, -48, 8, 2.8, '#fff9c4');
    this.oval(10, -29, 12, 5.2, '#f4a83b64');
    this.rounded(-5, -30, 29, 6, 3, '#c95145', '#7f3a39', 1.4);
    const flutter = Math.sin(time * 7) * 2.6;
    this.polygon([[-5, -29], [-19, -30], [-31, -25 + flutter], [-23, -23], [-33, -16 + flutter], [-16, -19], [-1, -26]], '#e86354', '#853f3a', 1.6);
    this.oval(-3, -27, 4.6, 3.7, '#f97a63', '#853f3a', 1.2);
    const wing = this.gradient(0, -24, 0, -7, [[0, '#ffe386'], [1, '#ed9f33']]);
    this.oval(-7, -17, 11, 6.6, wing, '#c4772f', 1.4);
    this.oval(-9, -19, 6, 1.7, '#fff0a2');
    this.oval(16, -39, 3.7, 5.3, '#342d31');
    this.oval(17, -41, 1.35, 1.6, '#fffde7');
    this.oval(14, -31.5, 4.5, 2, '#f69660');
    const bill = this.gradient(0, -37, 0, -27, [[0, '#ffc565'], [1, '#eb7839']]);
    this.rounded(22, -37, 15, 9, [4, 6, 6, 4], bill, '#8f492e', 1.7);
    this.rounded(25, -35.4, 8, 1.5, 1, '#ffeab7');
    c.restore();
  }

  beetle(e, time) {
    const c = this.ctx;
    c.save();
    c.translate(e.x + e.w / 2, e.y + e.h);
    c.scale(e.direction, 1);
    const bounce = Math.sin(time * (9 + e.kind * 2) + e.x * 0.03);
    this.oval(0, 0, 22, 4, '#292e394c');
    for (let i = -1; i < 2; i++) this.rounded(i * 11 - 3, -7 + bounce * i, 8, 7, 3, '#59414b', '#372f3e', 1);
    c.translate(0, bounce * 1.3);
    const shells = [['#fdae87', '#a54c64'], ['#b7acec', '#655389'], ['#87ded1', '#3e8b8c']];
    const [gloss, base] = shells[e.kind];
    const shell = this.gradient(0, -28, 0, -5, [[0, gloss], [1, base]]);
    this.oval(-3, -15, 19, 13, shell, '#443747', 2);
    this.oval(-10, -22, 6, 2.8, '#ffffff72');
    this.oval(-12, -13, 3, 3, base);
    this.oval(-4, -18, 2, 2, base);
    this.oval(11, -13, 9.5, 9, '#595266', '#3b3443', 1.5);
    this.oval(15, -15, 3.3, 4, '#fff4c9');
    this.oval(16, -14.7, 1.4, 2, '#352f3e');
    c.strokeStyle = '#4e4054';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(10, -20);
    c.quadraticCurveTo(12, -29, 17, -31);
    c.stroke();
    this.oval(17, -31, 2.2, 2.2, gloss);
    c.restore();
  }

  chest(x, y, time, open = false) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    const light = c.createRadialGradient(28, 34, 3, 28, 34, open ? 99 : 61);
    light.addColorStop(0, '#ffdc7888');
    light.addColorStop(1, '#ffdc7800');
    this.oval(28, 30, 100, 100, light);
    this.oval(29, 53, 35, 7, '#42332768');
    const wood = this.gradient(0, 12, 0, 51, [[0, '#c77c4d'], [1, '#7e3e38']]);
    const trim = this.gradient(0, 5, 0, 54, [[0, '#fff4a3'], [0.46, '#f1b04c'], [1, '#bc762f']]);
    this.rounded(0, 18, 58, 34, 7, wood, '#714434', 3);
    this.rounded(4, 25, 50, 5, 2, '#e5965877');
    this.rounded(3, 34, 52, 3, 2, '#613b355e');
    for (const px of [6, 43]) this.rounded(px, 15, 9, 38, 3, trim, '#9e5e33', 1.5);
    if (open) {
      this.rounded(-1, 2, 60, 20, [10, 10, 3, 3], wood, '#91512c', 3);
      this.rounded(5, 19, 48, 8, 4, '#fff7bf');
    } else {
      this.rounded(-2, 8, 62, 20, [11, 11, 4, 4], wood, '#905131', 3);
      this.rounded(2, 10, 54, 4, 2, '#ffbf7877');
    }
    this.rounded(-2, 24, 62, 6, 2, trim, '#995626', 1.5);
    this.rounded(22, 23, 14, 19, 4, trim, '#96592f', 1.7);
    this.oval(29, 30, 2.7, 2.9, '#734337');
    this.rounded(28, 31, 2.2, 5, 1, '#734337');
    this.star(51, -4 + Math.sin(time * 4) * 5, 7, '#fff8c1');
    this.star(12, -9 + Math.cos(time * 2) * 6, 4, '#fff4a8');
    c.restore();
  }

  flag(x, y, active, time) {
    const flutter = Math.sin(time * 5) * 4;
    this.rounded(x, y - 68, 5, 68, 2.5, '#805742');
    this.oval(x + 2.5, y - 69, 5, 5, '#ffd975', '#856047', 1.2);
    this.polygon([[x + 4, y - 64], [x + 41, y - 60 + flutter], [x + 33, y - 46 + flutter],
      [x + 42, y - 40 + flutter], [x + 4, y - 43]], active ? '#ffc966' : '#f0e1ad', '#856047', 1.5);
    this.star(x + 20, y - 51, 6, active ? '#fff5b3' : '#a88c64');
  }

  water(p, time, camera) {
    const c = this.ctx;
    const fill = this.gradient(0, 608, 0, H, [[0, p.water + 'c0'], [1, p.deep]]);
    c.fillStyle = fill;
    c.fillRect(0, 614, W, 106);
    for (let i = 0; i < 39; i++) {
      const x = ((noise(i + 30) * W - camera * 0.72 + time * (3 + i % 3)) % W + W) % W;
      const y = 620 + noise(i * 2 + 49) * 92;
      this.rounded(x, y, 10 + noise(i + 2) * 38, 1.5, 1, i % 3 ? '#e3fff03a' : '#ffffb877');
    }
  }

  intro(p, time) {
    this.water(p, time, 0);
    this.platform({ x: -20, y: 588, w: 542, h: 156, ground: true }, p, 0);
    this.platform({ x: 605, y: 581, w: 732, h: 163, ground: true }, p, 0);
    this.platform({ x: 632, y: 425, w: 148, h: 36 }, p, 0);
    this.platform({ x: 1065, y: 436, w: 191, h: 36 }, p, 0);
    this.platform({ x: 763, y: 523, w: 269, h: 40 }, p, 0);
    this.mushroom(735, 580, 1.2, false);
    this.mushroom(754, 580, 0.74, true);
    this.mushroom(1208, 580, 1.48, false);
    this.flower(1087, 580, 8, '#ffb8ac');
    this.flower(1125, 437, 6, '#fff0a6');
    this.flower(780, 523, 5, '#fff0a6');
    this.flag(1225, 437, true, time);
    this.chest(1129, 382, time);
    this.beetle({ x: 1030 + Math.sin(time * 1.3) * 23, y: 550, w: 36, h: 30, kind: 1, direction: Math.cos(time * 1.3) > 0 ? 1 : -1 }, time);
    this.beetle({ x: 827 + Math.sin(time) * 20, y: 550, w: 36, h: 30, kind: 0, direction: Math.cos(time) > 0 ? 1 : -1 }, time);
    this.oval(896, 522, 80, 11, '#20392f58');
    const glow = this.ctx.createRadialGradient(913, 372, 12, 913, 372, 220);
    glow.addColorStop(0, '#fff3ae66');
    glow.addColorStop(1, '#fff3ae00');
    this.oval(913, 372, 220, 205, glow);
    this.duck(893, 478 + Math.sin(time * 2.1) * 16, time, { scale: 4.1, airborne: true, stride: time * 2 });
    for (let i = 0; i < 5; i++) this.coin(655 + i * 32, 386 - Math.sin(i * 0.65) * 62, time, 0.92);
    for (let i = 0; i < 5; i++) {
      const x = 1016 + i * 34;
      this.coin(x, 295 + i * 7 - Math.sin(i * 0.72) * 53, time, 1 - i * 0.08);
    }
    this.star(1007, 244 + Math.sin(time * 2) * 8, 11, '#fff6c6');
    this.star(806, 298 + Math.cos(time * 2) * 7, 8, '#fffaf0');
  }

  effects(events, combo) {
    const style = {
      coin: [10, '#ffe28a', 135], stomp: [18, '#ffada0', 240], jump: [7, '#f6efd1', 100],
      dash: [16, '#f8e5a0', 270], land: [8, '#e3d3a5', 120], hurt: [18, '#ff9a89', 210],
      win: [54, '#ffdd77', 350], checkpoint: [16, '#c3eb9b', 180],
    };
    for (const event of events) {
      const data = style[event.type];
      if (!data) continue;
      const [count, color, speed] = data;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const force = speed * (0.3 + Math.random() * 0.7);
        this.particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * force,
          vy: Math.sin(angle) * force - 45, age: 0, life: 0.24 + Math.random() * (event.type === 'win' ? 0.95 : 0.39),
          color, size: 2 + Math.random() * 4, star: i % 3 === 0 });
      }
      if (event.value || event.type === 'checkpoint') {
        const recentCoin = event.type === 'coin' && this.popups.findLast(popup =>
          popup.type === 'coin' && popup.age < 0.34 && Math.abs(popup.x - event.x) < 110);
        if (recentCoin) {
          recentCoin.value += event.value;
          recentCoin.text = `+${recentCoin.value}`;
          recentCoin.x = event.x;
          recentCoin.y = event.y;
          recentCoin.age = 0;
          continue;
        }
        const caption = event.type === 'stomp' && combo > 1 ? `+${event.value}  ×${combo}` :
          event.value ? `+${event.value}` : 'Checkpoint';
        this.popups.push({ type: event.type, value: event.value, text: caption, x: event.x, y: event.y, age: 0, color });
      }
      this.shake = Math.max(this.shake, { stomp: 5, dash: 2, hurt: 10, win: 12 }[event.type] || 0);
    }
  }

  drawEffects(dt) {
    const c = this.ctx;
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 310 * dt;
      c.globalAlpha = 1 - p.age / p.life;
      if (p.star) this.star(p.x, p.y, p.size * 1.35, p.color);
      else this.oval(p.x, p.y, p.size, p.size * 0.7, p.color);
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    c.textAlign = 'center';
    c.font = '800 24px system-ui, sans-serif';
    for (const popup of this.popups) {
      popup.age += dt;
      if (popup.age >= 0.85) continue;
      c.globalAlpha = Math.min(1, (0.85 - popup.age) * 4);
      const y = popup.y - 22 - popup.age * 61;
      c.lineWidth = 5;
      c.strokeStyle = ink;
      c.strokeText(popup.text, popup.x, y);
      c.fillStyle = popup.color;
      c.fillText(popup.text, popup.x, y);
    }
    this.popups = this.popups.filter(p => p.age < 0.85);
    c.globalAlpha = 1;
  }

  frame(game, time, dt) {
    const c = this.ctx;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    const palette = game.level.palette;
    const p = PALETTES[palette];
    const title = game.phase === 'title';
    const camera = title ? 0 : game.camera;
    this.backdrop(p, camera, time, palette);
    if (title) {
      this.intro(p, time);
    } else {
      this.water(p, time, camera);
      c.save();
      this.shake = Math.max(0, this.shake - dt * 33);
      c.translate(-camera + Math.sin(time * 113) * this.shake, Math.cos(time * 127) * this.shake * 0.64);
      for (const surface of game.platforms) this.platform(surface, p, camera);
      for (const g of game.ground) {
        if (g.x + g.w < camera || g.x > camera + W) continue;
        for (let x = g.x + 41; x < g.x + g.w - 32; x += 103) {
          if (x < camera - 30 || x > camera + W + 30 || game.spikes.some(s => x > s.x - 17 && x < s.x + s.w + 17)) continue;
          if (noise(x) > 0.53) this.mushroom(x, g.y - 2, 0.48 + noise(x) * 0.45, palette === 'orchard');
          else if (noise(x) > 0.25) this.flower(x, g.y - 3, 4.4, '#ffe4a0');
        }
      }
      const marker = game.ground.find(g => game.level.checkpoint >= g.x && game.level.checkpoint < g.x + g.w);
      this.flag(game.level.checkpoint, marker.y, game.checkpoint, time);
      for (const spike of game.spikes) if (spike.x + spike.w > camera && spike.x < camera + W) this.spikes(spike);
      for (const coin of game.coins) {
        if (!coin.taken && coin.x > camera - 25 && coin.x < camera + W + 25) this.coin(coin.x, coin.y, time);
      }
      for (const e of game.enemies) if (e.alive && e.x > camera - 45 && e.x < camera + W + 45) this.beetle(e, time);
      this.chest(game.chest.x, game.chest.y, time, game.phase === 'victory');
      const d = game.player;
      if (d.dashTime > 0) {
        for (let i = 3; i > 0; i--) {
          c.globalAlpha = 0.09 * (4 - i);
          this.duck(d.x + d.w / 2 - d.facing * i * 22, d.y + d.h, time, { scale: 0.85, facing: d.facing, airborne: true, dashing: true });
        }
      }
      c.globalAlpha = d.immune > 0 && Math.floor(time * 15) % 2 ? 0.43 : 1;
      this.duck(d.x + d.w / 2, d.y + d.h, time, { facing: d.facing, stride: d.stride, airborne: !d.grounded, dashing: d.dashTime > 0 });
      c.globalAlpha = 1;
      this.drawEffects(dt);
      c.restore();
    }
    const vignette = c.createRadialGradient(W * 0.53, H * 0.42, 232, W * 0.53, H * 0.47, 754);
    vignette.addColorStop(0, '#122d3600');
    vignette.addColorStop(1, '#142e3b66');
    c.fillStyle = vignette;
    c.fillRect(0, 0, W, H);
  }
}
