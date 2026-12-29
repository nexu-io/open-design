import { BOARD, PALETTES, TUNING, VIEW } from './config.js';

const TAU = Math.PI * 2;
const INK = '#28493e';
const PAPER = '#fff8e6';

export function pointFor(cell, size) {
  const unit = BOARD.size / size;
  return { x: BOARD.x + (cell % size + 0.5) * unit, y: BOARD.y + (Math.floor(cell / size) + 0.5) * unit };
}

export function cellAt(x, y, size) {
  const col = Math.floor((x - BOARD.x) * size / BOARD.size);
  const row = Math.floor((y - BOARD.y) * size / BOARD.size);
  return col < 0 || row < 0 || col >= size || row >= size ? -1 : row * size + col;
}

function gradient(ctx, top, bottom, light, dark) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, light);
  fill.addColorStop(1, dark);
  return fill;
}

function box(ctx, x, y, width, height, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
}

function oval(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
}

function shape(ctx, color, path) {
  ctx.beginPath();
  path();
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, color, width, path) {
  ctx.beginPath();
  path();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function symbol(ctx, x, y, radius, kind, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius);
  switch (kind) {
    case 'leaf':
      oval(ctx, 0, 0, .58, .93, color, .68);
      break;
    case 'heart':
      shape(ctx, color, () => {
        ctx.moveTo(0, .86);
        ctx.bezierCurveTo(-1.85, -.38, -.66, -1.41, 0, -.54);
        ctx.bezierCurveTo(.66, -1.41, 1.85, -.38, 0, .86);
      });
      break;
    case 'drop':
      shape(ctx, color, () => {
        ctx.moveTo(0, -.98);
        ctx.bezierCurveTo(.43, -.44, .78, -.03, .78, .34);
        ctx.bezierCurveTo(.78, 1.27, -.78, 1.27, -.78, .34);
        ctx.bezierCurveTo(-.78, -.03, -.43, -.44, 0, -.98);
      });
      break;
    case 'moon':
      shape(ctx, color, () => {
        ctx.arc(0, 0, .94, -.69, 2.66, true);
        ctx.quadraticCurveTo(.38, .74, .72, -.59);
      });
      break;
    case 'sun':
    case 'flower': {
      const count = kind === 'sun' ? 8 : 5;
      oval(ctx, 0, 0, .47, .47, color);
      for (let i = 0; i < count; i++) {
        const a = i * TAU / count;
        oval(ctx, Math.cos(a) * .71, Math.sin(a) * .71, .29, .22, color, a);
      }
      break;
    }
    default:
      shape(ctx, color, () => {
        ctx.moveTo(0, -1); ctx.lineTo(.8, 0); ctx.lineTo(0, 1); ctx.lineTo(-.8, 0);
      });
  }
  ctx.restore();
}

function carton(ctx, x, y, scale, palette) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  box(ctx, -18, 20, 37, 8, 4, '#203d3527');
  shape(ctx, palette.dark, () => {
    ctx.moveTo(-18, -12); ctx.lineTo(-9, -24); ctx.lineTo(12, -24);
    ctx.lineTo(20, -12); ctx.lineTo(20, 22); ctx.lineTo(-18, 22);
  });
  shape(ctx, gradient(ctx, -12, 22, palette.light, palette.mid), () => {
    ctx.moveTo(-16, -11); ctx.lineTo(10, -11); ctx.lineTo(10, 20); ctx.lineTo(-16, 20);
  });
  shape(ctx, palette.mid, () => {
    ctx.moveTo(11, -11); ctx.lineTo(18, -13); ctx.lineTo(18, 19); ctx.lineTo(11, 20);
  });
  shape(ctx, PAPER, () => {
    ctx.moveTo(-16, -13); ctx.lineTo(-8, -22); ctx.lineTo(11, -22); ctx.lineTo(9, -13);
  });
  box(ctx, -8, -26, 20, 4, 1, palette.light);
  box(ctx, -13.5, -9, 2, 24, 1, '#ffffffa0');
  box(ctx, -11, -5, 17, 18, 4, PAPER);
  symbol(ctx, -2.5, 4, 5.7, palette.mark, palette.dark);
  ctx.restore();
}

