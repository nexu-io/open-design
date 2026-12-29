import { WORLD, clamp } from './config.js';
import { box, line, oval, shine, wash } from './paint.js';

const { width: W, height: H } = WORLD;
const fraction = value => value - Math.floor(value);

function ease(start, end, value) {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

function skyWash(ctx, top, bottom, alpha) {
  const gradient = ctx.createLinearGradient(0, 0, 0, H);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;
}

export class Scenery {
  constructor() {
    this.meadow = new Image();
    this.meadow.src = './assets/bg.jpg';
  }

  draw(ctx, camera, time, mode) {
    const image = this.meadow;
    const altitude = camera + (mode === 'windy' ? 28 : 0);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight) * 1.32;
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      const travel = (height - H) * (1 - Math.exp(-camera / 185));
      ctx.drawImage(image, (W - width) / 2, H - height + travel, width, height);
    } else {
      skyWash(ctx, '#83bed4', '#eaf0b0', 1);
    }

    const sunset = ease(70, 300, altitude);
    const night = ease(300, 650, altitude);
    if (sunset) skyWash(ctx, '#8a6499', '#ffbe85', sunset * 0.71);
    if (night) {
      skyWash(ctx, '#202746', '#6d547b', night * 0.94);
      ctx.globalAlpha = night * 0.88;
      const moonX = 304;
      const moonY = 178 + 24 * Math.sin(Math.min(altitude, 850) / 250);
      oval(ctx, moonX, moonY, 49, 49, wash(ctx, moonX, moonY, 49, '#ffe3af7d', '#ffe3af00'));
      oval(ctx, moonX, moonY, 17, 17, '#ffe9be');
      oval(ctx, moonX - 5, moonY + 4, 4.8, 3.2, '#e8c5a4');
      for (let i = 0; i < 43; i += 1) {
        const x = 13 + fraction(i * 0.618 + 0.14) * (W - 26);
        const y = 58 + (fraction(i * 0.347 + 0.3) * 532 + camera * 0.11) % 532;
        ctx.globalAlpha = night * (0.57 + 0.27 * Math.sin(i * 5 + time * 1.6));
        if (i % 6 === 0) shine(ctx, x, y, 4.2, '#fff0c4');
        else oval(ctx, x, y, 1.12, 1.12, '#fff1de');
      }
      ctx.globalAlpha = 1;
    }
    return night > 0.45 ? '#fff0d1' : '#325257';
  }
}

function leaf(ctx, x, y, tilt, color) {
  oval(ctx, x, y, 4.2, 1.85, color, null, tilt);
}

export function flower(ctx, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  line(ctx, '#4d7557', 1.5, [[-1, 9], [1, 4], [0, 0]]);
  leaf(ctx, 3, 5, -0.52, '#779751');
  for (let i = 0; i < 5; i += 1) {
    const angle = i * Math.PI * 2 / 5;
    oval(ctx, Math.cos(angle) * 3.2, Math.sin(angle) * 3.2, 2.4, 2.4, color);
  }
  oval(ctx, 0, 0, 1.8, 1.8, '#d99552');
  ctx.restore();
}

export function pedestal(ctx, x, y, width) {
  if (y > H + 30) return;
  const left = x - width / 2;
  ctx.save();
  ctx.lineWidth = 1;
  const ground = wash(ctx, 0, 0, width * 0.71, '#39543e8c', '#39543e00');
  ctx.translate(x, y + 54);
  ctx.scale(1, 0.17);
  oval(ctx, 0, 0, width * 0.71, width * 0.71, ground);
  ctx.restore();

  const stone = ctx.createLinearGradient(0, y + 8, 0, y + 58);
  stone.addColorStop(0, '#a8b29a');
  stone.addColorStop(1, '#676e70');
  box(ctx, left + 7, y + 9, width - 14, 49, [5, 5, 16, 17], stone, '#52635c');
  for (let row = 0; row < 2; row += 1) {
    for (let i = 0; i < (width > 100 ? 5 : 2); i += 1) {
      const count = width > 100 ? 5 : 2;
      const stride = (width - 20) / count;
      const sx = left + 10 + i * stride;
      const sy = y + 19 + row * 17 + Math.sin(i * 2 + row) * 3;
      box(ctx, sx, sy, stride - 1.5, 16, [5, 8, 4, 5], (i + row) % 2 ? '#919789' : '#a2a491', '#717b70');
      line(ctx, '#d3d0ac8c', 1, [[sx + 4, sy + 4], [sx + stride * 0.56, sy + 3]]);
    }
  }
  const wood = ctx.createLinearGradient(0, y, 0, y + 20);
  wood.addColorStop(0, '#edbe83');
  wood.addColorStop(0.42, '#cc9268');
  wood.addColorStop(1, '#9f644e');
  box(ctx, left, y, width, 17, [4, 4, 7, 7], wood, '#805746');
  for (let i = 0; i < 4; i += 1) {
    const knot = left + width * (0.16 + 0.22 * i);
    oval(ctx, knot, y + 9 + i % 2 * 3, 8, 2.4, '#ac735d', null, -0.1);
    oval(ctx, knot - 0.8, y + 9 + i % 2 * 3, 3.4, 1.05, '#815646');
  }
  line(ctx, '#ffe0a3', 1.2, [[left + 5, y + 3], [left + width - 5, y + 3]]);
  for (const side of [-1, 1]) {
    const edge = x + side * (width / 2 - 9);
    for (let i = 0; i < 7; i += 1) {
      oval(ctx, edge - side * i * 3, y + 2 + Math.sin(i * 2) * 2, 6 - i * 0.45, 3.5, i % 2 ? '#78964e' : '#a7b965');
    }
    flower(ctx, edge, y - 8, 0.84, side < 0 ? '#ffe9a6' : '#f6acb3');
    flower(ctx, edge - side * 11, y - 4, 0.55, '#fff2d6');
    leaf(ctx, edge - side * 5, y + 15, side * 0.6, '#839751');
  }
}
