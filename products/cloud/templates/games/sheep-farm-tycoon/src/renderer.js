import { FARM, PALETTE as P, SPOTS, VIEW } from './config.js';

const TAU = Math.PI * 2;
const { width: W, height: H } = VIEW;
const ANCHORS = [
  [124, 307], [182, 327], [226, 289], [91, 355], [171, 373],
  [237, 341], [132, 393], [208, 407], [262, 309], [63, 319],
  [239, 386], [146, 279], [197, 282],
];

function oval(ctx, x, y, rx, ry, color, tilt = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
  ctx.fill();
}

function box(ctx, x, y, w, h, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function polygon(ctx, points, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function shade(ctx, y, height, top, bottom) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

function seeded(index) {
  const value = Math.sin(91.71 + index * 72.24) * 43758.5453;
  return value - Math.floor(value);
}

function flower(ctx, x, y, size, pink) {
  line(ctx, [[x - 4 * size, y + 9 * size], [x, y]], '#548245', 1.2 * size);
  oval(ctx, x - 2 * size, y + 5 * size, 3 * size, 1.2 * size, '#64964d', -.6);
  for (let petal = 0; petal < 5; petal++) {
    const a = petal * TAU / 5;
    oval(ctx, x + Math.cos(a) * 2.2 * size, y + Math.sin(a) * 2.2 * size,
      1.65 * size, 1.65 * size, pink ? '#ffc7b2' : '#fff7cf');
  }
  oval(ctx, x, y, 1.2 * size, 1.2 * size, '#e9a743');
}

function tree(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 4, 0, 24, 7, P.shadow);
  line(ctx, [[-2, 0], [0, -31]], '#81563d', 6);
  line(ctx, [[0, -18], [11, -29]], '#a4764d', 3);
  const leaves = shade(ctx, -60, 50, '#dfeb86', '#538954');
  oval(ctx, 0, -34, 26, 21, '#4c8253', -.35);
  oval(ctx, -11, -38, 19, 16, leaves, -.45);
  oval(ctx, 8, -44, 20, 19, leaves, .25);
  oval(ctx, -3, -52, 15, 11, leaves);
  oval(ctx, -8, -54, 9, 3, '#eef1a4', -.3);
  oval(ctx, 17, -44, 3, 2, '#e9ed9d');
  ctx.restore();
}

function island(ctx, dy, fill) {
  ctx.save();
  ctx.translate(0, dy);
  ctx.beginPath();
  ctx.moveTo(47, 244);
  ctx.bezierCurveTo(107, 205, 256, 205, 323, 239);
  ctx.bezierCurveTo(359, 256, 377, 340, 353, 388);
  ctx.bezierCurveTo(331, 440, 253, 456, 177, 451);
  ctx.bezierCurveTo(97, 447, 37, 427, 25, 383);
  ctx.bezierCurveTo(13, 341, 15, 268, 47, 244);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

function fence(ctx, points) {
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1];
    const [nx, ny] = points[i];
    for (const rail of [8, 15]) {
      line(ctx, [[x, y - rail], [nx, ny - rail]], '#9b6446', 5);
      line(ctx, [[x, y - rail - 1], [nx, ny - rail - 1]], '#eac58a', 3);
    }
  }
  for (const [x, y] of points) {
    oval(ctx, x + 2, y + 1, 5, 2, P.shadow);
    box(ctx, x - 2.7, y - 21, 5.4, 22, 1.8, '#976248');
    box(ctx, x - 2.7, y - 21, 3.8, 20, 1.5, '#f4ce92');
    oval(ctx, x - .4, y - 15, .65, .65, '#886246');
  }
}