function catHead(ctx, x, y, scale, palette, blink = false, hero = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const fur = gradient(ctx, -30, 23, hero ? '#fffcf1' : palette.light, hero ? '#f3cd96' : palette.mid);
  shape(ctx, hero ? '#94533a' : palette.dark, () => {
    ctx.moveTo(-24, -6);
    ctx.quadraticCurveTo(-29, -17, -25, -32);
    ctx.quadraticCurveTo(-22, -37, -9, -24);
    ctx.quadraticCurveTo(0, -27, 10, -24);
    ctx.quadraticCurveTo(23, -37, 26, -30);
    ctx.quadraticCurveTo(29, -19, 24, -7);
    ctx.bezierCurveTo(40, 18, 17, 28, 0, 28);
    ctx.bezierCurveTo(-21, 28, -38, 17, -24, -6);
  });
  shape(ctx, fur, () => {
    ctx.moveTo(-22, -6);
    ctx.quadraticCurveTo(-27, -20, -23, -30);
    ctx.quadraticCurveTo(-19, -31, -10, -21);
    ctx.quadraticCurveTo(0, -25, 11, -21);
    ctx.quadraticCurveTo(20, -31, 24, -29);
    ctx.quadraticCurveTo(27, -18, 22, -6);
    ctx.bezierCurveTo(37, 15, 17, 25, 0, 25);
    ctx.bezierCurveTo(-20, 25, -35, 15, -22, -6);
  });
  const ear = hero ? '#e8a091' : palette.mid;
  for (const sign of [-1, 1]) {
    shape(ctx, ear, () => {
      ctx.moveTo(sign * 22, -25); ctx.lineTo(sign * 15, -19); ctx.lineTo(sign * 22, -14);
      ctx.quadraticCurveTo(sign * 24, -20, sign * 22, -25);
    });
  }
  if (hero) {
    shape(ctx, '#d68b55', () => {
      ctx.moveTo(-23, -14); ctx.quadraticCurveTo(-15, -26, 2, -22);
      ctx.bezierCurveTo(0, -14, -10, -17, -13, -8);
      ctx.quadraticCurveTo(-19, -4, -23, -14);
    });
    oval(ctx, 18, -7, 7, 5, '#d68b55', .67);
    for (const stripe of [-1, 0, 1]) {
      line(ctx, '#92553b75', 1.4, () => {
        ctx.moveTo(-10 + stripe * 4, -21); ctx.lineTo(-9 + stripe * 4, -17);
      });
    }
  }
  oval(ctx, 0, 14, 14, 8, '#fff9e8b8');
  oval(ctx, -17, 10, 4.4, 2.5, '#df938384'); oval(ctx, 17, 10, 4.4, 2.5, '#df938384');
  for (const sign of [-1, 1]) {
    const eye = 11 * sign;
    if (blink) {
      line(ctx, INK, 1.8, () => {
        ctx.moveTo(eye - 3, 2); ctx.quadraticCurveTo(eye, 5, eye + 3, 2);
      });
    } else {
      oval(ctx, eye, 1, 2.8, 4.1, INK);
      oval(ctx, eye - .64, -.25, .8, 1.08, '#fff9e8');
    }
    if (hero) {
      line(ctx, '#874d31a0', 1.05, () => {
        ctx.moveTo(sign * 19, 12); ctx.lineTo(sign * 32, 9);
        ctx.moveTo(sign * 19, 15); ctx.lineTo(sign * 32, 16);
      });
    }
  }
  oval(ctx, 0, 9.4, 2.8, 1.7, '#a85950');
  line(ctx, '#814f42', 1.15, () => {
    ctx.moveTo(-4, 13); ctx.quadraticCurveTo(-2, 16, 0, 12);
    ctx.quadraticCurveTo(2, 16, 4, 13);
  });
  ctx.restore();
}

function rosette(ctx, x, y, scale, color) {
  line(ctx, '#587c4e', 2 * scale, () => {
    ctx.moveTo(x + 5 * scale, y + 24 * scale); ctx.quadraticCurveTo(x - 2 * scale, y + 12 * scale, x, y);
  });
  oval(ctx, x - 3 * scale, y + 15 * scale, 4.8 * scale, 2 * scale, '#65965b', .44);
  oval(ctx, x + 5 * scale, y + 12 * scale, 4.3 * scale, 1.7 * scale, '#759b56', -.8);
  for (let i = 0; i < 6; i++) {
    const angle = i * TAU / 6;
    oval(ctx, x + Math.cos(angle) * 4.3 * scale, y + Math.sin(angle) * 4.3 * scale,
      3.75 * scale, 2.8 * scale, color, angle);
  }
  oval(ctx, x, y, 2.6 * scale, 2.6 * scale, '#d99341');
}

