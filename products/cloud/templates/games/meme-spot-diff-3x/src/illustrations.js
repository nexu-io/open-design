import { ART, SPOTS } from './config.js';

const INK = '#301d42';
const WHITE = '#fff5d7';
const PINK = '#ff779e';

function paint(ctx, fill, stroke = INK, weight = 2.4) {
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = weight; ctx.stroke(); }
}

function round(ctx, x, y, w, h, r, fill, stroke, weight) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  paint(ctx, fill, stroke, weight);
}

function oval(ctx, x, y, rx, ry, fill, stroke, weight) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  paint(ctx, fill, stroke, weight);
}

function poly(ctx, points, fill, stroke, weight) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (fill) ctx.closePath();
  paint(ctx, fill, stroke, weight);
}

function path(ctx, commands, fill, stroke, weight) {
  const shape = new Path2D(commands);
  if (fill) { ctx.fillStyle = fill; ctx.fill(shape); }
  if (stroke !== null) { ctx.strokeStyle = stroke || INK; ctx.lineWidth = weight || 2.4; ctx.stroke(shape); }
}

function gradient(ctx, y, height, light, dark) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  fill.addColorStop(0, light);
  fill.addColorStop(1, dark);
  return fill;
}

function text(ctx, value, x, y, size, color = INK) {
  ctx.font = `1000 ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function symbol(ctx, type, x, y, size, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 13, size / 13);
  if (type === 'star') {
    poly(ctx, Array.from({ length: 10 }, (_, i) => {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const r = i % 2 ? 5 : 12;
      return [Math.cos(angle) * r, Math.sin(angle) * r];
    }), fill, INK, 1.4);
  } else if (type === 'bolt') {
    poly(ctx, [[2,-12],[-8,2],[-1,2],[-4,12],[9,-2],[2,-2],[5,-12]], fill, INK, 1.4);
  } else {
    path(ctx, 'M0 9 C-3 8 -13 1 -10 -5 Q-6 -12 0 -5 Q6 -12 10 -5 C13 1 3 8 0 9Z', fill, INK, 1.4);
  }
  ctx.restore();
}

function backdrop(ctx, stage, index) {
  const { ground, sky, accent } = stage.color;
  ctx.fillStyle = gradient(ctx, 0, 174, sky, ground);
  ctx.fillRect(0, 0, 360, 174);

  ctx.save();
  ctx.translate(188, 96);
  for (let i = 0; i < 15; i++) {
    ctx.rotate(Math.PI * 2 / 15);
    poly(ctx, [[0,0],[-20,250],[27,250]], '#fff5dd32', null);
  }
  ctx.restore();

  ctx.fillStyle = '#53234b34';
  for (let y = 4; y < 153; y += 6) {
    for (let x = 4; x < 358; x += 6) {
      if ((x > 120 && x < 252) || (x + y * 2 + index * 7) % 31 < 4) continue;
      const d = 0.55 + Math.abs(x - 180) / 200;
      ctx.fillRect(x + (y % 4), y, d, d);
    }
  }

  ctx.save();
  ctx.globalAlpha = .42;
  if ([0, 1, 2, 5, 9].includes(index)) {
    round(ctx, 11, 35, 104, 92, 10, '#fff6e472', '#fff6e4', 2);
    poly(ctx, [[12,84],[111,84]], null, '#fff6e4', 2);
    poly(ctx, [[87,35],[87,125]], null, '#fff6e4', 2);
    round(ctx, 267, 21, 79, 114, 8, '#fffbeb66', '#fff6e4', 2);
    for (let y = 60; y <= 112; y += 13) poly(ctx, [[269,y],[346,y]], null, '#fff6e4', 2);
  } else {
    path(ctx, 'M0 119 Q43 67 89 110 Q123 80 160 122 Q237 57 274 111 Q314 73 360 104 V163 H0Z', accent, null);
    for (const [x, y] of [[120,37],[271,30],[333,72],[22,95]]) {
      poly(ctx, [[x-9,y],[x+9,y]], null, WHITE, 2);
      poly(ctx, [[x,y-6],[x,y+6]], null, WHITE, 2);
    }
  }
  ctx.restore();

  path(ctx, 'M0 142 Q156 116 360 144 V174 H0Z', gradient(ctx, 135, 45, '#4e23675c', '#50254d8c'), '#5e345a70', 1.4);
  for (const [x, y, w] of [[17,152,102],[106,164,68],[238,157,104],[276,167,55]]) {
    poly(ctx, [[x,y],[x+w,y]], null, '#fff7de58', 1.4);
  }
  for (const [x, y] of [[118,35],[22,99],[334,80],[276,50],[104,112]]) {
    path(ctx, `M${x-4} ${y} q4 -1 4 -6 q1 5 5 6 q-4 1 -5 6 q0 -5 -4 -6Z`, '#fff4e1', null);
  }
}

function headline(ctx, stage, changed) {
  ctx.save();
  ctx.translate(68, 64);
  ctx.rotate(-.12);
  round(ctx, -42, -21, 87, 48, 8, '#43274f48', null);
  path(ctx, 'M-47 -21 L42 -27 L46 18 L-1 23 L-16 32 L-12 24 L-41 26Z', INK, null);
  path(ctx, 'M-45 -24 L39 -29 L43 14 L-3 20 L-17 29 L-13 21 L-42 23Z',
    gradient(ctx, -27, 52, '#fff7dc', changed ? '#ffb2c7' : stage.color.accent));
  const [top, bottom] = stage.captions[Number(changed)];
  text(ctx, top, -1, -12, 13);
  text(ctx, bottom, -1, 4, bottom.length > 6 ? 12 : 15);
  ctx.restore();
}

const BODY = {
  frog: 'M-47 35 Q-56 19 -43 2 Q-39 -21 -21 -21 Q-12 -21 -5 -10 Q0 -7 6 -10 Q17 -24 31 -18 Q44 -13 45 4 Q58 14 49 36 Q43 72 11 76 L-30 74 Q-54 66 -47 35Z',
  cat: 'M-50 30 Q-55 15 -47 9 L-47 -24 Q-38 -27 -19 -10 Q1 -17 23 -10 Q38 -31 49 -24 L51 13 Q60 28 48 43 Q51 68 19 76 L-23 75 Q-55 69 -50 30Z',
  toast: 'M-45 69 Q-49 66 -49 53 L-44 12 Q-63 2 -56 -12 Q-52 -26 -26 -23 L28 -23 Q54 -24 57 -8 Q62 5 45 13 L49 66 Q48 76 37 77 L-31 77 Q-44 77 -45 69Z',
  goose: 'M-36 72 Q-55 57 -33 48 Q-25 45 -17 45 L-20 16 Q-42 12 -38 -4 Q-34 -24 -7 -24 Q23 -25 32 -8 Q34 8 17 18 L19 42 Q38 44 49 59 Q58 77 19 78Z',
  potato: 'M-48 57 Q-56 46 -52 19 Q-47 -17 -27 -19 Q-10 -31 16 -23 Q41 -25 49 -4 Q59 12 53 45 Q54 69 32 77 Q13 84 -12 79 Q-47 81 -48 57Z',
  alien: 'M-29 42 Q-52 30 -54 12 Q-55 -15 -31 -19 Q-11 -26 18 -23 Q48 -24 54 0 Q60 25 35 41 L42 61 Q44 76 18 77 L-22 77 Q-52 75 -40 57Z',
  dino: 'M-44 45 Q-53 40 -56 24 Q-62 2 -41 -2 Q-40 -23 -17 -23 Q7 -25 26 -13 Q45 -6 49 18 Q56 41 40 58 L58 65 Q46 79 16 77 L-40 77 Q-56 67 -44 45Z',
  ghost: 'M-53 73 Q-41 56 -45 36 Q-52 -19 -15 -23 Q18 -32 38 -9 Q51 3 45 38 Q43 58 56 72 Q45 80 33 74 Q23 69 15 78 Q5 87 -8 78 Q-20 70 -28 78 Q-41 85 -53 73Z',
  crab: 'M-55 43 Q-53 17 -25 9 L-27 -9 Q-33 -11 -29 -17 Q-26 -26 -12 -23 Q-2 -22 -3 -14 Q-1 -7 -10 -5 L-8 5 L13 5 L16 -7 Q8 -11 12 -19 Q17 -28 31 -22 Q39 -19 36 -10 Q34 -5 29 -4 L27 10 Q53 16 55 41 Q56 71 30 77 L-28 77 Q-54 70 -55 43Z',
  robot: 'M-38 -21 H37 Q52 -21 52 -6 V36 Q52 45 38 46 L43 65 Q43 76 32 77 H-31 Q-44 76 -44 65 L-38 46 Q-52 44 -52 33 V-8 Q-52 -21 -38 -21Z',
};

function headwear(ctx, stage, changed) {
  if (changed) {
    poly(ctx, [[-25,-3],[-27,-21],[-12,-12],[0,-27],[12,-12],[26,-21],[23,-4]], '#ffd068');
    round(ctx, -26, -6, 52, 9, 3, '#fff0a0');
    oval(ctx, 0, -10, 4, 4, PINK, INK, 1.2);
    return;
  }
  const kind = stage.mascot;
  if (['potato','alien','robot'].includes(kind)) {
    poly(ctx, [[-9,3],[4,-17],[15,-24]], null, INK, 3);
    oval(ctx, 15, -24, 6, 6, stage.color.accent);
    round(ctx, -17, -3, 35, 9, 4, '#d4b2ff');
  } else if (['dino','goose','crab','toast'].includes(kind)) {
    path(ctx, 'M-25 0 Q-22 -17 -4 -21 Q15 -24 22 -4 L32 -1 Q35 5 13 5 L-24 5Z', gradient(ctx, -21, 26, stage.color.accent, '#fc834f'));
    poly(ctx, [[-17,-2],[13,-5],[23,-3]], null, WHITE, 1.7);
  } else {
    path(ctx, 'M-25 3 Q-28 -12 -13 -16 Q-6 -28 10 -22 Q31 -23 30 -9 Q28 2 17 4Z',
      gradient(ctx, -24, 30, stage.color.accent, '#e18b9d'));
    round(ctx, -26, -4, 51, 9, 4, stage.color.accent);
    poly(ctx, [[-10,-15],[-4,-20],[5,-19]], null, WHITE, 2);
  }
}

function costume(ctx, stage, variant) {
  const { accent, fur, shade } = stage.color;
  const kind = stage.mascot;
  ctx.save();
  ctx.translate(185, 70);
  oval(ctx, 0, 83, 59, 8, '#4d244f61', null);
  oval(ctx, -32, 73, 20, 9, shade);
  oval(ctx, 32, 73, 20, 9, shade);

  if (kind === 'cat' || kind === 'dino') {
    path(ctx, 'M29 66 Q66 71 63 47 Q75 48 74 65 Q72 84 42 76Z', shade);
    poly(ctx, [[58,65],[67,65]], null, fur, 2);
  }
  if (kind === 'crab') {
    path(ctx, 'M-48 53 L-64 57 L-72 70 M-43 62 L-60 74 M45 53 L64 56 L72 69 M42 64 L58 75', null, shade, 5);
  }
  if (kind === 'robot' || kind === 'alien') {
    oval(ctx, 0, -2, 57, 31, '#f5ebff38', WHITE, 2);
  }

  path(ctx, BODY[kind], gradient(ctx, -22, 104, fur, shade), INK, 3.4);
  ctx.save();
  ctx.clip(new Path2D(BODY[kind]));
  path(ctx, 'M-65 18 Q-30 -28 30 -15 Q52 -12 60 -5 Q24 -12 -15 0 Q-52 8 -65 39Z', '#fff7ed5b', null);
  path(ctx, 'M-56 45 Q-20 84 56 53 L57 85 H-57Z', '#592d6d30', null);
  if (kind === 'toast') {
    path(ctx, 'M-35 65 L-33 11 Q-48 3 -43 -7 Q-40 -15 -22 -14 H24 Q44 -16 45 -5 Q47 3 34 10 L37 67 Q6 78 -35 65Z', '#ffe19b', '#d4773f', 2.4);
  } else if (kind === 'robot') {
    round(ctx, -43, -10, 86, 47, 11, '#483760', '#fff3d8', 2.5);
  } else if (kind === 'cat') {
    poly(ctx, [[-44,-22],[-30,-8],[-46,-3]], PINK, INK, 1.5);
    poly(ctx, [[46,-23],[32,-8],[48,-3]], PINK, INK, 1.5);
  } else if (kind === 'potato') {
    for (const [x,y] of [[-36,32],[-33,44],[30,46],[37,37],[-40,-1],[41,2]]) {
      oval(ctx, x, y, 2.2, 1.4, shade, null);
    }
  } else if (kind === 'goose') {
    path(ctx, 'M-19 48 Q14 40 35 61 Q26 76 -12 66Z', '#e1d3dd', '#8a6e94', 1.7);
  }
  ctx.restore();

  if (kind === 'goose') {
    path(ctx, 'M-22 12 Q-53 5 -57 17 Q-53 28 -20 27 Q-13 20 -22 12Z', '#ffb566');
    poly(ctx, [[-53,18],[-24,20]], null, '#ad5463', 1.6);
  }

  const eyeY = kind === 'crab' ? 17 : 9;
  for (const x of [-16, 16]) {
    if (variant('face')) {
      oval(ctx, x, eyeY, 8, 11, WHITE, INK, 2.2);
      oval(ctx, x + 1, eyeY + 2, 2.9, 4, INK, null);
      poly(ctx, [[x-7,eyeY-15],[x-1,eyeY-17]], null, INK, 2);
    } else if (kind === 'robot') {
      round(ctx, x - 7, eyeY - 4, 14, 8, 3, accent, null);
    } else {
      oval(ctx, x, eyeY, 12, 10, WHITE, INK, 2);
      oval(ctx, x + 3, eyeY, 4.2, 6, INK, null);
      oval(ctx, x + 4, eyeY - 2, 1.5, 1.5, WHITE, null);
    }
  }
  if (variant('face')) oval(ctx, 0, eyeY + 18, 5, 6, INK);
  else if (kind === 'cat') path(ctx, `M-9 ${eyeY+15} Q-5 ${eyeY+22} 0 ${eyeY+15} Q5 ${eyeY+22} 9 ${eyeY+15}`, null, INK, 2.3);
  else path(ctx, `M-12 ${eyeY+14} Q0 ${eyeY+19} 12 ${eyeY+13} Q6 ${eyeY+30} -6 ${eyeY+22}Z`, '#70294c', INK, 1.7);
  if (kind !== 'robot') {
    oval(ctx, -28, eyeY + 15, 6, 3, '#ee777dba', null);
    oval(ctx, 29, eyeY + 15, 6, 3, '#ee777dba', null);
  }

  round(ctx, -21, 44, 42, 25, 11, gradient(ctx, 44, 25, WHITE, accent), INK, 2);
  symbol(ctx, variant('pin') ? 'heart' : 'bolt', 0, 56, 10, variant('pin') ? PINK : accent);

  ctx.save();
  ctx.translate(0, -30);
  headwear(ctx, stage, variant('hat'));
  ctx.restore();
  path(ctx, 'M42 48 Q52 47 62 29 Q69 26 69 34 Q67 56 50 59', fur, INK, 2.5);
  ctx.restore();
}

function object(ctx, name, x, y, size, color, changed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  const tint = changed ? '#f993ca' : color;
  const gleam = gradient(ctx, -21, 44, WHITE, tint);
  oval(ctx, 0, 21, 24, 4, '#59274c55', null);

  switch (name) {
    case 'mug':
      oval(ctx, 14, 2, 11, 10, gleam);
      oval(ctx, 15, 1, 5, 5, '#833f5e');
      path(ctx, 'M-22 -13 H13 L11 15 Q8 23 -3 23 Q-15 22 -18 17Z', gleam);
      oval(ctx, -4, -13, 17.5, 5, '#824455');
      symbol(ctx, changed ? 'bolt' : 'heart', -5, 5, 11, changed ? WHITE : PINK);
      break;
    case 'flame':
      path(ctx, 'M-20 17 Q-29 3 -14 -9 L-9 0 Q-7 -15 4 -25 Q0 -14 12 -8 L17 -16 Q31 5 20 17 Q12 27 0 25 Q-14 27 -20 17Z', gradient(ctx, -22, 50, changed ? '#ce9cff' : '#ffda60', changed ? '#7356be' : '#f75e5f'));
      path(ctx, 'M-10 17 Q-13 10 -3 2 L1 8 L6 -2 Q16 10 12 19 Q4 26 -10 17Z', '#fff5aa', null);
      break;
    case 'alarm':
    case 'disco':
    case 'planet':
      if (name === 'planet') {
        oval(ctx, 0, -3, 22, 9, tint);
        oval(ctx, 0, -3, 14, 15, gleam);
        path(ctx, 'M-24 -2 Q0 14 24 -3 Q15 14 -12 10 Q-20 8 -24 -2Z', tint);
      } else {
        if (name === 'alarm') {
          oval(ctx, -16, -16, 8, 5, tint);
          oval(ctx, 16, -16, 8, 5, tint);
          poly(ctx, [[-11,15],[-16,22],[16,22],[11,15]], tint);
        }
        oval(ctx, 0, 1, 19, 19, gleam);
        if (name === 'alarm') {
          oval(ctx, 0, 1, 13, 13, WHITE, INK, 1.6);
          poly(ctx, [[0,-7],[0,1],[changed ? -7 : 7,3]], null, INK, 2.1);
        } else {
          oval(ctx, 0, 1, 10, 19, null, '#846a9e', 1.1);
          for (const y of [-7, 1, 9]) poly(ctx, [[-17,y],[17,y]], null, '#846a9e', 1.1);
          symbol(ctx, changed ? 'heart' : 'star', 15, -12, 10, tint);
        }
      }
      break;
    case 'plant':
      path(ctx, 'M-17 5 H17 L12 21 H-12Z', gleam);
      path(ctx, 'M0 5 Q-21 3 -22 -16 Q-1 -21 0 1 Q3 -21 21 -22 Q21 0 0 5Z', changed ? '#ff7a9c' : '#87d985');
      poly(ctx, [[0,4],[-14,-12]], null, INK, 1.6);
      poly(ctx, [[0,4],[13,-13]], null, INK, 1.6);
      break;
    case 'phone':
    case 'receipt':
    case 'speaker':
    case 'router':
      if (name === 'router') poly(ctx, [[-17,-2],[-19,-18]], null, INK, 3);
      round(ctx, -19, name === 'router' ? -3 : -21, 38, name === 'router' ? 22 : 43, 5, gleam);
      if (name === 'phone') {
        round(ctx, -14, -16, 28, 30, 3, '#554274', INK, 1.5);
        symbol(ctx, changed ? 'heart' : 'bolt', 0, -1, 12, tint);
      } else if (name === 'speaker') {
        oval(ctx, 0, 3, 13, 13, '#8e6bb2');
        oval(ctx, 0, 3, changed ? 8 : 5, changed ? 8 : 5, tint);
        oval(ctx, 0, -13, 3, 3, INK, null);
      } else if (name === 'receipt') {
        text(ctx, changed ? 'IOU' : 'PAID', 0, -9, 10);
        for (const n of [0, 6, 12]) poly(ctx, [[-11,n],[changed ? 4 : 11,n]], null, INK, 1.6);
      } else {
        for (const n of [-9, 0, 9]) oval(ctx, n, 7, 2.2, 2.2, changed && n === 9 ? '#ff496e' : '#43536c', null);
        poly(ctx, [[-20,1],[19,1]], null, WHITE, 1.3);
      }
      break;
    case 'pennant':
    case 'flag':
      poly(ctx, [[-16,22],[-16,-24]], null, INK, 3);
      path(ctx, name === 'flag' ? 'M-16 -23 Q2 -32 19 -22 V4 Q3 -3 -16 5Z' : 'M-16 -24 L23 -10 L-16 9Z', gleam);
      symbol(ctx, changed ? 'heart' : 'star', -5, -10, 8, changed ? WHITE : PINK);
      break;
    case 'fork':
      path(ctx, 'M1 24 L0 -4 Q-14 -6 -12 -21 M0 -4 Q13 -7 11 -21 M0 -5 L0 -22', null, changed ? '#a84176' : INK, 4);
      poly(ctx, [[1,20],[1,-1]], null, gleam, 1.3);
      break;
    case 'pillow':
      path(ctx, 'M-23 -17 Q0 -23 24 -17 Q19 1 24 17 Q0 22 -24 17 Q-18 0 -23 -17Z', gleam);
      symbol(ctx, changed ? 'bolt' : 'star', 0, 0, 13, PINK);
      break;
    case 'pizza':
      poly(ctx, [[-26,-15],[23,-15],[-2,23]], gleam);
      path(ctx, 'M-26 -15 Q-2 -27 23 -15 L19 -8 Q0 -16 -22 -8Z', '#dc8155');
      for (const [a,b] of [[-11,-4],[8,-3],[changed ? 4 : -5,8]]) oval(ctx, a, b, 4.5, 3.6, '#df5771', INK, 1);
      break;
    case 'shell':
      path(ctx, 'M-12 17 Q-37 -13 -17 -14 Q-11 -28 0 -22 Q11 -28 17 -14 Q37 -13 12 17Z', gleam);
      path(ctx, 'M0 -16 V12 M-15 -10 L-6 12 M15 -10 L6 12', null, INK, 1.3);
      if (changed) oval(ctx, 0, 14, 8, 6, WHITE);
      break;
    case 'saucer':
      oval(ctx, 0, -4, 12, 16, changed ? '#fda7b5' : '#b8fced');
      oval(ctx, 0, 5, 26, 10, gleam);
      for (const n of [-13, 0, 13]) oval(ctx, n, 5, 3, 2, changed ? WHITE : PINK, INK, 1);
      break;
    default:
      round(ctx, -15, -20, 30, 42, 7, gleam);
      round(ctx, -12, -25, 24, 9, 3, changed ? '#ff7ba1' : '#955e8e');
      round(ctx, -15, -8, 30, 18, 2, WHITE, INK, 1.4);
      symbol(ctx, changed ? 'bolt' : 'heart', 0, 1, 9, PINK);
  }
  ctx.restore();
}

function sticker(ctx, color, changed, index) {
  ctx.save();
  ctx.translate(310, 43);
  ctx.rotate(.15);
  const points = Array.from({ length: 24 }, (_, i) => {
    const angle = i * Math.PI / 12;
    const r = i % 2 ? 17 : 22;
    return [Math.cos(angle) * r, Math.sin(angle) * r * .8];
  });
  poly(ctx, points.map(([x, y]) => [x+2, y+3]), '#4f244b62', null);
  poly(ctx, points, changed ? '#ff9cc0' : color, INK, 1.6);
  const first = ['bolt', 'star', 'heart'][index % 3];
  symbol(ctx, changed ? (first === 'star' ? 'heart' : 'star') : first, 0, -1, 12, WHITE);
  ctx.restore();
}

export function createArt(stage, index, remix) {
  const canvas = document.createElement('canvas');
  canvas.width = ART.width * 2;
  canvas.height = ART.height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const variant = slot => remix && stage.differences.includes(slot);
  const prop = slot => {
    const { x, y } = SPOTS[slot];
    object(ctx, stage[slot], x, y, slot === 'hand' ? .78 : 1, stage.color.accent, variant(slot));
  };
  backdrop(ctx, stage, index);
  headline(ctx, stage, variant('sign'));
  sticker(ctx, stage.color.accent, variant('badge'), index);
  prop('prop');
  prop('right');
  costume(ctx, stage, variant);
  prop('hand');
  return canvas;
}
