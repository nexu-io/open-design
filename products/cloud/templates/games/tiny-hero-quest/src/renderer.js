import { RULES, SLIMES, THEMES, VIEW } from './config.js';
import { clamp } from './game.js';

const { width: W, height: H } = VIEW;
const KNIGHT = [
  '........rrr....', '.......rrrrr...', '......rhhrrr...', '.....brrr......',
  '....bsssb......', '...bsswwsb.....', '...bswwwwsb....', '...bwwlwwsb....',
  '...blllllsb....', '...blllmlsb....', '....bdddddb....', '..rbbsssbb.....',
  '.rrbswwssbm....', '.rrrsswssbms...', '.rrbsssssbss...', 'rrrbbbdbbb.....',
  'r..bssbssb.....', '...bssbssb.....', '..bbbbbbbb.....',
];
const ARMOR = { b: '#111e32', d: '#394965', s: '#63839c', w: '#c8e5ee', l: '#253d56', m: '#fbc076', r: '#af414e', h: '#fa7873' };
const EFFECTS = {
  jump: ['#d0ce9a', 7, 58], land: ['#b9c5a2', 9, 82], swing: ['#ffd78a', 7, 105],
  hit: ['#ffbb74', 12, 130, 3], slime: ['#b6ff8c', 23, 188, 5],
  hurt: ['#ff746a', 18, 170, 8], rune: ['#8fffe1', 27, 160, 4],
  chest: ['#ffc369', 28, 185, 5], checkpoint: ['#aef7ba', 12, 93],
  win: ['#ffdb82', 35, 205, 6],
};

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function shape(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

function glow(ctx, x, y, radius, color) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, '#0000');
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function shadow(ctx, x, y, radius, color = '#060e1799') {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();
}

function sprite(ctx, pattern, palette, scale) {
  for (const [y, row] of pattern.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== '.') rect(ctx, palette[row[x]], x * scale, y * scale, scale, scale);
    }
  }
}

function knight(ctx, x, y, player, time, scale = 2.3) {
  const { facing, grounded, vx, invincible, swing } = player;
  if (invincible && Math.floor(time * 19) % 2) return;
  if (grounded) shadow(ctx, x, y + 1, scale * 8);
  const cadence = Math.sin(time * (Math.abs(vx) > 30 ? 24 : 5));
  const bob = grounded ? Math.round(Math.abs(cadence)) * scale * 0.6 : 0;
  if (swing) {
    const progress = 1 - swing / RULES.swingTime;
    ctx.save();
    ctx.translate(x + facing * 9, y - 23);
    ctx.scale(facing, 1);
    ctx.rotate(progress * 1.72 - 0.75);
    ctx.globalAlpha = 0.85 * (1 - progress * 0.5);
    glow(ctx, 29, -4, 54, '#ffc47145');
    shape(ctx, '#ffab5d', [[-6, -34], [23, -42], [49, -29], [62, -10], [56, 7], [36, 17], [45, 2], [47, -12], [34, -25], [15, -30]]);
    shape(ctx, '#fff4bb', [[12, -39], [29, -39], [51, -26], [61, -10], [55, 0], [52, -15], [43, -25]]);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y - bob));
  ctx.scale(facing, 1);
  shape(ctx, '#713342', [[-5 * scale, -7 * scale], [-14 * scale, -2 * scale], [-11 * scale, -10 * scale - cadence * scale], [-4 * scale, -15 * scale]]);
  ctx.translate(-8 * scale, -19 * scale);
  sprite(ctx, KNIGHT, ARMOR, scale);
  rect(ctx, '#fff2d0', 9 * scale, 7 * scale, scale, scale);
  if (Math.abs(vx) > 30 && grounded) {
    rect(ctx, ARMOR.d, (5 + cadence) * scale, 17 * scale, 2 * scale, scale);
    rect(ctx, ARMOR.b, (8 - cadence) * scale, 18 * scale, 4 * scale, scale);
  }
  ctx.translate(11 * scale, 13 * scale);
  ctx.rotate(swing ? 0.75 + (1 - swing / RULES.swingTime) * 1.52 : 0.57);
  rect(ctx, '#362a31', -scale, -8 * scale, 3 * scale, 11 * scale);
  rect(ctx, '#b2dce9', 0, -8 * scale, 2 * scale, 7 * scale);
  rect(ctx, '#ecffff', 0, -8 * scale, scale, 6 * scale);
  rect(ctx, '#ffca79', -scale, -2 * scale, 4 * scale, scale);
  rect(ctx, '#c5926c', 0, -scale, scale, 3 * scale);
  ctx.restore();
}

