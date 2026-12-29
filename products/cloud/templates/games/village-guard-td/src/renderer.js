import { FIELD, PALETTE as P, RAIDERS, RULES, TOWERS } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

function polygon(c, points, color) {
  c.fillStyle = color;
  c.beginPath();
  points.forEach(([x, y], index) => index ? c.lineTo(x, y) : c.moveTo(x, y));
  c.closePath();
  c.fill();
}

function ellipse(c, x, y, rx, ry, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, TAU);
  c.fill();
}

function line(c, points, color, width = 1) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  points.forEach(([x, y], index) => index ? c.lineTo(x, y) : c.moveTo(x, y));
  c.stroke();
}

function gradient(c, x, y, endX, endY, colors) {
  const ramp = c.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => ramp.addColorStop(index / (colors.length - 1), color));
  return ramp;
}

function glow(c, x, y, radius, color) {
  const light = c.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + '00');
  ellipse(c, x, y, radius, radius, light);
}

function seeded(seed) {
  let value = seed;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function pine(c, x, y, size) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  ellipse(c, 6, 4, 18, 6, '#12352f58');
  polygon(c, [[-4, 3], [-3, -21], [5, -19], [4, 3]], P.wood[2]);
  for (let row = 2; row >= 0; row--) {
    const y = -row * 12, spread = 19 - row * 4;
    polygon(c, [[-spread, y - 4], [0, y - 36], [spread, y - 4], [5, y + 2], [-8, y + 1]],
      gradient(c, -spread, y - 24, spread, y + 7, P.pine));
    polygon(c, [[0, y - 34], [-spread + 1, y - 5], [-6, y - 10]], '#dbe46830');
  }
  c.restore();
}

function rock(c, x, y, size) {
  ellipse(c, x + 2, y + 3, size, size * .38, '#233b3055');
  polygon(c, [[x - size, y], [x - size * .45, y - size * .8], [x + size * .48, y - size * .63], [x + size, y], [x + size * .22, y + size * .3]], '#52736c');
  polygon(c, [[x - size, y], [x - size * .45, y - size * .8], [x + size * .48, y - size * .63], [x, y - size * .12]], '#91a58c');
}

function cottage(c, x, y, scale, roof) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  ellipse(c, 8, 4, 50, 15, '#102d2d72');
  polygon(c, [[-33, -33], [5, -28], [37, -39], [36, -4], [5, 8], [-33, -4]], '#d09b62');
  polygon(c, [[5, -29], [37, -39], [36, -4], [5, 8]], '#805a45');
  polygon(c, [[-4, 5], [-4, -14], [-12, -22], [-21, -15], [-21, 1]], '#3b3331');
  for (let row = 0; row < 3; row++) line(c, [[9, -7 - row * 8], [34, -16 - row * 8]], '#eab57852');
  c.fillStyle = '#ffcb75';
  c.fillRect(19, -19, 9, 8);
  line(c, [[23, -20], [23, -10]], '#674333', 1.4);
  polygon(c, [[-41, -32], [-15, -66], [13, -69], [45, -37], [6, -22]],
    gradient(c, -18, -72, 15, -24, roof));
  polygon(c, [[13, -69], [45, -37], [6, -22], [-15, -66]], '#1f273436');
  line(c, [[-40, -32], [-15, -66], [13, -69]], '#ffe3a77a', 2);
  for (let row = 0; row < 3; row++) {
    const t = (row + 1) / 4;
    line(c, [[lerp(-15, -41, t), lerp(-66, -32, t)], [lerp(-15, 6, t), lerp(-66, -22, t)], [lerp(13, 45, t), lerp(-69, -37, t)]], '#442c395e', 1.3);
  }
  c.restore();
}

function logFence(c, x, y, count, step, slope, height) {
  for (let i = 0; i < count; i++) {
    const a = x + i * step, b = y + i * slope;
    polygon(c, [[a, b], [a, b - height], [a + 4, b - height - 6], [a + 8, b - height], [a + 8, b + 1]],
      gradient(c, a, b, a + 8, b, P.wood.slice(0, 3)));
  }
  line(c, [[x, y - 6], [x + count * step - 1, y + (count - 1) * slope - 6]], P.wood[2], 3);
}

