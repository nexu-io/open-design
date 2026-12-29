import { BOARD, bayPoint, COLORS, pinPoint, RULES } from './config.js';

const SILVER = { light: '#dbe8df', face: '#a1b3ac', shade: '#516b65', dark: '#344a45' };
const INK = '#111f21';
const TAU = Math.PI * 2;
const ease = t => 1 - (1 - t) ** 3;

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function circle(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x0, y0, x1, y1, stops) {
  const result = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [position, color] of stops) result.addColorStop(position, color);
  return result;
}

function label(ctx, value, x, y, color, size = 9, align = 'left') {
  ctx.fillStyle = color;
  ctx.font = '800 ' + size + 'px system-ui, sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function mark(ctx, shape, x, y, color, size) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size * .28);
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (shape === 'dot') {
    circle(ctx, x, y, size * .48, color);
  } else if (shape === 'diamond') {
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size * .7, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size * .7, y);
    ctx.closePath();
    ctx.stroke();
  } else {
    ctx.moveTo(x - size, y);
    ctx.lineTo(x + size, y);
    if (shape === 'cross') {
      ctx.moveTo(x, y - size);
      ctx.lineTo(x, y + size);
    }
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}

function hex(ctx, radius, fill, stroke) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function hardware(ctx, x, y, color, angle, radius = RULES.boltRadius) {
  ctx.save();
  ctx.translate(x, y);
  circle(ctx, 0, 2, radius + 3, '#09171892');
  ctx.rotate(angle);
  ctx.translate(0, 2);
  hex(ctx, radius, color.dark);
  ctx.translate(0, -3);
  const finish = gradient(ctx, 0, -radius, 0, radius, [
    [0, color.light], [.33, color.face], [.56, color.face], [1, color.shade],
  ]);
  hex(ctx, radius, finish, color.light);
  circle(ctx, 0, 0, radius * .56, color.shade, color.light);
  mark(ctx, color.mark ?? 'line', 0, 0, color.light, radius * .36);
  ctx.restore();
}

function inset(ctx, x, y, radius, rim) {
  circle(ctx, x, y + 1.5, radius + 1, rim);
  const shade = gradient(ctx, x, y - radius, x, y + radius, [[0, '#080e10'], [.7, '#142326'], [1, '#273b3c']]);
  circle(ctx, x, y, radius - .2, shade);
  circle(ctx, x, y - .3, radius * .65, null, '#778e803b');
}

