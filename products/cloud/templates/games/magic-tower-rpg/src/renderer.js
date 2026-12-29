import { GRID, COLORS, ENEMIES, LOCKS, LOOT } from './config.js';
import { duelCost } from './game.js';

const TAU = Math.PI * 2;
const hash = (x, y) => ((x * 92821 + y * 68917 + 1376312589) >>> 0) % 97 / 97;

function path(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
}

function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  path(ctx, points);
  ctx.fill();
}

function oval(ctx, color, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function box(ctx, fill, x, y, width, height, radius = 0) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y1, y2, top, bottom) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function glow(ctx, x, y, radius, color, alpha = '65') {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color + alpha);
  fill.addColorStop(1, color + '00');
  oval(ctx, fill, x, y, radius, radius);
}

function emblem(ctx, shape, radius, color, x = 0, y = 0) {
  if (shape === 'circle') return oval(ctx, color, x, y, radius, radius);
  if (shape === 'triangle') return polygon(ctx, color,
    [[x, y - radius], [x + radius, y + radius * .73], [x - radius, y + radius * .73]]);
  polygon(ctx, color, [[x, y - radius], [x + radius, y], [x, y + radius], [x - radius, y]]);
}

function wallsAndFloor(ctx, board, tint) {
  const edge = GRID * 48;
  box(ctx, '#100d1b', -9, -8, edge + 18, edge + 21, 15);
  box(ctx, gradient(ctx, -7, edge + 8, '#b49394', '#65495d'), -7, -7, edge + 14, edge + 14, 12);
  box(ctx, '#382638', -5, -5, edge + 10, edge + 10, 9);
  box(ctx, '#1c1626', -2, -2, edge + 4, edge + 4, 4);
  for (let z = 0; z < GRID; z++) {
    for (let x = 0; x < GRID; x++) {
      const left = x * 48;
      const top = z * 48;
      const variant = hash(x, z);
      if (board[z][x] === '#') {
        const crown = ['#655775', '#5b506e', '#73617b'][Math.floor(variant * 3)];
        box(ctx, '#151120', left, top, 48, 48, 2);
        box(ctx, gradient(ctx, top, top + 47, '#50405a', '#241b33'), left + 1, top + 7, 46, 40, 4);
        box(ctx, gradient(ctx, top + 1, top + 31, crown, '#3c334f'), left + 1, top + 1, 46, 33, 4);
        box(ctx, '#d0adbe4e', left + 4, top + 2, 40, 1.4, 1);
        box(ctx, '#241c2f', left + 2, top + 15, 44, 1.2);
        box(ctx, '#ad91ae31', left + 4, top + 17, 41, 1);
        box(ctx, '#2b2138', left + 15 + variant * 15, top + 3, 1, 12);
        box(ctx, '#2b2138', left + 6 + variant * 15, top + 17, 1.4, 14);
        box(ctx, '#a686a231', left + 4, top + 32, 32, 1);
        box(ctx, '#1e1728', left + 25 - variant * 8, top + 35, 1.3, 10);
        if (variant > .65) {
          polygon(ctx, tint + '26', [[left + 2, top + 8], [left + 15, top + 2],
            [left + 21, top + 3], [left + 11, top + 9], [left + 5, top + 12]]);
        }
      } else {
        const topColor = ['#352b46', '#3e304a', '#39304b'][Math.floor(variant * 3)];
        box(ctx, gradient(ctx, top, top + 48, topColor, '#2c2439'), left, top, 47, 47, 3);
        box(ctx, '#cbb0d225', left + 3, top + 1, 41, 1, 1);
        box(ctx, '#1713234a', left + 2, top + 33, 41, 1);
        box(ctx, '#dbbba91c', left + 4 + variant * 18, top + 18, 9, 1);
        if (variant < .2) emblem(ctx, 'diamond', 8, '#cbb0d219', left + 24, top + 24);
      }
    }
  }
  for (const x of [-5, edge + 5]) {
    for (const y of [-5, edge + 5]) emblem(ctx, 'diamond', 4, COLORS.gold, x, y);
  }
}

