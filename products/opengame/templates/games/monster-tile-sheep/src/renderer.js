import { ANIMALS, BOSS_PALETTES, TILE, TRAY_SIZE } from './config.js';

const WIDTH = 400;
const TAU = Math.PI * 2;
const INK = '#233938';

function gradient(ctx, x, y, bottom, ...colors) {
  const paint = ctx.createLinearGradient(x, y, x, bottom);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function oval(ctx, x, y, rx, ry, color, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function rounded(ctx, x, y, w, h, r, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function shape(ctx, points, color, outline, weight = 2) {
  const [first, ...rest] = points;
  ctx.beginPath();
  ctx.moveTo(...first);
  for (const point of rest) {
    if (point.length === 2) ctx.lineTo(...point);
    else ctx.bezierCurveTo(...point);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = weight;
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function text(ctx, value, x, y, size, color, align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function star(ctx, x, y, radius, color) {
  const r = radius * .24;
  shape(ctx, [[x, y - radius], [x + r, y - r], [x + radius, y], [x + r, y + r],
    [x, y + radius], [x - r, y + r], [x - radius, y], [x - r, y - r]], color);
}

function critter(ctx, kind) {
  const { tint, pale } = ANIMALS[kind];
  const fur = gradient(ctx, 0, -19, 16, pale, tint);
  if (kind === 0 || kind === 3) {
    for (const side of [-1, 1]) {
      shape(ctx, [[side * 6, -5], [side * 17, -20], [side * 22, -19, side * 22, -5, side * 19, 3]], fur, INK);
      shape(ctx, [[side * 12, -6], [side * 17, -15], [side * 19, -10, side * 19, -5, side * 17, -2]], '#d97d78');
    }
  }
  if (kind === 2) {
    for (const side of [-1, 1]) {
      oval(ctx, side * 8, -13, 5.8, 12, INK, side * .25);
      oval(ctx, side * 8, -14, 4.1, 10.6, fur, side * .25);
      oval(ctx, side * 8.5, -15, 2.2, 7.3, '#d47eaa', side * .25);
    }
  }
  if (kind === 1 || kind === 5 || kind === 6) {
    const ear = kind === 6 ? 8 : 6.2;
    for (const side of [-1, 1]) {
      oval(ctx, side * 13, -8, ear + 1.5, ear + 1.5, INK);
      oval(ctx, side * 13, -9, ear, ear, fur);
      if (kind !== 1) oval(ctx, side * 13.8, -9, ear * .54, ear * .58, '#c47883');
    }
  }

  const face = kind === 0
    ? [[-20, -6], [-11, -16, 11, -16, 20, -6], [23, 3, 14, 11, 0, 16], [-14, 11, -23, 3, -20, -6]]
    : [[-19, 2], [-19, -17, 19, -17, 19, 2], [19, 21, -19, 21, -19, 2]];
  const head = kind === 4 ? gradient(ctx, 0, -12, 17, '#557ba4', '#223d66') : fur;
  shape(ctx, face, head, INK, 1.7);

  if (kind === 4) {
    oval(ctx, -7, 4, 9, 10, pale, .36);
    oval(ctx, 7, 4, 9, 10, pale, -.36);
    shape(ctx, [[-5, 5], [0, 3], [5, 5], [0, 11]], '#f3a344', '#bf7138', 1);
  } else if (kind === 0) {
    shape(ctx, [[-18, 2], [-8, -2, -3, 4, 0, 7], [3, 4, 8, -2, 18, 2],
      [13, 9, 4, 13, 0, 14], [-4, 13, -13, 9, -18, 2]], '#fff5de');
  } else {
    oval(ctx, 0, 9, kind === 1 ? 13 : 8, 5, pale);
  }

  for (const side of [-1, 1]) {
    const eyeY = kind === 1 ? -4 : 1;
    oval(ctx, side * 8, eyeY, 2.5, 3.4, INK);
    oval(ctx, side * 8 - .55, eyeY - 1.17, .72, .85, '#fff9e8');
    oval(ctx, side * 12.5, 6, 3.2, 1.65, '#e58d91');
  }
  if (kind !== 4) {
    if (kind !== 1) oval(ctx, 0, 6, 2.5, 1.65, INK);
    ctx.beginPath();
    ctx.moveTo(-3.5, 9);
    ctx.quadraticCurveTo(0, 13, 3.5, 9);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }
}

function tileSprite(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 144;
  canvas.height = 156;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const { tint, pale } = ANIMALS[kind];
  rounded(ctx, 6, 10, 61, 61, 13, '#102b2e26');
  rounded(ctx, 8, 12, TILE, TILE + 4, 12, gradient(ctx, 0, 35, 68, '#ca9d6f', '#8d5747'));
  rounded(ctx, 8, 8, TILE, TILE, 12, gradient(ctx, 0, 8, 64, '#fffdf0', '#ecd5ad'));
  rounded(ctx, 11, 10, 50, 48, 10, gradient(ctx, 0, 10, 58, '#ffffff', pale));
  oval(ctx, 36, 48, 20, 4.5, tint + '59');
  rounded(ctx, 30, 56, 12, 2.5, 1.3, tint);
  ctx.translate(36, 34.5);
  critter(ctx, kind);
  return canvas;
}

function bossArt(ctx, palette, variant, time, flash, defeated) {
  const [light, mid, dark, gold] = palette;
  const family = variant % 5;
  const skin = gradient(ctx, 0, -56, 74, light, mid, dark);
  const belly = gradient(ctx, 0, -6, 64, light, mid);
  const horn = gradient(ctx, 0, -96, -34, '#fff3b9', gold, '#c97b73');
  const wing = gradient(ctx, 0, -20, 42, light, dark);

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    shape(ctx, [[55, 4], [71, -22, 101, -28, 112, -10], [91, -7, 113, 8, 105, 21],
      [94, 19, 96, 34, 83, 37], [73, 45, 55, 22, 55, 4]], wing, dark, 3);
    if (family === 1 || family === 3) {
      const fin = family === 3;
      shape(ctx, [[37, -40], [40, -67, 72, -65, fin ? 91 : 84, -81],
        [92, -53, 73, -36, 52, -34]], fin ? horn : gradient(ctx, 0, -81, -38, '#e8ed96', light, mid), dark, 3);
      shape(ctx, [[48, -43], [54, -51, 73, -61, 83, -72], [77, -54, 65, -47, 48, -43]], '#fff9be91');
    } else if (family === 2) {
      shape(ctx, [[37, -40], [39, -60], [43, -83], [57, -75], [69, -88], [77, -70],
        [91, -63], [79, -43], [58, -33]], horn, dark, 3);
      shape(ctx, [[46, -48], [49, -74], [57, -66], [68, -78], [64, -53]], '#f0f4ffa2');
    } else {
      const peak = family === 4 ? -75 : -87;
      shape(ctx, [[36, -40], [38, -64, 65, -62, 65 + (variant % 3) * 4, peak],
        [83, peak, 85, -54, 59, -36], [50, -31, 43, -34, 36, -40]], horn, dark, 3.1);
      shape(ctx, [[48, -47], [60, -56, 69, -60, 73, -71], [75, -56, 64, -46, 57, -42]], '#fff0b460');
    }
    oval(ctx, 35, 58, 25, 14, dark, -.1);
    oval(ctx, 36, 55, 23, 12, gradient(ctx, 0, 43, 69, mid, dark), -.1);
    for (let index = 0; index < 3; index++) {
      oval(ctx, 25 + index * 11, 62 - index, 4.3, 3.5, gold, -.3);
    }
    ctx.restore();
  }

  shape(ctx, [[-69, 25], [-79, -6, -59, -46, -23, -54],
    [-8, -70, 2, -55, 6, -55], [27, -66, 30, -53, 28, -50],
    [60, -47, 78, -19, 79, 14], [80, 47, 54, 62, 18, 64],
    [-27, 70, -60, 56, -69, 25]], skin, dark, 3.2);
  oval(ctx, 2, 36, 43, 26, belly);
  oval(ctx, -26, -42, 19, 5, '#fff4fe71', -.28);
  oval(ctx, -48, -31, 5, 2.7, '#fff4fe91', -.35);

  for (const side of [-1, 1]) {
    const x = side * 27;
    const blink = !defeated && Math.sin(time * 1.3) > .994;
    oval(ctx, x, -9, 24, 24, dark, side * .19);
    oval(ctx, x, -11, 21.5, blink ? 3 : 21, gradient(ctx, 0, -28, 11, '#fffdeb', '#f6d8bb'), side * .19);
    if (!blink && defeated) {
      ctx.strokeStyle = dark;
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x - 6, -16);
      ctx.lineTo(x + 6, -4);
      ctx.moveTo(x + 6, -16);
      ctx.lineTo(x - 6, -4);
      ctx.stroke();
    } else if (!blink) {
      oval(ctx, x + side * 2, -7, 10, 12, '#5b3770');
      oval(ctx, x + side * 2, -7, 6.6, 8.7, '#252641');
      oval(ctx, x - 1, -11, 3.3, 3.8, '#fff9e7');
      oval(ctx, x + 4, -3, 1.15, 1.35, '#ffdfaa');
    }
    oval(ctx, x + side * 21, 17, 12.5, 5.5, '#ff9cb4aa', side * -.18);
    oval(ctx, x + side * 25, 17, 2, 1.1, '#ffdecc');
    oval(ctx, x + side * 20, 15, 2, 1.1, '#ffdecc');
  }
  oval(ctx, 1, 10, 7, 4.5, dark);
  oval(ctx, -1, 8, 3, 1.2, '#ffdbef75');
  shape(ctx, [[-25, 22], [-13, 27, 14, 27, 26, 20], [24, 49, -18, 54, -25, 22]], '#462d53', dark, 2);
  oval(ctx, 1, 38, 11, 4.5, '#e48aaa');
  shape(ctx, [[-18, 24], [-9, 26], [-11, 36], [-16, 34]], '#fff3d7');
  shape(ctx, [[16, 24], [23, 22], [21, 32], [17, 34]], '#fff3d7');

  if (variant === 9) {
    shape(ctx, [[-22, -49], [-27, -71], [-12, -64], [0, -83], [11, -65], [26, -74],
      [20, -50]], horn, dark, 2.5);
    star(ctx, 0, -60, 7, '#fff8ca');
  }
  if (defeated) {
    star(ctx, -42, -77, 9, '#fff6b2');
    star(ctx, 29, -94, 6, '#fff6b2');
  }
  if (flash > 0) oval(ctx, 0, 7, 77, 61, `rgba(255,245,206,${flash * .44})`);
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = reducedMotion;
    this.sprites = ANIMALS.map((_, kind) => tileSprite(kind));
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.height = 720;
    this.hover = -1;
    this.focus = -1;
    this.reset();
  }

  reset() {
    this.flights = [];
    this.particles = [];
    this.popup = null;
    this.projectiles = [];
    this.shake = 0;
    this.flash = 0;
    this.displayHp = null;
    this.hover = -1;
    this.focus = -1;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
    this.height = WIDTH * this.canvas.height / this.canvas.width;
    this.ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.width / WIDTH, 0, 0);
  }

  layout(tiles) {
    if (this.layoutTiles === tiles && this.layoutHeight === this.height) return this.boardLayout;
    const bounds = tiles.reduce((box, tile) => [
      Math.min(box[0], tile.x), Math.min(box[1], tile.y),
      Math.max(box[2], tile.x), Math.max(box[3], tile.y),
    ], [Infinity, Infinity, -Infinity, -Infinity]);
    const h = this.height;
    const boardTop = h * .421;
    const boardBottom = h - 165;
    const contentTop = boardTop + 37;
    const contentBottom = boardBottom - 14;
    const scale = Math.min(1, (contentBottom - contentTop) / (bounds[3] - bounds[1] + TILE + 4));
    const boardY = (contentTop + contentBottom) / 2;
    this.layoutTiles = tiles;
    this.layoutHeight = h;
    this.boardLayout = { x: WIDTH / 2 - (bounds[0] + bounds[2]) * scale / 2,
      y: boardY - (bounds[1] + bounds[3]) * scale / 2, scale,
      boardTop, boardBottom, rack: h - 110, boss: h * .235, hp: h * .359 };
    return this.boardLayout;
  }

  rackX(index) {
    return 60 + index * 56;
  }

  point(event) {
    const rect = this.canvas.getBoundingClientRect();
    return [WIDTH * (event.clientX - rect.left) / rect.width, this.height * (event.clientY - rect.top) / rect.height];
  }

  hit(tiles, x, y) {
    const layout = this.layout(tiles);
    for (let index = tiles.length - 1; index >= 0; index--) {
      const tile = tiles[index];
      const dx = (x - layout.x) / layout.scale - tile.x;
      const dy = (y - layout.y) / layout.scale - tile.y;
      if (tile.removed || Math.abs(dx) > TILE / 2 || dy < -TILE / 2 || dy > TILE / 2 + 4) continue;
      return tile;
    }
    return null;
  }

  tile(kind, x, y, scale = 1) {
    const sprite = this.sprites[kind];
    this.ctx.drawImage(sprite, x - 36 * scale, y - 36 * scale, 72 * scale, 78 * scale);
  }

  burst(x, y, color, count, power) {
    const particleCount = this.reducedMotion ? Math.ceil(count / 3) : count;
    for (let index = 0; index < particleCount; index++) {
      const angle = (index + Math.random()) * TAU / particleCount;
      const speed = (Math.random() * .7 + .3) * power;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .3 + Math.random() * .32, color, size: 1.4 + Math.random() * 3.7, spin: Math.random() * TAU });
    }
  }

  picked(event, battle, hitSound) {
    const layout = this.layout(battle.tiles);
    const { tile, damage, combo, points, slots } = event;
    const color = ANIMALS[tile.kind].tint;
    const target = this.rackX(damage ? slots.at(-1) : battle.tray.length - 1);
    const startX = layout.x + tile.x * layout.scale;
    const startY = layout.y + tile.y * layout.scale;
    this.flights.push({ kind: tile.kind, x: startX, y: startY, target, scale: layout.scale,
      id: tile.id, life: 0, duration: this.reducedMotion ? .03 : .19 });
    this.burst(startX, startY, color, 7, 60);
    if (!damage) return;
    this.projectiles.push({ x: slots.reduce((sum, index) => sum + this.rackX(index), 0) / 3,
      slots, kind: tile.kind, color, life: 0, damage, combo, points, hitSound });
  }

  update(dt, layout) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 22);
    this.flash = Math.max(0, this.flash - dt * 4);
    for (const flight of this.flights) flight.life += dt;
    for (const shot of this.projectiles) {
      shot.life += dt;
      if (shot.life < .51) continue;
      this.flash = 1;
      this.shake = this.reducedMotion ? 0 : 3 + shot.combo * 1.35;
      this.burst(200, layout.boss + 5, shot.color, 25 + shot.combo * 5, 160 + shot.combo * 20);
      this.popup = { x: 200, y: layout.boss + 3, life: 1.05,
        label: `−${shot.damage}`, note: shot.combo > 1 ? `${shot.combo}× COMBO  ·  +${shot.points}` : `+${shot.points} SCORE`,
        color: shot.color };
      shot.hitSound(shot.combo);
    }
    this.flights = this.flights.filter(flight => flight.life < flight.duration);
    this.projectiles = this.projectiles.filter(shot => shot.life < .51);
    for (const part of this.particles) {
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += dt * 135;
      part.life -= dt;
      part.spin += dt * 4;
    }
    this.particles = this.particles.filter(part => part.life > 0);
    if (this.popup) {
      this.popup.life -= dt;
      this.popup.y -= dt * 69;
      if (this.popup.life <= 0) this.popup = null;
    }
  }

  landscape() {
    const { ctx, height: h } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, h, '#f9e8bf', '#a5dce0', '#6d9d76', '#244e45');
    ctx.fillRect(0, 0, WIDTH, h);
    if (this.background.naturalWidth) {
      const zoom = Math.max(WIDTH / this.background.width, h / this.background.height);
      const w = this.background.width * zoom;
      const height = this.background.height * zoom;
      ctx.drawImage(this.background, (WIDTH - w) / 2, (h - height) / 2, w, height);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, h, '#fff4c724', '#f7e7b100', '#244c3c46', '#153c31ae');
    ctx.fillRect(0, 0, WIDTH, h);
    for (let index = 0; index < 15; index++) {
      const wave = this.reducedMotion ? 0 : this.time;
      const x = (index * 137 + 33) % 392 + Math.sin(wave * .6 + index) * 7;
      const y = h * (.13 + (index * .137) % .77) + Math.sin(wave + index * 2) * 7;
      const alpha = .13 + (Math.sin(wave * 1.3 + index * 4) + 1) * .23;
      ctx.globalAlpha = alpha;
      oval(ctx, x, y, 4.7, 4.7, '#fff6af46');
      star(ctx, x, y, index % 3 === 0 ? 4.5 : 2.5, '#fff8c7');
    }
    ctx.globalAlpha = 1;
  }

  stageBoss(battle, y, title) {
    const { ctx } = this;
    const palette = BOSS_PALETTES[battle.stage.palette];
    const now = this.reducedMotion ? 0 : this.time;
    const scale = title ? 1.29 : .93;
    ctx.save();
    ctx.translate(200 + Math.sin(this.time * 82) * this.shake, y);
    ctx.scale(scale, scale);

    const aura = ctx.createRadialGradient(0, -4, 20, 0, -4, 117);
    aura.addColorStop(0, '#ffedaaa8');
    aura.addColorStop(1, '#fff5bd00');
    oval(ctx, 0, -4, 122, 122, aura);
    ctx.strokeStyle = '#fff6cb72';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(0, -3, 104, 95, 0, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const angle = now * .19 + i * TAU / 5;
      star(ctx, Math.cos(angle) * 104, -3 + Math.sin(angle) * 95, i % 2 ? 4 : 6, '#fff7ce');
    }
    oval(ctx, 0, 68, 107, 17, '#24463b38');
    oval(ctx, 0, 64, 100, 15, '#355a4866');
    oval(ctx, 0, 60, 92, 12, gradient(ctx, 0, 47, 73, '#dcdf9d', '#5f8e5f'));
    oval(ctx, 0, 62, 73, 9, '#24463b52');
    ctx.translate(0, Math.sin(now * 2.3) * 3.3);
    const defeated = battle.phase === 'win' && !this.projectiles.length;
    if (defeated) ctx.rotate(-.13);
    bossArt(ctx, palette, battle.level, now, this.flash, defeated);
    ctx.restore();
  }

  health(battle, layout, dt) {
    const { ctx } = this;
    const y = layout.hp;
    const target = this.projectiles.reduce((hp, shot) => hp + shot.damage, battle.hp) / battle.maxHp;
    this.displayHp ??= target;
    this.displayHp += (target - this.displayHp) * Math.min(1, dt * 12);
    const health = Math.round(Math.min(1, target) * battle.maxHp);
    rounded(ctx, 57, y - 13, 286, 44, 15, '#183d36ee');
    text(ctx, battle.stage.boss, 73, y, 14, '#fff7dc', 'left', 880);
    text(ctx, `${health} / ${battle.maxHp} HP`, 327, y, 10, '#dcf0c8', 'right');
    rounded(ctx, 73, y + 11, 254, 9, 4.5, '#0c2828');
    const bar = 254 * Math.min(1, this.displayHp);
    if (bar > .5) {
      rounded(ctx, 73, y + 11, bar, 9, Math.min(bar / 2, 4.5), gradient(ctx, 0, y + 11, y + 20, '#ffe298', '#ffa269', '#eb8069'));
    }
  }

  board(battle, layout) {
    const { ctx } = this;
    const { boardTop, boardBottom } = layout;
    rounded(ctx, 18, boardTop + 3, 364, boardBottom - boardTop, 23, '#12342d38');
    rounded(ctx, 18, boardTop, 364, boardBottom - boardTop, 23,
      gradient(ctx, 0, boardTop, boardBottom, '#294b4ee8', '#254b3cda', '#1a3b34f2'));
    rounded(ctx, 31, boardTop + 12, 18, 17, 5, '#adcf8b');
    star(ctx, 40, boardTop + 20.5, 5.1, '#2e5047');
    text(ctx, 'TILE FIELD', 56, boardTop + 21, 10, '#e1ebce', 'left', 900);
    text(ctx, `${battle.remaining} LEFT`, 369, boardTop + 21, 10, '#cfdea8', 'right', 820);

    for (const tile of battle.tiles) {
      if (tile.removed) continue;
      const x = layout.x + tile.x * layout.scale;
      const y = layout.y + tile.y * layout.scale;
      const s = layout.scale;
      const active = !tile.blocked && (tile.id === this.focus || tile.id === this.hover);
      if (active) {
        rounded(ctx, x - 31 * s, y - 31 * s, 62 * s, 64 * s, 15 * s, '#ffe58d');
        rounded(ctx, x - 29 * s, y - 29 * s, 58 * s, 60 * s, 13 * s, '#865644');
      }
      this.tile(tile.kind, x, y, s);
      if (tile.blocked) rounded(ctx, x - 28 * s, y - 28 * s, 56 * s, 59 * s, 12 * s, '#173b4ba8');
    }
  }

  rack(battle, layout) {
    const { ctx } = this;
    const y = layout.rack;
    const warning = battle.tray.length >= TRAY_SIZE - 1;
    text(ctx, 'BATTLE TRAY', 22, y - 47, 10, '#fff5cf', 'left', 900);
    text(ctx, `SCORE  ${battle.score.toLocaleString('en-US')}`, 378, y - 47, 10, '#fff5cf', 'right', 900);
    rounded(ctx, 18, y - 34, 364, 72, 18, '#122e2b');
    rounded(ctx, 18, y - 36, 364, 70, 18, gradient(ctx, 0, y - 36, y + 34, '#43664e', '#1b3e35'));
    for (let index = 0; index < TRAY_SIZE; index++) {
      const x = this.rackX(index);
      rounded(ctx, x - 25, y - 25, 50, 51, 10,
        gradient(ctx, 0, y - 25, y + 27, warning ? '#6d4a48' : '#183630', warning ? '#4c343b' : '#25463a'));
      oval(ctx, x, y, 3, 3, warning ? '#eaa781a0' : '#93ae7864');
      const tile = battle.tray[index];
      if (tile && !this.flights.some(flight => flight.id === tile.id)) this.tile(tile.kind, x, y - 2, .81);
    }
    const tip = warning ? 'Tray almost full. Finish a triple!' : 'Tap exposed tiles. Match three to attack.';
    text(ctx, tip, 200, y + 52, 11, warning ? '#ffd5a4' : '#f5f3da');
  }

  effects(layout) {
    const { ctx } = this;
    for (const flight of this.flights) {
      const progress = Math.min(1, flight.life / flight.duration);
      const p = 1 - (1 - progress) ** 2;
      this.tile(flight.kind, flight.x + (flight.target - flight.x) * p,
        flight.y + (layout.rack - flight.y) * p - Math.sin(p * Math.PI) * 24, flight.scale + (.81 - flight.scale) * p);
    }
    if (!this.reducedMotion) {
      for (const shot of this.projectiles) {
        if (shot.life < .19) {
          const alpha = Math.sin(shot.life / .19 * Math.PI);
          ctx.globalAlpha = alpha * .72;
          for (const index of shot.slots) star(ctx, this.rackX(index), layout.rack, 24, shot.color);
          ctx.globalAlpha = 1;
          continue;
        }
        const p = (shot.life - .19) / .32;
        for (let trail = 6; trail >= 0; trail--) {
          const q = Math.max(0, p - trail * .039);
          const x = shot.x + (200 - shot.x) * q + Math.sin(q * Math.PI) * 47;
          const y = layout.rack + (layout.boss - layout.rack) * q;
          ctx.globalAlpha = 1 - trail * .135;
          oval(ctx, x, y, 19 - trail * 2.25, 19 - trail * 2.25, shot.color);
          if (trail === 0) this.tile(shot.kind, x, y - 2, .5);
        }
        ctx.globalAlpha = 1;
      }
    }
    for (const part of this.particles) {
      ctx.globalAlpha = Math.min(1, part.life * 4);
      ctx.save();
      ctx.translate(part.x, part.y);
      ctx.rotate(part.spin);
      star(ctx, 0, 0, part.size, part.color);
      ctx.restore();
    }
    const pop = this.popup;
    if (pop) {
      ctx.globalAlpha = Math.min(1, pop.life * 3);
      rounded(ctx, pop.x - 71, pop.y - 30, 142, 48, 15, '#242b40ed');
      text(ctx, pop.label, pop.x, pop.y - 13, 25, '#fff7de', 'center', 950);
      text(ctx, pop.note, pop.x, pop.y + 7, 10, pop.color, 'center', 900);
    }
    ctx.globalAlpha = 1;
  }

  draw(battle, dt) {
    const { ctx, height } = this;
    const title = battle.phase === 'ready';
    const layout = this.layout(battle.tiles);
    if (battle.phase !== 'paused') this.update(dt, layout);
    this.landscape();
    this.stageBoss(battle, title ? height * .284 : layout.boss, title);
    if (title) {
      const y = height * .284 + 111;
      rounded(ctx, 121, y - 11, 158, 23, 11.5, '#214b42e8');
      text(ctx, battle.stage.boss.toUpperCase(), 200, y + .5, 10, '#fff5cf', 'center', 900);
      return;
    }
    this.health(battle, layout, battle.phase === 'paused' ? 0 : dt);
    this.board(battle, layout);
    this.rack(battle, layout);
    this.effects(layout);
    if (battle.phase === 'paused') {
      ctx.fillStyle = '#112c30ae';
      ctx.fillRect(0, 0, WIDTH, height);
    }
  }
}
