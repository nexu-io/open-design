import { HEIGHT, ISLANDS, WIDTH } from './config.js';

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, points, stroke, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function ramp(ctx, x, y, endX, endY, ...stops) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
  return gradient;
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  return gradient;
}

const random = (n) => (Math.sin(n * 127.1 + 311.7) * 43758.5453) % 1 + 1;
const seed = (n) => random(n) % 1;

function diamond(ctx, x, y, w, h) {
  ctx.beginPath();
  ctx.moveTo(x - w + 6, y - 3);
  ctx.lineTo(x - 7, y - h + 3);
  ctx.quadraticCurveTo(x, y - h - 1, x + 7, y - h + 3);
  ctx.lineTo(x + w - 6, y - 3);
  ctx.quadraticCurveTo(x + w + 1, y, x + w - 6, y + 3);
  ctx.lineTo(x + 7, y + h - 3);
  ctx.quadraticCurveTo(x, y + h + 1, x - 7, y + h - 3);
  ctx.lineTo(x - w + 6, y + 3);
  ctx.quadraticCurveTo(x - w - 1, y, x - w + 6, y - 3);
  ctx.closePath();
}

function felt(ctx, colors, n, bramble) {
  const [light, mid, dark] = colors;
  oval(ctx, 3, 15, 55, 24, '#4c365126');
  diamond(ctx, 0, 11, 57, 31);
  ctx.fillStyle = ramp(ctx, -45, 0, 54, 28, mid, dark);
  ctx.fill();
  for (let i = 0; i < 15; i++) {
    const x = -46 + i * 6.4;
    const y = 31 - Math.abs(x) * .53;
    line(ctx, [[x, y - 1], [x + 1, y + 7]], '#ffe2fa46', 1.1);
  }
  diamond(ctx, 0, 0, 57, 31);
  ctx.fillStyle = ramp(ctx, -27, -25, 32, 31, light, mid);
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 140; i++) {
    const x = (seed(n + i * 2.2) - .5) * 118;
    const y = (seed(n + i * 13.2) - .5) * 63;
    line(ctx, [[x, y], [x + 2.5 + seed(n + i) * 2, y - 1.15]], i % 3 ? '#fff8ed36' : '#55426525', .8);
  }
  ctx.restore();
  diamond(ctx, 0, 0, 55, 29);
  ctx.strokeStyle = '#fff3ff95';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  diamond(ctx, 0, 0, 47, 24);
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = '#ffefdcac';
  ctx.lineWidth = 1.05;
  ctx.stroke();
  ctx.setLineDash([]);
  if (bramble) {
    for (let i = 0; i < 8; i++) {
      const x = (i % 4 - 1.5) * 9;
      const y = i < 4 ? -11 : -4;
      line(ctx, [[x - 7, y + 8], [x + 1, y - 8], [x + 6, y + 6]], '#624664', 2);
      oval(ctx, x + 1, y - 6, 4, 2.1, '#854e77');
      oval(ctx, x - 1, y - 8, 2.6, 1.3, '#eda2a9');
    }
  }
}

function gap(ctx, deep, built, thread) {
  const edge = deep ? '#7c82b5' : '#9c75a9';
  diamond(ctx, 0, 2, 53, 28);
  ctx.fillStyle = deep ? '#777ab743' : '#a57dbe3b';
  ctx.fill();
  ctx.setLineDash([3.5, 4.5]);
  ctx.strokeStyle = '#fff5e7c9';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  if (built) {
    diamond(ctx, 0, 0, 56, 29);
    ctx.fillStyle = ramp(ctx, -15, -27, 14, 29, '#ffedc0', thread, '#b77672');
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (let i = -7; i <= 7; i++) {
      const x = i * 10;
      ctx.beginPath();
      ctx.moveTo(x - 38, 31);
      ctx.bezierCurveTo(x + 15, 12, x - 15, -8, x + 38, -31);
      ctx.strokeStyle = '#985e773b';
      ctx.lineWidth = 4.7;
      ctx.stroke();
      ctx.translate(1, -1.5);
      ctx.strokeStyle = '#fff4cfcb';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.translate(-1, 1.5);
    }
    ctx.restore();
  } else {
    for (const x of [-34, 34]) {
      oval(ctx, x, 0, 6, 4, edge);
      oval(ctx, x, -1, 3.8, 2, '#f3d8ec');
    }
    ctx.fillStyle = '#4e4369';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 16px system-ui';
    ctx.fillText(deep ? '2' : '1', 0, 0);
  }
}

