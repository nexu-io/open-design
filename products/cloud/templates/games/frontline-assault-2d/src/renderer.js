import { CARDS, GRID, HEIGHT, LEVELS, PALETTE as P, WIDTH, laneWidth, laneX, rowY } from './config.js';

const TAU = Math.PI * 2;
const MOTION = matchMedia('(prefers-reduced-motion: reduce)');
const floor = GRID.y + GRID.row * GRID.rows;
const scouts = LEVELS.map(level => level.waves.map(wave => wave.replaceAll('/', '').length / 2));
const noise = seed => {
  const value = Math.sin(seed * 37.719 + 3.18) * 43758.5453;
  return value - Math.floor(value);
};

function gradient(ctx, x, y, x2, y2, ...colors) {
  const paint = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function line(ctx, x, y, x2, y2, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function shape(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, paint, fill = true) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = paint; ctx.fill(); }
  else { ctx.strokeStyle = paint; ctx.stroke(); }
}

function label(ctx, value, x, y, paint, size = 9, weight = 750, align = 'center') {
  ctx.fillStyle = paint;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

function corner(ctx, x, y, w, h, paint, size = 7) {
  for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    line(ctx, cx, cy, cx + sx * size, cy, paint);
    line(ctx, cx, cy, cx, cy + sy * size, paint);
  }
}

function backdrop(ctx, image, title) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, HEIGHT, '#091b27', '#203c4d', '#945e44', '#131f29', '#0b171f');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (WIDTH - w) * (title ? .55 : .5), (HEIGHT - h) / 2, w, h);
  }

  const veil = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  veil.addColorStop(0, '#07151ef0');
  veil.addColorStop(title ? .31 : .23, title ? '#0c1f3580' : '#091822c0');
  veil.addColorStop(title ? .59 : .60, title ? '#14262a05' : '#0d1e25c8');
  veil.addColorStop(1, '#08151efc');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const vignette = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 95, WIDTH / 2, HEIGHT / 2, 365);
  vignette.addColorStop(0, '#08131800');
  vignette.addColorStop(1, '#050b11ac');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function titleMap(ctx, time, stage) {
  const x = WIDTH / 2;
  const y = 327;
  const radius = 91;
  corner(ctx, 23, 235, 344, 194, '#aad3d368', 17);
  ellipse(ctx, 33, 266, 2, 2, P.cyan);
  label(ctx, 'THREAT PREVIEW', 33, 253, '#c5f1e9', 8, 770, 'left');
  for (let i = 1; i <= 3; i++) ellipse(ctx, x, y, radius * i / 3, radius * i / 3, '#b9f7eb54', false);
  for (let i = 0; i < 48; i++) {
    const a = i * TAU / 48;
    const r = radius + 4;
    const inner = r - (i % 6 === 0 ? 8 : 3);
    line(ctx, x + Math.cos(a) * inner, y + Math.sin(a) * inner, x + Math.cos(a) * r, y + Math.sin(a) * r, '#b9f7eb72');
  }
  line(ctx, x - radius, y, x + radius, y, '#86d9ce42');
  line(ctx, x, y - radius, x, y + radius, '#86d9ce42');
  const a = time * .73;
  for (let i = 0; i < 22; i++) {
    const bearing = a - i * .024;
    line(ctx, x, y, x + Math.cos(bearing) * radius, y + Math.sin(bearing) * radius, `rgba(124,235,209,${.39 * (1 - i / 22)})`, 2);
  }
  for (const [px, py] of [[154, 299], [230, 305], [205, 368], [249, 354], [135, 350]]) {
    const flash = .45 + .36 * Math.cos(time * 2 + px);
    ctx.globalAlpha = flash;
    ellipse(ctx, px, py, 6, 6, P.cyan, false);
    ellipse(ctx, px, py, 2, 2, P.ice);
    ctx.globalAlpha = 1;
  }
  shape(ctx, [[x, y - 7], [x + 7, y], [x, y + 7], [x - 7, y]], P.cyan);
  shape(ctx, [[x, y - 3], [x + 3, y], [x, y + 3], [x - 3, y]], P.ink);
  label(ctx, `FIRST WAVE · ${scouts[stage][0]} FOES`, 34, 413, '#c5f1e9', 8, 770, 'left');
  label(ctx, `SECOND WAVE · ${scouts[stage][1]} FOES`, 356, 413, '#c5f1e9', 8, 770, 'right');
}

