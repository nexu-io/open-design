import { GRID, PALETTES, RULES } from './config.js';

const CELL = GRID.cell;
const WIDTH = GRID.columns * CELL;
const HEIGHT = GRID.rows * CELL;
const TAU = Math.PI * 2;
const noise = seed => ((Math.sin(seed * 91.713 + 19.58) * 43758.5453) % 1 + 1) % 1;
const ink = '#27332a';

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y, height, top, bottom) {
  const paint = ctx.createLinearGradient(0, y, 0, y + height);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  return paint;
}

function sparkle(ctx, x, y, radius, fill) {
  polygon(ctx, [[x, y - radius], [x + radius * .27, y - radius * .27],
    [x + radius, y], [x + radius * .27, y + radius * .27], [x, y + radius],
    [x - radius * .27, y + radius * .27], [x - radius, y], [x - radius * .27, y - radius * .27]], fill);
}

function pine(ctx, x, y, scale, tint = '#669576') {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 3, 3, 17, 6, '#172d2982');
  rounded(ctx, -4, -14, 8, 18, 2, '#79634b');
  for (let i = 0; i < 3; i++) {
    const top = -47 - i * 12;
    const width = 20 - i * 4;
    polygon(ctx, [[0, top], [width, top + 38], [4, top + 42], [-width, top + 38]], '#294e42');
    polygon(ctx, [[0, top], [-width, top + 38], [-4, top + 34], [2, top + 21]], tint);
    polygon(ctx, [[2, top + 13], [width, top + 38], [4, top + 42], [6, top + 34]], '#386252');
  }
  ctx.restore();
}

function timber(ctx) {
  oval(ctx, 0, 10, 23, 9, '#26332c88');
  for (const [x, y] of [[-7, 4], [7, 9], [1, -6]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.52);
    rounded(ctx, -13, -6, 28, 12, 5, gradient(ctx, -6, 12, '#db9959', '#7f4a34'), '#553b2b');
    rounded(ctx, -5, -4, 15, 2, 1, '#f0b877a8');
    oval(ctx, -12, 0, 5.5, 6, '#f7cc8c');
    oval(ctx, -12, 0, 3.5, 4, '#be8357');
    oval(ctx, -12, 0, 1.7, 2, '#edb778');
    ctx.restore();
  }
}

function stone(ctx) {
  oval(ctx, 0, 9, 23, 9, '#2737318c');
  polygon(ctx, [[-20, 7], [-14, -9], [-2, -15], [14, -12], [22, 2], [15, 12], [-12, 13]], '#689098', '#3c565d');
  polygon(ctx, [[-14, -9], [-2, -15], [14, -12], [9, -4], [-7, -2], [-20, 7]], '#b5cfca');
  polygon(ctx, [[-7, -2], [9, -4], [22, 2], [15, 12], [-12, 13]], '#829fa1');
  polygon(ctx, [[-7, -2], [1, 2], [-3, 10], [-12, 13]], '#6c8b90');
  polygon(ctx, [[-14, -9], [-2, -15], [8, -13], [-4, -10]], '#dce8cf');
}

function berries(ctx) {
  oval(ctx, 0, 11, 18, 7, '#263b2980');
  polygon(ctx, [[0, 3], [-18, -6], [-13, -14], [-4, -13], [2, -4], [7, -16], [17, -12], [18, -6]], '#83a45d');
  for (const [x, y] of [[-9, 2], [7, 5], [0, -4]]) {
    oval(ctx, x, y, 7.7, 7.8, '#872f48');
    oval(ctx, x - .8, y - 1.7, 6.2, 5.6, '#cf5970');
    oval(ctx, x - 2.6, y - 3.9, 2.3, 1.4, '#ffb3a2');
  }
}

function briars(ctx) {
  oval(ctx, 0, 9, 25, 10, '#3f433382');
  for (const [x, y, lean] of [[-16, 8, -8], [-7, 9, 4], [4, 10, -4], [15, 8, 9]]) {
    polygon(ctx, [[x - 4, y], [x + lean, y - 21], [x + 6, y]], '#988171', '#4f4640');
    polygon(ctx, [[x - 3, y - 3], [x + lean, y - 21], [x + 1, y - 7]], '#cfac89');
  }
}

