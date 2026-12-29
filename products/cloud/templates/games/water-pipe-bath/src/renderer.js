import { DIRS, FIELD, PALETTE as P, RULES, cellId, coords } from './config.js';

const { width: W, height: H, x: BX, y: BY, cell: U, cols, rows } = FIELD;
const TAU = 2 * Math.PI;
const clamp = v => Math.min(1, Math.max(0, v));
const noise = seed => {
  const n = Math.sin(seed * 78.233 + 12.9898) * 43758.5453;
  return n - Math.floor(n);
};

function gradient(g, x, y, endX, endY, colors) {
  const paint = g.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function box(g, x, y, w, h, r, fill, edge) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = 1;
    g.stroke();
  }
}

function circle(g, x, y, r, fill, edge) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = fill;
  g.fill();
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = 1;
    g.stroke();
  }
}

function line(g, points, size, color) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (const point of points.slice(1)) g.lineTo(...point);
  g.lineWidth = size;
  g.strokeStyle = color;
  g.stroke();
}

function drop(g, x, y, size, fill) {
  g.beginPath();
  g.moveTo(x, y - size);
  g.bezierCurveTo(x + size * .2, y - size * .4, x + size * .74, y, x + size * .67, y + size * .35);
  g.bezierCurveTo(x + size * .59, y + size * 1.04, x - size * .6, y + size * 1.04, x - size * .67, y + size * .35);
  g.bezierCurveTo(x - size * .74, y, x - size * .2, y - size * .4, x, y - size);
  g.fillStyle = fill;
  g.fill();
}

function midpoint(id) {
  const [x, y] = coords(id);
  return [BX + (x + .5) * U, BY + (y + .5) * U];
}

export function hitCell(x, y) {
  return cellId(Math.floor((x - BX) / U), Math.floor((y - BY) / U));
}

function waterSurface(g, x, y, w, h, time, color) {
  g.beginPath();
  g.moveTo(x, y);
  for (let i = 0; i <= w; i += 2) g.lineTo(x + i, y + Math.sin(i * .12 + time * 6) * 2);
  g.lineTo(x + w, y + h);
  g.lineTo(x, y + h);
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

function drawTub(g, x, y, scale, fill, time) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  const enamel = gradient(g, 0, -28, 0, 49, ['#f1fff3', '#b8e8d9', '#5baba9', '#28636e']);
  const rim = gradient(g, 0, -38, 0, -4, ['#fcfff0', '#b8eddc', '#62b2ab']);
  const foot = gradient(g, 0, 34, 0, 60, ['#fff0b6', '#d69a57', '#784b39']);
  for (const side of [-1, 1]) box(g, side * 52 - 7, 34, 14, 24, 5, foot);
  g.beginPath();
  g.moveTo(-87, -17);
  g.bezierCurveTo(-82, 44, -67, 50, -45, 50);
  g.lineTo(45, 50);
  g.bezierCurveTo(67, 50, 82, 44, 87, -17);
  g.closePath();
  g.fillStyle = enamel;
  g.fill();
  g.strokeStyle = '#d7fff280';
  g.lineWidth = 1.1;
  g.stroke();
  g.beginPath();
  g.ellipse(0, -21, 91, 25, 0, 0, TAU);
  g.fillStyle = rim;
  g.fill();
  g.beginPath();
  g.ellipse(0, -21, 75, 17, 0, 0, TAU);
  g.fillStyle = '#1a5864';
  g.fill();
  g.save();
  g.clip();
  const level = -4 - fill * 29;
  waterSurface(g, -76, level, 152, 39, time, gradient(g, 0, level, 0, 10, ['#a8fff2', '#37dcd8', '#178a9f']));
  for (let i = 0; i < 4; i++) {
    const sx = Math.sin(time * .8 + i * 2) * 54;
    box(g, sx - 6, level + 5 + i * 2, 14, 1.35, .65, '#d2fff1a8');
  }
  g.restore();
  box(g, -63, 9, 126, 2, 1, '#f3fff08f');
  box(g, -44, 17, 88, 1.3, .6, '#f3fff049');
  circle(g, 0, 26, 9, '#377f83', '#d2fff5a4');
  drop(g, 0, 26, 5, '#c4fae8');
  g.restore();
}

