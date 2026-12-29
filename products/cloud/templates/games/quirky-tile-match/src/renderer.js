import { OBJECTS, RULES } from './config.js';

const TAU = Math.PI * 2;
const PALETTE = ['#ff856d', '#a77deb', '#fcd45d', '#9bdfbd', '#f79bc5', '#8bc9ed'];
const FACES = [];

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function path(ctx, commands, fill, stroke, width = 1.8) {
  const shape = new Path2D(commands);
  if (fill) { ctx.fillStyle = fill; ctx.fill(shape); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(shape); }
}

function eyes(ctx, x, y, ink, gap = 4) {
  oval(ctx, x - gap, y, 1.35, 2, ink);
  oval(ctx, x + gap, y, 1.35, 2, ink);
}

function sparkle(ctx, x, y, radius, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius / 8, radius / 8);
  path(ctx, 'M0 -8 Q1 -1 8 0 Q1 1 0 8 Q-1 1 -8 0 Q-1 -1 0 -8Z', fill);
  ctx.restore();
}

const DRAW_OBJECT = [
  (ctx, ink) => {
    path(ctx, 'M10 28 Q16 33 23 31 Q34 27 36 12 L39 8 L44 10 L42 16 Q45 32 32 43 Q17 53 6 36 L5 30Z', '#ffc44f', ink);
    path(ctx, 'M10 30 Q21 40 35 25 M39 9 L43 10', null, '#fff4b7', 2.8);
    path(ctx, 'M17 36 L21 37 L24 34 L27 36 L32 33 L30 38 L26 40 L22 38 L20 40Z', ink);
    sparkle(ctx, 12, 17, 5, '#fffdf7');
    sparkle(ctx, 29, 9, 3, '#ad72d2');
  },
  (ctx, ink) => {
    path(ctx, 'M9 21 C4 16 10 9 19 8 C26 5 40 9 43 15 Q45 20 39 23 L39 41 Q39 44 34 44 L14 44 Q9 44 9 40Z', '#d18950', ink);
    path(ctx, 'M13 21 C8 15 15 11 24 11 Q36 11 39 17 Q40 20 35 22 L35 39 L13 39Z', '#ffe0a1', ink, 1.25);
    path(ctx, 'M18 24 L30 24 L30 30 L18 30Z', ink);
    path(ctx, 'M20 25 L23 25 M26 25 L29 25', null, '#fff9f0', 1.1);
    path(ctx, 'M21 33 Q24 35 27 33', null, ink, 1.4);
    path(ctx, 'M31 8 L34 3 L37 7 L42 5 L40 11Z', '#ff8b61', ink, 1.3);
  },
  (ctx, ink) => {
    path(ctx, 'M12 35 L4 29 L15 28 Q19 24 23 24 L24 15 Q25 9 32 9 Q40 9 40 18 L39 26 Q42 38 31 42 Q19 46 12 35Z', '#a69bd6', ink);
    path(ctx, 'M18 34 Q25 25 32 29 Q35 33 29 36 Q23 39 18 34Z', '#786bb4', ink, 1.3);
    path(ctx, 'M39 17 L46 21 L39 23Z', '#ffad57', ink, 1.4);
    oval(ctx, 34, 16, 4, 4, '#fffdf7');
    oval(ctx, 35.3, 16, 1.5, 1.7, ink);
    path(ctx, 'M22 43 L20 47 M29 43 L30 47 M29 9 L25 4 L33 8', null, ink, 1.7);
    sparkle(ctx, 10, 15, 5, '#fffdf8');
  },
  (ctx, ink) => {
    path(ctx, 'M29 12 L32 3 L40 4', null, ink, 3.5);
    path(ctx, 'M29 12 L32 3 L40 4', null, '#ff89a7', 1.6);
    path(ctx, 'M12 15 L37 15 L34 41 Q24 46 15 41Z', '#6dcea7', ink);
    path(ctx, 'M10 14 Q24 9 39 14 L38 19 Q25 23 11 19Z', '#ebfff0', ink);
    path(ctx, 'M17 26 L30 24 L29 35 L18 37Z', '#fdfbb9', ink, 1.2);
    eyes(ctx, 23.5, 28.5, ink, 2.5);
    path(ctx, 'M23 33 L25 33', null, ink, 1.25);
    sparkle(ctx, 42, 26, 4.5, '#fffdf4');
  },
  (ctx, ink) => {
    path(ctx, 'M19 34 L12 46 M28 34 L35 46', null, '#fff7a7', 3);
    path(ctx, 'M15 24 Q17 10 25 10 Q34 10 36 24Z', '#d6faff', ink);
    path(ctx, 'M17 21 Q25 15 33 21', null, '#fff', 2.5);
    eyes(ctx, 25, 18.5, ink, 3);
    path(ctx, 'M4 28 Q7 19 24 20 Q41 20 46 28 Q44 38 25 38 Q7 37 4 28Z', '#95a6ed', ink);
    path(ctx, 'M7 27 Q25 33 43 27', null, '#ecf6ff', 1.4);
    for (const x of [12, 25, 38]) oval(ctx, x, 31.5, 2.2, 1.7, '#fff08d');
    sparkle(ctx, 41, 11, 5, '#fffdf8');
  },
  (ctx, ink) => {
    path(ctx, 'M8 39 Q12 31 12 20 Q13 9 24 8 Q35 8 36 20 Q37 29 42 38 Q39 44 34 40 Q30 46 25 41 Q20 46 16 41 Q10 45 8 39Z', '#fff3f4', ink);
    path(ctx, 'M16 20 Q18 12 25 12', null, '#fff', 2.6);
    eyes(ctx, 24, 23, ink, 5);
    oval(ctx, 24, 28, 2, 2.3, ink);
    path(ctx, 'M31 29 L40 27 L42 35 L33 37Z', '#ffa674', ink, 1.25);
    path(ctx, 'M41 28 Q47 27 43 33', null, ink, 1.3);
    sparkle(ctx, 39, 12, 5, '#d89af1');
  },
  (ctx, ink) => {
    path(ctx, 'M9 26 Q5 18 12 15 Q18 13 21 20 L28 20 Q30 14 36 15 Q43 17 40 26 Q46 33 38 39 Q25 48 12 39 Q5 34 9 26Z', '#a2d16b', ink);
    path(ctx, 'M14 34 Q25 45 36 34 Q26 33 14 34Z', '#d9ed89');
    oval(ctx, 15, 23, 3.8, 4.2, '#fff9cb');
    oval(ctx, 34, 23, 3.8, 4.2, '#fff9cb');
    oval(ctx, 15.5, 23, 1.55, 2.15, ink);
    oval(ctx, 34.5, 23, 1.55, 2.15, ink);
    path(ctx, 'M19 31 Q25 35 31 31 M19 18 L16 9 L22 12 L25 6 L28 12 L34 9 L31 18Z', '#ffcb63', ink, 1.5);
  },
  (ctx, ink) => {
    path(ctx, 'M21 8 L37 9 L35 31 Q40 32 45 36 L45 42 Q38 45 25 43 L25 40 L15 40 L13 35 Q15 28 21 26Z', '#dd82a1', ink);
    path(ctx, 'M18 29 Q25 34 33 31 M25 12 L25 24 Q30 16 33 13 M26 40 Q35 42 44 39', null, '#ffe1cd', 1.6);
    path(ctx, 'M13 36 L15 43 L23 43 L25 40 Q38 46 45 42', null, ink);
    sparkle(ctx, 9, 20, 6, '#fff5a5');
    sparkle(ctx, 43, 15, 4, '#fffae7');
  },
];