function plateArt(ctx, plate, motion = {}) {
  const start = pinPoint(plate.pins[0]);
  const end = pinPoint(plate.pins.at(-1));
  const color = COLORS[plate.color];
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  ctx.save();
  ctx.translate(start.x + (motion.x ?? 0), start.y + (motion.y ?? 0));
  ctx.rotate(angle + (motion.rotation ?? 0));
  ctx.globalAlpha *= motion.alpha ?? 1;
  rounded(ctx, -25, -14, length + 50, 44, 19, '#040c0de0');
  rounded(ctx, -24, -17, length + 48, 41, 18, color.dark);
  const enamel = gradient(ctx, 0, -21, 0, 20, [
    [0, color.light], [.15, color.face], [.44, color.face], [.47, color.shade], [.66, color.face], [1, color.shade],
  ]);
  rounded(ctx, -23, -21, length + 46, 41, 17, enamel, color.light);
  rounded(ctx, 20, -16, length - 40, 6, 3, '#ffffff38');
  rounded(ctx, 20, 11, length - 40, 3, 1, color.dark);
  for (let x = 29; x < length - 21; x += 13) {
    ctx.fillStyle = color.dark;
    ctx.fillRect(x, -1.5, 6, 2);
    ctx.fillStyle = '#ffffff59';
    ctx.fillRect(x, .5, 6, 1);
  }
  for (const pin of plate.pins) {
    const at = pinPoint(pin);
    const along = Math.hypot(at.x - start.x, at.y - start.y);
    circle(ctx, along, 0, 16.9, color.shade, color.light);
    inset(ctx, along, 0, 12.6, color.dark);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas, apparatus) {
    this.canvas = canvas;
    this.apparatus = apparatus;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
    this.resize();
  }

  reset() {
    this.flights = [];
    this.drops = [];
    this.sparks = [];
    this.popups = [];
    this.impact = 0;
    this.pulse = null;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
    const rect = this.apparatus.getBoundingClientRect();
    const scale = Math.max(.01, Math.min(rect.width / BOARD.width, rect.height / BOARD.height));
    this.layout = {
      width, height, dpr, scale,
      x: (rect.width - BOARD.width * scale) / 2,
      y: (rect.height - BOARD.height * scale) / 2,
      left: rect.left, top: rect.top,
    };
  }

  burst(point, color, count, delay = 0) {
    if (this.reduced) return;
    for (let i = 0; i < count && this.sparks.length < 140; i++) {
      const angle = Math.random() * TAU;
      const speed = 45 + Math.random() * 150;
      this.sparks.push({
        ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
        size: 1 + Math.random() * 2.6, color, age: -delay, life: .35 + Math.random() * .35,
      });
    }
  }

  event(event, game) {
    const { type, id, point, index } = event;
    if (type === 'undo') this.reset();
    if (type === 'move') {
      this.flights.push({ id, from: pinPoint(id), to: point, age: 0, color: COLORS[game.pins.get(id)] });
      this.burst(pinPoint(id), COLORS[game.pins.get(id)].light, 9);
    }
    if (type === 'reject' || type === 'select') this.pulse = { point, age: 0, reject: type === 'reject' };
    if (type === 'release') {
      this.burst(point, COLORS[game.pins.get(id)].face, 8, RULES.moveSeconds);
    }
    if (type === 'drop') {
      const plate = game.level.plates[index];
      const start = pinPoint(plate.pins[0]);
      const end = pinPoint(plate.pins.at(-1));
      const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      const delay = RULES.moveSeconds + this.drops.filter(drop => drop.age < 0).length * .07;
      this.drops.push({ plate, age: -delay, direction: midpoint.x > 180 ? 1 : -1, kicked: false });
      this.burst(midpoint, COLORS[plate.color].light, 24, delay);
      this.popups.push({ ...event, x: midpoint.x, y: midpoint.y, age: -delay });
    }
    if (type === 'win') this.burst({ x: 180, y: 154 }, '#ffe6a5', 28, .48);
  }

  advance(dt) {
    if (this.pulse) this.pulse.age += dt;
    this.impact = Math.max(0, this.impact - dt * 2.6);
    for (const list of [this.flights, this.drops, this.sparks, this.popups]) {
      for (const item of list) item.age += dt;
    }
    for (const drop of this.drops) {
      if (!drop.kicked && drop.age >= 0) {
        this.impact = .46;
        drop.kicked = true;
      }
    }
    this.flights = this.flights.filter(item => item.age < RULES.moveSeconds);
    this.drops = this.drops.filter(item => item.age < RULES.dropSeconds);
    this.sparks = this.sparks.filter(item => item.age < item.life);
    this.popups = this.popups.filter(item => item.age < .85);
  }

  backdrop(time) {
    const { ctx, layout: { width, height } } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, width, height, [
      [0, '#eee8d6'], [.55, '#e2ede6'], [1, '#adc9c5'],
    ]);
    ctx.fillRect(0, 0, width, height);
    if (this.background.complete && this.background.naturalWidth) {
      const image = this.background;
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      ctx.globalAlpha = .52;
      ctx.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2,
        image.width * scale, image.height * scale);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(width * .52, height * .34, 0, width * .52, height * .34, Math.max(width, height) * .66);
    glow.addColorStop(0, '#fffbdf6b');
    glow.addColorStop(.57, '#e6ece000');
    glow.addColorStop(1, '#235e5c47');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 17; i++) {
      const offset = (i * 89.37 + time * (this.reduced ? 0 : 7 + i % 3)) % (height + 30);
      circle(ctx, width * ((i * .618 + .09) % 1), height - offset + 12, 1 + i % 3 * .44, '#ffffff62');
    }
  }

  housing(game, time) {
    const { ctx } = this;
    ctx.save();
    ctx.shadowColor = '#1e42468c';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 12;
    rounded(ctx, 5, 7, 350, 424, 28, INK);
    ctx.restore();
    const casing = gradient(ctx, 0, 7, 70, 431, [[0, '#405d58'], [.27, '#263b3c'], [.67, '#192d31'], [1, '#102124']]);
    rounded(ctx, 5, 5, 350, 424, 28, casing, '#a1beb187');
    rounded(ctx, 9, 9, 342, 414, 24, null, '#b1d8bb35');
    const well = gradient(ctx, 0, 38, 240, 330, [[0, '#101f23'], [.48, '#1d3337'], [1, '#16262a']]);
    rounded(ctx, 16, 39, 328, 305, 20, well, '#67878077');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(17, 40, 326, 303, 19);
    ctx.clip();
    for (let y = 48; y < 345; y += 12) {
      ctx.fillStyle = '#90c4ba0b';
      ctx.fillRect(17, y, 326, 1);
    }
    for (let i = 0; i < 25; i++) {
      const point = pinPoint(String.fromCharCode(65 + i % 5) + (1 + Math.floor(i / 5)));
      circle(ctx, point.x, point.y, 3, '#a5c7bc23', '#080e1270');
    }
    const halo = ctx.createRadialGradient(180, 192, 24, 180, 192, 178);
    halo.addColorStop(0, game.phase === 'win' ? '#5cdda06e' : '#7cae8b12');
    halo.addColorStop(1, '#69d9b400');
    ctx.fillStyle = halo;
    ctx.fillRect(17, 40, 326, 303);
    ctx.restore();

    label(ctx, 'LOCK ASSEMBLY', 24, 25, '#cee5db');
    label(ctx, game.attached.size + '  /  ' + game.level.plates.length + '  PLATES', 336, 25, '#cfddd1', 9, 'right');
    const length = game.level.plates.length;
    for (let i = 0; i < length; i++) {
      const live = i < game.attached.size;
      rounded(ctx, 180 - length * 6 + i * 12, 23, 8, 4, 2, live ? '#f6c878' : '#63998b');
    }
    const panel = gradient(ctx, 15, 350, 15, 416, [[0, '#354e4d'], [1, '#1a2e32']]);
    rounded(ctx, 16, 352, 328, 64, 15, panel, '#8bad9c60');
    rounded(ctx, 28, 349, 87, 16, 5, '#29433f');
    label(ctx, 'PARKING TRAY', 36, 357, '#d9e7d4', 8);
    for (const x of [28, 332]) {
      circle(ctx, x, 401, 3.7, '#a3b6a2');
      rounded(ctx, x - 2, 400.5, 4, 1, 0, '#283a35');
    }
    if (game.phase === 'win') {
      const strength = this.reduced ? 0 : .5 + Math.sin(time * 5) * .5;
      circle(ctx, 180, 188, 48 + strength * 4, null, '#8ff4b95e');
      label(ctx, 'UNSEALED', 180, 188, '#bfffd7', 16, 'center');
    }
  }

  draw(game, time, dt) {
    const { ctx, layout: { dpr, scale, x, y, left, top } } = this;
    this.advance(game.phase === 'paused' ? 0 : dt);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.backdrop(time);
    ctx.save();
    ctx.translate(left + x, top + y);
    ctx.scale(scale, scale);
    if (!this.reduced && this.impact > 0) ctx.translate(Math.sin(time * 99) * this.impact * 4, 0);
    this.housing(game, time);
    for (const [index, plate] of game.level.plates.entries()) {
      if (game.attached.has(index) || this.drops.some(drop => drop.plate === plate && drop.age < 0)) plateArt(ctx, plate);
    }
    for (const drop of this.drops) {
      if (drop.age < 0 || this.reduced) continue;
      const t = drop.age / RULES.dropSeconds;
      plateArt(ctx, drop.plate, { x: drop.direction * t * 60, y: t * t * 236, rotation: drop.direction * t * 1.24, alpha: 1 - t ** 2 });
    }
    const demo = game.phase === 'ready' && !this.reduced;
    const pulse = demo ? Math.sin(time * 3.2) * .5 + .5 : 0;
    for (const id of game.board) {
      if (game.blocker(id) !== undefined) continue;
      const { x: bx, y: by } = pinPoint(id);
      const selected = game.selected === id;
      if (selected || (demo && id === game.board.values().next().value)) {
        ctx.lineWidth = 2;
        circle(ctx, bx, by, 21 + pulse * 3, '#ffe2a43b', '#fff0b1');
        ctx.lineWidth = 1;
      }
      hardware(ctx, bx, by - (selected ? 3 : 0), COLORS[game.pins.get(id)], (bx + by) * .032);
    }
    for (const [index, type] of game.level.bays.entries()) {
      const point = bayPoint(index, game.bays.length);
      const color = COLORS[type] ?? SILVER;
      const legal = game.selected && game.fits(game.selected, index);
      if (legal) circle(ctx, point.x, point.y, 22, '#ffdb9361', '#fff4c0');
      circle(ctx, point.x, point.y, 18, color.dark, color.face);
      inset(ctx, point.x, point.y, 14, color.shade);
      const parked = game.bays[index];
      if (parked && !this.flights.some(flight => flight.id === parked)) {
        hardware(ctx, point.x, point.y, COLORS[game.pins.get(parked)], -.5, 12);
      } else if (type === 'any') {
        label(ctx, 'ANY', point.x, point.y, color.light, 6.5, 'center');
      } else {
        mark(ctx, color.mark, point.x, point.y, color.light, 4);
      }
    }

    if (!this.reduced) {
      for (const { from, to, age, color } of this.flights) {
        const t = age / RULES.moveSeconds;
        const step = ease(t);
        hardware(ctx, from.x + (to.x - from.x) * step,
          from.y + (to.y - from.y) * step - Math.sin(t * Math.PI) * 34, color, t * TAU * 1.4, 15 - 3 * step);
      }
      for (const spark of this.sparks) {
        if (spark.age < 0) continue;
        ctx.globalAlpha = 1 - spark.age / spark.life;
        circle(ctx, spark.x + spark.vx * spark.age, spark.y + spark.vy * spark.age + 160 * spark.age ** 2, spark.size, spark.color);
      }
      for (const [index, popup] of this.popups.entries()) {
        if (popup.age < 0) continue;
        const width = popup.chain > 1 ? 126 : 60;
        const px = Math.max(18 + width / 2, Math.min(342 - width / 2, popup.x + (index % 2) * 18));
        const py = Math.max(52, popup.y - 26 - popup.age * 45 - (index % 3) * 19);
        ctx.globalAlpha = Math.min(1, (.85 - popup.age) * 5);
        rounded(ctx, px - width / 2, py - 11, width, 22, 8, '#102426', '#dfce8b9c');
        const message = '+' + popup.points + (popup.chain > 1 ? '   /   CHAIN ×' + popup.chain : '');
        label(ctx, message, px, py, '#ffe3a1', 10, 'center');
      }
      ctx.globalAlpha = 1;
    }
    if (this.pulse && this.pulse.age < .3) {
      const { point, age, reject } = this.pulse;
      ctx.globalAlpha = 1 - age / .3;
      circle(ctx, point.x, point.y, 19 + (this.reduced ? 0 : age * 36), null, reject ? '#ff967e' : '#fff1ab');
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
}