function paintLandscape(c, game, backdrop) {
  c.fillStyle = gradient(c, 0, 0, 0, H, ['#1c294b', '#99636d', '#f8b36a', '#183447']);
  c.fillRect(0, 0, W, H);
  if (backdrop.naturalWidth) {
    const horizon = 194;
    const scale = Math.max(W / backdrop.naturalWidth, horizon / backdrop.naturalHeight);
    const w = backdrop.naturalWidth * scale, h = backdrop.naturalHeight * scale;
    c.drawImage(backdrop, (W - w) / 2, (horizon - h) * .83, w, h);
  } else {
    c.fillStyle = gradient(c, 0, 0, 0, 190, ['#202f56', '#84648a', '#fab47d']);
    c.fillRect(0, 0, W, 194);
    glow(c, 233, 136, 86, '#ffd38ad0');
  }
  c.fillStyle = gradient(c, 0, 0, 0, 190, ['#14233d63', '#263a471a', '#ffaf7428']);
  c.fillRect(0, 0, W, 194);
  polygon(c, [[0, 155], [32, 128], [71, 131], [124, 101], [163, 118], [219, 99], [273, 123], [320, 96], [382, 130], [420, 102], [450, 122], [450, 250], [0, 250]], '#604b68');
  polygon(c, [[0, 170], [78, 149], [120, 155], [176, 130], [233, 156], [296, 139], [348, 164], [407, 145], [450, 153], [450, 250], [0, 250]], '#3f555e');

  const random = seeded(211 + game.stageIndex * 25);
  for (let x = -8; x < W + 14; x += 9 + random() * 10) pine(c, x, 154 + random() * 18, .28 + random() * .26);
  c.beginPath();
  c.moveTo(-24, 181);
  c.bezierCurveTo(45, 142, 123, 146, 195, 158);
  c.bezierCurveTo(285, 172, 368, 124, 475, 165);
  c.lineTo(475, H);
  c.lineTo(-24, H);
  c.closePath();
  c.fillStyle = gradient(c, 70, 140, 220, H, P.ground);
  c.fill();

  const route = game.route.map(p => [p.x, p.y]);
  const [entry, entryY] = route[0];
  const road = [[entry, entryY - 14], ...route, [225, 660]];
  const segments = game.route.slice(1).map((to, index) => ({ from: game.route[index], to }));
  const offRoad = (x, y, margin) => !game.pads.some(p => Math.hypot(x - p.x, y - p.y) < margin + 14) &&
    !segments.some(({ from: a, to: b }) => {
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / (b.at - a.at) ** 2));
      return Math.hypot(x - lerp(a.x, b.x, t), y - lerp(a.y, b.y, t)) < margin + 18;
    });
  for (let i = 0; i < 280; i++) {
    const x = random() * W, y = 165 + random() * 527;
    if (!offRoad(x, y, 4)) continue;
    const size = 2 + random() * 7;
    ellipse(c, x, y, size, size * .28, i % 2 ? '#e2d4812c' : '#133f3b40');
    if (i % 3 === 0) line(c, [[x - 3, y], [x - 4, y - 4], [x, y], [x + 3, y - 6]], '#d2cf825c', 1);
  }
  line(c, road.map(([x, y]) => [x, y + 5]), '#2147398a', 36);
  line(c, road, '#b08e5a', 35);
  line(c, road.map(([x, y]) => [x, y + 3]), '#8b684e', 32);
  line(c, road, gradient(c, 0, 154, 0, 660, P.road), 29);
  line(c, road.map(([x, y]) => [x - 3, y - 2]), '#ffe2a62d', 17);
  for (let d = 9; d < game.gatePoint.at - 7; d += 4 + random() * 13) {
    const p = game.pointAt(d), offset = (random() - .5) * 24;
    const x = p.x - Math.sin(p.heading) * offset, y = p.y + Math.cos(p.heading) * offset;
    ellipse(c, x, y, 1 + random() * 2.4, .55 + random() * .8, '#83584252');
  }

  for (let i = 0; i < 145; i++) {
    const x = random() * W, y = 180 + random() * 429;
    if (!offRoad(x, y, x < 48 || x > 405 ? 8 : 21)) continue;
    if (i % 4 === 0) rock(c, x, y, 3 + random() * 7);
    else if (x < 76 || x > 367 || i % 7 === 0) pine(c, x, y, .33 + random() * .46);
    else {
      ellipse(c, x, y, 9, 4, '#1e553e90');
      ellipse(c, x - 3, y - 3, 5, 4, '#9fa85b83');
      ellipse(c, x + 3, y - 2, 4, 3, '#618b54');
    }
  }

  logFence(c, -9, 631, 18, 9, .24, 18);
  logFence(c, 290, 635, 18, 9, -.32, 18);
  cottage(c, 63, 653, .72, ['#e39461', '#a34d50', '#683e50']);
  cottage(c, 140, 681, .77, ['#edab66', '#a6584b', '#6b414f']);
  cottage(c, 319, 672, .89, ['#e09163', '#984e55', '#603e50']);
  cottage(c, 394, 651, .70, ['#d9bb73', '#827651', '#534c43']);
  for (const [x, y, size] of [[21,666,.74],[43,684,.55],[425,675,.68],[410,690,.45],[101,695,.48],[364,699,.51]]) pine(c, x, y, size);
  c.fillStyle = gradient(c, 0, 660, 0, H, ['#102b3000', '#10292be8', '#0e2426']);
  c.fillRect(0, 660, W, H - 660);
}

