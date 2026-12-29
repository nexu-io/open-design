import { LAYOUT, PALETTE as P, RULES, VIEW } from './config.js';

// Each farm emblem is drawn in a 32 by 32 coordinate space.
const art = [
  [
    ['#ee5162', 'M16 9C7 4 1 12 5 20c3 6 8 10 11 10s8-4 11-10C31 12 25 4 16 9Z', '#a63549'],
    ['#5b9950', 'M16 10c-4 3-8 1-10-3l7 1-1-6 5 4 6-4-2 6 6-1c-3 5-7 6-11 3Z', '#3e7347'],
    ['#fff1b6', 'M9 15l3 1-1 3zm6-2 3 1-2 3zm7 2 3 1-2 3zm-8 6 3 1-2 3zm6 0 2 1-2 3z'],
  ],
  [
    ['#6da04f', 'M17 12c0-5 1-8 4-10 2 2 1 5 0 7 4-3 7-3 9-1-1 3-6 5-10 5Z', '#42734a'],
    ['#f89b45', 'M19 10c5 2 6 6 2 10-5 4-15 9-18 9-1-2 4-13 8-17 3-3 5-3 8-2Z', '#ba6735'],
    [null, 'M10 16l4 2m-6 3 3 2m7-9 3 2', '#bc7136'],
    [null, 'M11 14c2-3 5-3 7-2', '#ffcc77'],
  ],
  [
    ['#a6d8ed', 'M11 3h10v7l4 5v12c0 2-1 3-3 3H10c-2 0-3-1-3-3V15l4-5Z', '#497d98'],
    ['#fffcf0', 'M9 15h14v12l-1 1H10l-1-1Z'],
    ['#6faccc', 'M12 20c2-2 5-2 8 0l-1 4h-6Z'],
    ['#f27e7b', 'M10 3c0-1 1-2 2-2h8c1 0 2 1 2 2v4H10Z', '#984d62'],
    [null, 'M10 16v8', '#ffffff'],
  ],
  [
    ['#ffd262', 'M12 25C8 20 10 3 22 2c7 2 2 14-4 22Z', '#bb792f'],
    [null, 'm15 9 8 3m-10 1 8 3m-9 1 6 3m1-15-5 15m8-14-4 12', '#e2a743'],
    ['#67a34f', 'M8 30C5 25 4 17 6 12c5 2 9 6 9 12 4-7 8-10 13-10-2 8-8 15-16 16Z', '#457449'],
    [null, 'M9 17l4 11m10-9-6 7', '#a1c862'],
  ],
  [
    [null, 'M14 6a2 2 0 0 1 4 0', '#8c593b'],
    ['#b77b3b', 'M12 24h8c0 7-8 8-8 0Z', '#845638'],
    ['#f6c65a', 'M6 22c3-3 3-6 4-10 2-8 10-8 12 0 1 4 1 7 4 10 2 2 1 4-1 4H7c-2 0-3-2-1-4Z', '#a16b39'],
    [null, 'M11 19c1-2 1-6 3-8m-7 12h18', '#ffe7a0'],
  ],
  [
    [null, 'M16 16c3 6 0 11-4 14', '#426f48'],
    ['#62a65d', 'M16 17C7 23 2 16 5 12c1-2 3-2 5-2-1-4 2-7 5-6 2 0 3 2 3 4 4-5 9-2 9 1 0 2-1 4-3 5 5 1 5 7 1 9-4 2-7-2-9-6Z', '#437d50'],
    [null, 'm16 16-6-2m7 2-4-8m5 8 5-6m-5 7 6 3', '#a8cf79'],
  ],
  [
    ['#fcf3d3', 'M18 6c4-2 8 0 9 4 5 3 4 9 0 11 0 5-6 8-10 6-4 4-9 2-10-2-5-1-7-7-4-10-1-4 2-8 7-8 2-3 6-4 8-1Z', '#a79080'],
    [null, 'M9 15c1-4 6-5 9-2 3 3 1 8-2 9-3 1-5-1-4-3 0-2 2-3 4-2m4-6c3 0 5 2 5 5M7 21c1 3 3 4 6 4', '#c5aa91'],
  ],
  [
    [null, 'M7 12V9a9 9 0 0 1 18 0v3', '#527684'],
    ['#78bbbc', 'M5 12h22l-3 15c-4 3-12 3-16 0Z', '#456f79'],
    ['#a4d5d0', 'M9 15h5l1 12-5-1Z'],
    ['#d3eae0', 'M4 10h24v4H4Z', '#557f89'],
    [null, 'm19 25 3-1', '#dbf1df'],
  ],
  [
    [null, 'M8 30 24 5m-5 10 9-2m-13 8 9-2', '#9e692e'],
    ['#f5c765', 'M20 13c-3-5 1-10 7-12 1 6-2 11-7 12Zm-4 6c-5-2-5-8-3-12 4 3 6 7 3 12Zm1 3c2-5 8-7 12-5-3 5-7 7-12 5Zm-5 3c-5-1-7-6-5-11 4 3 7 6 5 11Zm0 3c2-4 6-5 11-4-2 4-7 6-11 4Z', '#b68438'],
  ],
  [
    [null, 'M16 11c1-4 0-6-2-8', '#77513a'],
    ['#6b9a57', 'M17 8c1-5 5-7 10-6-1 5-5 7-10 6Z', '#4c7846'],
    ['#ee5c60', 'M16 11c-6-6-14-1-14 7 0 7 6 13 10 12l4-2 4 2c5 1 10-5 10-12 0-8-8-13-14-7Z', '#aa4046'],
    [null, 'M7 18c0-3 2-5 5-5', '#ffaf9d'],
  ],
  [
    ['#d96a59', 'M5 14 16 5l11 9v15H5Z', '#903e42'],
    ['#fff2ce', 'M12 19h8v10h-8Z', '#9e4a49'],
    ['#ab493f', 'M13 21h6v7h-6Z'],
    [null, 'm3 15 13-12 13 12m-5 3v8m-16-8v8m5-4 6 6m0-6-6 6', '#fff1d2'],
    ['#844149', 'M14 11h4v4h-4Z'],
  ],
  [
    ['#8dad51', 'M15 18c6 1 10 6 9 11-5 0-9-3-9-11Zm1 1c-6-2-11 1-13 5 6 3 11 0 13-5Z', '#69814a'],
    ['#ffcc55', 'M16 5c2-5 7-3 7 2 6-2 8 3 4 6 6 3 3 8-2 7 1 5-5 7-8 2-3 5-8 3-8-2-6 1-8-4-3-7-4-3-1-8 4-6 0-5 4-7 6-2Z', '#cb8b3b'],
    ['#a76d43', 'M23 13a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', '#815139'],
    ['#e6ad66', 'M13 10h2v2h-2zm5 3h2v2h-2zm-5 2h2v2h-2z'],
  ],
];