function faceImage(kind, blocked) {
  const id = kind * 2 + Number(blocked);
  if (FACES[id]) return FACES[id];
  const canvas = document.createElement('canvas');
  canvas.width = 152;
  canvas.height = 156;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(7, 6);
  ctx.lineCap = ctx.lineJoin = 'round';
  const palette = OBJECTS[kind];
  ctx.shadowColor = blocked ? '#38294548' : '#38294566';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  rounded(ctx, 0, 5, 62, 61, 12, blocked ? '#8c789c' : palette.rim);
  ctx.shadowColor = 'transparent';
  const gradient = ctx.createLinearGradient(0, 0, 22, 64);
  gradient.addColorStop(0, blocked ? '#c9bbd4' : '#fffdf3');
  gradient.addColorStop(.67, blocked ? '#a99ab9' : palette.face);
  gradient.addColorStop(1, blocked ? '#a190b4' : palette.face);
  ctx.lineWidth = 1;
  rounded(ctx, .5, .5, 61, 60, 11.5, gradient, blocked ? '#9c87ae' : palette.rim);
  rounded(ctx, 3, 3, 56, 54, 9, null, blocked ? '#ddd0e24d' : '#ffffffaa');
  ctx.translate(6, 5);
  ctx.globalAlpha = blocked ? .51 : 1;
  if (blocked) ctx.filter = 'saturate(.5)';
  DRAW_OBJECT[kind](ctx, palette.ink);
  FACES[id] = canvas;
  return canvas;
}