function drawPad(c, pad, selected, time) {
  const { x, y, rank, kind } = pad;
  ellipse(c, x + 1, y + 5, 24, 13, '#15352e88');
  ellipse(c, x, y + 2, 22, 11, '#6d634a');
  ellipse(c, x, y - 1, 22, 10, gradient(c, x, y - 11, x, y + 10, ['#d9bd78', '#a69361', '#706d48']));
  for (let i = -1; i <= 1; i++) line(c, [[x + i * 12 - 4, y + 5], [x + i * 12 + 3, y - 6]], '#63553f67', 1);
  if (selected) {
    c.strokeStyle = '#ffdf81';
    c.lineWidth = 2;
    c.beginPath();
    c.ellipse(x, y - 1, 25, 13, 0, 0, TAU);
    c.stroke();
  }
  if (rank) return;
  ellipse(c, x, y - 2, 11, 7, selected ? '#4d523c' : '#4b563fb5');
  const color = selected ? P.gold : '#f3e2a0';
  line(c, [[x - 4, y - 2], [x + 4, y - 2]], color, 2);
  line(c, [[x, y - 6], [x, y + 2]], color, 2);
  if (selected) glow(c, x, y - 2, 30 + Math.sin(time * 5) * 2, '#ffd77d36');
}

function drawTower(c, pad, time) {
  const { x, y, rank, kind, aim, flash } = pad;
  const tower = TOWERS[kind];
  const height = 25 + rank * 5;
  c.save();
  c.translate(x, y);
  ellipse(c, 6, 3, 22, 8, '#1a342e70');
  if (kind === 'bow') {
    polygon(c, [[-15, 2], [-12, -height], [-5, -height], [-8, 4]], P.wood[2]);
    polygon(c, [[8, 4], [5, -height], [12, -height], [15, 2]], P.wood[2]);
    line(c, [[-13, -1], [9, -height + 6]], '#cf965b', 3.5);
    line(c, [[12, 0], [-10, -height + 5]], '#a7794a', 3.5);
    polygon(c, [[-21, -height], [0, -height - 9], [21, -height], [20, -height + 7], [0, -height + 13], [-20, -height + 7]], '#89533a');
    polygon(c, [[-21, -height], [0, -height - 9], [21, -height], [0, -height + 6]], '#e4b875');
    polygon(c, [[-21, -height - 8], [0, -height - 26], [22, -height - 8], [1, -height - 2]],
      gradient(c, -10, -height - 24, 17, -height, ['#f6c17a', rank > 1 ? '#d07a4e' : '#b8824b', '#805042']));
    line(c, [[-21, -height - 8], [0, -height - 26], [22, -height - 8]], '#fce3a9af', 1.7);
  } else {
    polygon(c, [[-16, 3], [-15, -height + 5], [-7, -height], [12, -height + 3], [16, 2], [0, 7]],
      gradient(c, -18, -height, 21, 0, ['#b8c5a1', '#627f73', '#324e4b']));
    for (let i = 0; i < 3; i++) {
      const at = -7 - i * 8;
      line(c, [[-15, at], [0, at + 4], [14, at]], '#29443f95', 1.5);
      line(c, [[i % 2 ? -8 : 5, at], [i % 2 ? -8 : 5, at - 5]], '#29443f95', 1);
    }
    polygon(c, [[-21, -height + 2], [-22, -height - 8], [-13, -height - 10], [-10, -height - 4], [-3, -height - 6], [0, -height - 13], [8, -height - 12], [11, -height - 6], [18, -height - 9], [22, -height - 7], [21, -height + 3], [0, -height + 10]], '#8ea991');
    ellipse(c, 0, -height - 3, 12, 5, '#486d61');
    c.save();
    c.translate(0, -height - 4);
    c.rotate(aim);
    line(c, [[-9, 0], [11, 0]], P.wood[0], 3);
    ellipse(c, 10, 0, 4, 3, '#d8e3bd');
    c.restore();
  }
  if (rank > 1) {
    line(c, [[0, -height - 11], [0, -height - 34]], P.wood[0], 2);
    polygon(c, [[1, -height - 34], [16 + Math.sin(time * 6 + x) * 3, -height - 30], [1, -height - 24]], tower.color);
  }
  for (let i = 0; i < rank; i++) ellipse(c, (i - (rank - 1) / 2) * 7, 9, 2.2, 2.2, tower.color);
  if (flash) glow(c, Math.cos(aim) * 12, -height + Math.sin(aim) * 10, 17, kind === 'bow' ? '#ffdc8a9e' : '#bdf7be8b');
  c.restore();
}