function tacticalField(ctx) {
  const { x, y, width, entry, base } = GRID;
  const top = entry - 12;
  for (let i = 0; i < 55; i++) {
    const py = top + noise(i + 85) * (base - top + 15);
    const px = i % 2 ? x - noise(i + 41) * 24 : x + width + noise(i + 41) * 23;
    const span = 2 + noise(i + 2) * 8;
    shape(ctx, [[px - span, py + 2], [px - span * .3, py - 4], [px + span * .7, py - 6], [px + span, py + 2]], i % 3 ? '#334952' : '#52636a');
    line(ctx, px - span, py + 2, px + span, py + 2, '#101b24', 2);
  }
  box(ctx, x - 4, top - 9, width + 8, base - top + 20, 11, '#0b171e', '#52696b');
  box(ctx, x, top, width, base - top, 7, gradient(ctx, x, top, x, base, '#293e43', '#172b32', '#28434b'), '#6b8887');

  for (let lane = 0; lane < GRID.columns; lane++) {
    const lx = x + laneWidth * lane;
    const cx = laneX(lane);
    ctx.fillStyle = lane % 2 ? '#759c9b0d' : '#050f171f';
    ctx.fillRect(lx + 1, top + 2, laneWidth - 2, y - top - 2);
    if (lane) line(ctx, lx, top + 2, lx, floor, '#86aaa647');
    for (let dash = 0; dash < 5; dash++) {
      const py = 197 + dash * 35;
      line(ctx, cx - 14, py, cx - 14, py + 11, '#91aca44b');
      line(ctx, cx + 14, py, cx + 14, py + 11, '#91aca44b');
    }
    for (let row = 0; row < GRID.rows; row++) {
      const ly = y + row * GRID.row;
      const paint = (lane + row) % 2
        ? gradient(ctx, lx, ly, lx, ly + GRID.row, '#35535b', '#263e48')
        : gradient(ctx, lx, ly, lx, ly + GRID.row, '#304e54', '#243940');
      box(ctx, lx + 2, ly + 2, laneWidth - 4, GRID.row - 4, 5, paint, '#7cb3b059');
      corner(ctx, lx + 6, ly + 6, laneWidth - 12, GRID.row - 12, '#8dc2bd79', 5);
      const cy = rowY(row);
      line(ctx, cx - 4, cy, cx + 4, cy, '#91cac362');
      line(ctx, cx, cy - 4, cx, cy + 4, '#91cac362');
      for (const px of [lx + 10, lx + laneWidth - 10]) ellipse(ctx, px, ly + 10, 1.1, 1.1, '#89a9a9');
    }
    box(ctx, cx - 16, top - 16, 32, 22, 5, gradient(ctx, 0, top - 18, 0, top + 6, '#3b5b63', '#203139'), '#628a8b');
    label(ctx, String(lane + 1).padStart(2, '0'), cx, top - 1, P.ice, 10);
  }
  for (let i = 0; i < 240; i++) {
    const px = x + 3 + noise(i * 3) * (width - 6);
    const py = top + 9 + noise(i * 5 + 333) * (y - top - 13);
    line(ctx, px, py, px + noise(i + 600) * 5, py + 1, i % 3 ? '#96b2a520' : '#08171665');
  }
  for (let i = 0; i < width; i += 14) {
    shape(ctx, [[x + i, y - 5], [x + i + 6, y - 5], [x + i + 1, y], [x + i, y]], '#eab6745f');
  }

  box(ctx, x - 3, floor + 6, width + 6, 18, 4, gradient(ctx, 0, floor + 6, 0, floor + 25, '#53666a', '#263940', '#14252f'), '#729698');
  for (let i = 0; i < GRID.columns; i++) {
    const cx = laneX(i);
    box(ctx, cx - 18, floor + 10, 36, 8, 2, '#11262d', '#8cadab66');
    for (let j = -2; j <= 2; j++) line(ctx, cx + j * 5 - 1, floor + 16, cx + j * 5 + 1, floor + 12, '#b8d1c480');
  }
}