function drawDoor(ctx, entry) {
  const { color, shape } = entry;
  box(ctx, '#0f0c18', -19, -21, 38, 43, 7);
  box(ctx, gradient(ctx, -20, 20, '#77637a', '#382b43'), -17, -21, 34, 41, 8);
  box(ctx, gradient(ctx, -18, 17, color + 'a3', '#282037'), -13, -17, 26, 34, 6);
  for (const x of [-8, 0, 8]) box(ctx, '#181326be', x - .75, -15, 1.5, 30);
  box(ctx, '#161122', -14, -6, 28, 2);
  box(ctx, '#161122', -14, 10, 28, 2);
  oval(ctx, '#251831', 0, 2, 8, 8);
  emblem(ctx, shape, 4.6, color, 0, 2);
  box(ctx, '#dcc5cc7f', -13, -19, 22, 1, 1);
}

function drawKey(ctx, entry) {
  const { color, shape } = entry;
  ctx.rotate(-.54);
  box(ctx, '#151022', -6, 1, 24, 8, 3);
  box(ctx, gradient(ctx, 0, 7, '#fff1ce', color), -6, 0, 23, 5, 2);
  box(ctx, color, 8, 3, 3, 7, 1);
  box(ctx, color, 14, 3, 3, 7, 1);
  emblem(ctx, shape, 9, color, -8, 2);
  emblem(ctx, shape, 4, '#3d2b49', -8, 2);
  oval(ctx, '#fff8e4', -10, -4, 1.5, 1);
}

function drawLoot(ctx, tile) {
  switch (tile) {
    case '+':
      box(ctx, '#31142a', -12, -6, 24, 23, 10);
      box(ctx, gradient(ctx, -5, 16, '#fa7195', '#8c2156'), -10, -5, 20, 19, 8);
      box(ctx, '#f9c7cd', -4, -12, 8, 8, 2);
      box(ctx, COLORS.gold, -6, -14, 12, 5, 1);
      box(ctx, '#ffe3ed', -7, -2, 3, 7, 2);
      box(ctx, '#ff9cb1', -3, 11, 9, 1, 1);
      break;
    case '/':
      ctx.rotate(.73);
      polygon(ctx, '#121728', [[0,-21],[7,-10],[5,7],[10,7],[10,12],[3,12],[3,19],[-3,19],[-3,12],[-10,12],[-10,7],[-5,7],[-7,-10]]);
      polygon(ctx, '#f4f9ff', [[0,-18],[5,-9],[3,7],[-3,7],[-5,-9]]);
      polygon(ctx, '#77bdca', [[0,-18],[5,-9],[3,7],[0,7]]);
      box(ctx, COLORS.gold, -9, 7, 18, 4, 2);
      box(ctx, '#ae7793', -2, 11, 4, 7, 1);
      break;
    case ']':
      polygon(ctx, '#201331', [[0,-16],[13,-11],[11,7],[0,17],[-11,7],[-13,-11]]);
      polygon(ctx, gradient(ctx, -14, 15, '#e6ccff', '#77619e'), [[0,-14],[11,-10],[9,6],[0,14],[-9,6],[-11,-10]]);
      emblem(ctx, 'diamond', 7, '#654a86');
      emblem(ctx, 'diamond', 3, '#f2e5ff');
      break;
    case '$':
      box(ctx, '#231528', -15, -8, 30, 22, 4);
      box(ctx, gradient(ctx, -8, 13, '#e8ad70', '#87463d'), -13, -8, 26, 20, 3);
      box(ctx, '#f9cd83', -12, -7, 24, 2, 1);
      box(ctx, '#582c38', -14, 1, 28, 2);
      for (const x of [-10, 7]) box(ctx, '#f1b970', x, -8, 3, 20, 1);
      emblem(ctx, 'diamond', 4, COLORS.ivory, 0, 3);
      break;
  }
}