function drawGate(c, level, time) {
  c.save();
  c.translate(225, 648);
  ellipse(c, 0, 9, 67, 17, '#143b347a');
  logFence(c, -56, 9, 5 + level, 7, -.25, 18 + level * 4);
  logFence(c, 22 - level * 5, 8, 5 + level, 7, .28, 18 + level * 4);
  for (const side of [-1, 1]) {
    const x = side * 20;
    polygon(c, [[x - 6, 11], [x - 6, -27], [x, -35], [x + 6, -27], [x + 6, 11]],
      gradient(c, x - 6, 0, x + 6, 0, P.wood));
    glow(c, x, -15, 16 + Math.sin(time * 9 + side) * 2, '#ffaa537d');
    ellipse(c, x, -15, 2, 3.4, '#ffdd8a');
  }
  line(c, [[-24, -29], [0, -37], [24, -29]], P.wood[2], 8);
  line(c, [[-24, -31], [0, -39], [24, -31]], P.wood[0], 3);
  if (level) {
    line(c, [[-20, 5], [20, -8]], '#78968a', 4);
    if (level > 1) line(c, [[20, 5], [-20, -8]], '#b0bca0', 4);
  }
  polygon(c, [[-7, -35], [7, -35], [6, -23], [0, -19], [-6, -23]], '#2f7772');
  line(c, [[0, -31], [0, -23]], P.gold, 1.5);
  c.restore();
}