function pasture(ctx) {
  oval(ctx, 195, 435, 172, 45, 'rgba(39,76,38,.13)');
  island(ctx, 14, shade(ctx, 266, 204, P.earthTop, P.earthBottom));
  island(ctx, 5, P.grassEdge);
  island(ctx, 0, shade(ctx, 218, 239, P.grassTop, P.grassBottom));

  const sun = ctx.createRadialGradient(105, 237, 4, 105, 237, 136);
  sun.addColorStop(0, 'rgba(255,251,176,.48)');
  sun.addColorStop(1, 'rgba(255,251,176,0)');
  island(ctx, 0, sun);

  ctx.beginPath();
  ctx.moveTo(103, 239);
  ctx.bezierCurveTo(171, 251, 214, 221, 277, 250);
  ctx.bezierCurveTo(350, 289, 279, 309, 299, 363);
  ctx.bezierCurveTo(325, 406, 241, 421, 191, 434);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#719b51';
  ctx.lineWidth = 31;
  ctx.stroke();
  ctx.strokeStyle = shade(ctx, 231, 206, '#f1df96', '#caa56b');
  ctx.lineWidth = 26;
  ctx.stroke();

  for (let i = 0; i < 115; i++) {
    const x = 31 + seeded(i * 3) * 324;
    const y = 239 + seeded(i * 3 + 1) * 199;
    if (((x - 193) / 169) ** 2 + ((y - 332) / 111) ** 2 > .9) continue;
    if (i % 7 === 0) flower(ctx, x, y, .63 + seeded(i + 8) * .28, i % 2);
    else oval(ctx, x, y, 1.1 + seeded(i * 3 + 2) * 2.7, .65, i % 3 ? '#a8c96a' : '#799f55', -.4);
  }

  tree(ctx, 39, 264, .88);
  tree(ctx, 340, 272, .9);
  tree(ctx, 351, 285, .58);
  tree(ctx, 54, 389, .67);
  fence(ctx, [[56, 284], [77, 278], [100, 273], [124, 270]]);
  fence(ctx, [[62, 402], [82, 414], [106, 423], [133, 428], [159, 430]]);
  fence(ctx, [[223, 436], [250, 433], [274, 427], [296, 418], [315, 405]]);
  for (const [x, y] of [[27, 349], [46, 369], [336, 386], [340, 366], [309, 417], [78, 426]]) {
    flower(ctx, x, y, 1, (x + y) % 2);
    flower(ctx, x + 8, y - 5, .7, x % 2);
  }
}

function building(ctx, x, y, kind, level) {
  const barn = kind === 'barn';
  const roof = barn ? ['#faaa75', '#ec765a', '#ab4e46'] : ['#b5eee0', '#69adad', '#396f82'];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(barn ? 1.12 : .98, barn ? 1.12 : .98);
  oval(ctx, 7, 1, 44, 11, P.shadow);
  if (barn && level > 1) {
    oval(ctx, 42, 1, 20 + level * 2, 7, P.shadow);
    box(ctx, 31, -24, 16 + level * 4, 24, 2, '#c69669');
    polygon(ctx, [[29, -25], [38, -39], [47 + level * 4, -27], [46 + level * 4, -22]],
      shade(ctx, -38, 17, roof[0], roof[2]));
    box(ctx, 45, -18, 5 + level, 14, 1.5, '#8f6048');
    line(ctx, [[44, -3], [50 + level, -3]], '#e3b180', 2);
  }
  box(ctx, -35, -5, 78, 9, 3, '#a58d61');
  polygon(ctx, [[23, -42], [42, -52], [42, -9], [23, 0]], '#bf9d70');
  polygon(ctx, [[-33, -43], [-6, -66], [25, -42], [25, 0], [-33, 0]],
    shade(ctx, -57, 57, '#fff2c0', '#ddb382'));
  for (const row of [-34, -27, -20, -13, -6]) {
    line(ctx, [[-31, row], [23, row]], 'rgba(153,92,59,.19)', 1);
  }
  polygon(ctx, [[-7, -74], [13, -83], [48, -53], [29, -43]],
    shade(ctx, -82, 40, roof[0], roof[2]));
  polygon(ctx, [[-41, -42], [-8, -75], [29, -43], [24, -37], [-8, -65], [-36, -37]], roof[1]);
  line(ctx, [[-41, -42], [-8, -75], [29, -43]], roof[0], 2.8);
  line(ctx, [[29, -43], [48, -53]], roof[2], 4);
  for (let tile = 0; tile < 4; tile++) {
    const at = 7 * tile;
    line(ctx, [[at - 1, -69 + at * .82], [17 + at, -77 + at * .85]], roof[2], .9);
  }
  box(ctx, -20, -31, 27, 31, [10, 10, 1, 1], '#815342');
  box(ctx, -17, -27, 21, 26, [7, 7, 0, 0], barn ? '#b5644c' : '#548f8a');
  line(ctx, [[-15, -5], [2, -22]], barn ? '#f4ad79' : '#9ecab3', 2.3);
  line(ctx, [[-15, -22], [2, -5]], barn ? '#f4ad79' : '#9ecab3', 2.3);
  box(ctx, 10, -29, 11, 13, 2, '#fff4c8');
  box(ctx, 12, -27, 7, 9, 1, '#6d9289');
  line(ctx, [[15.5, -27], [15.5, -18]], '#f8e1b2', 1);
  if (barn) {
    oval(ctx, -8, -52, 5.5, 5, '#af7258');
    oval(ctx, -8, -53, 3.5, 3.5, '#ffdf9d');
  } else {
    box(ctx, 22, -76, 9, 20, 1.5, '#aa7867');
    box(ctx, 21, -77, 11, 4, 1, '#e5a389');
    box(ctx, 28, -11, 13, 11, 2, '#957e6f');
    box(ctx, 28, -14, 13, 5, 2, '#f5b99f');
    box(ctx, 30, -19, 12, 5, 2, '#aebcdd');
    if (level > 1) box(ctx, 31, -24, 11, 5, 2, '#f4d49a');
    if (level > 2) box(ctx, 33, -29, 9, 5, 2, '#abcbb8');
  }
  for (let i = 1; i < level; i++) oval(ctx, -17 + i * 7, -36, 2, 2, '#ffd474');
  ctx.restore();
}

