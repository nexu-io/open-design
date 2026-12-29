import { BOARD, COLORS, bayPosition, busPosition } from './config.js';

const FONT = 'system-ui, sans-serif';
const INK = '#14263d';
const CREAM = '#fff0d2';
const DIM = '#92b5c5';

function shape(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function rect(ctx, x, y, w, h, r, fill) {
  shape(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx, x, y, w, h, r, color, width = 1) {
  shape(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function wash(ctx, x0, y0, x1, y1, ...colors) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function label(ctx, words, x, y, size, color = CREAM, weight = 800, align = 'left') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(words, x, y);
}

function symbol(ctx, name, x, y, radius, fill) {
  ctx.beginPath();
  if (name === 'circle') ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (name === 'square') ctx.rect(x - radius * .75, y - radius * .75, radius * 1.5, radius * 1.5);
  if (name === 'diamond') {
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x + radius, y);
    ctx.lineTo(x, y + radius);
    ctx.lineTo(x - radius, y);
  }
  if (name === 'triangle') {
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x + radius, y + radius * .8);
    ctx.lineTo(x - radius, y + radius * .8);
  }
  if (name === 'cross') {
    rect(ctx, x - radius, y - radius * .32, radius * 2, radius * .64, 1, fill);
    rect(ctx, x - radius * .32, y - radius, radius * .64, radius * 2, 1, fill);
    return;
  }
  ctx.fillStyle = fill;
  ctx.fill();
}

function arrow(ctx, x, y, color) {
  ctx.beginPath();
  ctx.moveTo(x - 4, y + 2);
  ctx.lineTo(x, y - 2);
  ctx.lineTo(x + 4, y + 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function busSprite(ctx, x, y, bus, { scale = 1, angle = 0, open = true, parked = false } = {}) {
  const paint = COLORS[bus.color];
  const length = bus.capacity === 2 ? 35 : 42;
  const top = -length / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ellipse(ctx, 3, 7, 23, length * .61, '#0b152c40');
  rect(ctx, -20, top + 7, 40, length - 7, 7, '#121e33');
  rect(ctx, -18, top + 4, 36, length + 3, 8, paint.dark);
  rect(ctx, -18, top, 36, length, 8, wash(ctx, -18, 0, 18, 0, paint.dark, paint.main, paint.light, paint.main));
  stroke(ctx, -17.5, top + .5, 35, length - 1, 8, '#ffffff55');
  rect(ctx, -13.5, top + 3, 27, 10, [5, 5, 3, 3], wash(ctx, -13, top, 12, top + 14, '#224357', '#99d8e9', '#293956'));
  rect(ctx, -10, top + 4, 20, 2, 1, '#e4fbffbb');
  rect(ctx, -12, top + 15, 24, length - 23, 4, wash(ctx, 0, top + 15, 0, length / 2, paint.light, paint.main));
  rect(ctx, -16, top + 15, 3, length - 22, 1.5, '#163348a8');
  rect(ctx, 13, top + 15, 3, length - 22, 1.5, '#163348a8');
  if (!parked) symbol(ctx, paint.mark, 0, top + 21, 3.8, paint.dark);
  if (parked) {
    for (let seat = 0; seat < bus.capacity; seat++) {
      ellipse(ctx, (seat - (bus.capacity - 1) / 2) * 7, top + 23, 2.3, 2.3, seat < bus.filled ? '#fff4d2' : paint.dark);
    }
  } else {
    for (let seat = 0; seat < bus.capacity; seat++) {
      ellipse(ctx, (seat - (bus.capacity - 1) / 2) * 5, length / 2 - 4, 1.25, 1.25, paint.dark);
    }
  }
  rect(ctx, -15, top + 2, 4, 3, 1, '#fff1bf');
  rect(ctx, 11, top + 2, 4, 3, 1, '#fff1bf');
  rect(ctx, -14, length / 2 - 1, 5, 3, 1, '#fd796d');
  rect(ctx, 9, length / 2 - 1, 5, 3, 1, '#fd796d');
  if (!open) rect(ctx, -18, top, 36, length + 4, 8, '#14283b67');
  ctx.restore();
}

function passengerSprite(ctx, x, y, color, scale = 1, alpha = 1) {
  const paint = COLORS[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ellipse(ctx, 1.5, 11, 12, 3.5, '#162c4445');
  rect(ctx, -8, 4, 6, 8, 2, INK);
  rect(ctx, 2, 4, 6, 8, 2, INK);
  rect(ctx, -10, -5, 20, 14, 5, wash(ctx, -10, -4, 8, 9, paint.light, paint.main, paint.dark));
  symbol(ctx, paint.mark, 0, 3, 3.3, INK);
  ellipse(ctx, 0, -9, 7.6, 7.6, '#ba7956');
  ellipse(ctx, -1, -10, 6.1, 5.9, '#ffcea3');
  rect(ctx, -7, -16, 14, 5, [3, 3, 1, 1], paint.main);
  rect(ctx, -9, -12.5, 18, 2.7, 1, paint.dark);
  ellipse(ctx, -2.2, -8.5, .7, .8, INK);
  ellipse(ctx, 2.2, -8.5, .7, .8, INK);
  ctx.restore();
}

function asphalt(ctx, x, y, w, h, radius, top, bottom) {
  rect(ctx, x, y + 5, w, h, radius, '#1427417d');
  rect(ctx, x, y, w, h, radius, wash(ctx, 0, y, 0, y + h, top, bottom));
  stroke(ctx, x + 1, y + 1, w - 2, h - 2, radius, '#ffffff3e');
}

function skyline(ctx, time) {
  for (const [x, y, w, h] of [[13,124,30,26],[45,115,26,35],[72,130,36,20],[110,120,25,30],
    [242,124,30,26],[275,132,23,18],[299,113,34,37],[336,127,39,23]]) {
    rect(ctx, x, y, w, h, [4, 4, 0, 0], '#517a8970');
    rect(ctx, x + 4, y + 5, w - 8, 2, 1, '#f2e6c7a0');
    for (let pane = x + 5; pane < x + w - 5; pane += 8) rect(ctx, pane, y + 12, 3, 6, 1, '#e4ead294');
  }
  rect(ctx, 346, 90, 11, 42, 2, '#f9eacb');
  rect(ctx, 344, 92, 15, 8, 2, '#a86650');
  ellipse(ctx, 351.5, 92, 11, 3, '#733e43');
  rect(ctx, 349, 101, 5, 6, 1, '#637e7f');
  rect(ctx, 0, 149, 390, 571, 0, wash(ctx, 0, 149, 57, 720, '#447f92bd', '#2e5976eb', '#182e4c'));
  rect(ctx, 0, 149, 390, 1, 0, '#f7f1d6ac');
  for (let i = 0; i < 27; i++) {
    const base = i % 2 ? 365 : 3;
    const offset = (Math.sin(i * 13.7 + time * .64) + 1) * 6;
    rect(ctx, base + offset, 157 + i * 19, 8 + i % 4 * 3, 1.2, 1, '#cbf5e331');
  }
}

function drawBackground(ctx, image, time) {
  const { width, height } = BOARD;
  ctx.fillStyle = wash(ctx, 0, 0, width * .2, height, '#fae5bc', '#adcfc9', '#294963');
  ctx.fillRect(0, 0, width, height);
  if (image.naturalWidth) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }
  rect(ctx, 0, 0, width, height, 0, wash(ctx, 0, 0, width * .35, height, '#ffdda14e', '#93bcba67', '#254064c7'));
  const light = ctx.createRadialGradient(97, 103, 2, 97, 103, 157);
  light.addColorStop(0, '#fff1b9ba');
  light.addColorStop(1, '#fff1b900');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, 250);
  skyline(ctx, time);
}

function drawPlatform(ctx, game) {
  asphalt(ctx, 24, 159, 342, 100, 17, '#fff1d3', '#cfaf92');
  rect(ctx, 30, 200, 329, 42, 9, '#c3ab95');
  rect(ctx, 32, 203, 325, 34, 8, '#f1d4ac');
  rect(ctx, 30, 247, 330, 4, 2, '#fff0bc');
  rect(ctx, 41, 172, 9, 10, 2, '#25756e');
  label(ctx, 'PASSENGER QUEUE', 57, 178, 10.5, INK, 900);
  label(ctx, game.lead ? `NEXT · ${COLORS[game.lead].name.toUpperCase()}` : 'QUEUE CLEARED', 349, 178, 10, INK, 850, 'right');
  rect(ctx, 40, 200, 38, 40, 10, '#fff3d1');
  stroke(ctx, 40.5, 200.5, 37, 39, 9, '#8b6741aa');
  const boarding = game.motion?.type === 'boarding' ? game.motion : null;
  const progress = boarding ? boarding.elapsed / boarding.duration : 0;
  for (let i = Math.min(7, game.queue.length - 1); i >= 0; i--) {
    if (boarding && i === 0) continue;
    const x = 59 + (i - progress) * 36;
    passengerSprite(ctx, x, 221, game.queue[i], i ? .9 : 1.07, i === 7 ? .73 : 1);
  }
  if (game.queue.length > 8) label(ctx, `+${game.queue.length - 8}`, 349, 224, 10, INK, 900, 'right');
}

function drawBays(ctx, game) {
  asphalt(ctx, 24, 270, 342, 102, 16, '#365269', '#24374f');
  label(ctx, 'BOARDING BAYS', 39, 285, 10.5);
  const used = game.bays.filter(Boolean).length;
  label(ctx, `${used} / ${game.bays.length} IN USE`, 351, 285, 10, used === game.bays.length ? '#ffb09a' : DIM, 850, 'right');
  game.bays.forEach((bus, slot) => {
    const { x, y } = bayPosition(slot, game.bays.length);
    const paint = bus && COLORS[bus.color];
    rect(ctx, x - 34, y - 24, 68, 62, 8, wash(ctx, 0, y - 24, 0, y + 38, '#20364b', '#30475c'));
    stroke(ctx, x - 33.5, y - 23.5, 67, 61, 8, paint ? paint.main : '#7597a3', 1.5);
    rect(ctx, x - 22, y + 24, 44, 2, 1, paint ? paint.main : '#6b8d9c');
    if (bus && !(game.motion?.slot === slot && ['arrival', 'departure'].includes(game.motion.type))) {
      busSprite(ctx, x, y, bus, { scale: .94, parked: true });
      label(ctx, `${bus.filled}/${bus.capacity}`, x, y + 31, 8, paint.light, 850, 'center');
    } else if (!bus) {
      label(ctx, String(slot + 1).padStart(2, '0'), x, y + 5, 19, '#769aa6', 900, 'center');
    }
  });
}

function drawRoad(ctx) {
  asphalt(ctx, 25, 379, 340, 46, 12, '#365167', '#273e56');
  for (let x = 39; x < 348; x += 38) rect(ctx, x, 400, 22, 2, 1, '#e8dca971');
  for (let x = 38; x < 72; x += 7) rect(ctx, x, 385, 4, 10, 1, '#eadfc383');
  for (let x = 321; x < 357; x += 7) rect(ctx, x, 409, 4, 10, 1, '#eadfc383');
}

function drawGarage(ctx, game, time, blocked, hovered) {
  asphalt(ctx, 24, 422, 342, 237, 16, '#344e65', '#243850');
  const count = game.lanes.length;
  for (let lane = 0; lane < count; lane++) {
    const { x } = busPosition(lane, 0, count);
    const w = 270 / count - 8;
    rect(ctx, x - w / 2, 434, w, 212, 9, wash(ctx, 0, 434, 0, 646, '#172e4391', '#14273c90'));
    for (let y = 452; y < 630; y += 18) {
      rect(ctx, x - w / 2, y, 1.3, 8, 1, '#b0c7c178');
      rect(ctx, x + w / 2 - 1.3, y, 1.3, 8, 1, '#b0c7c178');
    }
    for (let row = 0; row < 4; row++) {
      const { y } = busPosition(lane, row, count);
      rect(ctx, x - 17, y + 20, 8, 1.5, 1, '#b8c7b64f');
      rect(ctx, x + 9, y + 20, 8, 1.5, 1, '#b8c7b64f');
    }
    label(ctx, String.fromCharCode(65 + lane), x, 652, 9, DIM, 850, 'center');
    const front = game.lanes[lane][0];
    const match = front?.color === game.lead;
    arrow(ctx, x, 438, match ? '#fff1a9' : '#a0c2c6');
    for (const bus of [...game.lanes[lane]].reverse()) {
      const point = game.position(bus);
      const open = front === bus;
      const glow = open && (match || hovered === bus.id);
      if (glow) {
        const opacity = hovered === bus.id ? 'db' : time % 1.3 < .65 ? 'b0' : '86';
        rect(ctx, point.x - 25, point.y - 24, 50, 49, 10, COLORS[bus.color].main + '2c');
        stroke(ctx, point.x - 24, point.y - 23, 48, 47, 9, COLORS[bus.color].light + opacity, 1.3);
      }
      const bump = blocked?.id === bus.id ? Math.sin(blocked.life * 60) * blocked.life * 10 : 0;
      busSprite(ctx, point.x + bump, point.y, bus, { open });
    }
  }
  for (const x of [43, 347]) {
    for (let i = 0; i < 3; i++) {
      const y = 475 + i * 74;
      ellipse(ctx, x + 2, y + 4, 9, 7, '#19293c83');
      ellipse(ctx, x, y, 8, 7, '#315c5d');
      ellipse(ctx, x - 2, y - 2, 5, 4, '#648b73');
    }
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

function drawMotion(ctx, game) {
  if (!game.motion) return;
  const { type, slot, elapsed, duration } = game.motion;
  const bus = game.bays[slot];
  const end = bayPosition(slot, game.bays.length);
  const t = Math.min(1, elapsed / duration);
  if (type === 'arrival') {
    const start = game.position(bus);
    const x = lerp(start.x, end.x, ease(Math.max(0, Math.min(1, (t - .22) / .55))));
    const y = t < .36 ? lerp(start.y, 400, ease(t / .36)) : lerp(400, end.y, ease((t - .36) / .64));
    const angle = Math.sin(Math.PI * t) * Math.sign(end.x - start.x) * Math.min(1.1, Math.abs(end.x - start.x) / 44);
    busSprite(ctx, x, y, bus, { angle, scale: lerp(1, .94, t) });
  } else if (type === 'boarding') {
    const p = ease(t);
    passengerSprite(ctx, lerp(59, end.x, p), lerp(221, end.y + 7, p) - Math.sin(t * Math.PI) * 26,
      lerp(1.07, .57, p), 1 - Math.max(0, (t - .78) / .22));
  } else {
    busSprite(ctx, lerp(end.x, 425, t * t), lerp(end.y, 260, ease(t)),
      bus, { angle: ease(t) * Math.PI * .5, scale: .94 });
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.time = 0;
    this.shake = 0;
    this.particles = [];
    this.popups = [];
    this.blocked = null;
    this.hovered = null;
  }

  effect(event) {
    if (event.type === 'blocked') {
      this.blocked = { id: event.id, life: .33 };
      this.shake = this.reduced ? 0 : 2;
      this.popups.push({ x: event.x, y: event.y - 25, text: 'LANE BLOCKED', color: '#ffe4a9', life: .7 });
    }
    if (event.type === 'loss') this.shake = this.reduced ? 0 : 5;
    if (event.type !== 'board' && event.type !== 'full') return;
    const full = event.type === 'full';
    const color = COLORS[event.color].light;
    for (let i = 0; i < (this.reduced ? 0 : full ? 17 : 5); i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * 90;
      this.particles.push({ x: event.x, y: event.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 25,
        size: 1.3 + Math.random() * 2.1, life: .28 + Math.random() * .35, color });
    }
    if (full) {
      this.shake = this.reduced ? 0 : 2.5;
      const text = event.streak > 1 ? `+${event.points} · STREAK ×${event.streak}` : `+${event.points} · BUS FULL`;
      this.popups.push({ x: Math.min(306, Math.max(84, event.x)), y: event.y - 22, text, color, life: .78 });
    }
  }

  resize() {
    const pixelRatio = Math.min(2.5, window.devicePixelRatio || 1);
    const width = Math.round(this.canvas.clientWidth * pixelRatio);
    const height = Math.round(this.canvas.clientHeight * pixelRatio);
    if (width > 0 && height > 0 && (this.canvas.width !== width || this.canvas.height !== height)) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  draw(game, dt) {
    if (!this.reduced) this.time += dt;
    const motionDt = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - motionDt * 19);
    if (this.blocked && (this.blocked.life -= motionDt) <= 0) this.blocked = null;
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / BOARD.width, 0, 0, this.canvas.height / BOARD.height, 0, 0);
    drawBackground(ctx, this.image, this.time);
    ctx.save();
    ctx.translate(Math.sin(this.time * 165) * this.shake, Math.cos(this.time * 187) * this.shake * .55);
    drawPlatform(ctx, game);
    drawBays(ctx, game);
    drawRoad(ctx);
    drawGarage(ctx, game, this.time, this.blocked, this.hovered);
    drawMotion(ctx, game);
    if (game.phase === 'ready') {
      const x = this.reduced ? 192 : (this.time * 76 + 192) % 448 - 24;
      busSprite(ctx, x, 399, { color: 'Y', capacity: 3 }, { scale: .83, angle: Math.PI / 2 });
      label(ctx, 'HARBOR TERMINAL', 195, 677, 11, '#fbe6bb', 850, 'center');
    }
    for (const particle of this.particles) {
      particle.life -= motionDt;
      particle.x += particle.vx * motionDt;
      particle.y += particle.vy * motionDt;
      particle.vy += 154 * motionDt;
      ctx.globalAlpha = Math.max(0, Math.min(1, particle.life * 4));
      rect(ctx, particle.x, particle.y, particle.size, particle.size, .5, particle.color);
    }
    ctx.globalAlpha = 1;
    for (const popup of this.popups) {
      popup.life -= motionDt;
      if (!this.reduced) popup.y -= motionDt * 19;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 6));
      ctx.font = `900 10px ${FONT}`;
      const width = ctx.measureText(popup.text).width + 14;
      rect(ctx, popup.x - width / 2, popup.y - 9, width, 18, 7, '#12243bec');
      label(ctx, popup.text, popup.x, popup.y, 10, popup.color, 900, 'center');
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
    ctx.restore();
  }
}