function wool(ctx, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  const r = radius;
  oval(ctx, 1, r * .74, r * 1.13, r * .42, '#62405f45');
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = ramp(ctx, -r * .5, -r, r * .45, r, '#fff2b7', '#f7bb76', '#b86a62');
  ctx.fill();
  ctx.clip();
  for (let i = -4; i < 5; i++) {
    const k = i * r / 4;
    ctx.beginPath();
    ctx.moveTo(-r * 1.4, k + r * .58);
    ctx.quadraticCurveTo(0, k - r * .88, r * 1.35, k - r * .6);
    ctx.lineWidth = 2.7;
    ctx.strokeStyle = '#fff1beb0';
    ctx.stroke();
    ctx.translate(0, 2.3);
    ctx.lineWidth = .9;
    ctx.strokeStyle = '#9c5d684d';
    ctx.stroke();
    ctx.translate(0, -2.3);
  }
  ctx.restore();
  oval(ctx, x - r * .23, y - r * .57, r * .28, r * .09, '#fff9e0b8');
}

function flower(ctx, x, y, r, light = '#fff1cc', petal = '#f7a7b7') {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < 5; i++) {
    oval(ctx, 0, -r * .72, r * .56, r * .8, ramp(ctx, 0, -r * 1.45, 0, 0, light, petal));
    ctx.rotate(Math.PI * .4);
  }
  oval(ctx, 0, 0, r * .44, r * .44, '#ffe79e');
  oval(ctx, -r * .12, -r * .12, r * .16, r * .16, '#fff8d1');
  ctx.restore();
}

function sprig(ctx, x, y, s, n) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  line(ctx, [[-5, 3], [0, -9], [-4, -21]], '#635775', 1.7);
  line(ctx, [[0, -5], [6, -12]], '#635775', 1.7);
  oval(ctx, 6, -12, 5, 2.3, '#8c9c83');
  oval(ctx, -4, -20, 3, 5.2, '#a4a885');
  flower(ctx, -5, -24, 4.3, '#fff2d3', n % 2 ? '#db8eaa' : '#c29acf');
  ctx.restore();
}

function flag(ctx, time, unlocked) {
  oval(ctx, 0, 4, 17, 7, '#4e36564f');
  oval(ctx, -7, 0, 12, 6, '#887399');
  oval(ctx, -7, -2, 8, 3.5, '#cbb2d6');
  line(ctx, [[-7, 0], [-7, -53]], '#6a4c71', 4);
  line(ctx, [[-8, -8], [-8, -53]], '#e7c9b8', 1.3);
  const sway = Math.sin(time * 2.4) * 4;
  ctx.beginPath();
  ctx.moveTo(-5, -51);
  ctx.bezierCurveTo(8, -59, 21, -41 + sway, 39, -51 + sway);
  ctx.lineTo(29, -36 + sway);
  ctx.lineTo(38, -25 + sway);
  ctx.bezierCurveTo(24, -17 + sway, 7, -33, -5, -27);
  ctx.closePath();
  ctx.fillStyle = unlocked ? ramp(ctx, 0, -52, 32, -28, '#fff0a9', '#e4a278') : ramp(ctx, 0, -52, 32, -28, '#eec8ff', '#ab7abe');
  ctx.fill();
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = '#fff6e7bd';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.setLineDash([]);
  flower(ctx, 12, -40, 5.5, '#fff9dc', unlocked ? '#f6ad76' : '#9f6eb4');
  oval(ctx, -7, -55, 4.5, 4.5, '#ffe09a');
}