function unit(ctx, type, x, y, recoil = 0, hp = 1) {
  const heavy = type === 'gunner';
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 1, 8, 23, 10, '#050d16a0');
  box(ctx, -21, -9, 42, 25, 7, gradient(ctx, 0, -9, 0, 16, '#aec5a6', '#607e75', '#314c4d'), '#b7d1b67d');
  box(ctx, -18, -7, 36, 16, 5, '#253b40', '#96c5b270');
  for (const px of [-17, 17]) {
    box(ctx, px - 4, -1, 8, 12, 3, gradient(ctx, 0, -1, 0, 11, '#c3c7a2', '#63796c'), '#253d41');
    line(ctx, px - 2, 3, px + 2, 3, '#edf2c994');
  }
  if (heavy) {
    box(ctx, -11, -4, 22, 13, 3, gradient(ctx, 0, -4, 0, 9, '#90b2ab', '#3f6b72'), '#9dcac0');
    box(ctx, -5, -21 + recoil * 27, 10, 24, 2, gradient(ctx, -5, 0, 5, 0, '#25353d', '#a5cfbe', '#29464c'), '#162831');
    line(ctx, -3, -21 + recoil * 27, 3, -21 + recoil * 27, P.amber, 2);
    for (const px of [-12, 12]) ellipse(ctx, px, 0, 4, 4, P.jade);
  } else {
    for (const [px, py] of [[-8, -2], [7, 3]]) {
      ellipse(ctx, px, py + 4, 7, 6, '#578d82');
      box(ctx, px + 3, py - 15 + recoil * 22, 3, 13, 1, '#8ee3cb', '#173740');
      ellipse(ctx, px, py, 5.5, 5.5, gradient(ctx, 0, py - 5, 0, py + 6, '#e0ffe7', '#70b49d', '#416059'));
      line(ctx, px - 3, py - 1, px + 2, py - 1, '#263f40');
    }
  }
  if (hp < 1) healthBar(ctx, 0, 19, hp, P.cyan);
  ctx.restore();
}

function healthBar(ctx, x, y, fraction, color) {
  box(ctx, x - 16, y, 32, 4, 2, '#08111ae9');
  box(ctx, x - 15, y + 1, Math.max(1, 30 * fraction), 2, 1, color);
}