function market(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  oval(ctx, 7, 3, 39, 11, P.shadow);
  box(ctx, -24, -44, 5, 45, 2, '#9e6345');
  box(ctx, 23, -44, 5, 45, 2, '#9e6345');
  box(ctx, -21, -21, 46, 24, 3, shade(ctx, -24, 28, '#e3ae78', '#9e6248'));
  box(ctx, -27, -24, 56, 6, 2, '#ffe1a0');
  for (let i = 0; i < 7; i++) {
    const x = -30 + i * 9;
    const color = i % 2 ? '#fff0c5' : '#e99063';
    polygon(ctx, [[x + 8, -52], [x + 16, -52], [x + 9, -38], [x, -38]], color);
    box(ctx, x, -39, 9, 7, [0, 0, 3, 3], i % 2 ? '#ead4a5' : '#cc6e51');
  }
  box(ctx, -16, -28, 18, 4, 2, '#98c2b2');
  box(ctx, -13, -32, 14, 4, 2, '#e9b2ac');
  oval(ctx, 16, -27, 6, 3, '#bd7a4b');
  line(ctx, [[12, -13], [21, -13]], '#efc481', 1.5);
  ctx.restore();
}

function sheepStamp(ctx, fleece, shorn) {
  const coat = shade(ctx, -24, 37, shorn ? '#ebd8b7' : fleece, shorn ? '#ae896f' : '#c4ab91');
  const dark = shade(ctx, -10, 26, '#a37763', '#483b3b');
  for (const [x, y] of [[-13, 9], [-6, 11], [8, 10], [14, 7]]) {
    box(ctx, x - 2, y, 4, 8, 1.5, '#634b46');
    box(ctx, x - 2, y + 4.9, 4, 3.1, 1.2, '#3b3434');
  }
  oval(ctx, -4, -3, 19, shorn ? 11 : 15, coat, -.16);
  if (!shorn) {
    for (const [x, y, r] of [[-18, -5, 8], [-14, -13, 8], [-4, -16, 9], [5, -13, 9], [12, -8, 8], [-10, 3, 9], [0, 3, 9]]) {
      oval(ctx, x, y, r, r * .88, coat);
      oval(ctx, x - 1.6, y - 3.8, r * .43, r * .22, 'rgba(255,255,235,.59)', -.3);
    }
  } else {
    oval(ctx, -9, -8, 9, 3, '#edcfa7', -.22);
  }
  oval(ctx, 10, -7, 7, 3.7, dark, .48);
  oval(ctx, 25, -7, 6.4, 3.5, dark, -.44);
  oval(ctx, 26, -7, 3, 1.5, '#bd8c7b', -.42);
  oval(ctx, 18, -2, 11, 10, dark, -.08);
  oval(ctx, 17, -11, 8, 5, coat, -.12);
  oval(ctx, 16, -3, 1.45, 1.95, '#30282a');
  oval(ctx, 24, -3, 1.3, 1.65, '#30282a');
  oval(ctx, 16.4, -3.7, .48, .51, '#fff6d8');
  oval(ctx, 20, 1, 3, 2, '#d2a088');
  oval(ctx, 20.5, .5, 1.2, .7, '#664943');
}