function traveller(ctx, t, direction, hop) {
  oval(ctx, 0, 5, 23 - hop * .3, 9 - hop * .12, '#3b27475a');
  ctx.translate(0, -hop + Math.sin(t * 3.2) * 1.5);
  ctx.scale(direction, 1);
  const cap = ramp(ctx, -17, -61, 15, -31, '#ffe29d', '#e89f77', '#b56772');
  oval(ctx, -9, 1, 8, 4.5, '#684665');
  oval(ctx, 10, 1, 8, 4.5, '#684665');
  oval(ctx, 0, -13, 19, 17, ramp(ctx, 0, -29, 0, 3, '#d2badf', '#77528a'));
  oval(ctx, 15, -13, 8, 9, '#b0736a');
  oval(ctx, 15, -16, 8, 5, '#efbd85');
  line(ctx, [[10, -12], [20, -12]], '#f9d39a', 1.2);
  oval(ctx, 1, -33, 19, 17, '#ffd8aa');
  oval(ctx, -15, -29, 6.5, 6.5, '#e9a39a');
  oval(ctx, 15, -28, 5, 5, '#efaca3');
  oval(ctx, -6, -30, 2.1, Math.sin(t * .91) > .998 ? .6 : 2.9, '#4a3454');
  oval(ctx, 8, -30, 2.1, Math.sin(t * .91) > .998 ? .6 : 2.9, '#4a3454');
  oval(ctx, -9, -25, 4, 1.8, '#ec91a1');
  oval(ctx, 10, -25, 3, 1.8, '#ec91a1');
  ctx.beginPath();
  ctx.arc(1, -25, 3.3, .12, Math.PI - .12);
  ctx.strokeStyle = '#8b5263';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  oval(ctx, 0, -45, 24, 8, '#9b5d72');
  oval(ctx, -2, -49, 23, 14, cap);
  ctx.beginPath();
  ctx.ellipse(-1, -49, 18, 10, 0, Math.PI * .18, Math.PI * .91);
  ctx.setLineDash([2, 2.5]);
  ctx.strokeStyle = '#fff2b9d4';
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.save();
  ctx.translate(-5, -59);
  ctx.rotate(-.64);
  oval(ctx, 2, -4, 4.4, 9, '#81937c');
  oval(ctx, 1.1, -5.5, 1.2, 6, '#d1d39f');
  ctx.restore();
}

function cloud(ctx, x, y, s, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.globalAlpha *= alpha;
  const shade = ramp(ctx, 0, -33, 0, 25, '#fffaf0', '#f8e4e7');
  oval(ctx, 0, 9, 92, 16, shade);
  oval(ctx, -38, -1, 39, 22, shade);
  oval(ctx, 0, -11, 42, 26, shade);
  oval(ctx, 39, 1, 40, 18, shade);
  ctx.restore();
}

function distantHill(ctx, y, color, offset) {
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.bezierCurveTo(140, y - 105, 232, y - 20, 344, y - 71);
  ctx.bezierCurveTo(500, y - 159, 536, y - 35, 695, y - 97);
  ctx.bezierCurveTo(820, y - offset, 886, y - 31, 980, y - 80);
  ctx.bezierCurveTo(1100, y - 159, 1184, y - 72, WIDTH, y - 98);
  ctx.lineTo(WIDTH, HEIGHT);
  ctx.lineTo(0, HEIGHT);
  ctx.fillStyle = color;
  ctx.fill();
}

function foreground(ctx, x, y, s, hue) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  oval(ctx, 0, 18, 116, 27, '#866b9d36');
  oval(ctx, 0, 5, 111, 25, '#9580ad');
  oval(ctx, 0, -2, 111, 26, ramp(ctx, -30, -24, 50, 24, hue, '#ac88bc'));
  ctx.beginPath();
  ctx.ellipse(0, -2, 99, 20, 0, 0, Math.PI * 2);
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#fff0e6a4';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.setLineDash([]);
  for (let i = 0; i < 9; i++) {
    sprig(ctx, (i - 4) * 19, (seed(i + 87) - .5) * 22, .56 + seed(i + 31) * .76, i);
  }
  ctx.restore();
}