function drawUnit(c, enemy, time, guard = false, preview = false) {
  const unit = guard ? { color: '#60b99f', size: .92 } : RAIDERS[enemy.kind];
  const { x, y } = enemy;
  const step = Math.sin(time * 17 + x * .065 + y * .04);
  const face = Math.cos(enemy.heading) < -.18 ? -1 : 1;
  c.save();
  c.translate(x, y);
  c.scale(unit.size, unit.size);
  ellipse(c, 1, 3, 10, 4, '#302d2d6c');
  line(c, [[-3, -6], [-4 - step * 3, 1], [-2 - step * 3, 2]], '#332d32', 3);
  line(c, [[3, -6], [4 + step * 3, 1], [6 + step * 3, 2]], '#433236', 3);
  c.translate(0, -Math.abs(step) * 1.5);
  polygon(c, [[-7, -20], [6, -20], [8, -8], [2, -5], [-7, -7]],
    gradient(c, -8, -18, 7, -5, [enemy.flash > 0 ? '#fff0c0' : unit.color, guard ? '#30675c' : '#683e46']));
  line(c, [[-6, -10], [6, -11]], '#4b3436', 1.8);
  ellipse(c, face * 1.9, -20, 4.2, 5, '#f0bb83');
  polygon(c, [[-7, -21], [-5, -28], [1, -31], [6, -27], [7, -21]],
    gradient(c, -4, -31, 6, -20, guard ? ['#fbe1a9','#a77b4a'] : ['#e3beb1','#78545b','#42313d']));
  line(c, [[-7, -21], [7, -21]], '#352e34', 1.5);
  if (guard || enemy.kind === 'b' || enemy.kind === 'c') {
    ellipse(c, -face * 6, -12, 5.2, 6.2, '#f6d198');
    ellipse(c, -face * 6, -12, 3.9, 4.8, guard ? '#438780' : unit.color);
    ellipse(c, -face * 6, -12, 1.25, 1.25, '#e9d3a0');
  }
  line(c, [[face * 7, -9], [face * 12, -20]], '#745245', 2);
  line(c, [[face * 11, -17], [face * 14, -24]], '#ffe1ac', 2);
  if (enemy.kind === 'c') {
    polygon(c, [[-6,-28],[-8,-35],[-2,-32],[0,-37],[3,-32],[8,-35],[6,-28]], P.gold);
  }
  if (!guard && !preview) {
    c.fillStyle = '#312f36dc';
    c.fillRect(-10, -39, 20, 3);
    c.fillStyle = enemy.kind === 'c' ? P.gold : '#f58c67';
    c.fillRect(-10, -39, 20 * enemy.hp / enemy.maxHp, 3);
  }
  c.restore();
}

