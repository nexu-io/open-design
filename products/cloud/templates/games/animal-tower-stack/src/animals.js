import { ANIMALS, clamp } from './config.js';
import { box, line, oval, wash } from './paint.js';

const INK = '#453547';

function eye(ctx, x, y, mood, dark = false) {
  const ink = dark ? '#fff4df' : INK;
  ctx.save();
  if (mood === 'blink') {
    ctx.beginPath();
    ctx.arc(x, y + 1, 3, Math.PI * 1.12, Math.PI * 1.88);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (mood === 'dizzy') {
    ctx.beginPath();
    for (let i = 0; i < 22; i += 1) {
      const angle = i * 0.52;
      const radius = 0.18 * i;
      const point = [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
      if (i === 0) ctx.moveTo(...point);
      else ctx.lineTo(...point);
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else {
    const falling = mood === 'falling';
    if (falling) oval(ctx, x, y, 5.15, 6.3, '#fff5e8', INK);
    oval(ctx, x, y, dark || falling ? 2.35 : 3.35, falling ? 3.35 : dark ? 3.4 : 4.55, falling ? INK : ink);
    oval(ctx, x - 0.8, y - 1.5, 1.08, 1.28, dark && !falling ? '#ffffff' : '#fff9e9');
  }
  ctx.restore();
}

function cheeks(ctx, x, y, gap, coat) {
  for (const side of [-1, 1]) {
    const cx = x + side * gap;
    oval(ctx, cx, y, 7, 4.6, wash(ctx, cx, y, 7, coat, coat + '00'), null, side * 0.23);
    for (let i = -1; i <= 1; i += 1) oval(ctx, cx + i * 2.2, y + i * 0.22, 0.52, 0.62, '#a65b602e');
  }
}

function smile(ctx, x, y, mood) {
  if (mood === 'falling' || mood === 'dizzy') {
    oval(ctx, x, y + 2, 2.8, 3.65, INK);
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - 4.5, y);
  ctx.quadraticCurveTo(x, y + 6.6, x + 4.5, y);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
}

function drawElephant(ctx, a, mood) {
  box(ctx, -37, 5, 74, 27, 10, a.dark, a.edge);
  box(ctx, -38, -29, 76, 54, 18, a.fur, a.edge);
  for (const side of [-1, 1]) {
    oval(ctx, side * 29, -9, 15, 18, a.dark, a.edge, side * -0.21);
    oval(ctx, side * 30, -8, 9, 12, a.light, null, side * -0.21);
    box(ctx, side * 23 - 7, 22, 14, 9, 4, a.fur, a.edge);
  }
  oval(ctx, 0, -11, 24, 20, a.fur, a.edge);
  oval(ctx, -5, -24, 9, 2.7, a.light, null, -0.12);
  eye(ctx, -10, -10, mood);
  eye(ctx, 11, -10, mood);
  cheeks(ctx, 0, -2, 16, a.cheek);
  ctx.beginPath();
  ctx.moveTo(-5, -2);
  ctx.quadraticCurveTo(-7, 19, 6, 19);
  ctx.quadraticCurveTo(16, 19, 17, 9);
  ctx.quadraticCurveTo(15, 5, 11, 8);
  ctx.quadraticCurveTo(6, 18, 4, -2);
  ctx.fillStyle = a.fur;
  ctx.fill();
  ctx.strokeStyle = a.edge;
  ctx.stroke();
  line(ctx, '#8776ac', 1.05, [[-3, 5], [2, 5]]);
  line(ctx, '#8776ac', 1.05, [[-3, 9], [1, 10]]);
  smile(ctx, -8, 6, mood);
  for (const side of [-1, 1]) {
    oval(ctx, side * 24, 27, 2, 2.6, '#e1d7ef');
    oval(ctx, side * 19, 27, 1.6, 2.2, '#e1d7ef');
  }
}

function drawPanda(ctx, a, mood) {
  box(ctx, -32, 5, 64, 25, 12, a.dark, a.edge);
  oval(ctx, 0, 20, 19, 12, a.cream);
  for (const side of [-1, 1]) {
    oval(ctx, side * 23, -22, 10, 10, a.dark, a.edge);
    oval(ctx, side * 23, -22, 4.8, 4.8, '#74768d');
    oval(ctx, side * 22, 25, 10, 7, a.dark, a.edge);
  }
  oval(ctx, 0, -6, 34, 23, a.fur, a.edge);
  for (const side of [-1, 1]) {
    oval(ctx, side * 14, -7, 8.5, 10, a.shade, null, side * -0.45);
    eye(ctx, side * 14, -8, mood, true);
  }
  cheeks(ctx, 0, 4, 24, a.cheek);
  oval(ctx, 0, 0, 4.5, 2.8, INK);
  smile(ctx, 0, 5, mood);
}

function drawGiraffe(ctx, a, mood) {
  line(ctx, a.edge, 2, [[23, 25], [29, 23], [30, 16]]);
  oval(ctx, 29, 15, 2.7, 4, a.dark, null, -0.3);
  box(ctx, -27, 11, 54, 34, 12, a.fur, a.edge);
  box(ctx, -13, -23, 30, 55, 10, a.fur, a.edge);
  for (const side of [-1, 1]) {
    box(ctx, side * 11 - 3, -42, 6, 15, 3, a.fur, a.edge);
    oval(ctx, side * 11, -41, 5, 4.2, a.dark, a.edge);
    oval(ctx, side * 21, -27, 8, 5, a.fur, a.edge, side * 0.48);
    box(ctx, side * 16 - 7, 35, 14, 10, 3, a.dark, a.edge);
  }
  for (const [x, y, rx, ry] of [[-16, 27, 5, 4], [2, 5, 6, 5], [16, 24, 5, 6], [-2, 31, 4, 3], [-5, 16, 4, 3]]) {
    oval(ctx, x, y, rx, ry, a.shade, null, 0.25);
  }
  box(ctx, -23, -35, 46, 33, 13, a.fur, a.edge);
  oval(ctx, 0, -12, 20, 10, a.cream, a.edge);
  eye(ctx, -10, -23, mood);
  eye(ctx, 10, -23, mood);
  cheeks(ctx, 0, -13, 13, a.cheek);
  oval(ctx, -4, -13, 1.4, 1.8, a.shade);
  oval(ctx, 4, -13, 1.4, 1.8, a.shade);
  smile(ctx, 0, -9, mood);
}

function drawHippo(ctx, a, mood) {
  box(ctx, -44, 1, 88, 31, 14, a.dark, a.edge);
  for (const side of [-1, 1]) {
    oval(ctx, side * 27, -23, 9, 9, a.fur, a.edge);
    oval(ctx, side * 27, -23, 4, 4, a.cheek);
    box(ctx, side * 28 - 7, 22, 14, 9, 4, a.fur, a.edge);
  }
  box(ctx, -36, -25, 72, 42, 15, a.fur, a.edge);
  eye(ctx, -13, -13, mood);
  eye(ctx, 13, -13, mood);
  oval(ctx, 0, 6, 39, 15, a.cream, a.edge);
  cheeks(ctx, 0, 6, 26, a.cheek);
  oval(ctx, -12, 1, 2.2, 2.75, a.shade);
  oval(ctx, 12, 1, 2.2, 2.75, a.shade);
  box(ctx, -9, 12, 7, 7, 2, '#fff9ee');
  box(ctx, 2, 12, 7, 7, 2, '#fff9ee');
  smile(ctx, 0, 10, mood);
}

function drawBear(ctx, a, mood) {
  oval(ctx, 32, 16, 7, 8, a.dark, a.edge);
  box(ctx, -32, 8, 64, 26, 10, a.dark, a.edge);
  for (const side of [-1, 1]) {
    oval(ctx, side * 27, -23, 11, 10, a.fur, a.edge);
    oval(ctx, side * 27, -23, 5.5, 5, a.light);
    oval(ctx, side * 23, 27, 11, 7, a.fur, a.edge);
  }
  box(ctx, -35, -29, 70, 53, 22, a.fur, a.edge);
  oval(ctx, 0, 8, 16, 12, a.cream);
  eye(ctx, -13, -7, mood);
  eye(ctx, 13, -7, mood);
  cheeks(ctx, 0, 4, 22, a.cheek);
  oval(ctx, 0, 3, 4.7, 3, INK);
  smile(ctx, 0, 9, mood);
  line(ctx, a.light, 1.7, [[-6, -23], [-3, -25], [1, -24]]);
}

function drawPenguin(ctx, a, mood) {
  oval(ctx, 0, 0, 26, 35, a.fur, a.edge);
  for (const side of [-1, 1]) {
    oval(ctx, side * 23, 9, 5.5, 13, a.fur, a.edge, side * -0.33);
    oval(ctx, side * 12, 32, 9, 4.5, '#f8b86f', INK);
  }
  oval(ctx, 0, 12, 19, 20, a.cream);
  oval(ctx, -8, -8, 11, 12, a.light);
  oval(ctx, 8, -8, 11, 12, a.light);
  eye(ctx, -8, -9, mood);
  eye(ctx, 8, -9, mood);
  cheeks(ctx, 0, -1, 14, a.cheek);
  ctx.beginPath();
  ctx.moveTo(-5, -2);
  ctx.quadraticCurveTo(0, -6, 5, -2);
  ctx.quadraticCurveTo(0, 7, -5, -2);
  ctx.fillStyle = '#f8b86f';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.stroke();
  if (mood === 'falling' || mood === 'dizzy') oval(ctx, 0, 3, 2, 2.65, INK);
  line(ctx, '#99adbf', 1.7, [[-8, -27], [-3, -30], [4, -30]]);
}

function drawLion(ctx, a, mood) {
  line(ctx, a.edge, 3, [[22, 27], [36, 27], [39, 19]]);
  oval(ctx, 38, 16, 4, 6, a.dark, a.edge, -0.28);
  oval(ctx, 0, 21, 26, 16, a.dark, a.edge);
  for (const side of [-1, 1]) oval(ctx, side * 18, 30, 11, 7.5, a.fur, a.edge);
  ctx.beginPath();
  for (let i = 0; i < 13; i += 1) {
    const angle = i * Math.PI * 2 / 13;
    const next = angle + Math.PI * 2 / 13;
    const mid = (angle + next) / 2;
    if (!i) ctx.moveTo(Math.cos(angle) * 34, Math.sin(angle) * 31 - 4);
    ctx.quadraticCurveTo(Math.cos(mid) * 47, Math.sin(mid) * 41 - 4, Math.cos(next) * 34, Math.sin(next) * 31 - 4);
  }
  ctx.closePath();
  ctx.fillStyle = a.dark;
  ctx.fill();
  ctx.strokeStyle = a.edge;
  ctx.stroke();
  for (const side of [-1, 1]) {
    oval(ctx, side * 21, -21, 8, 8, a.fur, a.edge);
    oval(ctx, side * 21, -22, 4.2, 4.3, a.cheek);
  }
  oval(ctx, 0, -5, 26, 23, a.fur, a.edge);
  oval(ctx, 0, 8, 15, 10, a.cream);
  cheeks(ctx, 0, 3, 18, a.cheek);
  eye(ctx, -10, -7, mood);
  eye(ctx, 10, -7, mood);
  oval(ctx, 0, 2, 4.7, 3, INK);
  smile(ctx, 0, 7, mood);
}

function drawFox(ctx, a, mood) {
  oval(ctx, 0, 19, 24, 15, a.dark, a.edge);
  ctx.beginPath();
  ctx.moveTo(5, 27);
  ctx.bezierCurveTo(20, 28, 27, 14, 35, 12);
  ctx.bezierCurveTo(38, 30, 29, 35, 13, 34);
  ctx.quadraticCurveTo(6, 34, 5, 27);
  ctx.fillStyle = a.fur;
  ctx.fill();
  ctx.strokeStyle = a.edge;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  oval(ctx, 33, 14, 9, 11, a.cream, null, 0.31);
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.beginPath();
    ctx.moveTo(10, -18);
    ctx.quadraticCurveTo(17, -31, 28, -34);
    ctx.quadraticCurveTo(32, -23, 27, -10);
    ctx.closePath();
    ctx.fillStyle = a.fur;
    ctx.fill();
    ctx.strokeStyle = a.edge;
    ctx.stroke();
    oval(ctx, 24, -22, 4, 7, a.cheek, null, 0.42);
    ctx.restore();
  }
  oval(ctx, 0, -4, 31, 22, a.fur, a.edge);
  for (const side of [-1, 1]) oval(ctx, side * 12, 7, 17, 8, a.cream, null, side * -0.31);
  oval(ctx, -13, 27, 9, 7, a.fur, a.edge);
  cheeks(ctx, 0, 3, 22, a.cheek);
  eye(ctx, -11, -6, mood);
  eye(ctx, 11, -6, mood);
  oval(ctx, 0, 4, 4.8, 3.1, INK);
  smile(ctx, 0, 9, mood);
}

const species = [drawElephant, drawPanda, drawGiraffe, drawHippo, drawBear, drawPenguin, drawLion, drawFox];

export function animal(ctx, kind, x, y, angle, time, { mood = 'happy', squash = 0, scale = 1 } = {}) {
  const a = ANIMALS[kind];
  const compression = clamp(squash, -0.1, 0.22);
  const foot = a.height / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-angle);
  ctx.scale(scale, scale);
  ctx.translate(0, foot);
  ctx.scale(1 + compression * 0.74, 1 - compression);
  ctx.translate(0, -foot);
  ctx.lineWidth = 1.25;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const fur = ctx.createLinearGradient(-a.width * 0.26, -foot, a.width * 0.19, foot);
  fur.addColorStop(0, kind === 5 ? '#97a9bd' : a.light);
  fur.addColorStop(0.45, a.coat);
  fur.addColorStop(1, kind === 1 ? '#ded0cb' : a.shade);
  const dark = ctx.createLinearGradient(-a.width * 0.35, -foot, a.width * 0.1, foot);
  dark.addColorStop(0, a.coat);
  dark.addColorStop(0.56, a.shade);
  dark.addColorStop(1, '#594156');
  const cream = wash(ctx, -8, -4, a.width * 0.65, '#fff8e9', a.light);
  const expression = mood === 'happy' && (time + kind * 0.73) % 4.5 < 0.13 ? 'blink' : mood;
  species[kind](ctx, { ...a, fur, dark, cream, edge: '#634756b5' }, expression);
  ctx.restore();
}