function slime(ctx, enemy, time, scale = 1) {
  const { x, y, id, width, height, direction, hit, palette } = enemy;
  const [outline, shade, face, sheen] = hit ? ['#a45660', '#ee8879', '#ffe4be', '#fff'] : palette;
  const squeeze = Math.sin(time * 7.5 + id * 2.1);
  shadow(ctx, x, y, width * scale * 0.59);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(direction * scale * (1 + squeeze * 0.09), scale * (1 - squeeze * 0.13));
  const w = width / 2;
  shape(ctx, outline, [[-w - 3, 0], [-w - 3, -8], [-w + 1, -8], [-w + 1, -height + 8], [-w + 7, -height + 8], [-w + 7, -height + 3], [-w + 13, -height + 3], [-w + 13, -height], [w - 8, -height], [w - 8, -height + 5], [w - 3, -height + 5], [w - 3, -height + 11], [w + 2, -height + 11], [w + 4, -4], [w, 0]]);
  shape(ctx, shade, [[-w, -3], [-w, -8], [-w + 5, -8], [-w + 5, -height + 9], [-w + 12, -height + 4], [w - 10, -height + 3], [w - 5, -height + 8], [w + 1, -6], [w - 2, -3]]);
  shape(ctx, face, [[-w + 7, -height + 8], [-w + 12, -height + 4], [w - 10, -height + 3], [w - 4, -height + 9], [w - 4, -7], [-w + 7, -8]]);
  rect(ctx, sheen, -w + 12, -height + 5, 9, 2);
  rect(ctx, sheen, -w + 8, -height + 9, 3, 2);
  const blink = Math.sin(time * 2.4 + id * 5) > 0.97;
  for (const eye of [0, 9]) {
    rect(ctx, outline, eye, -height * 0.56, 4, blink ? 2 : 6);
    if (!blink) rect(ctx, '#fff9cf', eye + 1, -height * 0.56, 1, 2);
  }
  ctx.restore();
}

function platform(ctx, left, right, y, depth, theme) {
  const width = right - left;
  const [dark, middle, light] = theme.stone;
  rect(ctx, '#070e18', left - 3, y + 2, width + 6, depth + 4);
  rect(ctx, dark, left, y, width, depth);
  for (let row = 0; row < depth; row += 23) {
    const start = left - (row % 2) * 16;
    for (let x = start; x < right; x += 32) {
      const cell = Math.max(x, left);
      const cellWidth = Math.min(right, x + 30) - cell;
      if (cellWidth <= 0) continue;
      const tone = (Math.floor(x / 32) + row * 3) % 7;
      rect(ctx, row > 47 ? dark : middle, cell + 1, y + row + 2, cellWidth, Math.min(18, depth - row));
      rect(ctx, row < 47 ? light : middle, cell + 2, y + row + 3, Math.max(0, cellWidth - 3), 2);
      if (tone === 2 || tone === 5) rect(ctx, dark, cell + 3, y + row + 11, Math.min(9, cellWidth), 2);
      if (row === 0 && tone !== 3) {
        rect(ctx, theme.rim, cell, y, cellWidth + 1, 3);
        rect(ctx, tone === 5 ? theme.light : theme.rim, cell + 3, y + 3, Math.min(6 + tone, cellWidth), 2);
      }
    }
  }
  rect(ctx, '#0a1423', left, y + depth, width, depth < 35 ? 4 : 8);
}