function drawEnemy(ctx, tile, t) {
  const { color } = ENEMIES[tile];
  ctx.translate(0, Math.sin(t * 3) * 1.7 - 2);
  if (tile === 'm') {
    const silhouette = [[-13,6],[-13,-3],[-7,-8],[-3,-8],[0,-15],[3,-8],[9,-6],[14,1],[12,8],[6,11],[-7,11]];
    polygon(ctx, '#130f22', silhouette.map(([x, y]) => [x * 1.14, y * 1.13]));
    polygon(ctx, gradient(ctx, -15, 12, color, '#307665'), silhouette);
    oval(ctx, '#e1fff2', -5, -5, 3.5, 1.5);
    box(ctx, '#194039', -7, 0, 4, 4, 1);
    box(ctx, '#194039', 3, 0, 4, 4, 1);
    return;
  }
  const armor = tile === 'k';
  polygon(ctx, '#141021', [[-17,12],[-13,-3],[-9,-8],[-9,-14],
    [0,-19],[10,-14],[10,-8],[14,-4],[17,12],[0,17]]);
  if (armor) {
    polygon(ctx, color, [[-11,-5],[-16,-14],[-10,-13],[-6,-7]]);
    polygon(ctx, color, [[11,-5],[16,-14],[10,-13],[6,-7]]);
  }
  polygon(ctx, gradient(ctx, -12, 16, armor ? '#bd7171' : '#8063a4', '#3a234d'),
    [[-9,-4],[-14,1],[-15,10],[-9,9],[0,15],[9,9],[15,10],[14,1],[9,-4]]);
  box(ctx, gradient(ctx, -14, 7, color, armor ? '#864964' : '#6b4b91'), -9, -14, 18, 21, 6);
  polygon(ctx, '#28213b', [[-7,-4],[7,-4],[5,2],[0,0],[-5,2]]);
  box(ctx, armor ? '#ffda8e' : '#f5dcff', -5, -3, 3, 1.5, 1);
  box(ctx, armor ? '#ffda8e' : '#f5dcff', 2, -3, 3, 1.5, 1);
  if (armor) emblem(ctx, 'diamond', 2.5, COLORS.gold, 0, -10);
}

function drawHero(ctx, facing) {
  const side = facing === 'left' ? -1 : 1;
  ctx.save();
  ctx.scale(side, 1);
  polygon(ctx, '#100e1c', [[-16,13],[-11,-3],[-9,-14],[0,-18],[10,-12],[12,4],[16,13],[3,19],[-8,17]]);
  polygon(ctx, gradient(ctx, -7, 18, '#b899f1', '#4c2c6f'),
    [[-9,-4],[7,-6],[10,1],[14,13],[2,17],[-10,16],[-14,12]]);
  polygon(ctx, '#b48fea77', [[-8,-2],[-4,1],[-8,13],[-12,14]]);
  box(ctx, '#2e203e', -8, 10, 5, 7, 2);
  box(ctx, '#2e203e', 3, 10, 5, 7, 2);
  box(ctx, gradient(ctx, -15, 5, '#fff0d2', '#7c779b'), -9, -15, 18, 19, 7);
  polygon(ctx, '#403451', [[-7,-5],[8,-5],[7,1],[-6,1]]);
  box(ctx, '#f3b278', -4, -3, 9, 1.4, 1);
  box(ctx, '#fff9e4', -5, -12, 7, 1.5, 1);
  emblem(ctx, 'diamond', 4, COLORS.gold, 0, 6);
  polygon(ctx, '#ecfaff', [[11,8],[17,-8],[19,-10],[20,-6],[15,10]]);
  box(ctx, COLORS.gold, 8, 7, 9, 3, 1);
  ctx.restore();
}

function stairs(ctx, tint, t) {
  glow(ctx, 0, 0, 26, tint);
  box(ctx, '#1b152a', -16, -18, 32, 37, 8);
  box(ctx, gradient(ctx, -16, 18, tint, '#4c3b5d'), -14, -17, 28, 34, 7);
  box(ctx, '#21192f', -10, -12, 20, 28, 5);
  for (let i = 0; i < 4; i++) {
    const width = 8 + i * 3;
    box(ctx, i % 2 ? '#796887' : '#8c799c', -width / 2, -3 + i * 4, width, 2.5, 1);
  }
  emblem(ctx, 'diamond', 3.1 + Math.sin(t * 3) * .7, tint, 0, -9);
}