function layer(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  draw(ctx);
  return canvas;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const terrain = layer(W, 500, pasture);
  const sheep = P.fleece.map(tint => [false, true].map(shorn => layer(62, 52, pen => {
    pen.translate(27, 27);
    sheepStamp(pen, tint, shorn);
  })));
  const bursts = [];
  let time = 0;
  let shake = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  function backdrop() {
    ctx.fillStyle = shade(ctx, 0, H, '#83cad7', '#dbe99d');
    ctx.fillRect(0, 0, W, H);
    if (photo.naturalWidth) {
      const fit = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
      const w = photo.naturalWidth * fit;
      const h = photo.naturalHeight * fit;
      ctx.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      oval(ctx, 211, 74, 73, 73, 'rgba(255,246,191,.24)');
      oval(ctx, 83, 624, 230, 126, '#a3c56c', -.18);
      oval(ctx, 323, 640, 218, 132, '#7aa960', .28);
    }
    const glow = ctx.createRadialGradient(214, 151, 10, 214, 151, 219);
    glow.addColorStop(0, 'rgba(255,249,212,.32)');
    glow.addColorStop(1, 'rgba(255,249,212,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  function drawFlock(state) {
    const flock = state.sheep.map((cooldown, i) => {
      const [x, y] = ANCHORS[i];
      const step = time * 1.35 + i * 2.4;
      return { i, cooldown, x: x + Math.sin(step) * 7, y: y + Math.cos(step * .61) * 4, step };
    }).sort((a, b) => a.y - b.y);
    for (const member of flock) {
      const { i, x, y, step, cooldown } = member;
      const bob = Math.sin(step * 2) * 1.5;
      oval(ctx, x, y + 12, 22, 6, P.shadow, -.16);
      ctx.save();
      ctx.translate(x, y + bob);
      const direction = i % 3 === 0 ? -1 : 1;
      const scale = .84 + (y - 270) * .0014;
      ctx.scale(direction * scale, scale);
      ctx.drawImage(sheep[i % sheep.length][cooldown > 0 ? 1 : 0], -27, -27, 62, 52);
      ctx.restore();
      if (cooldown > 0) {
        box(ctx, x - 12, y - 26, 24, 3, 1.5, '#6f9354');
        box(ctx, x - 12, y - 26, 24 * Math.max(.08, 1 - cooldown / FARM.regrowSeconds), 3, 1.5, '#fff2b4');
      }
    }
  }

  function effects(dt) {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const effect = bursts[i];
      effect.age += dt;
      if (effect.age >= effect.life) {
        bursts.splice(i, 1);
        continue;
      }
      const progress = effect.age / effect.life;
      ctx.globalAlpha = Math.min(1, (1 - progress) * 3.3);
      if (effect.text) {
        const y = effect.y - progress * 40;
        ctx.font = '800 ' + (effect.big ? 21 : 15) + 'px system-ui';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#244639';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4;
        ctx.strokeText(effect.text, effect.x, y);
        ctx.fillStyle = effect.color;
        ctx.fillText(effect.text, effect.x, y);
      } else {
        const x = effect.x + effect.vx * effect.age;
        const y = effect.y + effect.vy * effect.age + 55 * effect.age ** 2;
        oval(ctx, x, y, effect.size, effect.size * .7, effect.color, effect.age * 6);
      }
    }
    ctx.globalAlpha = 1;
  }

  function render(state, dt) {
    time += dt;
    shake = Math.max(0, shake - dt * 15);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    backdrop();
    ctx.save();
    ctx.translate(Math.sin(time * 88) * shake, Math.cos(time * 69) * shake * .35);
    ctx.drawImage(terrain, 0, 0, W, 500);
    building(ctx, ...SPOTS.barn, 'barn', state.barn);
    building(ctx, ...SPOTS.loom, 'loom', state.loom);
    drawFlock(state);
    market(ctx, ...SPOTS.market);
    for (let i = 0; i < 19; i++) {
      const x = (seeded(i + 31) * W + time * (4 + i % 3)) % W;
      const y = 135 + seeded(i + 77) * 330 + Math.sin(time + i) * 7;
      ctx.globalAlpha = .45 + Math.sin(time * 1.9 + i) * .25;
      oval(ctx, x, y, i % 3 ? 1.2 : 2, 1.4, '#fff8b9');
    }
    ctx.globalAlpha = 1;
    effects(dt);
    ctx.restore();
  }

  function cue(event) {
    if (event.kind === 'start') {
      shake = 0;
      bursts.length = 0;
    }
    if (!event.text) return;
    const [x, y] = SPOTS[event.at];
    const gold = event.kind === 'sell' || event.kind === 'upgrade';
    const color = gold ? P.gold : P.cream;
    const repeats = bursts.filter(burst => burst.text && burst.x === x && burst.age < .32).length;
    bursts.push({ x, y: y - 43 - Math.min(repeats, 3) * 17, text: event.text, color, life: 1.05, age: 0, big: gold });
    if (event.kind === 'hint') return;
    if (gold && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) shake = event.streak > 1 ? 4 : 2;
    if (event.streak > 1) {
      bursts.push({ x, y: y - 65 - Math.min(repeats, 3) * 17, text: 'STREAK ×' + event.streak, color: '#ffbf87', life: 1.2, age: 0 });
    }
    for (let i = 0; i < (gold ? 16 : 9); i++) {
      const angle = Math.random() * TAU;
      const force = 25 + Math.random() * 62;
      bursts.push({ x, y: y - 25, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 40,
        size: 1.5 + Math.random() * 2.7, color: i % 3 ? color : '#e5a889', age: 0, life: .45 + Math.random() * .5 });
    }
    if (bursts.length > 180) bursts.splice(0, bursts.length - 180);
  }

  return { resize, render, cue };
}