function hero(ctx, time, reduced) {
  const bob = reduced ? 0 : Math.sin(time * 2.2) * 2.3;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.translate(195, 352);
  const halo = ctx.createRadialGradient(-21, -42, 9, -5, -18, 137);
  halo.addColorStop(0, '#fff4cdde');
  halo.addColorStop(.76, '#f9e3a68f');
  halo.addColorStop(1, '#fff5ce00');
  oval(ctx, -5, -18, 137, 137, halo);
  ctx.strokeStyle = '#fffbe1ba';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(-5, -18, 112, 0, TAU);
  ctx.stroke();
  for (let i = 0; i < 7; i++) {
    const drift = reduced ? 0 : Math.sin(time * 1.7 + i) * 4;
    const x = [-119, -89, -66, 65, 88, 112, 124][i];
    const y = [-38, -86, 19, -80, -45, -9, -51][i];
    const h = i % 2 ? 6 : 4;
    shape(ctx, i % 2 ? '#fffbe4' : '#fff3c8', () => {
      ctx.moveTo(x, y + drift - h); ctx.lineTo(x + 2, y + drift - 1);
      ctx.lineTo(x + h, y + drift); ctx.lineTo(x + 2, y + drift + 1);
      ctx.lineTo(x, y + drift + h); ctx.lineTo(x - 2, y + drift + 1);
      ctx.lineTo(x - h, y + drift); ctx.lineTo(x - 2, y + drift - 1);
    });
  }
  oval(ctx, 1, 143, 131, 15, '#3c644748');
  oval(ctx, 5, 140, 113, 11, '#43663c54');
  rosette(ctx, -117, 105, 1.45, '#fff8df');
  rosette(ctx, -132, 117, .84, '#f6c963');
  rosette(ctx, 115, 91, 1.2, '#fff6dc');
  rosette(ctx, 131, 110, 1.2, '#f3a89a');
  line(ctx, '#a45c3a', 22, () => {
    ctx.moveTo(40, 74); ctx.bezierCurveTo(99, 83, 108, 44, 83, 41);
  });
  line(ctx, '#e0a063', 16, () => {
    ctx.moveTo(40, 72); ctx.bezierCurveTo(99, 81, 106, 44, 83, 41);
  });
  oval(ctx, -17, 48, 64, 61, '#995b3f');
  oval(ctx, -17, 46, 61, 60, gradient(ctx, 0, 104, '#fff5dc', '#db9d61'));
  oval(ctx, -26, 47, 42, 47, '#fff4d4');
  oval(ctx, 32, 58, 14, 28, '#dea16b', .25);
  catHead(ctx, -25, bob - 13, 2.38, PALETTES[0], !reduced && time % 4.8 > 4.64, true);
  shape(ctx, '#a8553e', () => {
    ctx.moveTo(-77, 40); ctx.quadraticCurveTo(-35, 59, 22, 42); ctx.lineTo(13, 63);
    ctx.quadraticCurveTo(-21, 77, -58, 64);
  });
  shape(ctx, '#ce7959', () => {
    ctx.moveTo(-72, 44); ctx.quadraticCurveTo(-32, 61, 17, 46); ctx.lineTo(10, 59);
    ctx.quadraticCurveTo(-22, 70, -57, 61);
  });
  oval(ctx, -17, 63, 6.5, 6.5, '#9a4934');
  oval(ctx, -17, 62, 5, 5, '#ffdc93');

  ctx.save();
  ctx.translate(69, 48);
  ctx.rotate(.15 + bob * .012);
  carton(ctx, 0, 0, 1.83, PALETTES[1]);
  ctx.restore();
  box(ctx, -97, 86, 194, 55, 9, '#79583a');
  box(ctx, -95, 83, 190, 54, 8, gradient(ctx, 83, 137, '#d7a66b', '#a26b44'));
  box(ctx, -99, 82, 198, 13, 5, gradient(ctx, 83, 97, '#eed39b', '#b77e49'));
  box(ctx, -93, 110, 186, 1.2, .6, '#8252388a');
  box(ctx, -81, 101, 162, 2, 1, '#f6d79e38');
  box(ctx, -81, 122, 162, 2, 1, '#f6d79e38');
  for (const x of [-87, 87]) {
    box(ctx, x - 2, 97, 4, 34, 2, '#87573c64');
    oval(ctx, x, 102, 1.7, 1.7, '#684b35');
    oval(ctx, x, 126, 1.7, 1.7, '#684b35');
  }
  oval(ctx, -58, 83, 15, 9, '#b57e55');
  oval(ctx, -58, 81, 14, 8, '#ffe8bc');
  oval(ctx, 14, 83, 15, 9, '#b57e55');
  oval(ctx, 14, 81, 14, 8, '#ffe8bc');
  box(ctx, -46, 102, 92, 23, 4, '#f2dca9');
  ctx.fillStyle = '#6d593e';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 10px system-ui';
  ctx.fillText('FRESH MILK', 0, 114);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(bounds.width * scale));
    this.canvas.height = Math.max(1, Math.round(bounds.height * scale));
  }

  receive(event, size) {
    if (event.type === 'step') return;
    const point = pointFor(event.cell, size);
    const palette = PALETTES[event.pair];
    if (event.type === 'delivery') {
      this.popups.push({ ...point, age: 0, combo: event.combo, color: palette.dark });
    }
    if (this.reduced) return;
    this.shake = event.type === 'win' ? 4 : 1.6;
    const count = event.type === 'win' ? 54 : 19;
    for (let i = 0; i < count; i++) {
      const speed = 25 + Math.random() * (event.type === 'win' ? 250 : 125);
      const angle = Math.random() * TAU;
      this.particles.push({
        ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
        color: i % 3 === 0 ? PAPER : i % 3 === 1 ? palette.mid : palette.dark,
        life: .38 + Math.random() * .62, age: 0, size: 1.4 + Math.random() * 3.8,
      });
    }
  }

  background(ctx, ready) {
    const { width, height } = VIEW;
    ctx.fillStyle = gradient(ctx, 0, height, '#fff0d1', '#78a78e');
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      const light = ctx.createRadialGradient(171, 105, 0, 171, 105, 322);
      light.addColorStop(0, '#fff9df'); light.addColorStop(1, '#c6e7de00');
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
    }
    const wash = ctx.createLinearGradient(0, 0, 0, height);
    wash.addColorStop(0, '#fff6e190');
    wash.addColorStop(.48, ready ? '#fef1c120' : '#fff7da70');
    wash.addColorStop(.76, '#dce7b218');
    wash.addColorStop(1, '#314e3aa6');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
  }

  ribbon(ctx, cells, size, palette, width, ghost = false) {
    if (cells.length < 2) return;
    const points = cells.map(cell => pointFor(cell, size));
    const trace = () => points.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (ghost) {
      ctx.globalAlpha = .72;
      ctx.setLineDash([3, 7]);
      line(ctx, '#fff9ea', width * .42 + 3, trace);
      line(ctx, palette.dark, width * .42, trace);
    } else {
      ctx.translate(0, 2);
      line(ctx, '#274d3538', width + 2, trace);
      ctx.translate(0, -2);
      line(ctx, palette.dark, width + 1, trace);
      line(ctx, palette.mid, width - 2, trace);
      ctx.translate(0, -width * .16);
      line(ctx, palette.light, width * .19, trace);
    }
    ctx.restore();
  }

  board(ctx, game, keyboardCell) {
    const { x, y, size } = BOARD;
    const n = game.level.size;
    const unit = size / n;
    ctx.save();
    if (this.shake > .06) ctx.translate(Math.sin(this.time * 117) * this.shake, Math.cos(this.time * 83) * this.shake * .4);
    ctx.shadowColor = '#28493457';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 9;
    box(ctx, x - 12, y - 12, size + 24, size + 28, 26, '#648977');
    ctx.shadowColor = 'transparent';
    box(ctx, x - 12, y - 13, size + 24, size + 25, 25, gradient(ctx, y - 14, y + size, '#fffdf1', '#b9d0b3'));
    box(ctx, x - 4, y - 4, size + 8, size + 8, 17, '#51776a');
    box(ctx, x - 2, y - 2, size + 4, size + 4, 15, '#759387');
    const filled = new Map();
    game.routes.forEach((route, pair) => route.forEach(cell => filled.set(cell, pair)));
    const padding = n > 5 ? 1.5 : 2;
    for (let cell = 0; cell < n * n; cell++) {
      const px = x + cell % n * unit + padding;
      const py = y + Math.floor(cell / n) * unit + padding;
      const pair = filled.get(cell) ?? game.endpoints.get(cell);
      const palette = PALETTES[pair];
      const tile = palette ? gradient(ctx, py, py + unit, '#fff9e8', palette.light)
        : gradient(ctx, py, py + unit, '#edf1df', '#dce6d1');
      box(ctx, px, py, unit - padding * 2, unit - padding * 2, Math.min(unit * .17, 11), tile);
      if (!palette) oval(ctx, px + unit / 2 - padding, py + unit / 2 - padding, 1.5, 1.5, '#9cae983d');
    }
    game.routes.forEach((route, pair) => this.ribbon(ctx, route, n, PALETTES[pair], unit * .27));
    if (game.hint) {
      const pair = game.hint.pair;
      this.ribbon(ctx, game.level.routes[pair], n, PALETTES[pair], unit * .27, true);
    }
    if (game.active !== null) {
      const pair = game.active;
      const point = pointFor(game.routes[pair].at(-1), n);
      oval(ctx, point.x, point.y, unit * .23, unit * .23, PALETTES[pair].dark);
      oval(ctx, point.x, point.y, unit * .19, unit * .19, PALETTES[pair].mid);
      oval(ctx, point.x - 2, point.y - 3, unit * .075, unit * .052, PALETTES[pair].light);
    }
    game.level.routes.forEach((route, pair) => {
      const palette = PALETTES[pair];
      const complete = game.isComplete(game.routes[pair], pair);
      const a = pointFor(route[0], n);
      const b = pointFor(route.at(-1), n);
      for (const p of [a, b]) {
        oval(ctx, p.x, p.y + unit * .055, unit * .365, unit * .365, palette.dark);
        oval(ctx, p.x, p.y, unit * .36, unit * .36, gradient(ctx, p.y - unit / 3, p.y + unit / 3, PAPER, palette.light));
      }
      carton(ctx, a.x, a.y + unit * .02, unit * .012, palette);
      catHead(ctx, b.x, b.y - unit * .025, unit * .0095, palette, complete);
      const badge = unit * .115;
      const bx = b.x + unit * .26;
      const by = b.y + unit * .265;
      oval(ctx, bx, by, badge + 1.3, badge + 1.3, PAPER);
      oval(ctx, bx, by, badge, badge, palette.dark);
      symbol(ctx, bx, by, badge * .63, palette.mark, PAPER);
    });
    if (keyboardCell !== null) {
      const point = pointFor(keyboardCell, n);
      ctx.beginPath();
      ctx.roundRect(point.x - unit * .46, point.y - unit * .46, unit * .92, unit * .92, unit * .14);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#753729';
      ctx.stroke();
    }
    ctx.restore();
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    for (const p of this.particles) {
      p.age += dt;
      p.vy += dt * 145;
      p.x += dt * p.vx;
      p.y += dt * p.vy;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      oval(ctx, p.x, p.y, p.size, p.size * .7, p.color, p.age * 6);
    }
    this.popups = this.popups.filter(popup => popup.age < 1.04);
    for (const popup of this.popups) {
      popup.age += dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, (1.04 - popup.age) * 4));
      const y = popup.y - 21 - (this.reduced ? 0 : popup.age * 38);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '850 13px system-ui';
      const detail = popup.combo > 1 ? `${popup.combo} in a row` : 'Delivered';
      const label = `+${TUNING.pointsPerDelivery}  ·  ${detail}`;
      const width = ctx.measureText(label).width + 18;
      const inset = width / 2 + 6;
      const x = Math.max(inset, Math.min(VIEW.width - inset, popup.x));
      box(ctx, x - width / 2, y - 11, width, 22, 10, PAPER);
      ctx.fillStyle = popup.color;
      ctx.fillText(label, x, y + .5);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt, keyboardCell) {
    this.time += dt;
    this.shake *= Math.exp(-13 * dt);
    const { ctx, canvas } = this;
    ctx.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
    const ready = game.phase === 'ready';
    this.background(ctx, ready);
    if (ready) hero(ctx, this.time, this.reduced);
    else {
      this.board(ctx, game, keyboardCell);
      this.effects(ctx, dt);
    }
  }
}