function shelter(ctx, built, supplied, time) {
  oval(ctx, 0, 15, 29, 11, '#1a2825ab');
  const halo = ctx.createRadialGradient(0, 4, 5, 0, 4, 32);
  halo.addColorStop(0, supplied ? '#ffdc71aa' : '#f2d58a55');
  halo.addColorStop(1, '#f2d58a00');
  oval(ctx, 0, 4, 32, 32, halo);
  if (!built) {
    rounded(ctx, -22, -8, 44, 27, 4, '#614d3a', '#d6af71');
    for (let y = -4; y < 18; y += 6) rounded(ctx, -19, y, 38, 3, 1, '#a07952');
    polygon(ctx, [[-24, 7], [0, -25], [24, 7], [19, 9], [0, -17], [-19, 9]], '#edbc76', '#684d35');
    rounded(ctx, -2, -18, 4, 33, 1, '#bd915e');
    return;
  }
  rounded(ctx, -20, -8, 40, 28, 3, gradient(ctx, -8, 28, '#c78e4e', '#81503a'), '#513b31');
  for (let y = -3; y < 20; y += 6) rounded(ctx, -19, y, 38, 1.5, 1, '#e3ac65');
  rounded(ctx, 8, -23, 7, 14, 1, '#887578');
  polygon(ctx, [[-26, -5], [-3, -30], [4, -31], [26, -5], [17, -2], [0, -21], [-17, -2]], '#bd613f', '#6c4134');
  polygon(ctx, [[-26, -5], [-3, -30], [4, -31], [16, -18], [-2, -22]], '#f09a5d');
  rounded(ctx, -4, 3, 9, 17, 2, '#624336');
  rounded(ctx, 8, 3, 8, 8, 2, '#ffe299', '#6d4a32');
  for (let i = 0; i < 3; i++) {
    const drift = (time * 18 + i * 9) % 27;
    oval(ctx, 11 + drift * .55, -25 - drift, 2 + drift * .17, 2 + drift * .12, '#e8d9b54d');
  }
}

function beardie(ctx, x, y, time, moving) {
  const bob = moving ? Math.sin(time * 38) * 2.8 : Math.sin(time * 3) * 1.4;
  ctx.save();
  ctx.translate(x, y);
  oval(ctx, 0, 14, 19, 7, '#1b2a23a0');
  ctx.translate(0, bob - 1);
  rounded(ctx, -14, 7, 11, 10, 4, '#46392d', ink);
  rounded(ctx, 3, 7, 11, 10, 4, '#46392d', ink);
  rounded(ctx, -16, -8, 32, 23, 7, gradient(ctx, -8, 23, '#d89858', '#a8593e'), ink);
  rounded(ctx, -17, -2, 6, 11, 3, '#edba85', '#76533a');
  rounded(ctx, 11, -2, 6, 11, 3, '#df9f6f', '#76533a');
  rounded(ctx, -13, -28, 26, 20, 6, '#b76541', '#603d31');
  rounded(ctx, -11, -22, 22, 17, 4, '#ffcf96');
  polygon(ctx, [[-13, -16], [-4, -10], [4, -10], [13, -17], [13, -5], [7, 4], [-8, 4], [-14, -4]], '#6d3e30', '#54382c');
  polygon(ctx, [[-12, -13], [-4, -10], [4, -10], [12, -15], [7, -5], [-5, -5]], '#b5744e');
  oval(ctx, -5.5, -17, 1.65, 2, '#382a25');
  oval(ctx, 5.5, -17, 1.65, 2, '#382a25');
  oval(ctx, 0, -12, 3.4, 2.7, '#df9d68');
  rounded(ctx, -15, -31, 30, 9, 4, gradient(ctx, -31, 9, '#8aa582', '#4d715e'), '#294638');
  rounded(ctx, -11, -37, 23, 8, 4, '#74967b', '#385745');
  rounded(ctx, -8, -35, 12, 2, 1, '#b9c99b');
  ctx.restore();
}

function water(ctx, palette, x, y, time, seed) {
  rounded(ctx, x + 1, y + 1, CELL - 2, CELL - 2, 8, gradient(ctx, y, CELL, palette.water, '#2b5360'), '#284b4d');
  for (let i = 0; i < 5; i++) {
    const dx = 12 + noise(seed + i * 14) * 26 + Math.sin(time * 1.7 + i) * 6;
    const dy = 8 + (i * 11 + time * 5) % 48;
    rounded(ctx, x + dx, y + dy, 7 + noise(i + seed) * 13, 1.3, 1, i % 2 ? '#bedbd86b' : '#e2f3d99b');
  }
  oval(ctx, x + 13, y + 49, 5, 2.8, '#7fa382');
}

