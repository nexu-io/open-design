import { COLORS, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

export function boardLayout(stage) {
  const rows = Math.ceil(stage.pairs * 2 / stage.cols);
  const gap = rows >= 5 ? 8 : 10;
  const w = Math.min(100, (342 - (stage.cols - 1) * gap) / stage.cols);
  const h = Math.min(w * 1.2, (374 - (rows - 1) * gap) / rows);
  const top = 412 - (rows * h + (rows - 1) * gap) / 2;
  return Array.from({ length: stage.pairs * 2 }, (_, index) => {
    const row = Math.floor(index / stage.cols);
    const count = Math.min(stage.cols, stage.pairs * 2 - row * stage.cols);
    return {
      x: (W - count * w - (count - 1) * gap) / 2 + (index % stage.cols) * (w + gap),
      y: top + row * (h + gap), w, h,
    };
  });
}

function shape(ctx, points, close = true) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (close) ctx.closePath();
}

function star(ctx, points, outer, inner, turn = -Math.PI / 2) {
  shape(ctx, Array.from({ length: points * 2 }, (_, i) => {
    const angle = turn + i * Math.PI / points;
    const radius = i % 2 ? inner : outer;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  }));
}

function oval(ctx, x, y, rx, ry, rotation = 0, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, start, end);
}