export class Renderer {
  constructor(canvas, slot) {
    this.canvas = canvas;
    this.slot = slot;
    this.ctx = canvas.getContext('2d');
    this.tiles = document.createElement('canvas');
    this.tiles.width = this.tiles.height = GRID * 48 + 28;
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
    new ResizeObserver(() => this.resize()).observe(slot);
    this.resize();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.hero = null;
    this.floor = null;
  }

  resize() {
    const frame = this.canvas.getBoundingClientRect();
    const slot = this.slot.getBoundingClientRect();
    this.width = frame.width;
    this.height = frame.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(frame.width * this.dpr);
    this.canvas.height = Math.round(frame.height * this.dpr);
    this.slotWidth = slot.width;
    this.slotHeight = slot.height;
    this.centerX = slot.left - frame.left + slot.width / 2;
    this.centerY = slot.top - frame.top + slot.height / 2;
  }

  consume(events) {
    for (const { type, x, z, color, text } of events) {
      const px = x * 48 + 24;
      const py = z * 48 + 24;
      const intense = ['duel', 'win', 'loss'].includes(type);
      if (!this.reduced && intense) this.shake = type === 'loss' ? 9 : 5;
      const count = type === 'step' ? 3 : intense ? 20 : 10;
      if (!this.reduced) {
        for (let i = 0; i < count; i++) {
          const a = Math.random() * TAU;
          const speed = 15 + Math.random() * (intense ? 105 : 53);
          const ttl = .24 + Math.random() * .43;
          this.particles.push({ x: px, y: py, vx: Math.cos(a) * speed,
            vy: Math.sin(a) * speed - 16, ttl, life: ttl, color, size: 1 + Math.random() * 2.4 });
        }
      }
      if (text) this.popups.push({ x: px, y: py - 18, life: .95, text, color });
    }
    this.particles = this.particles.slice(-180);
    this.popups = this.popups.slice(-12);
  }

  fx(dt) {
    const ctx = this.ctx;
    this.shake = Math.max(0, this.shake - dt * 30);
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 95;
      ctx.globalAlpha = Math.max(0, p.life / p.ttl);
      emblem(ctx, 'diamond', p.size, p.color, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    this.popups = this.popups.filter(p => p.life > 0);
    ctx.font = '800 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    for (const p of this.popups) {
      p.life -= dt;
      if (!this.reduced) p.y -= dt * 30;
      const x = Math.max(52, Math.min(GRID * 48 - 52, p.x));
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 4));
      ctx.strokeStyle = '#1b1129';
      ctx.strokeText(p.text, x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  background(time, tint) {
    const { ctx, width, height, backdrop } = this;
    box(ctx, gradient(ctx, 0, height, '#42304e', '#171425'), 0, 0, width, height);
    if (backdrop.complete && backdrop.naturalWidth) {
      const scale = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (width - w) / 2, (height - h) / 2, w, h);
    }
    box(ctx, gradient(ctx, 0, height, '#21173555', '#161021ed'), 0, 0, width, height);
    glow(ctx, width * .66, height * .38, width * .76, tint, '22');
    if (this.reduced) return;
    for (let i = 0; i < 24; i++) {
      const x = width * hash(i, 8) + Math.sin(time * .31 + i) * 12;
      const y = height - (hash(i, 12) * height + time * (6 + i % 5)) % height;
      const pulse = 1 + Math.sin(time * 1.4 + i) * .6;
      glow(ctx, x, y, 5 * pulse, i % 3 ? tint : COLORS.gold, '88');
    }
  }