function gem(ctx, x, y, time, color) {
  const drift = Math.round(Math.sin(time * 4) * 4);
  const cy = y - 25 + drift;
  shadow(ctx, x, y, 15);
  glow(ctx, x, cy, 42, color + '57');
  shape(ctx, '#112e40', [[x, cy - 15], [x + 13, cy], [x, cy + 15], [x - 13, cy]]);
  shape(ctx, color, [[x, cy - 12], [x + 10, cy], [x, cy + 12], [x - 10, cy]]);
  shape(ctx, '#f3fff0', [[x, cy - 10], [x + 3, cy - 1], [x - 5, cy + 2], [x - 8, cy]]);
  rect(ctx, '#faffef', x + 17, cy - 11, 2, 5);
  rect(ctx, color, x + 15, cy - 9, 6, 1);
}

function chest(ctx, x, y, open, time, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  shadow(ctx, 0, 1, 23);
  if (!open) glow(ctx, 0, -11, 42, '#ffbd534d');
  rect(ctx, '#201826', -21, -22, 42, 22);
  rect(ctx, '#472437', -18, -14, 36, 12);
  rect(ctx, '#a45c43', -18, -13, 36, 5);
  rect(ctx, '#da9856', -17, -4, 34, 2);
  for (const leg of [-16, 12]) rect(ctx, '#d99b63', leg, -15, 4, 15);
  if (open) {
    rect(ctx, '#281d2c', -20, -28, 40, 12);
    rect(ctx, '#9e644a', -16, -29, 33, 5);
    rect(ctx, '#fff1a3', -12, -17, 24, 3);
  } else {
    rect(ctx, '#b77448', -18, -24, 36, 10);
    rect(ctx, '#f3b75f', -14, -24, 28, 3);
    rect(ctx, '#fdd891', -19, -16, 38, 3);
    rect(ctx, '#ffd372', -5, -17, 10, 11);
    rect(ctx, '#5c3c43', -1, -13, 2, 3);
    if (Math.sin(time * 3) > 0.6) {
      rect(ctx, '#fff6be', 14, -28, 2, 7);
      rect(ctx, '#fff6be', 11, -25, 8, 1);
    }
  }
  ctx.restore();
}

function gate(ctx, x, y, active, theme, time, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const tint = active ? theme.portal : '#ac8670';
  if (active) glow(ctx, 0, -43, 98, tint + '70');
  const arch = (inset, color) => shape(ctx, color, [
    [-36 + inset, 0], [-36 + inset, -58], [-30 + inset, -58], [-30 + inset, -71 + inset],
    [-20 + inset, -71 + inset], [-20 + inset, -80 + inset], [20 - inset, -80 + inset],
    [20 - inset, -71 + inset], [30 - inset, -71 + inset], [30 - inset, -58], [36 - inset, -58], [36 - inset, 0],
  ]);
  arch(0, '#0d1421');
  arch(3, theme.stone[2]);
  arch(9, '#1a2435');
  arch(12, active ? '#24535a' : '#121823');
  if (active) {
    const light = ctx.createLinearGradient(0, -63, 0, 0);
    light.addColorStop(0, '#204651'); light.addColorStop(1, tint);
    shape(ctx, light, [[-22, -2], [-22, -56], [-15, -65], [15, -65], [22, -56], [22, -2]]);
    glow(ctx, 0, -31, 41, tint + '50');
    ctx.globalAlpha = 0.55;
    for (let i = 0; i < 7; i++) rect(ctx, '#f1fff1', -16 + i * 5, -5 - ((time * (13 + i) + i * 11) % 52), 2, 4);
    ctx.globalAlpha = 1;
  } else {
    for (let i = -14; i <= 14; i += 7) rect(ctx, theme.stone[1], i, -54, 2, 51);
    rect(ctx, theme.stone[2], -20, -20, 40, 3);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      rect(ctx, '#111c29', side * 28 - 4, -12 - 12 * i, 8, 2);
      rect(ctx, theme.rim, side * 28 - 2, -14 - 12 * i, 4, 1);
    }
  }
  shape(ctx, '#283844', [[0, -86], [10, -75], [0, -64], [-10, -75]]);
  shape(ctx, tint, [[0, -82], [6, -75], [0, -68], [-6, -75]]);
  rect(ctx, theme.stone[2], -41, -3, 82, 5);
  rect(ctx, tint, -24, -2, 48, 2);
  ctx.restore();
}