function drawTile(ctx, kind, x, y, size, blocked = false, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  const unit = size / RULES.tileSize;
  ctx.drawImage(faceImage(kind, blocked), -38 * unit, -37 * unit, 76 * unit, 78 * unit);
  ctx.restore();
}

function lerp(a, b, t) { return a + (b - a) * t; }

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => this.paintBackground();
    this.image.src = './assets/bg.jpg';
    this.motion = !reducedMotion;
    this.time = 0;
    this.flights = [];
    this.particles = [];
    this.labels = [];
    this.nudges = new Map();
    this.shake = 0;
    this.flash = 0;
  }

  resize({ width, height, hero, board, tray, trayPanel }) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h || this.ratio !== ratio) {
      this.canvas.width = this.background.width = w;
      this.canvas.height = this.background.height = h;
    }
    Object.assign(this, { width, height, ratio, hero, board, tray, trayPanel });
    this.paintBackground();
  }

  paintBackground() {
    if (!this.width || !this.height) return;
    const { width, height, ratio, image } = this;
    const ctx = this.background.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const base = ctx.createLinearGradient(0, 0, width * .7, height);
    base.addColorStop(0, '#fff2d9');
    base.addColorStop(.55, '#f0e8fb');
    base.addColorStop(1, '#c8bdea');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.globalAlpha = .53;
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(width / 2, height * .4, 0, width / 2, height * .4, height * .53);
    glow.addColorStop(0, '#fff7e3b5');
    glow.addColorStop(1, '#fff4e400');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#59416926';
    for (let y = 18; y < height; y += 21) {
      for (let x = 16 + ((y / 21 | 0) % 2) * 10; x < width; x += 21) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  get scale() {
    return Math.min(this.board.w / 342, this.board.h / 356, 1.14);
  }

  position(tile) {
    return { x: this.board.x + this.board.w / 2 + tile.x * this.scale,
      y: this.board.y + this.board.h / 2 - 3 + tile.y * this.scale, size: RULES.tileSize * this.scale };
  }

  slot(index) {
    const { x, y, w, h } = this.tray;
    return { x: x + (index + .5) * w / RULES.traySize,
      y: y + h / 2 - 1, size: Math.min(w / RULES.traySize - 6, h - 8) };
  }

  tileAt(tiles, x, y) {
    return tiles.findLast(tile => {
      if (tile.removed) return false;
      const point = this.position(tile);
      return Math.abs(x - point.x) <= point.size / 2
        && y >= point.y - point.size / 2 && y <= point.y + point.size * .57;
    });
  }

  reset() {
    this.flights = [];
    this.particles = [];
    this.labels = [];
    this.nudges.clear();
    this.shake = this.flash = 0;
  }

  feedback(type, data = {}) {
    if (type === 'start' || type === 'title') this.reset();
    if (type === 'blocked' && this.motion) this.nudges.set(data.tile.id, this.time);
    if (type === 'undo') this.reset();
    if (type === 'shuffle') this.flash = .32;
    if (type === 'pick') {
      const from = this.position(data.tile);
      const duration = this.motion ? .21 : 0;
      this.flights.push({ ...data, from, end: this.time + duration, duration });
    }
    if (type === 'victory' && this.motion) {
      for (let i = 0; i < 5; i++) {
        this.burst(this.width / 2 + (i - 2) * 44, this.height * .44 - (i % 2) * 26, 11);
      }
    }
  }

  burst(x, y, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 160;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38,
        age: 0, end: .34 + Math.random() * .36, size: 2 + Math.random() * 5, color: PALETTE[i % PALETTE.length] });
    }
  }

  drawHero(ctx) {
    const { x, y, w, h } = this.hero;
    const fit = Math.min(w / 310, h / 222);
    const t = this.motion ? this.time : 0;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(fit, fit);
    const halo = ctx.createRadialGradient(1, 1, 13, 1, 1, 110);
    halo.addColorStop(0, '#fffbe9');
    halo.addColorStop(.62, '#ffeac2a0');
    halo.addColorStop(1, '#ffeac200');
    oval(ctx, 1, 1, 110, 106, halo);
    ctx.setLineDash([3, 7]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#9c6ea06a';
    ctx.beginPath();
    ctx.ellipse(0, 9, 126, 57, -.27, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    oval(ctx, 5, 83, 84, 11, '#53396c22');
    const tiles = [
      [3, -71, 14, 69, -.29], [4, 66, 19, 80, .24], [5, 4, 39, 79, .08],
      [2, 34, -36, 82, .19], [1, -42, -26, 89, -.16], [0, -3, 9, 102, -.17],
    ];
    tiles.forEach(([kind, tx, ty, size, angle], i) => {
      const bob = Math.sin(t * 1.6 + i * .88) * 3.4;
      drawTile(ctx, kind, tx, ty + bob, size, false, angle + Math.sin(t + i) * .035);
    });
    [[-115, -45, 13], [111, -35, 10], [-101, 61, 8], [105, 56, 14], [-5, -88, 8], [126, 9, 5]]
      .forEach(([sx, sy, r], i) => sparkle(ctx, sx, sy, r * (1 + .1 * Math.sin(t * 2 + i)), PALETTE[i % PALETTE.length]));
    ctx.restore();
  }

  drawBoard(ctx, game) {
    const { x, y, w, h } = this.board;
    ctx.save();
    if (this.shake > 0 && this.motion) ctx.translate(Math.sin(this.time * 100) * this.shake * 17, 0);
    const lowest = Math.max(...game.tiles.map(tile => tile.y));
    const shadowY = y + h / 2 + (lowest + 48) * this.scale;
    oval(ctx, x + w / 2, shadowY, w * .35, 11 * this.scale, '#48385d15');
    for (const tile of game.tiles) {
      if (tile.removed) continue;
      const point = this.position(tile);
      const age = this.time - (this.nudges.get(tile.id) ?? -1);
      const nudge = age < .24 ? Math.sin(age * 100) * (1 - age / .24) * 4 : 0;
      drawTile(ctx, tile.kind, point.x + nudge, point.y, point.size, !game.isExposed(tile));
    }
    if (this.flash > 0) {
      ctx.globalAlpha = this.flash;
      const glow = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, w / 2);
      glow.addColorStop(0, '#ffe994');
      glow.addColorStop(1, '#fff9f000');
      oval(ctx, x + w / 2, y + h / 2, w / 2, Math.min(h / 2, w / 2), glow);
    }
    ctx.restore();
  }

  drawTray(ctx, game) {
    const { x, y, w, h } = this.trayPanel;
    rounded(ctx, x, y, w, h, 20, '#fffbf2e8');
    const activeFlights = new Set(this.flights.map(flight => flight.tile.id));
    for (let i = 0; i < RULES.traySize; i++) {
      const { x: cx, y: cy, size } = this.slot(i);
      const danger = game.tray.length >= RULES.traySize - 1 && i >= RULES.traySize - 2;
      rounded(ctx, cx - size / 2 - 1, cy - size / 2, size + 2, size + 2, 9, danger ? '#f5cccc' : '#e8dff0');
      if (game.tray[i] && !activeFlights.has(game.tray[i].id)) {
        drawTile(ctx, game.tray[i].kind, cx, cy, size);
      } else {
        oval(ctx, cx, cy + 1, 2.25, 2.25, danger ? '#bb687b' : '#a899ba');
      }
    }
  }

  drawFlights(ctx) {
    for (const flight of this.flights) {
      const destination = this.slot(flight.slot);
      if (this.time >= flight.end) {
        if (!flight.points) continue;
        const center = this.slot(flight.matchStart + 1);
        if (this.motion) {
          this.burst(center.x, center.y, 19);
          this.shake = Math.min(.22, .1 + flight.combo * .016);
        }
        const label = flight.combo > 1 ? `+${flight.points}  ·  ${flight.combo}× COMBO` : `+${flight.points}  ·  TRIPLE`;
        this.labels.push({ x: center.x, y: center.y, age: 0, text: label });
        continue;
      }
      const t = 1 - ((flight.end - this.time) / flight.duration) ** 3;
      if (flight.points && this.time > flight.end - .07) {
        for (let i = flight.matchStart; i < flight.matchStart + 3; i++) {
          const point = this.slot(i);
          drawTile(ctx, flight.tile.kind, point.x, point.y, point.size * (1 + (t - .95) * 2));
        }
      }
      drawTile(ctx, flight.tile.kind, lerp(flight.from.x, destination.x, t),
        lerp(flight.from.y, destination.y, t) - Math.sin(Math.PI * t) * 23,
        lerp(flight.from.size, destination.size, t), false, Math.sin(Math.PI * t) * -.17);
    }
    this.flights = this.flights.filter(flight => flight.end > this.time);
  }

  drawEffects(ctx, dt) {
    for (const dot of this.particles) {
      dot.age += dt;
      dot.x += dot.vx * dt;
      dot.y += dot.vy * dt;
      dot.vy += 290 * dt;
      ctx.globalAlpha = Math.max(0, 1 - dot.age / dot.end);
      sparkle(ctx, dot.x, dot.y, dot.size, dot.color);
    }
    for (const label of this.labels) {
      label.age += dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, (1.03 - label.age) * 3));
      ctx.textAlign = 'center';
      ctx.font = '900 15px system-ui, sans-serif';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fffaf2';
      ctx.fillStyle = '#56317b';
      const x = Math.min(this.width - 90, Math.max(90, label.x));
      const y = label.y - 35 - (this.motion ? label.age * 44 : 0);
      ctx.strokeText(label.text, x, y);
      ctx.fillText(label.text, x, y);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(dot => dot.age < dot.end);
    this.labels = this.labels.filter(label => label.age < 1.03);
  }

  draw(game, dt) {
    if (!this.width) return;
    this.time += dt;
    const { ctx, ratio } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.background, 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (game.phase === 'title') {
      this.drawHero(ctx);
    } else {
      this.shake = Math.max(0, this.shake - dt);
      this.flash = Math.max(0, this.flash - dt);
      this.drawBoard(ctx, game);
      this.drawTray(ctx, game);
      this.drawFlights(ctx);
      this.drawEffects(ctx, dt);
    }
  }
}