export function drawIcon(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / 32, canvas.height / 32);
  switch (canvas.dataset.icon) {
    case 'coin':
      oval(ctx, 16, 17, 11, 12, '#ab7139');
      oval(ctx, 16, 15, 11, 11, '#ffca63');
      oval(ctx, 16, 15, 8, 8, '#e9a547');
      oval(ctx, 16, 14, 7, 7, '#ffdb83');
      polygon(ctx, [[16, 8], [18, 12], [22, 14], [18, 16], [16, 21], [14, 16], [10, 14], [14, 12]], '#fff4b5');
      break;
    case 'sheep':
      ctx.translate(12, 17);
      ctx.scale(.49, .56);
      sheepStamp(ctx, '#fffbe6', false);
      break;
    case 'wool':
      oval(ctx, 16, 17, 12, 11, '#d5bd98');
      oval(ctx, 16, 14, 12, 10, '#fff2d3');
      line(ctx, [[7, 18], [11, 12], [17, 7]], '#d9af93', 1.7);
      line(ctx, [[12, 22], [16, 15], [22, 8]], '#d9af93', 1.7);
      line(ctx, [[17, 23], [21, 17], [26, 13]], '#d9af93', 1.7);
      line(ctx, [[10, 26], [5, 28], [2, 25]], '#d5bd98', 1.5);
      break;
    case 'cloth':
      box(ctx, 5, 9, 23, 16, 4, '#657e9f');
      box(ctx, 5, 7, 23, 15, 4, '#adc6de');
      box(ctx, 9, 10, 16, 9, 2, '#cddcec');
      line(ctx, [[10, 12], [24, 12]], '#8ba8c9', 1);
      line(ctx, [[10, 16], [24, 16]], '#8ba8c9', 1);
      line(ctx, [[9, 23], [22, 23]], '#e1eaf3', 1.5);
      break;
    case 'shear':
      line(ctx, [[10, 24], [17, 14], [23, 5], [25, 4], [22, 15], [14, 22]], '#f3f0dc', 2.5);
      line(ctx, [[22, 24], [16, 14], [9, 5], [7, 4], [10, 15], [18, 22]], '#f3f0dc', 2.5);
      for (const x of [9, 23]) {
        oval(ctx, x, 24, 5, 5, '#eea380');
        oval(ctx, x, 24, 2.7, 2.7, '#fff2db');
      }
      oval(ctx, 16, 16, 2, 2, '#dc9c72');
      break;
    case 'barn':
      box(ctx, 7, 13, 18, 14, 2, '#f0d2a1');
      polygon(ctx, [[3, 15], [16, 4], [29, 15], [26, 18], [16, 10], [6, 18]], '#d47b61');
      box(ctx, 12, 17, 8, 10, 1, '#a0664e');
      break;
    case 'loom':
      box(ctx, 6, 5, 20, 22, 4, '#a4d0c0');
      box(ctx, 10, 9, 12, 14, 2, '#547b78');
      for (const x of [13, 16, 19]) line(ctx, [[x, 10], [x, 22]], '#f6d6aa', 1);
      box(ctx, 6, 16, 20, 3, 1, '#dfad78');
      break;
  }
}
