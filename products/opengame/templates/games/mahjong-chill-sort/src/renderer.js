import { FACES, PALETTE, RULES, TABLE, TRAY, VIEW } from './config.js';

const TILE = { width: 44, height: 53, xStep: 46, yStep: 57, depthX: 2, depthY: -4.2 };
const SLOT = 46;
const gold = PALETTE.gold;
const TAU = 2 * Math.PI;

function rounded(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function circle(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function strokePath(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.stroke();
}

function diamond(ctx, x, y, size, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
  ctx.fill();
}

function pip(ctx, x, y, r, ink) {
  circle(ctx, x, y, r, ink);
  circle(ctx, x, y, r * 0.66, '#fff0cf');
  circle(ctx, x, y, r * 0.36, ink);
}

function drawFace(ctx, face) {
  const [, mark, ink] = FACES[face];
  ctx.save();
  ctx.translate(0, -2);
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (mark) {
    case 'flower':
      for (let i = 0; i < 5; i++) {
        ctx.save();
        ctx.rotate(i * TAU / 5);
        ctx.beginPath();
        ctx.ellipse(0, -6.8, 4.5, 7.1, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      circle(ctx, 0, 0, 4.3, '#edba62');
      circle(ctx, 0, 0, 1.7, '#751e2a');
      break;
    case 'bamboo':
      for (const x of [-8, 0, 8]) {
        const rise = x === 0 ? -3 : 2;
        rounded(ctx, x - 2, -10 + rise, 4, 21, 2, ink);
        ctx.fillStyle = '#f6e9c9';
        for (const y of [-5, 2, 8]) ctx.fillRect(x - 2, y + rise, 4, 1);
      }
      break;
    case 'dots':
    case 'five':
      for (const x of [-6, 6]) for (const y of [-7, 7]) pip(ctx, x, y, 4.2, ink);
      if (mark === 'five') pip(ctx, 0, 0, 3.1, PALETTE.leaf);
      break;
    case 'dragon':
    case 'wind':
      ctx.font = 'bold 27px ui-serif, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mark === 'dragon' ? '中' : '東', 0, 1);
      break;
    case 'moon':
      circle(ctx, 0, -1, 11, null, ink);
      circle(ctx, 0, -1, 7.3, null, ink);
      strokePath(ctx, [[-9, 9], [0, 4], [9, 9]]);
      break;
    case 'hill':
      strokePath(ctx, [[-12, 8], [-12, 2], [-6, -7], [0, 3], [5, -9], [12, 3], [12, 8], [-12, 8]]);
      strokePath(ctx, [[-9, 13], [9, 13]]);
      break;
    case 'lotus':
      for (const angle of [-0.72, 0, 0.72]) {
        ctx.save();
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(0, -5, 4.6, 9.8, 0, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      strokePath(ctx, [[-8, 10], [0, 13], [8, 10]]);
      break;
  }
  ctx.restore();
}

function drawTile(ctx, face, muted) {
  const edge = gradient(ctx, -22, -20, 22, 34, [
    [0, '#58a992'], [0.55, '#205c52'], [1, '#0b332e'],
  ]);
  const porcelain = gradient(ctx, -22, -27, 22, 27, muted ? [
    [0, '#c3b799'], [0.5, '#a69a7d'], [1, '#867d64'],
  ] : [
    [0, '#fffef1'], [0.42, '#fff2d8'], [0.83, '#ebd6a7'], [1, '#d5b780'],
  ]);
  ctx.shadowColor = '#071c16bb';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  rounded(ctx, -22, -24, 44, 55, 7, edge, '#183c2e');
  ctx.shadowColor = 'transparent';
  rounded(ctx, -21.5, -26.5, 43, 51, 6.5, porcelain, muted ? '#b5a786' : '#fff2d3');
  rounded(ctx, -18.5, -23.5, 37, 44.5, 5, null, muted ? '#e4d5ac3b' : '#fffaf0b5');
  ctx.globalAlpha = muted ? 0.56 : 1;
  drawFace(ctx, face);
  diamond(ctx, 0, 16, 1.5, muted ? '#7a6749' : '#aa8452');
  ctx.globalAlpha = 1;
}

function makeSurface(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  paint(ctx);
  return canvas;
}

function drawBackdrop(ctx, image) {
  const { width, height } = VIEW;
  const fallback = gradient(ctx, 0, 0, width, height, [[0, '#294e43'], [0.45, '#1b4440'], [1, '#091c1d']]);
  ctx.fillStyle = fallback;
  ctx.fillRect(0, 0, width, height);
  if (image?.naturalWidth) {
    const fit = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * fit;
    const h = image.naturalHeight * fit;
    ctx.globalAlpha = 0.71;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = gradient(ctx, 0, 0, 140, height, [
    [0, '#072726e8'], [0.35, '#195147b7'], [0.67, '#082f2ae5'], [1, '#061d1df7'],
  ]);
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(195, 230, 20, 195, 265, 310);
  glow.addColorStop(0, '#95c19a48');
  glow.addColorStop(1, '#092a2500');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#c5aa7052';
  ctx.lineWidth = 1;
  strokePath(ctx, [[10, 56], [10, 734], [28, 752], [362, 752], [380, 734], [380, 56]]);
}

function pattern(ctx, centerX, centerY, radius, ink) {
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.lineWidth = 1;
  [0.75, 0.82, 0.96, 1].forEach((ring) => circle(ctx, 0, 0, radius * ring, null, ink));
  ctx.strokeStyle = ink;
  for (let i = 0; i < 12; i++) {
    ctx.rotate(TAU / 12);
    strokePath(ctx, [[0, -radius * 0.82], [5, -radius * 0.89], [0, -radius * 0.96], [-5, -radius * 0.89], [0, -radius * 0.82]]);
  }
  ctx.restore();
}

function drawTable(ctx) {
  const { x, y, width, height } = TABLE;
  const oak = gradient(ctx, x, y, x + width, y + height, [
    [0, '#957148'], [0.2, '#5f4630'], [0.55, '#272b21'], [0.83, '#735438'], [1, '#9a7047'],
  ]);
  ctx.shadowColor = '#031a15';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 10;
  rounded(ctx, x, y, width, height, 26, oak, '#d6ab6b');
  ctx.shadowColor = 'transparent';
  rounded(ctx, x + 4, y + 4, width - 8, height - 8, 23, '#292e23', '#c3985a70');
  const felt = ctx.createRadialGradient(174, 322, 10, 187, 331, 225);
  felt.addColorStop(0, '#3c7964');
  felt.addColorStop(1, '#17493d');
  rounded(ctx, x + 8, y + 8, width - 16, height - 16, 19, felt, '#092f29');
  rounded(ctx, x + 12, y + 12, width - 24, height - 24, 16, null, '#b0c69730');
  pattern(ctx, 195, 361, 134, '#c9d6a02b');
  const noise = 0.6180339887;
  for (let i = 1; i < 4000; i++) {
    const a = x + 20 + (i * noise % 1) * (width - 40);
    const b = y + 20 + (i * 0.4142135623 % 1) * (height - 40);
    ctx.fillStyle = i % 2 === 0 ? '#f0d39215' : '#001d1a24';
    ctx.fillRect(a, b, i % 7 === 0 ? 2 : 1, 1);
  }
  for (const a of [x + 16, x + width - 16]) for (const b of [y + 16, y + height - 16]) {
    diamond(ctx, a, b, 3, '#d6ae69');
  }
}

function drawTray(ctx, count) {
  const { x, y, width, height } = TRAY;
  const rim = gradient(ctx, x, y, x, y + height, [[0, '#695741'], [1, '#2d3328']]);
  rounded(ctx, x, y, width, height, 16, rim, '#bc9a62');
  rounded(ctx, x + 5, y + 5, width - 10, height - 10, 12, '#0c2825', '#99794bc7');
  for (let i = 0; i < RULES.capacity; i++) {
    const p = trayPoint(i);
    const urgent = i === RULES.capacity - 1 && count >= RULES.capacity - 1;
    rounded(ctx, p.x - 20, p.y - 27, 40, 56, 6, urgent ? '#713b31' : '#153a33', '#b4a46a35');
    diamond(ctx, p.x, p.y + 1, 3, urgent ? '#f4b479' : '#789071');
  }
}

function trayPoint(index) {
  return { x: VIEW.width / 2 + (index - (RULES.capacity - 1) / 2) * SLOT, y: TRAY.y + 38 };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.sprites = FACES.map((_, face) => [false, true].map((muted) =>
      makeSurface(60, 72, (ctx) => {
        ctx.translate(30, 34);
        drawTile(ctx, face, muted);
      })));
    this.background = makeSurface(VIEW.width, VIEW.height, (ctx) => drawBackdrop(ctx));
    const image = new Image();
    image.onload = () => {
      this.background = makeSurface(VIEW.width, VIEW.height, (ctx) => drawBackdrop(ctx, image));
    };
    image.src = './assets/bg.jpg';
    this.table = makeSurface(VIEW.width, VIEW.height, drawTable);
    this.titleArt = makeSurface(VIEW.width, VIEW.height, (ctx) => {
      pattern(ctx, 195, 223, 120, '#e7be7957');
      pattern(ctx, 195, 223, 98, '#e7be792c');
    });
    this.reset();
  }

  reset() {
    this.time = 0;
    this.shake = 0;
    this.effects = [];
    this.flights = new Map();
    this.blocked = null;
    this.layoutTiles = null;
  }

  resize(scale) {
    const ratio = Math.min(3, window.devicePixelRatio || 1) * scale;
    this.canvas.width = Math.ceil(VIEW.width * ratio);
    this.canvas.height = Math.ceil(VIEW.height * ratio);
    this.ctx.setTransform(this.canvas.width / VIEW.width, 0, 0, this.canvas.height / VIEW.height, 0, 0);
  }

  layout(tiles) {
    if (this.layoutTiles === tiles) return;
    this.layoutTiles = tiles;
    const raw = tiles.map((tile) => ({
      x: tile.x * TILE.xStep + tile.z * TILE.depthX,
      y: tile.y * TILE.yStep + tile.z * TILE.depthY,
    }));
    const xs = raw.map((point) => point.x);
    const ys = raw.map((point) => point.y);
    const width = Math.max(...xs) - Math.min(...xs) + TILE.width;
    const height = Math.max(...ys) - Math.min(...ys) + TILE.height + 6;
    this.tileScale = Math.min(1.14, (TABLE.width - 27) / width, (TABLE.height - 40) / height);
    this.points = raw.map(({ x, y }) => ({
      x: TABLE.x + TABLE.width / 2 + (x - (Math.min(...xs) + Math.max(...xs)) / 2) * this.tileScale,
      y: TABLE.y + TABLE.height / 2 + (y - (Math.min(...ys) + Math.max(...ys)) / 2) * this.tileScale,
    }));
  }

  hit(game, x, y) {
    this.layout(game.tiles);
    return game.tiles.findLast((tile) => {
      if (tile.place !== 'board') return false;
      const p = this.points[tile.id];
      const dx = x - p.x;
      const dy = y - p.y;
      return Math.abs(dx) <= 22 * this.tileScale && dy >= -26 * this.tileScale && dy <= 31 * this.tileScale;
    });
  }

  tile(face, x, y, scale, { muted = false, angle = 0, halo = false } = {}) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    if (halo) {
      ctx.shadowColor = '#ffe582';
      ctx.shadowBlur = 13;
      ctx.lineWidth = 2;
      rounded(ctx, -23, -28, 46, 59, 8, null, '#ffe39a');
      ctx.shadowColor = 'transparent';
    }
    ctx.drawImage(this.sprites[face][Number(muted)], -30, -34, 60, 72);
    ctx.restore();
  }

  react(events, game) {
    this.layout(game.tiles);
    for (const event of events) {
      const { type, tile } = event;
      const from = this.points[tile.id];
      if (type === 'blocked') this.blocked = { id: tile.id, until: this.time + 0.25 };
      if (type === 'pick' && tile.place === 'tray') this.flights.set(tile.id, { ...from, start: this.time });
      if (type === 'undo') this.flights.delete(tile.id);
      if (type === 'match') {
        this.shake = this.reduced.matches ? 0 : 0.2;
        for (const item of event.tiles) this.flights.delete(item.id);
        this.burst(from.x, from.y, event.combo > 1 ? `+${event.points} · ${event.combo}×` : `+${event.points}`);
        this.burst(195, TRAY.y + 37, '');
      }
    }
  }

  burst(x, y, label) {
    if (label) this.effects.push({ x, y, label, age: 0, life: 0.95 });
    if (this.reduced.matches) return;
    for (let i = 0; i < 18; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 115;
      this.effects.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        color: [gold, '#f8edbb', '#a8e1bc'][i % 3], age: 0, life: 0.38 + Math.random() * 0.42,
        radius: 1 + Math.random() * 3,
      });
    }
  }

  title() {
    this.ctx.drawImage(this.titleArt, 0, 0, VIEW.width, VIEW.height);
    const t = this.reduced.matches ? 0 : this.time;
    for (const [x, y, size, opacity, speed] of [
      [62, 164, 3, 0.7, 0.7], [307, 140, 4, 0.8, 1], [326, 254, 2, 0.6, 0.9],
      [72, 306, 4, 0.7, 1.3], [258, 318, 3, 0.7, 1.1], [113, 119, 2, 0.7, 0.8],
    ]) {
      this.ctx.globalAlpha = opacity + Math.sin(t * speed) * 0.2;
      diamond(this.ctx, x, y + Math.sin(t * speed + x) * 5, size, gold);
    }
    this.ctx.globalAlpha = 1;
    this.tile(1, 123, 236 + Math.sin(t * 1.5 + 1) * 5, 1.61, { angle: -0.29 });
    this.tile(2, 268, 240 + Math.sin(t * 1.6 + 2) * 5, 1.61, { angle: 0.27 });
    this.tile(0, 195, 214 + Math.sin(t * 1.6) * 5, 2.04, { angle: -0.05 });
  }

  playfield(game, focus) {
    this.ctx.drawImage(this.table, 0, 0, VIEW.width, VIEW.height);
    drawTray(this.ctx, game.tray.length);
    this.layout(game.tiles);
    for (const tile of game.tiles) {
      if (tile.place !== 'board') continue;
      const { x, y } = this.points[tile.id];
      const shake = this.blocked?.id === tile.id && this.blocked.until > this.time && !this.reduced.matches
        ? Math.sin(this.time * 110) * (this.blocked.until - this.time) * 16 : 0;
      this.tile(tile.face, x + shake, y, this.tileScale, {
        muted: !game.isFree(tile), halo: game.highlight?.id === tile.id || focus === tile.id,
      });
    }
    game.tray.forEach((tile, index) => {
      const to = trayPoint(index);
      const flight = this.flights.get(tile.id);
      const progress = flight && !this.reduced.matches ? Math.min(1, (this.time - flight.start) / 0.24) : 1;
      if (progress === 1) {
        this.flights.delete(tile.id);
        this.tile(tile.face, to.x, to.y, 0.85);
      } else {
        const mix = 1 - (1 - progress) ** 3;
        this.tile(tile.face, flight.x + (to.x - flight.x) * mix,
          flight.y + (to.y - flight.y) * mix - Math.sin(progress * Math.PI) * 39,
          this.tileScale + (0.85 - this.tileScale) * mix, { angle: Math.sin(Math.PI * progress) * 0.17 });
      }
    });
  }

  frame(game, dt, focus) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    const ctx = this.ctx;
    ctx.drawImage(this.background, 0, 0, VIEW.width, VIEW.height);
    if (game.phase === 'ready') { this.title(); return; }
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 90) * this.shake * 12, Math.cos(this.time * 80) * this.shake * 6);
    this.playfield(game, focus);
    ctx.restore();
    const fxTime = game.phase === 'paused' ? 0 : dt;
    for (const fx of this.effects) {
      fx.age += fxTime;
      ctx.globalAlpha = Math.max(0, 1 - fx.age / fx.life);
      if (fx.label) {
        ctx.font = 'bold 19px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#123b31';
        ctx.fillStyle = '#fff0b8';
        const x = Math.max(48, Math.min(342, fx.x));
        const y = fx.y - 24 - (this.reduced.matches ? 0 : fx.age * 51);
        ctx.strokeText(fx.label, x, y);
        ctx.fillText(fx.label, x, y);
      } else {
        fx.x += fx.vx * fxTime;
        fx.y += fx.vy * fxTime;
        fx.vy += fxTime * 100;
        diamond(ctx, fx.x, fx.y, fx.radius, fx.color);
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter((fx) => fx.age < fx.life);
  }
}
