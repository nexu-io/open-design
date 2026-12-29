import { COLORS, RULES, WORLD } from './config.js';
import { clamp } from './game.js';

const { width: W, height: H, lanes } = WORLD;
const TAU = Math.PI * 2;
const paths = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function path(shape) {
  if (!paths.has(shape)) paths.set(shape, new Path2D(shape));
  return paths.get(shape);
}

function fill(ctx, shape, color, outline) {
  const geometry = path(shape);
  ctx.fillStyle = color;
  ctx.fill(geometry);
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = outline;
    ctx.stroke(geometry);
  }
}

function oval(ctx, x, y, rx, ry, color, tilt = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function vertical(ctx, start, end, ...colors) {
  const gradient = ctx.createLinearGradient(0, start, 0, end);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function fern(ctx, x, y, size, rotation, front, seed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(size, size);
  const color = front
    ? vertical(ctx, -65, 6, '#62936a', '#286352', '#123e36')
    : vertical(ctx, -65, 6, '#385f55', '#1e4943', '#152f31');
  ctx.strokeStyle = front ? '#73a471' : '#315b50';
  ctx.lineWidth = 1.3;
  ctx.stroke(path('M0 3 Q-5 -26 7 -68'));
  for (let index = 0; index < 7; index++) {
    const rise = index * 7;
    const spread = (22 + Math.sin(index) * 4) * (1 - index * 0.095);
    ctx.save();
    ctx.translate(index * 0.6 - 1, -12 - rise);
    ctx.scale(seed, 1);
    fill(ctx, `M0 3 Q${spread * .45} -13 ${spread} -10 Q${spread * .75} 3 0 3`, color);
    fill(ctx, `M0 3 Q-${spread * .51} -10 -${spread} -6 Q-${spread * .81} 5 0 3`, color);
    ctx.restore();
  }
  ctx.restore();
}

function stone(ctx, x, y, size, moss) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  oval(ctx, 0, 3, 21, 7, '#091c20aa');
  fill(ctx, 'M-20 0 -15 -9 -5 -16 11 -12 20 -3 14 3 -11 4Z', '#354d4a', '#182f31');
  fill(ctx, 'M-15 -9 -5 -16 11 -12 14 -7 -4 -5Z', moss ? '#69926b' : '#738776');
  fill(ctx, 'M-19 0 -9 -5 0 -3 5 3 -11 4Z', '#465e56');
  ctx.restore();
}

function canopy(ctx, flip) {
  ctx.save();
  if (flip) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  fill(ctx, 'M0 0H102Q49 23 31 76Q13 142 0 245Z', '#0c282be0');
  fill(ctx, 'M0 13Q50 23 75 64Q32 53 0 78ZM0 74Q49 75 77 105Q29 106 0 152Z', '#173e3b');
  for (let i = 0; i < 9; i++) fern(ctx, 2 + (i % 3) * 11, 19 + i * 18, 0.56 + (i % 3) * 0.19, 0.85 + i * 0.14, false, i % 2 ? 1 : -1);
  ctx.restore();
}

function scene(ctx, image, hue, title) {
  ctx.fillStyle = vertical(ctx, 0, H, '#192f43', '#c28359', '#1d4e48', '#0a2427');
  ctx.fillRect(0, 0, W, H);
  if (image.complete && image.naturalWidth) {
    const factor = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * factor;
    const h = image.naturalHeight * factor;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.fillStyle = vertical(ctx, 0, H, '#0d232f22', '#19434229', '#102c30bb', '#081d24');
  ctx.fillRect(0, 0, W, H);
  glow(ctx, 227, 319, 224, '#ffb86c67');
  glow(ctx, 240, 267, 170, '#e6935055');
  fill(ctx, 'M0 302 30 271 52 281 84 251 104 255 119 285 160 284 185 307 237 325 302 294 336 288 360 250 377 252 410 276 450 254V800H0Z', '#233e40a6');
  fill(ctx, 'M0 349 34 315 75 326 104 308 151 349 202 345 262 368 314 334 366 312 395 319 450 289V800H0Z', vertical(ctx, 305, 760, '#365849', '#204841', '#113330'));
  if (title) {
    fill(ctx, 'M0 528Q82 508 138 532Q198 550 259 551Q323 547 450 506V800H0Z', vertical(ctx, 513, 785, '#41614f', '#1c443c', '#0b2827'));
    fill(ctx, 'M34 590 Q107 531 223 544 Q364 519 429 598 L399 635 48 630Z', '#58755a');
    fill(ctx, 'M48 616 95 580 166 582 207 565 273 572 318 559 391 586 407 621 354 652 126 647Z', vertical(ctx, 559, 652, '#8a9471', '#4b6555', '#263f3c'), '#233f3e');
    fill(ctx, 'M51 620 134 637 264 638 351 623 405 613 385 641 344 655 139 658 83 642Z', '#293f3e');
  } else {
    fill(ctx, 'M0 198 Q84 158 148 175 Q210 192 289 172 Q386 152 450 209 V690 H0Z', vertical(ctx, 156, 690, hue, '#355e50', '#173c38'));
    for (let i = 0; i < lanes.length; i++) {
      const x = lanes[i];
      ctx.save();
      ctx.translate(x, 0);
      fill(ctx, 'M-39 184 Q-56 362 -44 611 L44 611 Q56 366 39 184Z', vertical(ctx, 183, 620, '#937a5c', '#7e785a', '#5d6953'), '#3a5448');
      fill(ctx, 'M-34 186 Q-45 359 -38 602 L38 602 Q45 360 34 186Z', vertical(ctx, 180, 609, '#b3936b', '#8b7d5f', '#67765a'));
      for (let j = 0; j < 9; j++) {
        const y = 212 + j * 44;
        oval(ctx, Math.cos(j * 7 + i) * 27, y, 5 + (j % 3) * 3, 1.8, '#4b574566', -.13);
        oval(ctx, Math.sin(j * 5 + i) * 28, y + 11, 3.5, 1.4, '#edd29b68');
      }
      ctx.restore();
    }
    for (let i = 0; i < 19; i++) {
      const x = [23, 164, 285, 424][i % 4] + Math.sin(i * 8.1) * 10;
      const y = 214 + ((i * 97) % 390);
      stone(ctx, x, y, .38 + (i % 3) * .19, i % 3 !== 0);
    }
  }
  canopy(ctx, false);
  canopy(ctx, true);
  for (let i = 0; i < 27; i++) {
    const edge = i % 2;
    const x = edge ? W - (i * 17 % 86) : i * 17 % 86;
    const y = title ? 355 + i * 13 : 278 + i * 15;
    fern(ctx, x, y, .42 + (i % 5) * .22, (edge ? -1 : 1) * (.3 + (i % 7) * .16), i % 3 !== 0, edge ? -1 : 1);
    if (i % 3 === 0) stone(ctx, x, y + 6, .45 + (i % 5) * .14, true);
  }
  const vignette = ctx.createRadialGradient(225, 390, 196, 225, 390, 485);
  vignette.addColorStop(0, 'transparent');
  vignette.addColorStop(1, '#06191edb');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

const dinoShapes = {
  raptor: {
    rear: 'M-3 -18Q10 -16 8 -6L3 5 16 7 17 11 1 12-1 7-3 -2-11 -7Z',
    body: 'M-9 -24Q0 -28 9 -26L14 -34 23 -32 23 -17Q20 -9 12 -8Q1 -1 -14 -9Q-28 -12 -48 -28Q-40 -28 -29 -25L-17 -25Z',
    belly: 'M-25 -19Q-7 -12 3 -20Q12 -24 22 -25L23 -17Q19 -9 12 -8Q1 -1 -14 -9Z',
    head: 'M7 -32Q10 -49 25 -53Q39 -53 44 -43L48 -39 47 -32Q42 -25 32 -23L20 -17Q10 -19 7 -26Z',
    jaw: 'M18 -30Q30 -28 45 -37L48 -34Q44 -25 34 -24L23 -19Z',
    leg: 'M-13 -19Q-4 -25 4 -17Q7 -11 1 -6L-9 1 -9 5 2 6 6 10 -12 12 -16 8 -16 2 -11 -7Z',
    arm: 'M15 -21Q22 -21 24 -15L31 -17 34 -14 31 -11 21 -10 17 -13Z',
    stripe: 'M-26 -24Q-23 -18 -18 -15L-19 -25ZM-13 -26Q-8 -19 -3 -17L-4 -27ZM2 -27Q8 -24 10 -21L11 -30Z',
    eye: [29, -40], scale: 1
  },
  trike: {
    rear: 'M7 -21 24 -18 23 1 28 5 27 10 14 10 10 3Z M-30 -20 -16 -20 -16 4 -11 6 -12 10-25 11 -30 5Z',
    body: 'M-43 -21Q-36 -23 -29 -32Q-20 -40 -1 -36Q15 -37 28 -26L32 -13Q22 -2 -2 -5Q-20 -2 -36 -14L-53 -11Z',
    belly: 'M-39 -17Q-10 -10 27 -19L32 -13Q22 -2 -2 -5Q-20 -2 -36 -14Z',
    head: 'M13 -22Q9 -31 11 -39L8 -46 17 -46 20 -55 27 -50 34 -55 37 -47 47 -50 46 -41Q58 -37 51 -24L56 -17 54 -11 38 -8 25 -14Z',
    jaw: 'M39 -18 51 -20 56 -17 54 -11 40 -9 37 -12Z',
    leg: 'M-26 -18Q-18 -24 -10 -18L-12 -4 -9 4 -4 6 -5 11 -21 12 -24 6Z M9 -18Q17 -23 25 -17L23 -3 23 4 30 6 29 11 13 12 9 7Z',
    arm: '',
    stripe: 'M-31 -30Q-28 -25 -24 -20L-22 -35ZM-17 -37Q-13 -28 -8 -24L-7 -37ZM-1 -36Q4 -28 8 -26L8 -35Z',
    eye: [41, -27], scale: 1.09
  },
  spitter: {
    rear: 'M-6 -22 8 -24 13 -13 10 0 18 5 17 9 5 10 2 5 2 -7 -6 -12Z',
    body: 'M-56 -30Q-44 -34 -33 -28L-22 -23Q-12 -33 7 -27L15 -24 22 -45 32 -42 28 -14Q21 -4 9 -9Q-6 -4 -20 -11L-35 -23Q-45 -32 -56 -30Z',
    belly: 'M-32 -24Q-5 -14 12 -19L24 -43 29 -36 25 -18Q20 -6 9 -9Q-6 -4 -20 -11Z',
    head: 'M16 -37Q8 -39 12 -47L11 -53 18 -51 24 -61 31 -54 39 -58 40 -51 53 -52 50 -44 58 -38 49 -32 40 -29 31 -30 24 -29Z',
    jaw: 'M31 -39Q41 -35 54 -42L58 -38 49 -32 40 -29 34 -31Z',
    leg: 'M-12 -22Q-3 -24 6 -16L2 -9 -9 -2 -9 4 -2 6 0 10 -12 12 -16 7 -16 -1 -10 -10Z',
    arm: 'M16 -22Q22 -21 23 -14L29 -14 32 -10 26 -8 19 -11Z',
    stripe: 'M-32 -27 -25 -25 -19 -16 -25 -20ZM-17 -27 -8 -30 -4 -20 -10 -21ZM2 -28 10 -27 10 -19 5 -21Z',
    eye: [38, -43], scale: .95
  }
};

export function paintDino(ctx, breed, palette, x, y, scale = 1, direction = 1, options = {}) {
  const { clock = 0, moving = false, strike = 0, rank = 1, flash = 0 } = options;
  const shape = dinoShapes[breed];
  const stride = moving && !reducedMotion ? Math.sin(clock * 18) : 0;
  const lift = moving ? -Math.abs(stride) * 3 : Math.sin(clock * 3) * .85;
  const size = scale * shape.scale * (1 + (rank - 1) * .08);
  oval(ctx, x, y + size * 9, 34 * size, 8.5 * size, '#08222155');
  oval(ctx, x, y + size * 9, 23 * size, 5 * size, '#06171464');
  ctx.save();
  ctx.translate(x + direction * strike * 22 * scale, y + lift * size);
  ctx.scale(size * direction, size);
  const skin = vertical(ctx, -52, -4, palette.light, palette.body, palette.dark);
  const face = vertical(ctx, -59, -18, palette.light, palette.body, palette.dark);
  const limb = vertical(ctx, -25, 11, palette.body, palette.dark, palette.body);
  ctx.save();
  ctx.translate(-stride * 3, 0);
  fill(ctx, shape.rear, palette.dark, '#172e2d');
  ctx.restore();
  fill(ctx, shape.body, skin, '#172e2d');
  fill(ctx, shape.belly, vertical(ctx, -32, -5, palette.belly + 'c2', palette.body));
  fill(ctx, shape.stripe, palette.dark + 'c7');
  if (breed === 'spitter') {
    fill(ctx, 'M17 -39 13 -50 22 -47 25 -57 31 -49 38 -54 38 -45 48 -47 45 -39 36 -34Z',
      vertical(ctx, -59, -33, palette.trim, '#b96c4b'), '#243c34');
  }
  if (breed === 'trike') {
    fill(ctx, shape.head, face, '#182e2c');
    fill(ctx, 'M16 -28 16 -43 24 -43 27 -50 34 -44 41 -46 39 -34 32 -24Z', vertical(ctx, -50, -23, palette.trim, palette.body));
  } else {
    fill(ctx, shape.head, flash > 0 ? vertical(ctx, -55, -18, '#fff2b7', palette.body) : face, '#172e2d');
  }
  fill(ctx, shape.jaw, vertical(ctx, -41, -9, palette.dark, palette.belly, palette.body), '#263831');
  if (breed === 'raptor') {
    fill(ctx, 'M12 -43 12 -53 21 -48 21 -57 30 -52 34 -53 37 -49Z', palette.trim, '#314737');
    fill(ctx, 'M32 -30 35 -34 38 -33 37 -29ZM40 -33 43 -36 44 -33Z', '#fff1cc');
    oval(ctx, 43, -41, 2.2, 1.3, '#244638', -.3);
  }
  if (breed === 'trike') {
    fill(ctx, 'M28 -29 Q34 -41 49 -45L42 -35 38 -27Z M44 -21Q50 -31 60 -31L54 -22 51 -18Z',
      vertical(ctx, -46, -17, '#fff8d6', palette.belly, '#ad8767'), '#4c5542');
  }
  const [ex, ey] = shape.eye;
  oval(ctx, ex - .2, ey + 1.1, 7, 5, palette.dark, -.28);
  oval(ctx, ex + 1.7, ey + .5, 4.6, 3.4, '#ffdc84', -.24);
  oval(ctx, ex + 2.7, ey + .4, 1.4, 2.8, '#122a2a');
  oval(ctx, ex + 1.7, ey - .8, 1.15, 1, '#fffbde');
  fill(ctx, `M${ex - 7} ${ey - 2}Q${ex - 3} ${ey - 8} ${ex + 6} ${ey - 4}Q${ex} ${ey - 5} ${ex - 7} ${ey - 2}Z`, palette.light);
  ctx.save();
  ctx.translate(stride * 4, 0);
  fill(ctx, shape.leg, limb, '#172e2d');
  ctx.restore();
  if (shape.arm) fill(ctx, shape.arm, limb, '#263d32');
  for (let i = 0; i < 6; i++) oval(ctx, -25 + i * 5.6, -23 + Math.sin(i * 3) * 3, 1.45, .68, palette.light + 'ab', -.24);
  if (rank > 1) {
    fill(ctx, 'M-10 -24 -3 -30 8 -27 10 -14 1 -10 -9 -13Z', vertical(ctx, -30, -10, '#fff1b1', '#e5a656', '#854a46'), '#4e4841');
    fill(ctx, 'M-3 -23 2 -27 7 -22 3 -16 -2 -17Z', rank === 3 ? '#edffe6' : '#b4f0b7');
  }
  ctx.restore();
}

function fortress(ctx, y, side, health, time) {
  const ally = side === 1;
  const trim = ally ? '#8aefbc' : '#ff9b7c';
  ctx.save();
  ctx.translate(W / 2, y);
  oval(ctx, 0, 11, 166, 24, '#122b29a6');
  for (let index = -1; index <= 1; index++) {
    ctx.save();
    ctx.translate(index * 121, Math.abs(index) * 5);
    const pillar = vertical(ctx, -53, 8, '#b9a681', '#706b58', '#364d44');
    fill(ctx, 'M-48 7 -47 -3 -36 -10 -27 -9 -23 -27 -28 -37 -18 -54 -8 -57 -2 -50 8 -56 19 -51 29 -36 24 -24 28 -9 39 -6 46 6 24 12-28 11Z', pillar, '#3b5148');
    fill(ctx, 'M-49 0 -33 -10 -24 -8 -15 -15 13 -14 24 -8 36 -9 48 2 39 10 -38 11Z', '#788169', '#3a5146');
    fill(ctx, 'M-25 -29 -19 -42 -10 -37 -5 -25 6 -26 11 -38 21 -42 26 -30 18 -17 -17 -16Z', '#32473f');
    fill(ctx, 'M-13 -36 -9 -35 -6 -29 -12 -30Z M10 -34 16 -37 15 -30 9 -28Z', trim);
    fill(ctx, 'M-8 -45 0 -53 8 -45 0 -36Z', vertical(ctx, -52, -36, '#fff2be', trim, ally ? '#369171' : '#b9534c'));
    if (index === 0) {
      const flare = .83 + Math.sin(time * 3) * .12;
      glow(ctx, 0, -44, 23 * flare, trim + '65');
      fill(ctx, 'M-5 -16 0 -20 5 -16 0 -9Z', trim);
    }
    ctx.restore();
  }
  const edge = ally ? '#203a31' : '#492e35';
  oval(ctx, 0, 21, 43, 8, edge);
  ctx.fillStyle = '#101f22';
  ctx.fillRect(-33, 18, 66, 5);
  ctx.fillStyle = trim;
  ctx.fillRect(-33, 18, 66 * clamp(health, 0, 1), 5);
  ctx.restore();
}

function hero(ctx, time) {
  glow(ctx, 238, 452, 167, '#f0aa6965');
  glow(ctx, 219, 514, 114, '#c9ef9c36');
  const ring = ctx.createLinearGradient(70, 500, 355, 572);
  ring.addColorStop(0, '#f8ca7b00');
  ring.addColorStop(.5, '#f8ca7b9a');
  ring.addColorStop(1, '#f8ca7b00');
  ctx.strokeStyle = ring;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.ellipse(220, 536, 164, 44, -.075, 0, TAU);
  ctx.stroke();
  paintDino(ctx, 'spitter', { light: '#a3dedd', body: '#509caa', dark: '#245c72', belly: '#f7d491', trim: '#dfaa82' },
    343, 514, 1.55, -1, { clock: time + 3 });
  paintDino(ctx, 'trike', { light: '#ffce92', body: '#b97052', dark: '#784650', belly: '#ffe0a8', trim: '#f1b56f' },
    105, 546, 1.45, 1, { clock: time + 1 });
  paintDino(ctx, 'raptor', COLORS.ally, 209, 538, 2.53, 1, { clock: time, rank: 2 });
  fern(ctx, 31, 574, 1.17, .59, true, 1);
  fern(ctx, 414, 568, 1.16, -.69, true, -1);
}

function laneReticle(ctx, lane, time) {
  const x = lanes[lane];
  const fade = vertical(ctx, 196, 572, '#b9efb000', '#b9efb058', '#d8f5bdc9');
  ctx.fillStyle = vertical(ctx, 197, 570, '#c6ffc000', '#d2ffb42b', '#c6ffc045');
  ctx.fillRect(x - 37, 197, 74, 371);
  ctx.strokeStyle = fade;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 8]);
  ctx.lineDashOffset = reducedMotion ? 0 : -time * 13;
  ctx.strokeRect(x - 37, 197, 74, 371);
  ctx.setLineDash([]);
  glow(ctx, x, 554, 39, '#cdff973d');
  oval(ctx, x, 560, 24, 9, '#133b37d8');
  ctx.save();
  ctx.translate(x, 557);
  fill(ctx, 'M0 -7 9 0 5 0 5 5 -5 5 -5 0 -9 0Z', COLORS.mint);
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  backdrop.width = W * 2;
  backdrop.height = H * 2;
  const background = backdrop.getContext('2d');
  background.scale(2, 2);
  const image = new Image();
  image.src = './assets/bg.jpg';
  let cache = '';
  let particles = [];
  let labels = [];
  let effects = [];
  let shake = 0;
  let clock = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  function event(kind, data = {}) {
    if (kind === 'start' || kind === 'menu') {
      particles = [];
      labels = [];
      effects = [];
      shake = 0;
      return;
    }
    const x = lanes[data.lane] ?? 225;
    const y = data.y ?? WORLD.south - 23;
    const color = data.side === -1 ? COLORS.coral : COLORS.mint;
    if (kind === 'score') {
      labels.push({ x, y: y - 34, age: 0, life: .92, text: data.combo > 1 ? `+${data.points}  ×${data.combo}` : `+${data.points}`, color: COLORS.gold });
    }
    if (kind === 'wave') {
      labels.push({ x: 225, y: 242, age: 0, life: 1.75, text: `RAID ${data.wave}`, color: COLORS.coral });
    }
    if (kind === 'shot') effects.push({ kind, x, y: y - 21, end: data.end - 15, color, age: 0, life: .19 });
    if (kind === 'roar') {
      effects.push({ kind, x, age: 0, life: .69, color: COLORS.gold });
      labels.push({ x, y: 343, age: 0, life: 1, text: 'PRIMAL ROAR', color: COLORS.gold });
      shake = 8;
    }
    const count = ({ hit: 6, fall: 15, deploy: 13, fort: 13, roar: 25, evolve: 22 })[kind] ?? 0;
    if (!count) return;
    if (kind === 'fort') shake = Math.max(shake, 3.3);
    if (kind === 'deploy' || kind === 'evolve') effects.push({ kind: 'ripple', x, y, age: 0, life: .47, color });
    for (let i = 0; i < (reducedMotion ? Math.min(4, count) : count); i++) {
      const angle = Math.random() * TAU;
      const speed = 28 + Math.random() * 104;
      particles.push({ x: x + Math.random() * 17 - 8, y: (kind === 'roar' ? 218 + Math.random() * 319 : y) - 8,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 28, size: 1.4 + Math.random() * 3.1,
        life: .22 + Math.random() * .44, age: 0, color: i % 3 ? color : COLORS.gold });
    }
    if (particles.length > 390) particles = particles.slice(-390);
  }

  function render(state, dt) {
    if (state.phase !== 'paused') clock += dt;
    const title = state.phase === 'title';
    const key = `${title}:${state.stage.hue}:${image.naturalWidth}`;
    if (cache !== key) {
      scene(background, image, state.stage.hue, title);
      cache = key;
    }
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(backdrop, 0, 0, W, H);
    const visualDt = state.phase === 'paused' ? 0 : dt;
    shake *= Math.max(0, 1 - visualDt * 9);
    ctx.save();
    if (!reducedMotion && shake > .15) ctx.translate(Math.sin(clock * 151) * shake, Math.cos(clock * 118) * shake * .53);
    if (title) hero(ctx, reducedMotion ? 0 : clock);
    else {
      laneReticle(ctx, state.lane, clock);
      fortress(ctx, WORLD.north, -1, state.rival / state.stage.fort, clock);
      fortress(ctx, WORLD.south, 1, state.home / RULES.fortress, clock);
      for (const unit of [...state.units].sort((a, b) => a.y - b.y)) {
        const x = lanes[unit.lane] + (unit.side === 1 ? -4 : 5) + (unit.id % 3 - 1) * 5;
        const scale = .46 + (unit.y - 180) * .00044;
        const palette = unit.side === 1 ? COLORS.ally : COLORS.rival;
        paintDino(ctx, unit.breed, palette, x, unit.y, scale, unit.side === 1 ? 1 : -1,
          { ...unit, clock: reducedMotion ? 0 : clock + unit.id * .71 });
        if (unit.hp < unit.maxHp) {
          ctx.fillStyle = '#122726';
          ctx.fillRect(x - 15, unit.y - 44, 30, 4);
          ctx.fillStyle = palette.light;
          ctx.fillRect(x - 14, unit.y - 43, 28 * unit.hp / unit.maxHp, 2);
        }
      }
    }

    for (let i = 0; i < (reducedMotion ? 10 : 30); i++) {
      const x = (i * 89.79 + Math.sin(clock * .47 + i) * 25 + W) % W;
      const y = 145 + (i * 47.9 + 520 - (clock * (5 + i % 4) % 520)) % 520;
      const pulse = .18 + (Math.sin(clock * 1.9 + i * 2) + 1) * .22;
      ctx.globalAlpha = pulse;
      oval(ctx, x, y, i % 3 ? 1.05 : 2.05, i % 3 ? 1.05 : 2.05, i % 4 ? '#ffda8c' : '#baf7be');
      if (i % 6 === 0) glow(ctx, x, y, 7, '#ffdf91aa');
    }
    ctx.globalAlpha = 1;
    if (!title) drawEffects(visualDt);
    ctx.restore();
  }

  function drawEffects(dt) {
    effects = effects.filter(effect => {
      effect.age += dt;
      const progress = effect.age / effect.life;
      if (progress >= 1) return false;
      ctx.globalAlpha = 1 - progress;
      if (effect.kind === 'roar') {
        const y = 576 - progress * 403;
        const beam = vertical(ctx, y - 57, y + 56, 'transparent', '#ffe394c7', '#fff5bf', 'transparent');
        ctx.fillStyle = beam;
        ctx.fillRect(effect.x - 42, y - 57, 84, 113);
        glow(ctx, effect.x, y, 77, '#ffd875bf');
        oval(ctx, effect.x, y, 37, 4.5, '#fff8d7');
      } else if (effect.kind === 'shot') {
        const y = effect.y + (effect.end - effect.y) * progress;
        glow(ctx, effect.x, y, 10, effect.color);
        oval(ctx, effect.x, y, 2.9, 5.8, '#ebffc5');
      } else {
        ctx.strokeStyle = effect.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(effect.x, effect.y, 5 + progress * 31, 3 + progress * 10, 0, 0, TAU);
        ctx.stroke();
      }
      return true;
    });
    particles = particles.filter(particle => {
      particle.age += dt;
      if (particle.age >= particle.life) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 145 * dt;
      ctx.globalAlpha = 1 - particle.age / particle.life;
      oval(ctx, particle.x, particle.y, particle.size, particle.size * .65, particle.color);
      return true;
    });
    labels = labels.filter(label => {
      label.age += dt;
      if (label.age >= label.life) return false;
      ctx.globalAlpha = Math.min(1, (label.life - label.age) * 3);
      const y = label.y - label.age * (reducedMotion ? 0 : 22);
      ctx.font = '900 16px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#15302c';
      ctx.strokeText(label.text, label.x, y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, y);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  resize();
  new ResizeObserver(resize).observe(canvas);
  return { render, event };
}