let paths;
function emblem(ctx, kind, x, y, size) {
  paths ??= art.map(icon => icon.map(([fill, d, stroke]) => [fill, new Path2D(d), stroke]));
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 32, size / 32);
  ctx.lineWidth = 1.1;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [fill, path, stroke] of paths[kind]) {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(path);
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

function gradient(ctx, y, height, start, end) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  fill.addColorStop(0, start);
  fill.addColorStop(1, end);
  return fill;
}

function round(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function oval(ctx, x, y, w, h, fill, stroke, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, rotation, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function tileFace(ctx, kind, x, y, scale = 1, dim = false, angle = 0, highlight = false) {
  const w = RULES.tileWidth;
  const h = RULES.tileHeight;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.lineWidth = 1;
  ctx.shadowColor = '#40291760';
  ctx.shadowBlur = dim ? 3 : 7;
  ctx.shadowOffsetY = dim ? 2 : 4;
  round(ctx, -w / 2, -h / 2 + 5, w, h, 8, P.tileBase);
  ctx.shadowColor = 'transparent';
  round(ctx, -w / 2, -h / 2, w, h, 8, gradient(ctx, -h / 2, h, P.tileLight, P.tileShade), P.tileEdge);
  round(ctx, -w / 2 + 3, -h / 2 + 3, w - 6, h - 6, 5, null, '#fffdf1');
  emblem(ctx, kind, 0, -1, 32);
  if (dim) round(ctx, -w / 2, -h / 2, w, h, 8, '#55473869');
  if (highlight) {
    ctx.lineWidth = 2.5;
    round(ctx, -w / 2, -h / 2, w, h, 8, null, P.berry);
  }
  ctx.restore();
}

function drawHamster(ctx, x, y, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 3;
  const outline = '#7f4b42';
  oval(ctx, -54, -60, 23, 24, '#edaf84', outline, -.3);
  oval(ctx, 54, -60, 23, 24, '#edaf84', outline, .3);
  oval(ctx, -54, -59, 13, 14, '#f6c1ac');
  oval(ctx, 54, -59, 13, 14, '#f6c1ac');
  oval(ctx, 0, 48, 51, 39, '#e6a470', outline);
  oval(ctx, 0, 58, 34, 25, '#fff0cd');
  oval(ctx, 0, -9, 75, 63, gradient(ctx, -70, 130, '#f9cc91', '#e6a26e'), outline);
  oval(ctx, -34, 11, 36, 32, '#fff1d4');
  oval(ctx, 34, 11, 36, 32, '#fff1d4');
  oval(ctx, 0, 30, 41, 23, '#fff1d4');
  oval(ctx, -48, 14, 13, 7, '#f6b2a8', undefined, .16);
  oval(ctx, 48, 14, 13, 7, '#f6b2a8', undefined, -.16);
  const blink = time % 4.7 > 4.54;
  for (const side of [-1, 1]) {
    oval(ctx, side * 30, -13, 6.5, blink ? 1.4 : 9, '#523238');
    if (!blink) oval(ctx, side * 30 - 1.5, -16, 2, 2.4, '#fffdf4');
  }
  oval(ctx, 0, 4, 8.5, 5.8, '#b46665');
  ctx.beginPath();
  ctx.moveTo(-13, 15);
  ctx.quadraticCurveTo(-5, 28, 0, 14);
  ctx.quadraticCurveTo(5, 28, 13, 15);
  ctx.strokeStyle = '#7f4945';
  ctx.lineWidth = 2;
  ctx.stroke();
  tileFace(ctx, 0, 0, 57, 1.24, false, -.06);
  oval(ctx, -30, 63, 12, 8, '#f3c694', outline, -.25);
  oval(ctx, 30, 63, 12, 8, '#f3c694', outline, .25);
  ctx.restore();
}

function star(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
  ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function trayPose(index) {
  const { first, step, y, height } = LAYOUT.tray;
  return { x: first + index * step, y: y + height / 2 - 1, scale: .89 };
}

function shelfPose(index) {
  return { x: LAYOUT.shelf.first + index * LAYOUT.shelf.step, y: LAYOUT.shelf.y, scale: .66 };
}

function boardPose(tile) {
  return { x: tile.x, y: tile.y, scale: 1 };
}

function interpolate(start, end, progress) {
  const ease = 1 - (1 - progress) ** 3;
  return {
    x: start.x + (end.x - start.x) * ease,
    y: start.y + (end.y - start.y) * ease - Math.sin(progress * Math.PI) * 11,
    scale: start.scale + (end.scale - start.scale) * ease + Math.sin(progress * Math.PI) * .07,
  };
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion = reducedMotion;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.clock = 0;
    this.imageBlend = 0;
    this.reset();
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(box.width * dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * dpr));
  }

  reset() {
    this.poses = new Map();
    this.flashes = new Map();
    this.matches = [];
    this.effects = [];
    this.shake = 0;
    this.shuffle = 0;
  }

  consume(event, game) {
    if (event.type === 'blocked') this.flashes.set(event.id, .24);
    if (event.type === 'undo') {
      this.matches = [];
      this.effects = [];
    }
    if (event.type === 'shuffle') this.shuffle = .4;
    if (event.type !== 'match') return;
    const entry = { age: 0, slot: event.slot, fired: false, kind: event.kind };
    entry.tiles = event.ids.map((id, index) => ({
      source: this.poses.get(id)?.current ?? boardPose(game.tiles[id]),
      target: trayPose(event.slot + index - 1),
    }));
    this.matches.push(entry);
  }

  burst(x, y) {
    this.shake = .18;
    const count = this.reducedMotion.matches ? 5 : 17;
    const particles = Array.from({ length: count }, (_, index) => {
      const angle = index * 2.4 + Math.random() * .45;
      const speed = 40 + Math.random() * 145;
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45, rad: 2 + Math.random() * 4 };
    });
    this.effects.push({ x, y, age: 0, particles });
  }

  drawBackground(dt) {
    const { ctx, background } = this;
    const { width, height } = VIEW;
    ctx.fillStyle = gradient(ctx, 0, height, '#e7f0d7', '#f7dfab');
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      this.imageBlend = Math.min(1, this.imageBlend + dt * 3);
      ctx.globalAlpha = this.imageBlend;
      const scale = Math.max(width / background.width, height / background.height);
      const w = background.width * scale;
      const h = background.height * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
  }

  drawTitle() {
    const { ctx } = this;
    const time = this.reducedMotion.matches ? 0 : this.clock;
    const bob = Math.sin(time * 1.8) * 4;
    oval(ctx, 195, 206, 122, 119, '#fffae67a');
    oval(ctx, 195, 206, 105, 102, '#fffae659');
    oval(ctx, 195, 324, 111, 15, '#7c685731');
    tileFace(ctx, 1, 98, 260 - bob, 1.15, false, -.32);
    tileFace(ctx, 3, 286, 266 + bob, 1.14, false, .3);
    tileFace(ctx, 5, 114, 305 + bob * .4, .97, false, -.21);
    tileFace(ctx, 9, 270, 310 - bob * .3, .99, false, .22);
    drawHamster(ctx, 195, 223 + bob, time);
    [[114, 146, 8], [275, 156, 10], [58, 217, 5], [331, 226, 6], [74, 303, 4], [317, 299, 4]]
      .forEach(([x, y, radius], i) => star(ctx, x, y + Math.sin(time * 1.5 + i) * 3, radius, i % 2 ? '#e7a54b' : '#fffdf1'));
  }

  drawTray(game) {
    const { ctx } = this;
    const { x, y, width, height } = LAYOUT.tray;
    ctx.shadowColor = '#583b3460';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    round(ctx, x, y + 5, width, height, 15, '#67412f');
    ctx.shadowColor = 'transparent';
    const rim = game.tray.length >= 6 ? '#ac5254' : P.woodDark;
    round(ctx, x, y, width, height, 15, gradient(ctx, y, height, P.woodLight, rim), rim);
    round(ctx, x + 3, y + 3, width - 6, height - 7, 12, null, '#f7c18a68');
    for (let i = 0; i < RULES.traySlots; i++) {
      const spot = trayPose(i);
      round(ctx, spot.x - 22, y + 5, 44, 47, 8, gradient(ctx, y + 5, 47, '#5d3c30', P.woodSlot), '#d99c696e');
      star(ctx, spot.x, spot.y - 1, 4, '#ffcea040');
    }
    if (!game.shelf.length) return;
    round(ctx, 114, 489, 147, 45, 13, '#fff1d8e8', '#e0b990');
    ctx.font = '800 8px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = P.plum;
    ctx.fillText('SHELF', 128, 514);
    for (let i = 0; i < RULES.shelfSlots; i++) {
      const spot = shelfPose(i);
      round(ctx, spot.x - 16, 493, 32, 36, 6, '#97715130');
    }
  }

  drawTiles(game, dt, focusId) {
    const { ctx } = this;
    const active = [];
    const moving = [];
    const resting = [];
    for (const tile of game.tiles) {
      if (tile.zone === 'cleared') continue;
      const target = tile.zone === 'board' ? boardPose(tile) :
        tile.zone === 'tray' ? trayPose(game.tray.indexOf(tile.id)) : shelfPose(game.shelf.indexOf(tile.id));
      if (!this.poses.has(tile.id)) this.poses.set(tile.id, { current: boardPose(tile), target: boardPose(tile), age: 1 });
      const pose = this.poses.get(tile.id);
      if (pose.target.x !== target.x || pose.target.y !== target.y || pose.target.scale !== target.scale) {
        Object.assign(pose, { from: pose.current, target, age: 0 });
      }
      const duration = this.reducedMotion.matches ? .08 : .24;
      pose.age = Math.min(duration, pose.age + dt);
      pose.current = pose.age >= duration ? target : interpolate(pose.from, target, pose.age / duration);
      if (pose.age < duration) moving.push(tile);
      else if (tile.zone === 'board') resting.push(tile);
      else active.push(tile);
    }
    for (const tile of [...resting, ...active, ...moving]) {
      const { x, y, scale } = this.poses.get(tile.id).current;
      const flash = this.flashes.get(tile.id);
      const wiggle = flash && !this.reducedMotion.matches ? Math.sin(flash * 95) * flash * 13 : 0;
      const slide = tile.zone === 'board' && !this.reducedMotion.matches ?
        Math.sin(this.shuffle * 14 + tile.id * .8) * this.shuffle * 10 : 0;
      tileFace(ctx, tile.kind, x + wiggle + slide, y, scale, !game.isOpen(tile) && tile.zone === 'board', 0, focusId === tile.id);
    }
  }

  drawEffects(dt) {
    const { ctx } = this;
    const travel = this.reducedMotion.matches ? .09 : .25;
    for (const match of this.matches) {
      match.age += dt;
      if (match.age < travel) {
        for (const { source, target } of match.tiles) {
          const { x, y, scale } = interpolate(source, target, match.age / travel);
          tileFace(ctx, match.kind, x, y, scale);
        }
      } else if (!match.fired) {
        match.fired = true;
        this.burst(trayPose(match.slot).x, 565);
      }
    }
    this.matches = this.matches.filter(match => !match.fired);
    for (const effect of this.effects) {
      effect.age += dt;
      const { x, y, age, particles } = effect;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - age / .72);
      particles.forEach(({ vx, vy, rad }, i) =>
        star(ctx, x + vx * age, y + vy * age + 100 * age * age, rad, P.bursts[i % P.bursts.length]));
      ctx.font = '950 21px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = P.plum;
      ctx.fillStyle = '#fff1bc';
      const labelY = y - 25 - age * 39;
      const labelX = Math.max(46, Math.min(VIEW.width - 46, x));
      const label = '+' + RULES.pointsPerTriple;
      ctx.strokeText(label, labelX, labelY);
      ctx.fillText(label, labelX, labelY);
      ctx.restore();
    }
    this.effects = this.effects.filter(effect => effect.age < .72);
  }

  draw(game, dt, focusId) {
    const { ctx, canvas } = this;
    ctx.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
    this.drawBackground(dt);
    if (game.phase === 'title') {
      this.clock += dt;
      this.drawTitle();
      return;
    }
    const tick = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - tick);
    this.shuffle = Math.max(0, this.shuffle - tick);
    for (const [id, flash] of this.flashes) {
      if (flash > tick) this.flashes.set(id, flash - tick);
      else this.flashes.delete(id);
    }
    ctx.save();
    if (!this.reducedMotion.matches) ctx.translate(Math.sin(this.shake * 95) * this.shake * 9, 0);
    this.drawTray(game);
    this.drawTiles(game, tick, focusId);
    this.drawEffects(tick);
    ctx.restore();
  }
}