function box(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function linear(ctx, x, y, x2, y2, stops) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function glow(ctx, x, y, radius, color, opacity = '40') {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color + opacity);
  gradient.addColorStop(1, color + '00');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const glyphs = [
  ctx => { star(ctx, 4, 23, 8); ctx.fill(); },
  ctx => {
    oval(ctx, 0, 0, 14, 14); ctx.fill();
    oval(ctx, 0, 0, 23, 7, -.48); ctx.stroke();
  },
  ctx => {
    shape(ctx, [[0, -22], [17, -3], [10, 17], [-10, 17], [-17, -3]]);
    ctx.fill();
    ctx.strokeStyle = '#172348';
    shape(ctx, [[0, -22], [6, -2], [0, 17], [-6, -2], [0, -22]], false); ctx.stroke();
  },
  ctx => {
    oval(ctx, 8, -8, 9, 9); ctx.fill();
    shape(ctx, [[0, -10], [-20, 4], [-3, 0], [-22, 18], [8, 2], [1, 4]], false); ctx.stroke();
  },
  ctx => {
    oval(ctx, 0, 0, 12, 12); ctx.fill();
    shape(ctx, [[-23, 0], [-13, 0], [-7, -8], [0, 9], [7, -8], [13, 0], [23, 0]], false);
    ctx.strokeStyle = '#172348'; ctx.stroke();
    ctx.strokeStyle = '#bdfcff';
    shape(ctx, [[-23, 0], [-14, 0]], false); ctx.stroke();
    shape(ctx, [[14, 0], [23, 0]], false); ctx.stroke();
  },
  ctx => {
    ctx.beginPath(); ctx.arc(0, 0, 17, -.32 * Math.PI, 1.32 * Math.PI);
    ctx.quadraticCurveTo(-13, 8, 10, -14); ctx.fill();
    ctx.translate(11, -7); star(ctx, 4, 7, 3); ctx.fill();
  },
  ctx => {
    ctx.rotate(-.55);
    box(ctx, -6, -9, 12, 18, 3); ctx.fill();
    box(ctx, -23, -5, 13, 10, 2); ctx.stroke();
    box(ctx, 10, -5, 13, 10, 2); ctx.stroke();
    shape(ctx, [[-10, 0], [10, 0]], false); ctx.stroke();
  },
  ctx => {
    oval(ctx, 0, 0, 20, 12, -.6, .1, 5.65); ctx.stroke();
    oval(ctx, 0, 0, 12, 7, -.6, 2.2, 7.8); ctx.stroke();
    oval(ctx, 0, 0, 4, 4); ctx.fill();
  },
  ctx => { star(ctx, 6, 22, 10); ctx.fill(); },
  ctx => {
    oval(ctx, 0, 0, 19, 19, 0, .38, 5.83); ctx.stroke();
    oval(ctx, 0, 0, 7, 7); ctx.fill();
    oval(ctx, 18, 7, 5, 5); ctx.fill();
    oval(ctx, -8, -17, 3.5, 3.5); ctx.fill();
  },
  ctx => {
    ctx.rotate(.55);
    shape(ctx, [[0, -23], [6, -7], [17, 0], [6, 7], [0, 23], [-6, 7], [-17, 0], [-6, -7]]);
    ctx.stroke();
    oval(ctx, 0, 0, 5, 5); ctx.fill();
  },
  ctx => {
    shape(ctx, [[0, -20], [12, -5], [7, 10], [-7, 10], [-12, -5]]); ctx.fill();
    shape(ctx, [[-19, 3], [-11, 16], [0, 21], [11, 16], [19, 3]], false); ctx.stroke();
  },
];

function icon(ctx, symbol, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = linear(ctx, -10, -21, 15, 20, [[0, '#f5ffff'], [.43, color], [1, color + '9a']]);
  glyphs[symbol](ctx);
  ctx.restore();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.back = document.createElement('canvas');
    this.backdrop = new Image();
    this.backdrop.onload = () => this.cacheBackground();
    this.backdrop.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.reducedMotion = reducedMotion;
    this.time = 0;
    this.reset([]);
    this.stars = Array.from({ length: 80 }, (_, index) => ({
      x: (index * 173.21) % W, y: (index * 97.39 + 32) % H, r: .35 + index % 7 * .15,
    }));
    this.resize();
  }

  reset(rects) {
    this.rects = rects;
    this.flips = rects.map(() => 0);
    this.sparks = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(rect.width * density));
    const height = Math.max(1, Math.round(rect.height * density));
    if (this.canvas.width === width && this.canvas.height === height && this.back.width === width && this.back.height === height) return;
    this.canvas.width = this.back.width = width;
    this.canvas.height = this.back.height = height;
    this.cacheBackground();
  }

  cacheBackground() {
    const ctx = this.back.getContext('2d');
    ctx.setTransform(this.back.width / W, 0, 0, this.back.height / H, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, W, H, [[0, '#101936'], [.5, '#151334'], [1, '#080e24']]);
    ctx.fillRect(0, 0, W, H);
    const image = this.backdrop;
    if (image.naturalWidth) {
      const fit = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * fit;
      const h = image.naturalHeight * fit;
      ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#070b1f51'], [.5, '#090b2340'], [1, '#090b20b0']]);
    ctx.fillRect(0, 0, W, H);
    glow(ctx, 215, 365, 216, '#4039b0', '58');
    glow(ctx, 134, 493, 153, '#00a9bc', '36');
    glow(ctx, 307, 242, 136, '#905db5', '39');
  }

  ambient(ctx) {
    ctx.drawImage(this.back, 0, 0, W, H);
    const time = this.reducedMotion.matches ? 0 : this.time;
    for (const [index, starPoint] of this.stars.entries()) {
      const y = (starPoint.y + time * (2 + index % 4)) % H;
      ctx.globalAlpha = .34 + .3 * Math.sin(index + time * 1.4) ** 2;
      ctx.fillStyle = index % 3 ? '#c2e7ff' : '#b4a0ff';
      ctx.fillRect(starPoint.x, y, starPoint.r, starPoint.r);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#a0d9ff77';
    for (let i = 0; i < 13; i++) {
      const y = 273 + i * 18;
      const length = i % 4 === 0 ? 8 : 4;
      ctx.fillRect(23, y, length, 1);
      ctx.fillRect(W - 23 - length, y, length, 1);
    }
  }

  title(ctx) {
    const time = this.reducedMotion.matches ? 0 : this.time;
    ctx.save();
    ctx.translate(210, 397);
    glow(ctx, 0, 0, 155, '#08cfff', '62');
    glow(ctx, 15, 18, 105, '#5172ff', '73');
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#92e5ff80';
    oval(ctx, 0, 6, 160, 48, -.23); ctx.stroke();
    ctx.strokeStyle = '#ae91ff58';
    oval(ctx, 0, 2, 147, 70, .34); ctx.stroke();
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = '#94ebdf8e';
    oval(ctx, 0, 0, 126, 95, -.22, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.39 + time * .32;
      const x = Math.cos(angle) * (136 + i % 3 * 12);
      const y = Math.sin(angle) * (40 + i % 3 * 13);
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = i % 2 ? COLORS.mint : '#d5afff';
      star(ctx, 4, 2.7 + i % 3 * 1.5, 1);
      ctx.fill();
      ctx.restore();
    }
    const cards = [
      { x: -76, y: 7, tilt: -.23, symbol: 1 },
      { x: 76, y: 7, tilt: .23, symbol: 2 },
      { x: 0, y: -11, tilt: -.035, symbol: 0 },
    ];
    cards.forEach(({ x, y, tilt, symbol }, i) => {
      ctx.save();
      ctx.translate(x, y + Math.sin(time * 2 + i * 1.4) * 3.3);
      ctx.rotate(tilt);
      const center = i === 2;
      const w = center ? 105 : 86;
      const h = center ? 139 : 114;
      this.card(ctx, { x: -w / 2, y: -h / 2, w, h }, { symbol, owner: null }, 1, false);
      ctx.restore();
    });
    ctx.restore();
  }

  card(ctx, rect, card, flip, rivalTurn) {
    const { x, y, w, h } = rect;
    const face = flip > .5;
    const color = card.owner === 'player' ? COLORS.mint
      : card.owner === 'rival' ? COLORS.rose : face ? COLORS.symbols[card.symbol] : '#84a8ff';
    const radius = Math.min(12, w * .16);
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(Math.max(.035, Math.abs(Math.cos(flip * Math.PI))), 1);
    ctx.translate(-w / 2, -h / 2);
    if (card.owner) ctx.globalAlpha = .66;

    box(ctx, 0, 3, w, h, radius);
    ctx.fillStyle = '#050819';
    ctx.fill();
    box(ctx, 0, 0, w, h, radius);
    ctx.fillStyle = linear(ctx, 0, 0, w, h, [[0, face ? '#405170' : '#2c4078'], [.45, '#182749'], [1, '#11152e']]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    glow(ctx, w * .5, h * .4, Math.max(w, h) * .64, color, face ? '54' : '26');
    ctx.fillStyle = linear(ctx, 0, 0, 0, h * .8, [[0, '#f3fcff35'], [1, '#a2bfff00']]);
    shape(ctx, [[0, 0], [w, 0], [w, h * .20], [0, h * .63]]);
    ctx.fill();
    ctx.restore();

    box(ctx, .65, .65, w - 1.3, h - 1.3, radius);
    ctx.lineWidth = face ? 1.35 : 1;
    ctx.strokeStyle = linear(ctx, 0, 0, w, h, [[0, face ? '#f3ffff' : '#bcceff'], [.32, color], [1, color + '54']]);
    ctx.stroke();
    box(ctx, 5, 5, w - 10, h - 10, Math.max(3, radius - 4));
    ctx.lineWidth = .7;
    ctx.strokeStyle = color + '57';
    ctx.stroke();

    const size = Math.min(w, h);
    if (face) {
      oval(ctx, w / 2, h / 2, size * .326, size * .326);
      ctx.strokeStyle = color + '56';
      ctx.stroke();
      icon(ctx, card.symbol, w / 2, h / 2, size / 64, color);
    } else {
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(size / 72, size / 72);
      ctx.strokeStyle = '#90b1ff7a';
      oval(ctx, 0, 0, 21, 21); ctx.stroke();
      ctx.rotate(-.6);
      oval(ctx, 0, 0, 26, 10); ctx.stroke();
      ctx.rotate(.6);
      star(ctx, 4, 15, 5);
      ctx.fillStyle = linear(ctx, -8, -14, 9, 14, [[0, '#f3fbff'], [.46, rivalTurn ? COLORS.rose : '#9cdcff'], [1, '#6860d9']]);
      ctx.fill();
      ctx.restore();
    }

    ctx.fillStyle = card.owner ? color : color + 'aa';
    ctx.fillRect(9, 9, Math.min(size * .16, 13), 1);
    ctx.fillRect(w - 9 - Math.min(size * .16, 13), h - 10, Math.min(size * .16, 13), 1);
    if (card.owner) {
      ctx.globalAlpha = 1;
      oval(ctx, w - 11, 11, 5, 5); ctx.fill();
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.1;
      shape(ctx, [[w - 13.4, 11], [w - 11.5, 12.7], [w - 8.8, 9.4]], false);
      ctx.stroke();
    }
    ctx.restore();
  }

  event(event) {
    const { type, side, indices, combo } = event;
    if (type === 'miss' && side === 'player') this.shake = .22;
    if (type !== 'match') return;
    const color = side === 'player' ? COLORS.mint : COLORS.rose;
    const centers = indices.map(index => {
      const { x, y, w, h } = this.rects[index];
      return { x: x + w / 2, y: y + h / 2 };
    });
    const x = (centers[0].x + centers[1].x) / 2;
    const y = Math.min(centers[0].y, centers[1].y) - 18;
    this.popups.push({ x, y, text: side === 'rival' ? 'RIVAL +1' : combo > 1 ? '+1  /  COMBO ×' + combo : 'PAIR +1', color, age: 0 });
    if (this.reducedMotion.matches) return;
    this.flash = .35;
    for (const center of centers) {
      for (let i = 0; i < 17; i++) {
        const angle = Math.random() * TAU;
        const speed = 40 + Math.random() * 140;
        this.sparks.push({
          ...center, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          life: .35 + Math.random() * .36, color, size: 1 + Math.random() * 3, age: 0,
        });
      }
    }
  }

  effects(ctx, dt) {
    for (const particle of this.sparks) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 96;
      ctx.globalAlpha = Math.max(0, 1 - particle.age / particle.life);
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size * .7);
    }
    this.sparks = this.sparks.filter(particle => particle.age < particle.life);
    for (const popup of this.popups) {
      popup.age += dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, (1 - popup.age) * 3));
      ctx.font = '900 15px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#11162e';
      ctx.fillStyle = popup.color;
      const y = Math.max(223, popup.y - (this.reducedMotion.matches ? 0 : popup.age * 26));
      const x = Math.max(74, Math.min(W - 74, popup.x));
      ctx.strokeText(popup.text, x, y);
      ctx.fillText(popup.text, x, y);
    }
    this.popups = this.popups.filter(popup => popup.age < 1);
    ctx.globalAlpha = 1;
  }

  draw(duel, dt) {
    const ctx = this.ctx;
    this.time += dt;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.ambient(ctx);
    if (duel.phase === 'title') {
      this.title(ctx);
      return;
    }
    const motion = this.reducedMotion.matches;
    const visualStep = duel.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - visualStep);
    this.flash = Math.max(0, this.flash - visualStep);
    ctx.save();
    if (this.shake && !motion) ctx.translate(Math.sin(this.shake * 130) * this.shake * 18, 0);
    for (const [index, rect] of this.rects.entries()) {
      const target = Number(duel.faceUp(index));
      const amount = lerp(this.flips[index], target, Math.min(1, visualStep * 17));
      this.flips[index] = motion || Math.abs(target - amount) < .012 ? target : amount;
      this.card(ctx, rect, duel.cards[index], this.flips[index], duel.side === 'rival');
    }
    if (this.flash) glow(ctx, W / 2, 421, 199, duel.side === 'player' ? COLORS.mint : COLORS.rose, '16');
    this.effects(ctx, visualStep);
    ctx.restore();
  }
}
