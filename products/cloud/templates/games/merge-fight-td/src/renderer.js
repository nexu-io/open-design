import { WIDTH, HEIGHT, GATE, COLORS, DEFENDERS, ENEMIES, MAX_RANK, cellPoint, laneX } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (a, b, t) => a + (b - a) * t;

function gradient(ctx, x0, y0, x1, y1, stops) {
  const paint = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function poly(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glow(ctx, x, y, radius, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, 'transparent');
  oval(ctx, x, y, radius, radius, paint);
}

function text(ctx, value, x, y, size, color, weight = 800) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText(value, x, y);
}

function lane(ctx, laneIndex, width, color) {
  ctx.beginPath();
  for (let y = 100; y <= GATE; y += 4) {
    const x = laneX(laneIndex, y);
    if (y === 100) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineTo(laneX(laneIndex, GATE), GATE);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function masonry(ctx, x, y, size, flip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flip, 1);
  const shadow = gradient(ctx, 0, -size, 0, 0, [[0, '#78646d'], [.26, '#49404d'], [1, '#222332']]);
  poly(ctx, [[-size, 4], [-size * .6, -size], [-size * .18, -size * .87], [size * .16, -size * .56], [size * .5, 7]], shadow, '#22222f');
  poly(ctx, [[-size * .6, -size], [-size * .23, -size * .5], [-size * .28, 7], [size * .5, 7], [size * .16, -size * .56], [-size * .18, -size * .87]], '#282735');
  line(ctx, [[-size * .84, -size * .2], [-size * .6, -size * .32], [-size * .46, -size * .21]], '#a1847f55');
  ctx.restore();
}

function bakeField(ctx, image) {
  const sky = gradient(ctx, 0, 0, 0, HEIGHT, [[0, '#171d32'], [.32, '#684042'], [.56, '#272337'], [1, '#13141e']]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  }
  ctx.fillStyle = gradient(ctx, 0, 0, 0, HEIGHT, [[0, '#151626ab'], [.17, '#1d1a28b5'], [.48, '#482d3ada'], [.61, '#292433f9'], [1, '#14141f']]);
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  glow(ctx, 198, 150, 194, '#f78b533b');

  for (let side = 0; side < 2; side++) {
    const sign = side ? -1 : 1;
    const edge = side ? WIDTH : 0;
    poly(ctx, [[edge, 96], [edge + sign * 42, 148], [edge + sign * 25, 234], [edge + sign * 32, 347], [edge + sign * 25, GATE], [edge, 454]], '#1e1f2d');
    for (let i = 0; i < 13; i++) {
      const x = edge + sign * (7 + (i * 41) % 23);
      masonry(ctx, x, 157 + i * 21, 10 + (i * 29) % 21, sign);
    }
  }
  for (let i = 0; i < 3; i++) {
    lane(ctx, i, 47, '#201e2a');
    lane(ctx, i, 43, '#896472');
    lane(ctx, i, 41, '#39303e');
    lane(ctx, i, 34, '#443543');
    for (let y = 123; y < 407; y += 24) {
      const x = laneX(i, y);
      line(ctx, [[x - 17, y + 2], [x - 8, y], [x + 1, y + 3], [x + 17, y]], '#1b1b2975');
      line(ctx, [[x - 14, y + 4], [x - 8, y + 2], [x + 2, y + 5]], '#bd8f853b');
    }
  }
  ctx.fillStyle = gradient(ctx, 0, 95, 0, 142, [[0, '#282332'], [1, 'transparent']]);
  ctx.fillRect(0, 95, WIDTH, 47);
  for (let i = 0; i < 75; i++) {
    const x = 33 + (i * 97.337) % 330, y = 137 + (i * 57.113) % 264;
    if ([0, 1, 2].every(path => Math.abs(x - laneX(path, y)) > 25)) {
      const size = 1 + i % 4;
      poly(ctx, [[x - size, y], [x, y - size], [x + size, y - 1], [x + 1, y + size]], i % 3 ? '#98738275' : '#d18e6770');
    }
  }
  const vignette = ctx.createRadialGradient(198, 328, 115, 198, 328, 335);
  vignette.addColorStop(0, 'transparent');
  vignette.addColorStop(1, '#0d0f1ac4');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function drawGate(ctx, time, hp) {
  const metal = gradient(ctx, 0, 396, 0, 436, [[0, '#b48c85'], [.18, '#665063'], [.23, '#4d3d51'], [1, '#242132']]);
  const wall = [[15, 421], [29, 406], [55, 406], [55, 397], [71, 397], [71, 406], [103, 406], [103, 397],
    [119, 397], [119, 406], [170, 406], [181, 393], [215, 393], [226, 406], [277, 406], [277, 397],
    [293, 397], [293, 406], [325, 406], [325, 397], [341, 397], [341, 406], [367, 406], [381, 421], [369, 433], [27, 433]];
  poly(ctx, wall, metal, '#2a2030', 2);
  line(ctx, [[31, 412], [165, 412], [184, 398], [212, 398], [231, 412], [365, 412]], '#d59d8d85', 1.5);
  line(ctx, [[31, 428], [365, 428]], '#845966', 1);
  const torch = hp > .35 ? '#ff934d' : '#ff574d';
  for (const x of [59, 107, 289, 337]) {
    poly(ctx, [[x - 6, 414], [x + 6, 414], [x + 4, 423], [x - 4, 423]], '#201d29', '#ac7b71');
    glow(ctx, x, 412, 19 + Math.sin(time * 8 + x) * 3, '#ff83457c');
    poly(ctx, [[x, 406 + Math.sin(time * 9 + x) * 2], [x + 3, 413], [x, 416], [x - 3, 413]], torch);
  }
  poly(ctx, [[198, 399], [208, 408], [205, 420], [198, 425], [191, 420], [188, 408]], '#442d3b', '#d29a79');
  poly(ctx, [[198, 403], [203, 411], [198, 420], [193, 411]], torch, '#ffd5a0');
}

function drawTile(ctx, x, y, highlight) {
  const shape = [[-36, -20], [35, -20], [43, 13], [34, 23], [-34, 23], [-43, 13]];
  ctx.save();
  ctx.translate(x, y);
  ctx.translate(0, 4);
  poly(ctx, shape, '#13131d');
  ctx.translate(0, -4);
  const fill = gradient(ctx, 0, -20, 0, 24, [[0, '#3b3144'], [.8, '#272333'], [1, '#211f2d']]);
  poly(ctx, shape, fill, highlight || '#685162');
  line(ctx, [[-39, 14], [-32, 20], [32, 20], [39, 14]], highlight || '#9b686d75');
  poly(ctx, [[0, -8], [11, 0], [0, 8], [-11, 0]], '#1f1e2b', '#5b485d');
  ctx.restore();
}

function drawDefender(ctx, unit, x, y, scale = 1) {
  const { color, dark } = DEFENDERS[unit.type];
  const metal = gradient(ctx, -17, -28, 17, 16, [[0, COLORS.light], [.28, color], [.66, dark], [1, '#201d31']]);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 0, 7, 24, 11, '#100f1bb0');
  if (unit.rank > 1) glow(ctx, 0, 0, 29 + unit.rank, color + '77');
  poly(ctx, [[-21, 2], [-13, -8], [13, -8], [21, 2], [19, 10], [11, 15], [-11, 15], [-19, 10]], '#211d2a', '#111320', 2);
  poly(ctx, [[-20, 2], [-12, -8], [12, -8], [20, 2], [12, 10], [-12, 10]], metal, color);
  ctx.translate(0, (unit.recoil || 0) * 21);
  if (unit.type === 'bolt') {
    poly(ctx, [[-9, 5], [-7, -9], [-4, -27], [4, -27], [7, -9], [9, 5]], metal, '#221a28', 1.5);
    poly(ctx, [[-22, -17], [-12, -12], [0, -16], [12, -12], [22, -17], [16, -6], [0, -9], [-16, -6]], metal, color);
    line(ctx, [[-20, -15], [0, -3], [20, -15]], '#f9e0b8', 1);
    poly(ctx, [[0, -31], [6, -21], [2, -22], [2, -9], [-2, -9], [-2, -22], [-6, -21]], COLORS.light, dark);
  } else if (unit.type === 'frost') {
    poly(ctx, [[-18, 0], [-17, -15], [-5, -5], [0, -34], [12, -17], [13, -8], [19, -14], [17, 0], [3, 8]], metal, '#7deaf1');
    poly(ctx, [[0, -34], [4, -5], [3, 8], [12, -17]], '#4bbbd7a6');
    line(ctx, [[-9, -1], [-3, -8], [0, -33]], '#d7ffff', 1.3);
  } else {
    poly(ctx, [[-16, 0], [-15, -11], [-10, -17], [10, -17], [15, -11], [16, 0], [9, 7], [-9, 7]], metal, '#251b29', 1.6);
    poly(ctx, [[-12, -9], [-16, -24], [-8, -30], [9, -30], [16, -23], [12, -9], [8, -4], [-8, -4]], metal, color);
    oval(ctx, 0, -25, 13, 6, '#3b202d');
    oval(ctx, 0, -25, 8, 3.5, '#ffac63');
    line(ctx, [[-10, -11], [-5, -7], [6, -7]], '#fff0bc', 1.4);
  }
  ctx.translate(0, -(unit.recoil || 0) * 21);
  if (unit.rank === MAX_RANK) glow(ctx, 0, -23, 23, '#fff4d99a');
  for (let i = 0; i < unit.rank; i++) {
    const px = (i - (unit.rank - 1) / 2) * 6;
    poly(ctx, [[px, 13], [px + 2.8, 16], [px, 19], [px - 2.8, 16]], unit.rank > 1 ? COLORS.light : color, '#282132');
  }
  ctx.restore();
}

function drawEnemy(ctx, enemy, time, opacity = 1) {
  const spec = ENEMIES[enemy.type];
  const boss = spec.boss;
  const size = boss ? 1.72 : enemy.type === 'brute' ? 1.18 : enemy.type === 'runner' ? .79 : 1;
  const bob = Math.sin(time * (boss ? 7 : 12) + enemy.y / 29);
  const shell = gradient(ctx, -15, -29, 17, 14, [[0, '#fff1cf'], [.30, spec.color], [.58, '#8b5065'], [1, '#33283c']]);
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(enemy.x, enemy.y);
  ctx.scale(size, size);
  oval(ctx, 0, 2, 19, 8, '#151321bd');
  if (boss || enemy.slow > 0) glow(ctx, 0, -10, 33, boss ? spec.color + '55' : '#61ddff52');
  ctx.translate(0, bob * 1.6);
  poly(ctx, [[-14, -7], [-7, -6], [-6, 4 + bob * 3], [-15, 7 + bob * 3], [-17, 3]], '#302635', '#191722');
  poly(ctx, [[7, -6], [14, -7], [17, 3], [15, 7 - bob * 3], [6, 4 - bob * 3]], '#302635', '#191722');
  if (boss) {
    poly(ctx, [[-22, -7], [-21, -22], [-27, -34], [-13, -28], [-7, -17], [7, -17], [13, -28], [27, -34],
      [21, -22], [22, -7], [13, 0], [-13, 0]], shell, '#34222f', 1.5);
    line(ctx, [[-24, -31], [-17, -22], [-12, -20]], '#ffe3b8', 1);
    line(ctx, [[24, -31], [17, -22], [12, -20]], '#ffe3b8', 1);
  } else {
    poly(ctx, [[-18, -9], [-13, -21], [-9, -12], [9, -12], [13, -21], [18, -9], [11, -1], [-11, -1]], shell, '#302435');
  }
  const shine = enemy.flash > 0 ? '#fff1cf' : shell;
  poly(ctx, [[-12, -19], [-6, -29], [6, -29], [12, -19], [10, -7], [0, -2], [-10, -7]], shine, '#2b2232', 1.3);
  poly(ctx, [[-9, -17], [-4, -19], [0, -16], [4, -19], [9, -17], [7, -12], [-7, -12]], '#211a2a');
  line(ctx, [[-7, -16], [-3, -15]], spec.color, 1.8);
  line(ctx, [[3, -15], [7, -16]], spec.color, 1.8);
  if (boss) poly(ctx, [[0, -29], [5, -23], [0, -19], [-5, -23]], spec.color, '#ffe3b8');
  if (enemy.hp < enemy.maxHp || boss) {
    const width = boss ? 40 : 27;
    ctx.fillStyle = '#201623';
    ctx.fillRect(-width / 2, -40, width, 4);
    ctx.fillStyle = spec.color;
    ctx.fillRect(-width / 2 + 1, -39, (width - 2) * enemy.hp / enemy.maxHp, 2);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.field = document.createElement('canvas');
    this.field.width = WIDTH * 2;
    this.field.height = HEIGHT * 2;
    this.backdrop = new Image();
    const bake = () => {
      const ctx = this.field.getContext('2d');
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      bakeField(ctx, this.backdrop);
    };
    bake();
    this.backdrop.onload = bake;
    this.backdrop.src = './assets/bg.jpg';
    this.reducedMotion = reducedMotion;
    this.time = 0;
    this.clear();
  }

  clear() {
    this.particles = [];
    this.trails = [];
    this.popups = [];
    this.rings = [];
    this.shake = 0;
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(box.width * pixelRatio);
    this.canvas.height = Math.round(box.height * pixelRatio);
  }

  burst(x, y, color, count, speed) {
    for (let i = 0; i < count && this.particles.length < 250; i++) {
      const angle = Math.random() * TAU;
      const force = speed * (.35 + Math.random() * .65);
      const max = .26 + Math.random() * .5;
      this.particles.push({ x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 24,
        size: 1 + Math.random() * 2.5, life: max, max, color });
    }
  }

  react(event) {
    const { kind, x, y, type, color, boss } = event;
    if (kind === 'shot') {
      this.trails.push({ ...event, life: type === 'mortar' ? .30 : .17 });
    } else if (kind === 'kill') {
      this.burst(x, y - 8, color, boss ? 32 : 8, boss ? 185 : 83);
      this.popups.push({ x, y: y - 20, value: event.combo > 1 ? `+${event.gold}  ×${event.combo}` : `+${event.gold}`, color, life: .8 });
      if (boss) this.shake = Math.max(this.shake, 7);
    } else if (kind === 'merge' || kind === 'recruit') {
      this.burst(x, y, color, kind === 'merge' ? 28 : 11, 118);
      this.rings.push({ x, y, color, speed: 105, life: .45, max: .45 });
      if (kind === 'merge') this.popups.push({ x, y: y - 25, value: `RANK ${event.rank}`, color: COLORS.light, life: 1 });
    } else if (kind === 'boss' || kind === 'clear') {
      const value = kind === 'boss' ? `${type.toUpperCase()} INBOUND` : 'WAVE CLEARED';
      this.popups.push({ x: 198, y: 199, value, color: kind === 'boss' ? COLORS.ember : COLORS.mint, life: 1.5 });
    } else if (kind === 'breach' || kind === 'pulse') {
      const tint = kind === 'pulse' ? COLORS.frost : COLORS.ember;
      this.shake = Math.max(this.shake, kind === 'pulse' ? 8 : boss ? 7 : 4);
      this.burst(x, y, tint, kind === 'pulse' ? 40 : 15, 150);
      this.rings.push({ x, y, color: tint, speed: kind === 'pulse' ? 510 : 140, life: .55, max: .55 });
    }
  }

  updateEffects(dt) {
    this.shake = Math.max(0, this.shake - dt * 23);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 135 * dt;
    }
    for (const p of this.popups) p.y -= 25 * dt;
    for (const trail of this.trails) {
      if (trail.type === 'mortar' && trail.life <= dt) {
        this.burst(trail.tx, trail.ty, COLORS.ember, 12, 88);
        this.rings.push({ x: trail.tx, y: trail.ty, color: COLORS.ember, speed: 160, life: .28, max: .28 });
      }
    }
    for (const group of [this.particles, this.trails, this.popups, this.rings]) {
      for (let i = group.length - 1; i >= 0; i--) {
        group[i].life -= dt;
        if (group[i].life <= 0) group.splice(i, 1);
      }
    }
  }

  drawEffects(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const shot of this.trails) {
      const { x, y, tx, ty, type, life } = shot;
      const color = DEFENDERS[type].color;
      const t = 1 - life / (type === 'mortar' ? .30 : .17);
      ctx.globalAlpha = clamp(1.2 - t, 0, 1);
      if (type === 'frost') {
        line(ctx, [[x, y], [mix(x, tx, .42) + Math.sin(t * 16) * 8, mix(y, ty, .42)], [tx, ty]], color, 3);
        glow(ctx, tx, ty, 18, '#7feeff99');
      } else {
        const arc = type === 'mortar' ? 53 : 0;
        const px = mix(x, tx, t), py = mix(y, ty, t) - Math.sin(t * Math.PI) * arc;
        const tail = Math.max(0, t - .19);
        line(ctx, [[mix(x, tx, tail), mix(y, ty, tail) - Math.sin(tail * Math.PI) * arc], [px, py]], color, type === 'mortar' ? 4 : 2.3);
        glow(ctx, px, py, 10 + shot.rank * 1.5, color + 'bb');
        oval(ctx, px, py, 2.3, 2.3, COLORS.light);
      }
    }
    for (const ring of this.rings) {
      ctx.globalAlpha = ring.life / ring.max;
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, 3 + ring.speed * (ring.max - ring.life), 3 + ring.speed * (ring.max - ring.life) * .55, 0, 0, TAU);
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.max;
      poly(ctx, [[p.x, p.y - p.size], [p.x + p.size, p.y], [p.x, p.y + p.size], [p.x - p.size, p.y]], p.color);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowColor = '#100e17';
    ctx.shadowBlur = 4;
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      text(ctx, p.value, p.x, p.y, p.value.length > 8 ? 15 : 12, p.color, 900);
    }
    ctx.restore();
  }

  draw(game, drag, dt, selected, cursor) {
    const ctx = this.ctx;
    if (game.phase !== 'paused') {
      this.time += dt;
      this.updateEffects(dt);
    }
    const time = this.reducedMotion.matches ? 0 : this.time;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(this.field, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    const shake = this.reducedMotion.matches || game.phase === 'paused' ? 0 : this.shake;
    ctx.translate(Math.sin(time * 83) * shake, Math.cos(time * 61) * shake * .55);
    if (game.phase === 'title') {
      for (let i = 0; i < 14; i++) {
        const y = 140 + (time * (20 + i % 3) + 47 * i) % 254;
        const lane = i % 3;
        const type = ['runner', 'guard', 'scout', 'brute', 'ram'][i % 5];
        drawEnemy(ctx, { x: laneX(lane, y), y, type, hp: 1, maxHp: 1 }, time, .72);
      }
    } else {
      for (const enemy of [...game.enemies].sort((a, b) => a.y - b.y)) drawEnemy(ctx, enemy, time);
    }
    drawGate(ctx, time, game.hp / game.maxHp);
    const deck = gradient(ctx, 0, 433, 0, 613, [[0, '#231e2edb'], [1, '#171722']]);
    poly(ctx, [[27, 436], [369, 436], [390, 609], [380, 620], [16, 620], [6, 609]], deck, '#735564');
    game.board.forEach((unit, index) => {
      const { x, y } = cellPoint(index);
      const source = game.board[drag?.from];
      const match = source && unit && drag.from !== index && unit.type === source.type && unit.rank === source.rank && unit.rank < MAX_RANK;
      let highlight = match || selected === index ? COLORS.gold : null;
      if (cursor === index) highlight = COLORS.frost;
      if (drag?.hover === index) highlight = match || !unit ? COLORS.mint : COLORS.ember;
      drawTile(ctx, x, y, highlight);
    });
    game.board.forEach((unit, index) => {
      const { x, y } = cellPoint(index);
      for (const other of game.links(index)) {
        if (other < index) continue;
        const target = cellPoint(other);
        line(ctx, [[x, y + 7], [target.x, target.y + 7]], '#82e4d340', 6);
        line(ctx, [[x, y + 7], [target.x, target.y + 7]], '#98ffe7ac', 1.4);
      }
      if (!unit) return;
      ctx.globalAlpha = drag?.from === index ? .28 : 1;
      drawDefender(ctx, unit, x, y);
      ctx.globalAlpha = 1;
    });
    for (let i = 0; i < 25; i++) {
      const x = (i * 53.78 + time * (7 + i % 4)) % WIDTH;
      const y = 405 - (i * 91.37 + time * (10 + i % 7)) % 283;
      ctx.globalAlpha = .2 + .17 * Math.sin(time * 2 + i);
      glow(ctx, x, y, 2 + i % 4, i % 4 ? COLORS.gold : game.stage.accent);
    }
    ctx.globalAlpha = 1;
    this.drawEffects(ctx);
    if (drag && game.board[drag.from]) {
      glow(ctx, drag.x, drag.y, 36, '#ffc27955');
      drawDefender(ctx, game.board[drag.from], drag.x, drag.y, 1.2);
    }
    ctx.restore();
  }
}
