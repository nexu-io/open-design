import { CRYSTALS, FIELD } from './config.js';
import { center, pointAlong, trace } from './game.js';

const { width, height, launcherX, launcherY, radius } = FIELD;
const TAU = Math.PI * 2;
const random = (low, high) => low + Math.random() * (high - low);

function gradient(ctx, x0, y0, x1, y1, colors) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, x, y, r, sides = 6) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = i * TAU / sides - Math.PI / 6;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function shape(ctx, path, fill, edge, line = 1.3) {
  ctx.fillStyle = fill;
  ctx.fill(path);
  if (edge) {
    ctx.lineWidth = line;
    ctx.strokeStyle = edge;
    ctx.stroke(path);
  }
}

const marks = {
  diamond: new Path2D('M 0 -6 L 4.5 0 L 0 6 L -4.5 0 Z'),
  heart: new Path2D('M 0 5 C -12 -2 -5 -8 0 -4 C 5 -8 12 -2 0 5 Z'),
  sun: new Path2D('M 0 -6 L 1.6 -2 L 6 0 L 1.6 2 L 0 6 L -1.6 2 L -6 0 L -1.6 -2 Z'),
  moon: new Path2D('M 2.5 -6 C -9 -5 -7 7 3 5 C -1 3 -2 -2 2.5 -6 Z'),
  leaf: new Path2D('M -4 5 C -7 -1 -1 -6 5 -6 C 6 0 1 6 -4 5 Z'),
};

function crystalSprite(palette) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 100;
  const ctx = sprite.getContext('2d');
  ctx.translate(50, 47);
  ctx.scale(2.15, 2.15);
  ctx.save();
  ctx.shadowColor = '#001a24a0';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  polygon(ctx, 0, 0, radius + 1.9);
  ctx.fillStyle = palette.dark;
  ctx.fill();
  ctx.restore();
  polygon(ctx, 0, 0, radius + 1.3);
  ctx.fillStyle = gradient(ctx, -12, -16, 9, 17, [palette.light, palette.base, palette.dark]);
  ctx.fill();
  ctx.strokeStyle = palette.dark;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  polygon(ctx, 0, .5, radius - 3);
  const centerFill = ctx.createRadialGradient(-5, -6, 1, 1, 4, 18);
  centerFill.addColorStop(0, palette.light);
  centerFill.addColorStop(.54, palette.base);
  centerFill.addColorStop(1, palette.dark);
  ctx.fillStyle = centerFill;
  ctx.fill();
  ctx.strokeStyle = '#ffffff6e';
  ctx.lineWidth = .75;
  ctx.stroke();
  shape(ctx, new Path2D('M -15 -8 L 0 -17 L 15 -8 L 12 -6 L 0 -13 L -12 -6 Z'), '#ffffff92');
  shape(ctx, new Path2D('M -15 8 L 0 17 L 15 8 L 12 7 L 0 13 L -12 7 Z'), '#ffffff37');
  shape(ctx, marks[palette.mark], palette.dark + 'b0');
  ctx.translate(0, -.8);
  shape(ctx, marks[palette.mark], palette.edge + 'e0', '#ffffff4f', .55);
  ellipse(ctx, -7.5, -8.5, 2.8, 1.35, '#ffffffe7', -.45);
  ellipse(ctx, 5.6, 9, 1.5, .85, '#ffffff91', -.45);
  return sprite;
}

const dragonPaths = Object.fromEntries(Object.entries({
  wing: 'M -26 28 Q -41 1 -70 4 Q -59 17 -64 33 Q -50 30 -43 49 Q -34 39 -25 43 Z',
  wingRib: 'M -64 9 Q -49 17 -40 39 Q -53 25 -61 27 Q -58 20 -64 9 Z',
  tail: 'M 12 63 C 42 70 77 65 74 44 Q 67 46 62 41 Q 71 36 73 26 Q 95 47 75 65 Q 59 82 12 78 Z',
  body: 'M -32 71 C -49 59 -34 22 -12 16 C 17 10 43 31 40 58 C 38 78 20 83 0 82 C -16 82 -25 79 -32 71 Z',
  belly: 'M -16 38 Q 1 29 17 39 Q 33 50 24 70 Q 4 82 -20 72 Q -31 57 -16 38 Z',
  foot: 'M -17 6 Q -20 -4 -8 -7 Q 2 -10 13 -4 Q 21 3 14 8 Q -5 12 -17 6 Z',
  horn: 'M -29 -1 Q -45 -17 -36 -32 Q -32 -22 -20 -21 L -14 -10 Z',
  ear: 'M -29 9 Q -47 7 -49 -5 Q -47 -11 -38 -11 Q -29 -8 -23 -1 Z',
  earInner: 'M -31 2 Q -41 2 -44 -5 Q -36 -8 -29 -1 Z',
  head: 'M -40 18 C -41 -3 -25 -15 -5 -13 C 17 -18 39 -7 42 14 C 44 34 25 46 2 47 C -22 47 -39 36 -40 18 Z',
  muzzle: 'M -25 30 Q -26 18 -12 16 Q 0 14 13 16 Q 28 19 28 30 Q 26 42 2 44 Q -21 44 -25 30 Z',
  smile: 'M -12 31 Q 1 41 14 30',
  crest: 'M -13 -11 Q -9 -24 -1 -25 Q -2 -18 1 -16 Q 8 -24 16 -23 Q 12 -18 13 -12 Q 21 -17 26 -13 Q 18 -9 14 -5 Z',
  fang: 'M 9 35 L 12 41 L 16 33 Z',
}).map(([name, path]) => [name, new Path2D(path)]));