const effects = {
  hit: [3, '#ffce8e'], kill: [9, '#ffd78d'], build: [14, '#ffe2a0'],
  rally: [17, '#c4ffc2'], stone: [9, '#afdbc3'], breach: [19, '#ff886b'],
  clear: [12, '#bff5bc'], win: [28, '#ffe69c'], loss: [21, '#ff967d'],
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.landscape = document.createElement('canvas');
    this.landscape.width = W * 2;
    this.landscape.height = H * 2;
    this.backdrop = new Image();
    this.backdrop.onload = () => { this.landscapeRoute = null; };
    this.backdrop.src = './assets/bg.jpg';
    this.time = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  consume(events) {
    for (const event of events) {
      const { type, x, y, text } = event;
      const [count, color] = effects[type] ?? [0, P.gold];
      if (text) this.popups.push({ x, y, text, color, life: 1.25 });
      if ((type === 'breach' || type === 'loss') && !this.reducedMotion.matches) this.shake = 6;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU, speed = 20 + Math.random() * 92;
        this.particles.push({
          x, y: y - 13, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 42,
          life: .24 + Math.random() * .45, size: 1 + Math.random() * 2, color,
        });
      }
    }
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2.5);
    const pixelWidth = Math.max(1, Math.round(width * scale)), pixelHeight = Math.max(1, Math.round(height * scale));
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
  }

  draw(game, dt) {
    if (this.lastRoute !== game.route) {
      this.lastRoute = game.route;
      this.particles = [];
      this.popups = [];
      this.shake = 0;
    }
    if (this.landscapeRoute !== game.route) {
      this.landscapeRoute = game.route;
      const paint = this.landscape.getContext('2d');
      paint.setTransform(2, 0, 0, 2, 0, 0);
      paintLandscape(paint, game, this.backdrop);
    }
    const c = this.ctx;
    const time = this.time += game.phase === 'paused' ? 0 : dt;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    c.drawImage(this.landscape, 0, 0, W, H);
    c.save();
    if (this.shake > 0) {
      c.translate(Math.sin(time * 113) * this.shake, Math.cos(time * 87) * this.shake * .6);
      this.shake = Math.max(0, this.shake - dt * 28);
    }
    const { choice } = game;
    if (choice) {
      const range = TOWERS[choice.kind ?? 'bow'].range[Math.max(0, choice.rank - 1)];
      ellipse(c, choice.x, choice.y, range, range, '#ffe7a61b');
      c.setLineDash([3, 5]);
      c.strokeStyle = '#fff0ae90';
      c.lineWidth = 1.4;
      c.stroke();
      c.setLineDash([]);
    }
    const preview = game.phase === 'title';
    const units = [];
    for (const [index, pad] of game.pads.entries()) {
      drawPad(c, pad, index === game.selected, time);
      if (pad.rank) units.push({ y: pad.y, paint: () => drawTower(c, pad, time) });
      if (preview && [0, 3, 7, 9].includes(index)) {
        const example = { ...pad, kind: index === 7 ? 'sling' : 'bow', rank: index === 9 ? 2 : 1 };
        units.push({ y: pad.y, paint: () => drawTower(c, example, time) });
      }
    }
    const enemies = preview ? Array.from({ length: 9 }, (_, i) => {
      const point = game.pointAt((time * 47 + i * 44) % (game.gatePoint.at - 70));
      return { ...point, kind: i % 4 === 0 ? 'b' : 'r' };
    }) : game.enemies;
    for (const enemy of enemies) units.push({ y: enemy.y, paint: () => drawUnit(c, enemy, time, false, preview) });
    if (game.guards) {
      const { x, y, flash } = game.guards;
      ellipse(c, x, y, RULES.rallyRange, RULES.rallyRange, '#95ef9c1b');
      for (let i = -1; i <= 1; i++) {
        const ally = { x: x + i * 14, y: y + Math.abs(i) * 7 + 3, heading: i, flash };
        units.push({ y: ally.y, paint: () => drawUnit(c, ally, time, true) });
      }
    }
    units.push({ y: game.gatePoint.y, paint: () => drawGate(c, game.gate, time) });
    units.sort((a, b) => a.y - b.y).forEach(unit => unit.paint());

    for (const shot of game.shots) {
      const t = Math.min(1, shot.age / shot.duration);
      const arc = shot.kind === 'sling' ? Math.sin(t * Math.PI) * 23 : 0;
      const x = lerp(shot.x, shot.tx, t), y = lerp(shot.y, shot.ty - 12, t) - arc;
      if (shot.kind === 'bow') {
        line(c, [[x - (shot.tx - shot.x) * .12, y - (shot.ty - shot.y + 17) * .12], [x, y]], '#fff0a1', 2);
      } else {
        ellipse(c, x, y, 4, 3.5, '#bcddae');
        glow(c, x, y, 9, '#d3ffc95e');
      }
    }

    const moving = game.phase === 'paused' ? 0 : dt;
    this.consume(game.events.splice(0));
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= moving;
      p.vy += moving * 122;
      p.x += p.vx * moving;
      p.y += p.vy * moving;
      c.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      ellipse(c, p.x, p.y, p.size, p.size * .68, p.color);
    }
    this.popups = this.popups.filter(p => p.life > 0);
    for (const p of this.popups) {
      p.life -= moving;
      const x = Math.max(65, Math.min(W - 65, p.x));
      const y = p.y - 20 - (1.25 - p.life) * 24;
      c.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      c.textAlign = 'center';
      c.font = '800 13px system-ui';
      c.lineWidth = 4;
      c.strokeStyle = '#243536';
      c.strokeText(p.text, x, y);
      c.fillStyle = p.color;
      c.fillText(p.text, x, y);
    }
    c.globalAlpha = 1;
    if (!this.reducedMotion.matches) {
      for (let i = 0; i < 20; i++) {
        const x = ((i * 71 + time * (i % 3 + 2) * 3) % 454) - 2;
        const y = 145 + (i * 131 % 530) + Math.sin(time * 1.3 + i) * 8;
        c.globalAlpha = .34 + Math.sin(i + time * 2) * .23;
        glow(c, x, y, 5, '#ffdf7cae');
        ellipse(c, x, y, 1.1, 1.1, '#ffefab');
      }
    }
    c.restore();
  }
}