function opponent(ctx, enemy, time) {
  const { x, y, hit, hp, maxHp, data } = enemy;
  const armored = data.kind === 'carrier' || data.kind === 'heavy';
  const size = data.kind === 'carrier' ? 1.28 : data.kind === 'scout' ? .79 : 1;
  const stride = Math.sin(time * 12 + x + y * .09) * 3;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 2, 7, 18, 8, '#050a12b0');
  const coat = gradient(ctx, 0, -11, 0, 11, hit ? '#fff7da' : '#ebaf81', '#955848', '#4b3139');
  if (armored) {
    for (const tx of [-15, 9]) {
      box(ctx, tx, -10, 6, 22, 2, '#272e35', '#9e7665');
      for (let i = -6; i < 11; i += 5) line(ctx, tx + 1, i, tx + 5, i, '#b4a69170');
    }
    shape(ctx, [[-11, -11], [11, -11], [13, 7], [7, 12], [-7, 12], [-13, 7]], coat, '#f9aa779b');
    box(ctx, -7, -8, 14, 12, 3, '#513b40', '#ffb18080');
    box(ctx, -3, 1, 6, 16, 2, '#d28867', '#412b32');
    line(ctx, -8, 7, -5, 7, P.coral, 2);
    line(ctx, 5, 7, 8, 7, P.coral, 2);
  } else {
    for (const [px, step] of [[-5, stride], [5, -stride]]) {
      box(ctx, px - 3, 5 + step, 6, 8, 2, '#a8887f', '#3f2831');
    }
    box(ctx, -10, -7, 20, 17, 6, coat, '#e6997766');
    ellipse(ctx, 0, 0, 7, 7, coat);
    box(ctx, -4, 1, 8, 3, 1, '#332933');
    line(ctx, -3, 2, 3, 2, P.coral, 1.5);
    box(ctx, 8, -3, 4, 13, 1, '#5d4848', '#f4a67971');
  }
  healthBar(ctx, 0, armored ? -17 : -14, hp / maxHp, data.kind === 'carrier' ? P.amber : P.coral);
  ctx.restore();
}

function aircraft(ctx, paint, outline) {
  shape(ctx, [[0, -14], [4, -8], [5, -1], [18, 7], [18, 11], [5, 8], [4, 13], [8, 16], [-8, 16], [-4, 13], [-5, 8], [-18, 11], [-18, 7], [-5, -1], [-4, -8]], paint, outline);
  line(ctx, 0, -9, 0, 7, '#faffd8b7', 2);
  line(ctx, -15, 8, -7, 4, '#faffd88f');
  line(ctx, 15, 8, 7, 4, '#faffd88f');
}