export class YarnRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.back = document.createElement('canvas');
    this.board = document.createElement('canvas');
    this.photo = new Image();
    this.photo.onload = () => { this.sceneDirty = true; };
    this.photo.src = './assets/bg.jpg';
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.particles = [];
    this.popups = [];
    this.sceneDirty = true;
  }

  reset(game) {
    this.particles = [];
    this.popups = [];
    this.ping = null;
    this.shake = 0;
    this.facing = 1;
    this.last = { ...game.player };
    this.travel = null;
    this.boardDirty = true;
  }

  configure(game, compact) {
    const width = Math.max(1, Math.round(this.canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1)));
    const height = Math.round(width * HEIGHT / WIDTH);
    if (this.back.width !== width || this.back.height !== height || this.canvas.width !== width) {
      for (const layer of [this.canvas, this.back, this.board]) {
        layer.width = width;
        layer.height = height;
      }
      this.sceneDirty = true;
      this.boardDirty = true;
    }
    if (this.level === game.level && this.compact === compact) return;
    this.level = game.level;
    this.compact = compact;
    this.palette = ISLANDS[game.level.island];
    this.tiles = [];
    game.level.map.forEach((row, z) => [...row].forEach((tile, x) => {
      if (tile !== ' ') this.tiles.push({ x, z, tile });
    }));
    this.tiles.sort((a, b) => (a.x + a.z) - (b.x + b.z));
    const horizontal = this.tiles.map(({ x, z }) => x - z);
    const vertical = this.tiles.map(({ x, z }) => x + z);
    const x0 = Math.min(...horizontal) - 1;
    const x1 = Math.max(...horizontal) + 1;
    const y0 = Math.min(...vertical) - 1;
    const y1 = Math.max(...vertical) + 1;
    this.scale = Math.min((compact ? 1130 : 690) / ((x1 - x0) * 57), (compact ? 498 : 392) / ((y1 - y0) * 31));
    this.originX = (compact ? 640 : 892) - (x0 + x1) * .5 * 57 * this.scale;
    this.originY = 386 - (y0 + y1) * .5 * 31 * this.scale;
    this.travel = null;
    this.sceneDirty = true;
    this.boardDirty = true;
  }

  project(x, z) {
    return { x: this.originX + (x - z) * 57 * this.scale, y: this.originY + (x + z) * 31 * this.scale };
  }

  tileAt(x, y) {
    for (const tile of this.tiles ?? []) {
      const p = this.project(tile.x, tile.z);
      const distance = Math.abs(x - p.x) / 57 + Math.abs(y - p.y) / 31;
      if (distance <= this.scale * 1.04) return tile;
    }
    return null;
  }

  drawBackdrop() {
    const ctx = this.back.getContext('2d');
    ctx.setTransform(this.back.width / WIDTH, 0, 0, this.back.height / HEIGHT, 0, 0);
    ctx.fillStyle = ramp(ctx, 0, 0, 0, HEIGHT, '#fae5db', '#f3dce8', '#d5c2e9');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.photo.naturalWidth) {
      const scale = Math.max(WIDTH / this.photo.width, HEIGHT / this.photo.height);
      const w = this.photo.width * scale;
      const h = this.photo.height * scale;
      ctx.globalAlpha = .31;
      ctx.drawImage(this.photo, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const sunX = this.compact ? 990 : 1052;
    oval(ctx, sunX, 161, 174, 174, glow(ctx, sunX, 161, 174, '#ffe7b4bb'));
    oval(ctx, sunX, 161, 71, 71, ramp(ctx, 0, 88, 0, 230, '#fff3c9', '#f7c4a6'));
    ctx.beginPath();
    ctx.arc(sunX, 161, 79, 0, Math.PI * 2);
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = '#fff8deef';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    cloud(ctx, 760, 126, .85, .71);
    cloud(ctx, 1176, 241, .92, .76);
    cloud(ctx, 196, 137, 1.24, .51);
    distantHill(ctx, 452, '#c6a9cd49', 210);
    distantHill(ctx, 515, '#c5aed574', 155);
    distantHill(ctx, 600, ramp(ctx, 0, 445, 0, HEIGHT, '#e9d6eb', '#d4bee5'), 115);
    for (let i = 0; i < 260; i++) {
      const x = seed(i * 2.1) * WIDTH;
      const y = 310 + seed(i * 7.2) * 400;
      line(ctx, [[x, y], [x + 2 + seed(i + 39) * 16, y]], i % 6 ? '#fff8f351' : '#9f85b02c', i % 4 ? 1 : 1.7);
    }
    ctx.beginPath();
    ctx.moveTo(-70, 607);
    ctx.bezierCurveTo(238, 488, 228, 652, 470, 641);
    ctx.bezierCurveTo(700, 622, 639, 547, 817, 563);
    ctx.bezierCurveTo(1047, 588, 1092, 636, 1300, 540);
    ctx.strokeStyle = '#fff9e88e';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 10]);
    ctx.stroke();
    ctx.setLineDash([]);
    foreground(ctx, 42, 697, 1.46, '#e4c4ee');
    foreground(ctx, 602, 623, .7, '#e9cbe7');
    foreground(ctx, 1231, 591, .8, '#f0d3e8');
    foreground(ctx, 1158, 692, 1.14, '#e0bee7');
    this.sceneDirty = false;
  }

  drawBoard(game) {
    const ctx = this.board.getContext('2d');
    ctx.setTransform(this.board.width / WIDTH, 0, 0, this.board.height / HEIGHT, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    for (const { x, z, tile } of this.tiles) {
      const point = this.project(x, z);
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.scale(this.scale, this.scale);
      const n = x * 19 + z * 47;
      if (tile === '_' || tile === '~') {
        gap(ctx, tile === '~', game.hasBridge(x, z), this.palette.thread);
      } else {
        felt(ctx, this.palette.felt, n, tile === '#');
        if (tile === '.' || tile === 'S') {
          if (n % 3 === 0) sprig(ctx, -27, -3, .72, n);
          if (n % 2) flower(ctx, 28, 4, 3.2, '#fff7df', '#d99ec8');
          if (tile === 'S') {
            oval(ctx, 0, 5, 16, 8, '#754e8d4d');
            oval(ctx, 0, 4, 11, 5, '#d0accbd0');
          }
        }
      }
      ctx.restore();
    }
    this.boardDirty = false;
  }

  event(event, time) {
    if (event.type === 'blocked') {
      this.ping = { ...event, time };
      this.shake = this.motion ? 3 : 0;
      return;
    }
    const before = this.travelPoint(time);
    const projected = this.project(event.x, event.z);
    if (projected.x !== before.x) this.facing = projected.x > before.x ? 1 : -1;
    this.last = { x: event.x, z: event.z };
    this.travel = { from: before, target: projected, time };
    if (event.type === 'stitch' || event.type === 'rewind') this.boardDirty = true;
    if (!['step', 'blocked'].includes(event.type)) {
      const color = event.type === 'bloom' ? '#f399b0' : this.palette.thread;
      const amount = event.type === 'win' ? 64 : 27;
      this.shake = this.motion && event.type === 'win' ? 6 : this.motion && event.type === 'stitch' ? 3.5 : 0;
      for (let i = 0; this.motion && i < amount; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 30 + Math.random() * 145;
        this.particles.push({
          x: projected.x, y: projected.y - 14, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
          t: time, life: .34 + Math.random() * .57, r: 1.5 + Math.random() * 3, color: i % 3 ? color : '#fff5db',
        });
      }
      const message = event.type === 'spool' ? `+${event.picked} yarn` :
        event.type === 'rewind' ? 'Mended' : `+${event.points}${event.type === 'bloom' && event.combo > 1 ? `  ×${event.combo}` : ''}`;
      this.popups.push({ ...projected, time, message });
    }
  }

  travelPoint(time) {
    if (!this.travel) return { ...this.project(this.last.x, this.last.z), hop: 0 };
    const { from, target, time: start } = this.travel;
    const progress = Math.min(1, Math.max(0, (time - start) / .13));
    const eased = progress * (2 - progress);
    return {
      x: from.x + (target.x - from.x) * eased,
      y: from.y + (target.y - from.y) * eased,
      hop: this.motion ? Math.sin(progress * Math.PI) * 11 : 0,
    };
  }

  draw(game, time, dt, compact) {
    this.configure(game, compact);
    if (this.sceneDirty) this.drawBackdrop();
    if (this.boardDirty) this.drawBoard(game);
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.back, 0, 0, WIDTH, HEIGHT);
    const ambientTime = this.motion ? time : 0;
    cloud(ctx, 540 + Math.sin(ambientTime * .15) * 16, 199, .49, .61);
    cloud(ctx, 1190 + Math.sin(ambientTime * .19) * 15, 376, .53, .7);
    for (let i = 0; i < 34; i++) {
      const x = seed(i + 170) * WIDTH + Math.sin(ambientTime * .65 + i) * 23;
      const y = 85 + seed(i + 240) * 595 + Math.cos(ambientTime * .8 + i) * 9;
      const radius = 1 + seed(i + 321) * 2.1;
      oval(ctx, x, y, radius, radius, i % 4 ? '#fff7ddbf' : '#fff9f1eb');
    }
    ctx.save();
    if (this.shake > .05) {
      ctx.translate(Math.sin(time * 115) * this.shake, Math.sin(time * 147) * this.shake * .46);
      this.shake *= Math.pow(.001, dt);
    }
    ctx.drawImage(this.board, 0, 0, WIDTH, HEIGHT);
    const player = this.travelPoint(time);
    let drawn = false;
    const drawPlayer = () => {
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.scale(this.scale, this.scale);
      traveller(ctx, ambientTime, this.facing, player.hop);
      ctx.restore();
      drawn = true;
    };
    for (const { x, z, tile } of this.tiles) {
      const point = this.project(x, z);
      if (!drawn && point.y > player.y + 6 * this.scale) drawPlayer();
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.scale(this.scale, this.scale);
      const units = game.spoolAt(x, z);
      if (units) {
        wool(ctx, 0, -19 + Math.sin(ambientTime * 2.4 + x) * 2.1, 17);
        if (units > 1) {
          oval(ctx, 16, -9, 9, 9, '#fff4d9');
          ctx.font = '800 11px system-ui';
          ctx.fillStyle = '#684662';
          ctx.textAlign = 'center';
          ctx.fillText(units, 16, -5);
        }
      }
      if (tile === 'F') {
        const picked = game.hasBloom(x, z);
        const bob = Math.sin(ambientTime * 2.5 + z) * 2.5;
        oval(ctx, 0, 2, 17, 8, '#583a654c');
        if (!picked) {
          oval(ctx, 0, -19, 37, 31, glow(ctx, 0, -19, 34, '#fff1ad9e'));
          line(ctx, [[0, 1], [3, -11], [0, -22 + bob]], '#587657', 3.1);
          oval(ctx, 9, -10, 7, 2.8, '#9cbd83');
          flower(ctx, 0, -23 + bob, 10);
        } else flower(ctx, 0, -2, 5, '#fbf0d6', '#a275a6');
      }
      if (tile === 'G') flag(ctx, ambientTime, game.blooms.size === game.totalBlooms);
      ctx.restore();
    }
    if (!drawn) drawPlayer();
    if (this.ping && time - this.ping.time < .45) {
      const { x, y } = this.project(this.ping.x, this.ping.z);
      ctx.globalAlpha = 1 - (time - this.ping.time) / .45;
      diamond(ctx, x, y, 52 * this.scale, 27 * this.scale);
      ctx.strokeStyle = '#a15374';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    this.particles = this.particles.filter(({ t, life }) => time - t < life);
    for (const p of this.particles) {
      const age = time - p.t;
      ctx.globalAlpha = 1 - age / p.life;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + 89 * age * age;
      line(ctx, [[x - p.r, y + p.r], [x + p.r, y - p.r]], p.color, p.r);
    }
    this.popups = this.popups.filter(p => time - p.time < .84);
    ctx.font = `850 ${compact ? 33 : 23}px system-ui`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    for (const p of this.popups) {
      const age = time - p.time;
      ctx.globalAlpha = Math.min(1, (1 - age / .84) * 2);
      const y = p.y - 54 - (this.motion ? age * 41 : 0);
      ctx.strokeStyle = '#654675';
      ctx.fillStyle = '#fff0b7';
      ctx.lineWidth = 4;
      ctx.strokeText(p.message, p.x, y);
      ctx.fillText(p.message, p.x, y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
}