  draw(game, time, dt) {
    const { ctx } = this;
    if (!this.width || !this.height) return;
    const title = game.phase === 'title';
    const t = this.reduced ? 0 : time;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.background(t, game.floor.tint);
    const span = Math.min(this.slotWidth, this.slotHeight);
    const size = Math.max(0, span - 16) * (title ? .93 : 1);
    if (!size) return;
    const scale = size / (GRID * 48);
    if (this.floor !== game.floor) {
      this.floor = game.floor;
      const tiles = this.tiles.getContext('2d');
      tiles.clearRect(0, 0, this.tiles.width, this.tiles.height);
      tiles.setTransform(1, 0, 0, 1, 14, 14);
      wallsAndFloor(tiles, game.board, game.floor.tint);
      tiles.resetTransform();
    }

    ctx.save();
    ctx.translate(this.centerX - size / 2 + Math.sin(time * 160) * this.shake,
      this.centerY - size / 2 + Math.cos(time * 137) * this.shake);
    ctx.scale(scale, scale);
    ctx.shadowColor = '#10091b';
    ctx.shadowBlur = 17;
    ctx.shadowOffsetY = 9;
    ctx.drawImage(this.tiles, -14, -14);
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    for (let z = 0; z < GRID; z++) {
      for (let x = 0; x < GRID; x++) {
        const tile = game.board[z][x];
        if (tile === '#' || tile === '.') continue;
        ctx.save();
        ctx.translate(x * 48 + 24, z * 48 + 24);
        if (tile === '^') stairs(ctx, game.floor.tint, t);
        else if (LOCKS[tile.toLowerCase()] && !LOCKS[tile]) drawDoor(ctx, LOCKS[tile.toLowerCase()]);
        else {
          const color = (LOCKS[tile] || LOOT[tile] || ENEMIES[tile]).color;
          oval(ctx, '#100b1d99', 0, 13, 15, 5);
          glow(ctx, 0, 1, 21, color, '42');
          if (ENEMIES[tile]) {
            drawEnemy(ctx, tile, t + x + z);
            if (!title) this.badge(game, tile);
          } else {
            ctx.translate(0, Math.sin(t * 3 + x + z) * 2);
            if (LOOT[tile]) drawLoot(ctx, tile);
            else drawKey(ctx, LOCKS[tile]);
          }
        }
        ctx.restore();
      }
    }
    this.torch(24, 120, t);
    this.torch(408, 312, t + 1);
    this.player(game, t, dt);
    this.fx(dt);
    ctx.restore();
  }

  badge(game, tile) {
    const ctx = this.ctx;
    const damage = duelCost(game.player, tile, game.stage);
    const label = Number.isFinite(damage) ? (damage ? `−${damage}` : '0') : 'LOCK';
    ctx.font = '800 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const width = Math.max(19, ctx.measureText(label).width + 6);
    box(ctx, '#171022f5', -width / 2, 13, width, 11.5, 4);
    ctx.fillStyle = damage >= game.player.hp ? '#ff9fb4' : damage ? '#ffd79a' : '#a7f3d9';
    ctx.fillText(label, 0, 21.5);
  }

  torch(x, y, t) {
    const ctx = this.ctx;
    const flicker = Math.sin(t * 11) * 1.5 + Math.sin(t * 19) * 1.1;
    glow(ctx, x, y - 7, 29 + flicker, '#ffac60', '77');
    box(ctx, '#2a192c', x - 2, y, 4, 9, 2);
    oval(ctx, '#d68a60', x, y, 5, 2);
    polygon(ctx, '#ff9b57', [[x - 4,y],[x - 6,y - 6],[x + flicker,y - 16],[x + 5,y - 6],[x + 4,y]]);
    polygon(ctx, '#fff1ab', [[x - 2,y],[x - 3,y - 5],[x + flicker / 2,y - 11],[x + 3,y - 4],[x + 2,y]]);
  }

  player(game, t, dt) {
    const { ctx } = this;
    const p = game.player;
    this.hero ??= { x: p.x, z: p.z };
    const ease = this.reduced ? 1 : 1 - Math.exp(-dt * 27);
    this.hero.x += (p.x - this.hero.x) * ease;
    this.hero.z += (p.z - this.hero.z) * ease;
    ctx.save();
    ctx.translate(this.hero.x * 48 + 24, this.hero.z * 48 + 24);
    oval(ctx, '#100c1dba', 0, 15, 16, 6);
    glow(ctx, 0, 10, 25, '#bd99ff', '6f');
    ctx.translate(0, Math.sin(t * 4) * 1.2);
    drawHero(ctx, p.facing);
    ctx.restore();
  }
}