export function paintCard(canvas, type) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 44, 32);
  if (type === 'rifle' || type === 'gunner') {
    ctx.scale(.86, .80);
    ctx.translate(0, 4);
    unit(ctx, type, 0, 0);
  } else if (type === 'airstrike') {
    ctx.scale(.95, .82);
    aircraft(ctx, gradient(ctx, -18, -8, 18, 13, '#9e714e', '#ffe1a6', '#a87f62'), '#ffe5ac');
  } else {
    ctx.rotate(-.35);
    box(ctx, -8, -5, 16, 17, 4, gradient(ctx, -8, 0, 8, 0, '#6d7569', '#e5be82', '#677b72'), '#f7d297');
    box(ctx, -5, -10, 9, 6, 1, '#d6bfa0', '#99a098');
    ellipse(ctx, 7, -9, 4, 4, '#ffdf9d', false);
    for (const py of [0, 5]) line(ctx, -7, py, 7, py, '#314341');
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cached = { title: document.createElement('canvas'), battle: document.createElement('canvas') };
    this.image = new Image();
    this.image.onload = () => { this.dirty = true; };
    this.image.src = './assets/bg.jpg';
    this.fx = [];
    this.shake = 0;
    this.time = 0;
    this.dirty = true;
  }

  clear() {
    this.fx = [];
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.dirty = true;
    }
  }

  cache() {
    for (const [name, layer] of Object.entries(this.cached)) {
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
      const ctx = layer.getContext('2d');
      ctx.setTransform(layer.width / WIDTH, 0, 0, layer.height / HEIGHT, 0, 0);
      backdrop(ctx, this.image, name === 'title');
      if (name === 'battle') tacticalField(ctx);
    }
    this.dirty = false;
  }

  effect(kind, event, life) {
    this.fx.push({ ...event, kind, life, age: 0 });
  }

  burst(x, y, paint, count, force) {
    if (MOTION.matches) count = Math.ceil(count / 3);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = (36 + Math.random() * 95) * force;
      this.effect('dust', { x, y, paint, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, size: 1 + Math.random() * 2.5 }, .22 + Math.random() * .5);
    }
  }

  consume(events) {
    for (const event of events) {
      const { type, x, y } = event;
      switch (type) {
        case 'shot': this.effect('trace', event, .14); break;
        case 'deploy':
          this.effect('ring', { x, y, paint: P.cyan, radius: 30 }, .42);
          this.burst(x, y, P.cyan, 12, .55);
          break;
        case 'defeat':
          this.effect('points', event, .88);
          this.burst(x, y, P.amber, 10, .6);
          break;
        case 'lob': this.effect('arc', event, .28); break;
        case 'flyover': this.effect('plane', event, .55); break;
        case 'grenade':
          this.effect('ring', { x, y, paint: P.amber, radius: CARDS.grenade.radius }, .55);
          this.burst(x, y, P.amber, 28, 1.25);
          this.shake = .24;
          break;
        case 'airstrike':
          this.effect('column', event, .65);
          for (let i = 0; i < 8; i++) this.burst(x, GRID.entry + 37 + i * 45, P.amber, 7, 1.3);
          this.shake = .37;
          break;
        case 'breach':
        case 'down':
          this.effect('ring', { x, y, paint: P.coral, radius: 38 }, .45);
          this.burst(x, y, P.coral, 17, .95);
          this.shake = .25;
          break;
        case 'wave': this.effect('banner', { text: `WAVE ${String(event.wave).padStart(2, '0')}` }, 1.45); break;
        case 'regroup': this.effect('banner', { text: 'REGROUP' }, 1.45); break;
      }
    }
  }

  ambient(time, title) {
    const ctx = this.ctx;
    for (let i = 0; i < (MOTION.matches ? 8 : 30); i++) {
      const x = (noise(i) * WIDTH + time * (4 + noise(i + 28) * 14)) % WIDTH;
      const y = (HEIGHT + noise(i + 31) * HEIGHT - (time * (2 + noise(i + 77) * 8)) % HEIGHT) % HEIGHT;
      if (y < 137 || (!title && x > GRID.x && x < GRID.x + GRID.width)) continue;
      ctx.globalAlpha = .14 + .31 * (.5 + Math.sin(i + time) * .5);
      const r = .55 + noise(i + 100) * 1.4;
      ellipse(ctx, x, y, r, r, i % 3 ? P.amber : P.cyan);
    }
    ctx.globalAlpha = 1;
  }

  highlight(game, aim) {
    const ctx = this.ctx;
    const support = CARDS[game.selected].cooldown;
    if (support && aim) {
      const x = laneX(aim.lane);
      if (game.selected === 'airstrike') {
        box(ctx, x - laneWidth / 2 + 2, GRID.entry, laneWidth - 4, GRID.base - GRID.entry, 4, '#ffc97028', '#ffce7caa');
      } else {
        ellipse(ctx, x, aim.y, CARDS.grenade.radius, CARDS.grenade.radius, '#ffc97028');
        ellipse(ctx, x, aim.y, CARDS.grenade.radius, CARDS.grenade.radius, '#ffce7ca0', false);
      }
    } else if (aim && aim.row >= 0 && aim.row < GRID.rows) {
      const x = GRID.x + aim.lane * laneWidth + 3;
      const y = GRID.y + aim.row * GRID.row + 3;
      const occupied = game.cellOccupied(aim.lane, aim.row);
      box(ctx, x, y, laneWidth - 6, GRID.row - 6, 4, occupied ? '#ff847c18' : '#8bf5d925');
      corner(ctx, x, y, laneWidth - 6, GRID.row - 6, occupied ? P.coral : P.cyan, 10);
    }
  }

  drawEffects() {
    const ctx = this.ctx;
    for (const fx of this.fx) {
      const { age, x, y } = fx;
      const p = age / fx.life;
      ctx.globalAlpha = 1 - p;
      switch (fx.kind) {
        case 'dust': {
          const dy = fx.vy * age + 58 * age * age;
          line(ctx, x + fx.vx * age, y + dy, x + fx.vx * age * .88, y + dy * .88, fx.paint, fx.size);
          break;
        }
        case 'trace':
          line(ctx, x + 2, y, x, fx.toY, '#ffa76782', fx.heavy ? 5 : 3);
          line(ctx, x + 2, y, x, fx.toY, P.cream, 1);
          ellipse(ctx, x + 2, y, 5, 6, P.amber);
          ellipse(ctx, x, fx.toY, 3, 3, P.ice);
          break;
        case 'points':
          label(ctx, `+${fx.points}`, x, y - 18 - p * 30, P.cream, 14, 900);
          if (fx.combo > 1) label(ctx, `${fx.combo}× COMBO`, x, y - 5 - p * 30, P.amber, 8, 900);
          break;
        case 'ring': {
          const r = 5 + fx.radius * Math.sqrt(p);
          ctx.lineWidth = 2.5;
          ellipse(ctx, x, y, r, r * .8, fx.paint, false);
          ctx.lineWidth = 1;
          ctx.globalAlpha *= .27;
          ellipse(ctx, x, y, r, r * .8, fx.paint);
          break;
        }
        case 'arc':
          ellipse(ctx, x + 15 * (1 - p), y + (1 - p) * 110 - Math.sin(p * Math.PI) * 47, 4, 4, P.cream);
          break;
        case 'plane':
          ctx.globalAlpha = 1;
          ctx.save();
          ctx.translate(x, GRID.base - (GRID.base - GRID.entry + 64) * p);
          line(ctx, -13, 11, -13, 69, '#e3e8de7a', 3);
          line(ctx, 13, 11, 13, 69, '#e3e8de7a', 3);
          aircraft(ctx, '#d5edeb', '#54787c');
          ctx.restore();
          break;
        case 'column':
          box(ctx, x - 25, GRID.entry, 50, GRID.base - GRID.entry, 5, '#ffb76d63', P.amber);
          for (let i = 0; i < 8; i++) {
            const r = 8 + 24 * p;
            ellipse(ctx, x, GRID.entry + 37 + i * 45, r, r * .77, i % 2 ? P.amber : P.cream);
          }
          break;
        case 'banner':
          ctx.globalAlpha = Math.min(1, (1 - p) * 4);
          box(ctx, 100, 229, 190, 44, 5, '#102026ef', '#79b2aa');
          label(ctx, fx.text, WIDTH / 2, 257, P.ice, 19, 850);
          break;
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, aim, dt) {
    if (this.dirty) this.cache();
    const title = game.phase === 'title';
    const live = game.phase === 'playing';
    if (live || title) this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.cached[title ? 'title' : 'battle'], 0, 0, WIDTH, HEIGHT);
    this.ambient(MOTION.matches ? 0 : this.time, title);
    if (title) {
      titleMap(ctx, MOTION.matches ? 1 : this.time, game.level);
      return;
    }

    ctx.save();
    if (live && this.shake > 0 && !MOTION.matches) {
      ctx.translate(Math.sin(this.time * 112) * this.shake * 13, Math.cos(this.time * 127) * this.shake * 8);
    }
    if (live) {
      this.shake = Math.max(0, this.shake - dt);
      for (const fx of this.fx) fx.age += dt;
      this.fx = this.fx.filter(fx => fx.age < fx.life);
      this.highlight(game, aim);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(GRID.x, GRID.entry - 5, GRID.width, GRID.base - GRID.entry + 14);
    ctx.clip();
    const actors = game.units.concat(game.enemies).sort((a, b) => a.y - b.y);
    for (const actor of actors) {
      if (actor.type) unit(ctx, actor.type, actor.x, actor.y, actor.recoil, actor.hp / CARDS[actor.type].hp);
      else opponent(ctx, actor, MOTION.matches ? 0 : this.time);
    }
    ctx.restore();
    this.drawEffects();
    ctx.restore();
  }
}