function drawTitle(g, time) {
  g.save();
  g.translate(195, 369);
  const halo = g.createRadialGradient(0, 0, 21, 0, 0, 155);
  halo.addColorStop(0, '#6addc239');
  halo.addColorStop(1, '#40d6c000');
  circle(g, 0, 0, 155, halo);
  g.strokeStyle = '#91dacc4b';
  g.lineWidth = 1;
  g.beginPath();
  g.arc(0, 0, 119, 0, TAU);
  g.stroke();
  g.setLineDash([2, 6]);
  g.beginPath();
  g.arc(0, 0, 127, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  for (const rad of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const x = Math.cos(rad) * 127;
    const y = Math.sin(rad) * 127;
    line(g, [[x - 4, y], [x + 4, y]], 1, '#aef8e980');
    line(g, [[x, y - 4], [x, y + 4]], 1, '#aef8e980');
  }
  g.fillStyle = '#020f15a0';
  g.beginPath();
  g.ellipse(0, 86, 104, 13, 0, 0, TAU);
  g.fill();

  const brass = gradient(g, -62, -104, 10, -45, ['#5c372d', '#c2814e', '#ffdb91', '#a05d40', '#714234']);
  const conduit = (weight, color, ox = 0, oy = 0) => {
    g.beginPath();
    g.moveTo(-82 + ox, -50 + oy);
    g.lineTo(-82 + ox, -67 + oy);
    g.quadraticCurveTo(-82 + ox, -91 + oy, -58 + ox, -91 + oy);
    g.lineTo(30 + ox, -91 + oy);
    g.quadraticCurveTo(48 + ox, -91 + oy, 48 + ox, -73 + oy);
    g.lineTo(48 + ox, -49 + oy);
    g.lineWidth = weight;
    g.strokeStyle = color;
    g.stroke();
  };
  conduit(25, '#03171d6e', 0, 4);
  conduit(20, '#513d33');
  conduit(16, brass);
  conduit(2, '#fff1bb90', -4, -5);
  for (const [x, y] of [[-82, -54], [48, -50]]) {
    box(g, x - 14, y - 5, 28, 11, 4, gradient(g, x - 14, y, x + 14, y, ['#85553d', '#f8c681', '#bc764b']), '#ffeeb06e');
    g.fillStyle = '#292e26';
    g.beginPath();
    g.ellipse(x, y + 6, 11, 3, 0, 0, TAU);
    g.fill();
  }
  circle(g, -17, -91, 16, '#5d4735', '#e2b778');
  circle(g, -17, -91, 11, gradient(g, -20, -102, -12, -80, ['#fbde96', '#925e42']), '#fbdf9a');
  g.save();
  g.translate(-17, -91);
  g.rotate(-.55 + Math.sin(time * .65) * .22);
  box(g, -10, -2.6, 20, 5.2, 2.6, '#614131');
  circle(g, 0, 0, 3, '#ffdc91');
  g.restore();
  const bob = Math.sin(time * 2) * 1.4;
  drawTub(g, 0, 29 + bob, 1.12, .63, time);
  for (let i = 0; i < 12; i++) {
    const t = (time * .8 + i / 12) % 1;
    const x = 48 - t * 13 + Math.sin(i * 6) * 3;
    drop(g, x, -43 + t * t * 53 + bob * t, 2 + noise(i) * 2.4, i % 2 ? '#74efe0' : '#e4fff2');
  }
  for (let i = 0; i < 12; i++) {
    const x = (noise(i * 3) - .5) * 265;
    const y = (noise(i * 7 + 1) - .5) * 160;
    const glow = .24 + .23 * Math.sin(time * 2 + i);
    g.globalAlpha = glow;
    circle(g, x, y, i % 3 ? 1.3 : 2.4, P.mint);
  }
  g.restore();
}

function drawPipe(g, mask, angle) {
  g.save();
  g.rotate(angle);
  const arms = DIRS.filter(dir => dir.bit & mask);
  const drawArms = (size, color, dx = 0, dy = 0) => {
    g.beginPath();
    for (const dir of arms) {
      g.moveTo(dx, dy);
      g.lineTo(dir.dx * 20 + dx, dir.dy * 20 + dy);
    }
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.lineWidth = size;
    g.strokeStyle = color;
    g.stroke();
  };
  drawArms(16.5, '#161f25', 0, 2);
  drawArms(14, '#744530');
  drawArms(11.5, gradient(g, -14, -12, 14, 16, ['#f4bf7b', '#c07c49', '#754633']));
  drawArms(2, '#ffdb968f', -2, -2);
  for (const dir of arms) {
    g.save();
    g.translate(dir.dx * 18, dir.dy * 18);
    g.rotate(Math.atan2(dir.dy, dir.dx));
    box(g, -3, -8, 7, 16, 2, gradient(g, 0, -8, 0, 8, ['#ffe1a3', '#bf824d', '#835139']), '#382b2a');
    box(g, 1, -4.7, 3, 9.4, 1, '#293834');
    g.restore();
  }
  circle(g, 0, 0, 8, gradient(g, -4, -7, 4, 7, ['#ffe3a1', '#a76845']), '#784831');
  box(g, -4.3, -1.35, 8.6, 2.7, 1.35, '#795039');
  g.restore();
}

function drawHazard(g, kind) {
  const drain = kind === 'drain';
  const base = drain ? '#582c2e' : '#463754';
  const accent = drain ? P.spill : P.brine;
  circle(g, 0, 0, 17, base, accent);
  circle(g, 0, 0, 12, '#151e2b');
  if (drain) {
    for (let i = -6; i <= 6; i += 4) line(g, [[i, -7], [i, 7]], 1.6, accent);
  } else {
    drop(g, 0, 0, 8, accent);
    circle(g, -1.5, 0, 1.2, '#f4d7ff');
  }
  for (const x of [-18, 18]) {
    line(g, [[x - 2, -18], [x + 1, -14]], 1.6, accent);
    line(g, [[x - 2, 14], [x + 1, 18]], 1.6, accent);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W * 2;
    this.backdrop.height = H * 2;
    this.image = new Image();
    this.image.addEventListener('load', () => this.buildBackdrop());
    this.buildBackdrop();
    this.image.src = './assets/bg.jpg';
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.g.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
  }

  buildBackdrop() {
    const g = this.backdrop.getContext('2d');
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.fillStyle = gradient(g, 0, 0, W, H, ['#12343d', '#173c46', P.deep]);
    g.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const scale = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      g.globalAlpha = .28;
      g.drawImage(this.image, (W - w) / 2, (H - h) / 2, w, h);
      g.globalAlpha = 1;
    }
    g.fillStyle = gradient(g, 0, 0, 45, H, ['#061b23f7', '#0a2831d1', '#0d3038bc', '#081c23fb']);
    g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(195, 370, 30, 195, 370, 257);
    glow.addColorStop(0, '#4c918c39');
    glow.addColorStop(1, '#2c797600');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
    for (let x = 15; x < W; x += 15) line(g, [[x, 66], [x, 635]], 1, x % 45 ? '#9edfc907' : '#9edfc912');
    for (let y = 66; y < 645; y += 15) line(g, [[0, y], [W, y]], 1, y % 45 === 21 ? '#9edfc912' : '#9edfc907');
    line(g, [[24, 65], [366, 65]], 1, '#9edfc933');
    line(g, [[24, 648], [366, 648]], 1, '#9edfc933');
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.turns = new Map();
    this.shake = 0;
  }

  effect(event) {
    const { type, id } = event;
    const [x, y] = midpoint(id);
    if (type === 'rotate') this.turns.set(id, .18);
    if (type === 'combo' || type === 'win') {
      this.popups.push({
        x, y: y - 18, life: 1.3, text: type === 'win' ? `+${event.score}` : `${event.count} LINK FLOW`,
      });
    }
    const count = { dig: 9, rotate: 4, release: 13, combo: 24, loss: 34, win: 47 }[type] ?? 0;
    const color = type === 'dig' || type === 'rotate' ? P.sand : type === 'loss' ? P.spill : P.water;
    if (this.motion) {
      if (type === 'loss' || type === 'win') this.shake = type === 'loss' ? .33 : .22;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 23 + Math.random() * 126;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 31,
          r: 1 + Math.random() * 2.5, life: .24 + Math.random() * .66, color });
      }
      this.particles.splice(0, Math.max(0, this.particles.length - 220));
    }
  }

  drawTiles(game) {
    const g = this.g;
    box(g, BX - 7, BY - 8, U * cols + 14, U * rows + 16, 12, '#04161dcc', '#72aca674');
    for (const x of [BX - 3, BX + U * cols + 3]) {
      for (const y of [BY - 3, BY + U * rows + 3]) circle(g, x, y, 1.3, '#85b8b2');
    }
    game.board.forEach((cell, id) => {
      const [x, y] = midpoint(id);
      const { kind, mask } = cell;
      const rock = kind === 'rock';
      const sand = kind === 'sand';
      const channel = kind === 'channel';
      const stops = rock ? ['#1c3841', '#142e37', '#112830']
        : sand ? ['#d89f60', '#a9643e', '#744231']
          : channel ? ['#472f2d', '#33292a', '#22292b'] : ['#20474b', '#18383f', '#102a32'];
      g.save();
      g.translate(x, y);
      box(g, -22, -21, 44, 44, 6, '#06171e');
      box(g, -22, -22, 44, 42, 6, gradient(g, -15, -22, 12, 20, stops),
        sand ? '#f9c083b0' : rock ? '#5b86873d' : '#6faea65b');
      if (rock || sand || channel) this.drawTexture(id, kind);
      if (kind === 'pipe') drawPipe(g, mask, this.motion ? -(this.turns.get(id) ?? 0) / .18 * Math.PI / 2 : 0);
      if (kind === 'drain' || kind === 'brine') drawHazard(g, kind);
      if (kind === 'source') {
        circle(g, 0, 0, 17, '#0b464d', '#99e8dd');
        circle(g, 0, 0, 12, gradient(g, 0, -12, 0, 12, ['#b1fff0', '#4bd0d0', '#287b8c']));
        drop(g, 0, -.5, 7, '#123f4c');
        for (const dir of DIRS.filter(dir => dir.bit & mask)) {
          circle(g, dir.dx * 19, dir.dy * 19, 1.7, P.foam);
        }
      }
      if (kind === 'tub') {
        for (const dir of DIRS.filter(dir => dir.bit & mask)) {
          circle(g, dir.dx * 19, dir.dy * 19, 1.7, P.foam);
        }
        drawTub(g, 0, 2, .21, game.fill, this.time);
      }
      g.restore();
    });
  }

  drawTexture(id, kind) {
    const g = this.g;
    if (kind === 'channel') {
      box(g, -16, -16, 32, 32, 11, '#0b252b', '#b6744948');
    }
    if (kind === 'rock') {
      line(g, [[-16, -11], [-9, -15], [15, -15]], 1.2, '#6d96952a');
      line(g, [[-14, 14], [10, 14], [16, 10]], 1.1, '#070f174e');
      circle(g, 14, 11, 1.4, '#63868253');
    }
    for (let i = 0; i < (kind === 'sand' ? 24 : 8); i++) {
      const s = id * 51 + i * 3;
      const x = (noise(s) - .5) * 35;
      const y = (noise(s + 1) - .5) * 34;
      circle(g, x, y, .35 + noise(s + 2) * .85,
        kind === 'sand' ? (i % 2 ? '#ffe2a74a' : '#422f234f') : '#99c8b828');
    }
    if (kind === 'sand') {
      line(g, [[-10, -3], [-4, 0], [3, -3], [10, 0]], 1, '#fce1b383');
      line(g, [[-10, 3], [-4, 6], [3, 3], [10, 6]], 1, '#5b3b2c82');
    }
  }

  drawFlow(game) {
    if (!game.network) return;
    const g = this.g;
    g.save();
    g.lineCap = 'round';
    for (const node of game.network.nodes) {
      if (node.from < 0) continue;
      const progress = clamp(game.flowTime / RULES.stepTime - node.depth + 1);
      if (!progress) continue;
      const start = midpoint(node.from);
      const end = midpoint(node.id);
      const at = t => [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
      const color = game.phase === 'gameover' && game.reason === 'brine' ? P.brine : P.water;
      line(g, [start, at(progress)], 13, '#0b3945');
      line(g, [start, at(progress)], 8.5, '#2aa4bca6');
      line(g, [start, at(progress)], 5.3, color);
      line(g, [start, at(progress)], 1.3, '#c9fff0');
      for (let i = 0; i < 3; i++) {
        const t = (this.time * 2.3 + i / 3) % 1;
        if (t < progress) circle(g, ...at(t), 1.5, '#f3fff6');
      }
    }
    circle(g, ...midpoint(game.source), 4, P.foam);
    if (game.fill > 0) {
      const [x, y] = midpoint(game.tub);
      drawTub(g, x, y + 2, .21, game.fill, this.time);
    }
    g.restore();
  }

  draw(dt, game, focus) {
    const g = this.g;
    if (game.phase !== 'paused') this.time += this.motion ? dt : 0;
    g.drawImage(this.backdrop, 0, 0, W, H);
    if (game.phase === 'title') {
      drawTitle(g, this.time);
      return;
    }
    const step = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - step);
    g.save();
    if (this.shake > 0) g.translate(Math.sin(this.time * 105) * this.shake * 9, Math.cos(this.time * 79) * this.shake * 5);
    this.drawTiles(game);
    this.drawFlow(game);
    if (focus >= 0 && game.phase === 'playing' && !game.network) {
      const [x, y] = midpoint(focus);
      g.lineWidth = 2;
      g.strokeStyle = P.foam;
      g.beginPath();
      g.roundRect(x - 22, y - 22, 44, 43, 6);
      g.stroke();
    }
    for (const [id, remain] of this.turns) {
      if (remain <= step) this.turns.delete(id);
      else this.turns.set(id, remain - step);
    }
    for (const p of this.particles) {
      p.life -= step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.vy += step * 170;
      g.globalAlpha = clamp(p.life * 3);
      circle(g, p.x, p.y, p.r, p.color);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    g.font = '800 13px system-ui';
    g.textAlign = 'center';
    g.lineJoin = 'round';
    for (const pop of this.popups) {
      pop.life -= step;
      if (this.motion) pop.y -= step * 28;
      g.globalAlpha = clamp(pop.life * 2.5);
      g.lineWidth = 4;
      g.strokeStyle = '#0a2630';
      g.fillStyle = P.foam;
      const x = Math.min(W - 58, Math.max(58, pop.x));
      g.strokeText(pop.text, x, pop.y);
      g.fillText(pop.text, x, pop.y);
    }
    this.popups = this.popups.filter(pop => pop.life > 0);
    g.restore();
  }
}