function dragon(ctx, time, angle, recoil) {
  const hover = Math.sin(time * 2.7) * 2.2;
  ctx.save();
  ctx.translate(launcherX, launcherY + 5 + hover + recoil * 8);
  const edge = '#15595b';
  const skin = gradient(ctx, -32, -12, 38, 62, ['#d9ffd0', '#76e5ac', '#37a88f', '#207372']);
  const honey = gradient(ctx, -20, -23, 22, 23, ['#fff4c6', '#ffcb7d', '#e58a55']);
  const wing = gradient(ctx, -58, 6, -35, 43, ['#dcfff0', '#7cebcf', '#3fbbb0']);
  shape(ctx, dragonPaths.tail, skin, edge, 2.3);
  for (const direction of [-1, 1]) {
    ctx.save();
    ctx.scale(direction, 1);
    ctx.rotate(Math.sin(time * 4) * .07);
    shape(ctx, dragonPaths.wing, wing, edge, 2);
    shape(ctx, dragonPaths.wingRib, '#fbf7a694');
    ctx.restore();
  }
  shape(ctx, dragonPaths.body, skin, edge, 2.3);
  shape(ctx, dragonPaths.belly, gradient(ctx, 0, 34, 0, 76, ['#fff5b9', '#ebcf74', '#b88e4d']), '#4e9a72');
  for (const x of [-27, 27]) {
    ctx.save();
    ctx.translate(x, 72);
    shape(ctx, dragonPaths.foot, skin, edge);
    for (let i = -1; i <= 1; i++) ellipse(ctx, i * 6, 6, 2.35, 3.4, '#f9e8ae', i * -.19);
    ctx.restore();
  }
  ctx.save();
  ctx.rotate(angle * .15);
  for (const direction of [-1, 1]) {
    ctx.save();
    ctx.scale(direction, 1);
    shape(ctx, dragonPaths.horn, honey, '#9d6746', 1.8);
    shape(ctx, dragonPaths.ear, skin, edge, 1.8);
    shape(ctx, dragonPaths.earInner, '#ffd09b');
    ctx.restore();
  }
  shape(ctx, dragonPaths.head, skin, edge, 2.3);
  shape(ctx, dragonPaths.crest, honey, '#368067');
  shape(ctx, dragonPaths.muzzle, gradient(ctx, 0, 18, 0, 44, ['#f3ffbc', '#b6ed98', '#82c77b']));
  const blink = time % 5.3 > 5.12;
  for (const x of [-20, 20]) {
    ellipse(ctx, x, 22, 7, 4, '#f8af86af');
    ellipse(ctx, x, 10, 8, blink ? 1 : 11, '#faffd8');
    ellipse(ctx, x + Math.sin(angle) * 3, 11, 5.35, blink ? 1 : 8.1, '#143c48');
    if (!blink) {
      ellipse(ctx, x - 1, 7.5, 2.1, 2.35, '#fffef1');
      ellipse(ctx, x + 2, 14.5, 1.15, 1.1, '#8df6c1');
    }
  }
  ellipse(ctx, -5, 24, 2, 1.4, '#609770', .29);
  ellipse(ctx, 6, 24, 2, 1.4, '#609770', -.29);
  ctx.strokeStyle = '#276656';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.stroke(dragonPaths.smile);
  shape(ctx, dragonPaths.fang, '#fffad7');
  ctx.restore();
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.sprites = Object.fromEntries(Object.entries(CRYSTALS).map(([color, palette]) => [color, crystalSprite(palette)]));
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.motes = Array.from({ length: 27 }, () => ({
      x: random(0, width), y: random(0, height), size: random(.7, 2.7), speed: random(7, 24),
    }));
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = this.recoil = 0;
    this.visibleDrops = 0;
    this.guide = null;
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    this.w = box.width;
    this.h = box.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.scale = Math.min(this.w / width, this.h / height);
    this.offsetX = (this.w - width * this.scale) / 2;
    this.offsetY = (this.h - height * this.scale) / 2;
  }

  position(clientX, clientY) {
    const box = this.canvas.getBoundingClientRect();
    return { x: (clientX - box.left - this.offsetX) / this.scale, y: (clientY - box.top - this.offsetY) / this.scale };
  }

  gem(color, x, y, scale = 1) {
    const sprite = this.sprites[color];
    if (!sprite) return;
    const size = 46.51 * scale;
    this.ctx.drawImage(sprite, x - size / 2, y - size * .47, size, size);
  }

  burst(x, y, color, count) {
    if (this.reduced.matches) count = Math.ceil(count / 3);
    for (let i = 0; i < count; i++) {
      const angle = random(0, TAU);
      const speed = random(30, 130);
      const life = random(.24, .58);
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22,
        life, duration: life, size: random(1.4, 4.3), color });
    }
  }

  event(type, info) {
    if (type === 'launch') this.recoil = 1;
    if (type === 'bounce') {
      this.rings.push({ x: info.x, y: info.y, life: .34, duration: .34, color: '#fcebb2', size: 30 });
      this.burst(info.x, info.y, '#fff0bf', 7);
    }
    if (type === 'stick') {
      this.rings.push({ ...info, life: .2, duration: .2, color: CRYSTALS[info.color].edge, size: 23 });
    }
    if (type === 'drop') this.shake = 3;
    if (type !== 'pop') return;
    this.shake = Math.min(6, 1.4 + info.combo);
    for (const cell of info.popped) {
      const { x, y } = center(cell.row, cell.col, info.drops);
      this.burst(x, y, CRYSTALS[cell.color].base, 7);
      this.rings.push({ x, y, life: .38, duration: .38, color: CRYSTALS[cell.color].edge, size: 32 });
    }
    for (const cell of info.fallen) {
      const point = center(cell.row, cell.col, info.drops);
      this.particles.push({ ...point, vx: random(-75, 75), vy: random(-165, -55), life: .95,
        duration: .95, gem: cell.color, spin: random(-8, 8) });
    }
    this.labels.push({ x: Math.min(300, Math.max(60, info.x)), y: info.y, life: 1.15,
      title: '+' + info.score.toLocaleString('en-US'), detail: [
        info.banked ? 'BANK SHOT' : '', info.combo > 1 ? '×' + info.combo + ' COMBO' : '',
        info.fallen.length ? 'CRYSTAL DROP' : '',
      ].filter(Boolean).join('  ·  ') });
  }

  update(dt) {
    this.time += dt;
    this.recoil = Math.max(0, this.recoil - dt * 5);
    this.shake = Math.max(0, this.shake - dt * 19);
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += (p.gem ? 620 : 180) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (const ring of this.rings) ring.life -= dt;
    for (const label of this.labels) {
      label.life -= dt;
      label.y -= dt * 25;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.rings = this.rings.filter(p => p.life > 0);
    this.labels = this.labels.filter(p => p.life > 0);
  }

  backdrop() {
    const { ctx, w, h, background } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, ['#288e93', '#277e88', '#15354e']);
    ctx.fillRect(0, 0, w, h);
    if (background.naturalWidth) {
      const zoom = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const pictureWidth = background.naturalWidth * zoom;
      const pictureHeight = background.naturalHeight * zoom;
      ctx.drawImage(background, (w - pictureWidth) / 2, (h - pictureHeight) / 2, pictureWidth, pictureHeight);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, ['#092e4f76', '#11506b29', '#08364b42', '#071e34ad']);
    ctx.fillRect(0, 0, w, h);
  }

  arena(game) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.roundRect(17, 76, 326, 382, 17);
    ctx.fillStyle = gradient(ctx, 0, 76, 0, 458, ['#08394b81', '#157c8645', '#0b455534']);
    ctx.fill();
    ctx.strokeStyle = '#ebfff17d';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(20, 79, 320, 376, 14);
    ctx.strokeStyle = '#e0ffeb42';
    ctx.stroke();
    const ceiling = FIELD.ceiling - radius - 1 + this.visibleDrops * FIELD.rowHeight;
    ctx.fillStyle = gradient(ctx, 18, 0, 342, 0, ['#d3ffe600', '#d3ffede0', '#d3ffe600']);
    ctx.fillRect(25, ceiling, 310, 1.5);
    ctx.save();
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = game.misses === 1 ? '#ffe09e' : '#eaffee86';
    ctx.beginPath();
    ctx.moveTo(29, FIELD.danger);
    ctx.lineTo(331, FIELD.danger);
    ctx.stroke();
    ctx.restore();
    for (const x of [19, 341]) {
      for (const y of [102, 181, 260, 339, 418]) {
        polygon(ctx, x, y, 2.8, 4);
        ctx.fillStyle = '#dafdf0b0';
        ctx.fill();
      }
    }
  }

  trajectory(game) {
    if (!game.aiming || game.shot) {
      this.guide = null;
      return;
    }
    if (!this.guide || this.guide.angle !== game.angle || this.guide.board !== game.board) {
      this.guide = { board: game.board, angle: game.angle, route: trace(game.board, game.drops, game.angle) };
    }
    const { points, length, target } = this.guide.route;
    const { ctx } = this;
    const color = CRYSTALS[game.current];
    for (let distance = 29; distance < length - 7; distance += 12) {
      const { x, y } = pointAlong(points, distance);
      ellipse(ctx, x, y, 3.4, 3.4, '#12384a92');
      ellipse(ctx, x, y, 2.35, 2.35, color.edge);
    }
    for (const { x, y } of points.slice(1, -1)) {
      polygon(ctx, x, y, 6, 4);
      ctx.fillStyle = color.edge;
      ctx.fill();
    }
    if (target) {
      ctx.save();
      ctx.globalAlpha = .45;
      this.gem(game.current, target.x, target.y);
      ctx.globalAlpha = 1;
      polygon(ctx, target.x, target.y, radius + 1.9);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color.edge;
      ctx.stroke();
      ctx.restore();
    }
  }

  draw(game, dt) {
    if (!this.scale) return;
    const { ctx, dpr } = this;
    const still = this.reduced.matches;
    this.update(dt);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.backdrop();
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);
    if (!still && this.shake) ctx.translate(Math.sin(this.time * 197) * this.shake, Math.cos(this.time * 137) * this.shake * .65);
    this.visibleDrops += (game.drops - this.visibleDrops) * (still ? 1 : Math.min(1, dt * 18));
    this.arena(game);
    for (const mote of this.motes) {
      const y = still ? mote.y : height - ((height - mote.y + this.time * mote.speed) % height);
      const x = mote.x + (still ? 0 : Math.sin(this.time + mote.y) * 10);
      ellipse(ctx, x, y, mote.size, mote.size, '#e5fff078');
    }
    for (const cell of game.board.values()) {
      const { x, y } = center(cell.row, cell.col, this.visibleDrops);
      this.gem(cell.color, x, y);
    }
    this.trajectory(game);
    const shadow = ctx.createRadialGradient(launcherX, 601, 4, launcherX, 601, 85);
    shadow.addColorStop(0, '#072b3d96');
    shadow.addColorStop(1, '#0d384300');
    ellipse(ctx, launcherX, 602, 95, 18, shadow);
    dragon(ctx, still ? 0 : this.time, game.angle, still ? 0 : this.recoil);
    if (game.shot) {
      const { x, y } = pointAlong(game.shot.points, game.shot.distance);
      const color = CRYSTALS[game.shot.color];
      for (let i = 5; i > 0; i--) {
        const tail = Math.max(0, game.shot.distance - i * 7);
        const point = pointAlong(game.shot.points, tail);
        ctx.globalAlpha = (6 - i) / 14;
        ellipse(ctx, point.x, point.y, 12 - i, 12 - i, color.light);
      }
      ctx.globalAlpha = 1;
      this.gem(game.shot.color, x, y);
    } else {
      const bob = still || game.aiming ? 0 : Math.sin(this.time * 3) * 2;
      this.gem(game.current, launcherX, launcherY + bob);
    }
    this.effects();
  }

  effects() {
    const { ctx } = this;
    ctx.save();
    for (const ring of this.rings) {
      const fade = ring.life / ring.duration;
      ctx.globalAlpha = fade * .8;
      polygon(ctx, ring.x, ring.y, ring.size * (1 - fade * .67));
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = ring.color;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      if (p.gem) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin * (p.duration - p.life));
        this.gem(p.gem, 0, 0);
        ctx.restore();
      } else {
        polygon(ctx, p.x, p.y, p.size, 4);
        ctx.fillStyle = p.color;
        ctx.fill();
      }
    }
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 3.2);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#103b4e';
      ctx.fillStyle = '#fff4c2';
      ctx.font = '850 25px system-ui';
      ctx.strokeText(label.title, label.x, label.y);
      ctx.fillText(label.title, label.x, label.y);
      ctx.font = '800 9px system-ui';
      ctx.strokeText(label.detail, label.x, label.y + 15);
      ctx.fillText(label.detail, label.x, label.y + 15);
    }
    ctx.restore();
  }
}