function tileFace(ctx, palette, x, y, seed) {
  const tint = noise(seed);
  rounded(ctx, x + 1, y + 1, CELL - 2, CELL - 2, 8,
    gradient(ctx, y, CELL, tint > .56 ? palette.light : palette.grass, palette.dark), '#293e31');
  rounded(ctx, x + 5, y + 3, CELL - 10, 1.6, 1, '#fff0bb3b');
  for (let i = 0; i < 5; i++) {
    const gx = x + 9 + noise(seed * 18 + i) * 49;
    const gy = y + 9 + noise(seed + i * 24) * 49;
    if (i === 0 && tint > .56) {
      polygon(ctx, [[gx - 4, gy], [gx - 6, gy - 5], [gx, gy - 2], [gx + 3, gy - 7], [gx + 3, gy]], '#c4cb8b70');
    } else {
      oval(ctx, gx, gy, 1.4 + noise(i + seed), .9, i % 2 ? '#ddde942e' : '#1c3b313f');
    }
  }
}

const effectsStyle = {
  wood: '#ffca80', stone: '#d5edf2', berry: '#ffa7ba', thorn: '#ff9b78',
  win: '#ffe595', loss: '#ffb38e', hint: '#ffebbe',
};

export function createRenderer(canvas, field) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = './assets/bg.jpg';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const bounds = { x: 0, y: 0, scale: 1 };
  let viewWidth = 0;
  let viewHeight = 0;
  let dpr = 1;
  let particles = [];
  let labels = [];
  let shake = 0;

  function resize() {
    const box = canvas.getBoundingClientRect();
    const area = field.getBoundingClientRect();
    viewWidth = box.width;
    viewHeight = box.height;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(viewWidth * dpr));
    canvas.height = Math.max(1, Math.round(viewHeight * dpr));
    const scale = Math.min(area.width / (WIDTH + 65), area.height / (HEIGHT + 95));
    bounds.scale = Math.max(.01, scale);
    bounds.x = area.left - box.left + (area.width - WIDTH * scale) / 2;
    bounds.y = area.top - box.top + (area.height - HEIGHT * scale) / 2 + scale * 8;
  }

  function backdrop(game, time) {
    const w = viewWidth;
    const h = viewHeight;
    ctx.fillStyle = gradient(ctx, 0, h, '#52664b', '#1e2a23');
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) * .54, iw, ih);
    }
    const shade = ctx.createLinearGradient(0, 0, w, w < h ? h * .58 : h * .15);
    shade.addColorStop(0, '#15291ef5');
    shade.addColorStop(.53, '#273e2de0');
    shade.addColorStop(1, '#343c2aa1');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    const light = ctx.createRadialGradient(w * .72, h * .42, 0, w * .72, h * .42, Math.max(w, h) * .49);
    light.addColorStop(0, game.steps <= 4 ? '#ce725340' : '#f5d88c35');
    light.addColorStop(.53, '#685e2b10');
    light.addColorStop(1, '#0b1814ac');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 33; i++) {
      const x = noise(i + 90) * w + Math.sin(time * .37 + i) * 12;
      const y = noise(i + 200) * h;
      ctx.globalAlpha = .15 + (Math.sin(time * 1.1 + i) + 1) * .2;
      oval(ctx, x, y, 1 + noise(i) * 2.1, .8 + noise(i) * 1.4, '#f3d499');
    }
    ctx.globalAlpha = 1;
  }

  function event({ kind, label, x, y }) {
    const color = effectsStyle[kind];
    labels.push({ x: (x + .5) * CELL, y: y * CELL + 10, life: 1.05, label, color });
    if (kind === 'hint' || reduced.matches) return;
    const count = kind === 'win' ? 44 : 12;
    for (let i = 0; i < count; i++) {
      particles.push({
        x: (x + .5) * CELL, y: (y + .52) * CELL,
        vx: (Math.random() - .5) * 145, vy: -25 - Math.random() * 95,
        life: .4 + Math.random() * .48, size: 1.8 + Math.random() * 3.4, color,
      });
    }
    shake = kind === 'loss' || kind === 'win' ? 6 : kind === 'thorn' ? 4 : 1.4;
  }

  function effects(dt) {
    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 130 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 3.4));
      sparkle(ctx, p.x, p.y, p.size, p.color);
    }
    particles = particles.filter(p => p.life > 0);
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    for (const label of labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      const y = label.y - (1.05 - label.life) * 31;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.strokeStyle = '#25352d';
      ctx.fillStyle = label.color;
      ctx.strokeText(label.label, label.x, y);
      ctx.fillText(label.label, label.x, y);
    }
    labels = labels.filter(label => label.life > 0);
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt, hover) {
    const palette = PALETTES[game.level.biome];
    const artTime = reduced.matches ? 0 : time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    backdrop(game, artTime);
    shake = Math.max(0, shake - dt * 22);
    ctx.save();
    ctx.translate(bounds.x + Math.sin(time * 65) * shake, bounds.y + Math.cos(time * 47) * shake * .5);
    ctx.scale(bounds.scale, bounds.scale);

    ctx.shadowColor = '#0d1c16bf';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 22;
    rounded(ctx, -14, -14, WIDTH + 28, HEIGHT + 41, 22, palette.rim);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    rounded(ctx, -12, -13, WIDTH + 24, HEIGHT + 31, 19,
      gradient(ctx, -13, HEIGHT + 31, '#b2a477', '#534c38'), '#d9c58a82');
    rounded(ctx, -6, -6, WIDTH + 12, HEIGHT + 13, 13, '#253d35', '#302e24');

    for (let i = 0; i < game.tiles.length; i++) {
      const x = i % GRID.columns * CELL;
      const y = Math.floor(i / GRID.columns) * CELL;
      if (game.tiles[i] === '~') water(ctx, palette, x, y, artTime, i);
      else tileFace(ctx, palette, x, y, i + game.index * 91);
    }
    if (game.phase === 'playing') {
      for (const [i, point] of game.route.entries()) {
        oval(ctx, (point.x + .5) * CELL, (point.y + .73) * CELL, i === game.route.length - 1 ? 4 : 2.4, 2, '#ffe4a1b8');
      }
      if (hover) rounded(ctx, hover.x * CELL + 4, hover.y * CELL + 4, CELL - 8, CELL - 8, 7, '#ffeaa31e', '#ffe4a1a3');
    }
    for (let i = 0; i < game.tiles.length; i++) {
      const tile = game.tiles[i];
      const x = (i % GRID.columns + .5) * CELL;
      const y = (Math.floor(i / GRID.columns) + .55) * CELL;
      ctx.save();
      ctx.translate(x, y);
      if (tile === 'W') timber(ctx);
      if (tile === 'R') stone(ctx);
      if (tile === 'B') berries(ctx);
      if (tile === '^') briars(ctx);
      if (tile === 'H') shelter(ctx, game.phase === 'win', game.wood >= game.level.wood && game.stone >= game.level.stone, artTime);
      if (tile === 'W' || tile === 'R' || tile === 'B') {
        const pulse = (Math.sin(artTime * 2.8 + i) + 1) / 2;
        sparkle(ctx, 15 + pulse * 6, -17 - pulse * 4, 2 + pulse * 3, palette.glow);
      }
      ctx.restore();
    }

    const travel = game.phase === 'win' || game.phase === 'loss' ? 1 : 1 - game.motion / RULES.moveSeconds;
    const ease = 1 - (1 - travel) ** 2;
    const px = (game.fromX + (game.x - game.fromX) * ease + .5) * CELL;
    const py = (game.fromY + (game.y - game.fromY) * ease + .58) * CELL;
    if (game.phase !== 'win') beardie(ctx, px, py, artTime, game.motion > 0);
    pine(ctx, -2, 19, .66, palette.light);
    pine(ctx, WIDTH - 12, 13, .78, palette.light);
    pine(ctx, WIDTH + 4, 25, .54, palette.grass);
    pine(ctx, -6, HEIGHT + 15, .74, palette.light);
    rounded(ctx, WIDTH * .42, HEIGHT + 13, WIDTH * .16, 3, 1.5, '#d0b88388');
    effects(dt);
    ctx.restore();
  }

  function cellAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((clientX - rect.left - bounds.x) / (bounds.scale * CELL));
    const y = Math.floor((clientY - rect.top - bounds.y) / (bounds.scale * CELL));
    return x >= 0 && x < GRID.columns && y >= 0 && y < GRID.rows ? { x, y } : null;
  }

  return { resize, draw, cellAt, event, clearEffects() { particles = []; labels = []; shake = 0; } };
}