function camp(ctx, x, y, active, tint, time) {
  rect(ctx, '#131b26', x - 7, y - 2, 14, 2);
  rect(ctx, '#887660', x - 1, y - 34, 2, 34);
  glow(ctx, x, y - 29, 30, active ? tint + '60' : tint + '18');
  shape(ctx, active ? tint : '#917c64', [[x, y - 32], [x + 18, y - 29 + Math.sin(time * 6) * 2], [x + 13, y - 22], [x, y - 24]]);
}

function spikes(ctx, x, width, y) {
  const count = Math.round(width / 10);
  for (let i = 0; i < count; i++) {
    const left = x + i * width / count;
    const w = width / count + 0.5;
    shape(ctx, '#252233', [[left - 1, y], [left + w / 2, y - 16], [left + w, y]]);
    shape(ctx, '#d47f76', [[left + 1, y - 1], [left + w / 2, y - 13], [left + w / 2, y - 1]]);
    shape(ctx, '#724f61', [[left + w / 2, y - 10], [left + w - 1, y - 1], [left + w / 2, y - 1]]);
  }
}

export class Renderer {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  reset() {
    this.particles.length = this.popups.length = 0;
    this.shake = 0;
  }

  effect({ type, x, y, label }) {
    const recipe = EFFECTS[type];
    if (!recipe) return;
    const [color, count, speed, shake = 0] = recipe;
    if (label) this.popups.push({ x, y, label, life: 1.12, color });
    if (!this.reduced) this.shake = Math.max(this.shake, shake);
    for (let i = 0; i < (this.reduced ? Math.ceil(count / 4) : count); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      this.particles.push({ x, y, dx: Math.cos(a) * v, dy: Math.sin(a) * v - 30, life: 0.2 + Math.random() * 0.5, size: 2 + Math.random() * 4, color });
    }
  }

  backdrop(theme, camera, time) {
    const ctx = this.ctx;
    const base = ctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, theme.sky);
    base.addColorStop(0.61, theme.fog);
    base.addColorStop(1, '#101725');
    ctx.fillStyle = base; ctx.fillRect(0, 0, W, H);
    const { background: bg } = this;
    if (bg.naturalWidth) {
      const scale = Math.max((W + 90) / bg.naturalWidth, H / bg.naturalHeight);
      ctx.drawImage(bg, (W - bg.naturalWidth * scale) / 2 + 38 - Math.min(76, camera * 0.063), (H - bg.naturalHeight * scale) / 2, bg.naturalWidth * scale, bg.naturalHeight * scale);
      ctx.fillStyle = theme.sky + '67'; ctx.fillRect(0, 0, W, H);
    }
    const veil = ctx.createLinearGradient(0, 0, 0, H);
    veil.addColorStop(0, '#070b1682');
    veil.addColorStop(0.45, '#101c3100');
    veil.addColorStop(1, '#090e1ae8');
    ctx.fillStyle = veil; ctx.fillRect(0, 0, W, H);
    const mist = 659 - camera * 0.04;
    glow(ctx, mist, 337, 320, theme.fog + '7a');
    for (let i = 0; i < 50; i++) {
      const x = ((i * 123.65 + time * (5 + i % 4) - camera * (i % 3) * 0.14) % W + W) % W;
      const y = 48 + (i * 69 % 395) + Math.sin(time * 0.9 + i * 2) * 11;
      ctx.globalAlpha = 0.26 + Math.sin(time * 2.1 + i) * 0.19;
      rect(ctx, theme.light, x, y, i % 9 ? 2 : 3, i % 9 ? 2 : 3);
    }
    ctx.globalAlpha = 1;
  }

  title(theme, time) {
    const ctx = this.ctx;
    glow(ctx, 731, 333, 190, theme.portal + '45');
    platform(ctx, 468, 950, 443, 82, theme);
    platform(ctx, 796, 960, 491, 44, theme);
    platform(ctx, 471, 606, 492, 44, theme);
    platform(ctx, 578, 724, 407, 34, theme);
    camp(ctx, 555, 443, true, theme.portal, time);
    gate(ctx, 820, 443, true, theme, time, 1.8);
    chest(ctx, 884, 440, false, time, 1.2);
    slime(ctx, { ...SLIMES.moss, x: 740 + Math.sin(time * 1.3) * 7, y: 446, id: 0, direction: -1 }, time, 1.22);
    knight(ctx, 649, 406, { facing: 1, grounded: true, vx: 0 }, time, 4.35);
    for (let i = 0; i < 12; i++) {
      const x = 620 + (i * 97 % 300) + Math.sin(time + i) * 16;
      const y = 429 - ((time * (9 + i % 3) + 31 * i) % 192);
      ctx.globalAlpha = 0.42;
      rect(ctx, i % 2 ? theme.portal : '#ffcc7d', x, y, 3, 3);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const theme = THEMES[game.level.theme];
    const title = game.phase === 'title';
    const running = game.phase !== 'paused';
    const delta = running ? dt : 0;
    this.time += delta;
    const time = this.time;
    this.backdrop(theme, game.camera, time);
    if (title) { this.title(theme, time); return; }

    this.shake = Math.max(0, this.shake - delta * 36);
    const shake = running ? this.shake : 0;
    const camera = Math.round(game.camera);
    const visible = (x, pad = 100) => x >= camera - pad && x <= camera + W + pad;
    ctx.save();
    ctx.translate(-camera + Math.round(Math.sin(time * 106) * shake), Math.round(Math.cos(time * 89) * shake * 0.6));
    for (const [left, right, y] of game.level.ground) {
      if (right >= camera && left <= camera + W) platform(ctx, left, right, y, H - y + 12, theme);
    }
    for (const [left, right, y] of game.level.ledges) {
      if (right >= camera && left <= camera + W) platform(ctx, left, right, y, 23, theme);
    }
    for (const [x, width, y] of game.level.spikes) if (visible(x)) spikes(ctx, x, width, y);
    const { level, player } = game;
    if (visible(level.checkpoint[0])) camp(ctx, ...level.checkpoint, game.checkpoint, theme.portal, time);
    if (!game.rune && visible(level.rune[0])) gem(ctx, ...level.rune, time, theme.portal);
    if (visible(level.chest[0])) chest(ctx, ...level.chest, game.chest, time);
    if (visible(level.gate[0])) gate(ctx, ...level.gate, game.rune, theme, time);
    for (const enemy of game.enemies) if (enemy.hp > 0 && visible(enemy.x)) slime(ctx, enemy, time);
    knight(ctx, player.x, player.y, player, time);
    this.drawEffects(delta);
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 240 * dt;
      ctx.globalAlpha = clamp(particle.life * 3, 0, 1);
      rect(ctx, particle.color, particle.x, particle.y, particle.size, particle.size);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 16px system-ui';
    ctx.lineWidth = 4;
    for (const popup of this.popups) {
      popup.life -= dt;
      popup.y -= 28 * dt;
      ctx.globalAlpha = clamp(popup.life * 4, 0, 1);
      ctx.strokeStyle = '#101825';
      ctx.strokeText(popup.label, popup.x, popup.y - 10);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, popup.y - 10);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
  }
}
