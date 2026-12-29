import { RULES } from './config.js';
import { randomFrom } from './game.js';

export function gradient(ctx, x, y, endX, endY, ...colors) {
  const ramp = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => ramp.addColorStop(index / (colors.length - 1), color));
  return ramp;
}

export function polygon(ctx, color, ...points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fill();
}

function disk(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function pine(ctx, x, y, height, color, light) {
  const width = height * .26;
  polygon(ctx, color, [x - 2, y + 3], [x + 3, y + 5], [x + 1, y - height * .83], [x - 1, y - height * .83]);
  for (let tier = 0; tier < 4; tier++) {
    const top = y - height + height * tier * .16;
    const bottom = top + height * .36;
    const spread = width * (.46 + tier * .19);
    polygon(ctx, color, [x, top], [x - spread, bottom], [x - spread * .3, bottom - 2], [x, bottom + 4], [x + spread, bottom]);
    polygon(ctx, light, [x, top], [x, bottom + 4], [x + spread, bottom], [x + spread * .23, bottom - height * .12]);
  }
}

function ridge(ctx, random, color, baseline, altitude, w, angular, snow) {
  const points = [];
  const step = angular ? 68 : 96;
  for (let x = -step; x <= w + step; x += step) {
    const envelope = .5 + Math.abs(Math.cos(x / w * 4.7)) * .46;
    const peak = baseline - altitude * envelope * (.31 + random() * .69);
    points.push([x, peak]);
  }
  polygon(ctx, color, [-step, baseline], ...points, [w + step, baseline]);
  if (!angular) return;
  points.forEach(([x, y], i) => {
    const next = points[i + 1];
    if (!next || next[1] <= y) return;
    polygon(ctx, '#182d4933', [x, y], next, [x + step * 1.2, baseline], [x + step * .7, baseline]);
    if (snow && y < baseline - altitude * .47) {
      const leftY = points[i - 1]?.[1] ?? baseline;
      const tip = Math.min(32, (Math.min(next[1], leftY) - y) * .63);
      if (tip < 5) return;
      const leftX = x - step * tip / (leftY - y);
      const rightX = x + step * tip / (next[1] - y);
      polygon(ctx, '#fff3d9c9', [x, y], [rightX, y + tip], [x + (rightX - x) * .36, y + tip * .75],
        [x + 4, y + tip * 1.45], [x - 9, y + tip * .81], [leftX, y + tip]);
    }
  });
}

function shore(ctx, side, upperY, dark, light, w, h) {
  ctx.save();
  if (side < 0) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.beginPath();
  ctx.moveTo(0, upperY);
  ctx.bezierCurveTo(w * .16, upperY - 28, w * .26, upperY + 80, w * .36, upperY + 91);
  ctx.bezierCurveTo(w * .55, upperY + 129, w * .41, h - 12, w * .69, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.strokeStyle = light;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

function cabins(ctx, random, w, h, dark, gold) {
  for (let i = 0; i < 14; i++) {
    const x = w * (.54 + i * .022) + random() * 14;
    const y = h * (.574 + (i % 3) * .021) + random() * 10;
    const size = 10 + random() * 20;
    polygon(ctx, dark, [x, y], [x, y - size * .64], [x + size * .48, y - size], [x + size, y - size * .49], [x + size, y]);
    polygon(ctx, '#f49d765c', [x - 4, y - size * .59], [x + size * .48, y - size - 3], [x + size + 4, y - size * .49], [x + size * .56, y - size * .63]);
    ctx.fillStyle = gold;
    ctx.fillRect(x + size * .49, y - size * .41, 3, 4);
  }
}

function boat(ctx, x, y, size, dark, sail) {
  polygon(ctx, dark, [x - size * .48, y], [x + size * .57, y], [x + size * .42, y + size * .12], [x - size * .29, y + size * .12]);
  polygon(ctx, sail, [x, y - size], [x, y - size * .1], [x + size * .44, y - size * .15]);
  polygon(ctx, '#fff0d69c', [x - 4, y - size * .62], [x - size * .34, y - size * .13], [x - 4, y - size * .12]);
  ctx.fillStyle = '#fff0d638';
  ctx.fillRect(x - size * .65, y + size * .18, size * 1.35, 1);
}

function blossom(ctx, random, x, y, h, dark, light) {
  ctx.strokeStyle = dark;
  ctx.lineWidth = h * .065;
  ctx.beginPath();
  ctx.moveTo(x, y + 10);
  ctx.bezierCurveTo(x - h * .21, y - h * .42, x + h * .23, y - h * .58, x + h * .12, y - h);
  ctx.stroke();
  for (let i = 0; i < 6; i++) {
    const endX = x + (random() - .5) * h * 1.4;
    const endY = y - h * (.58 + random() * .45);
    ctx.lineWidth = h * .028;
    ctx.beginPath();
    ctx.moveTo(x, y - h * .46);
    ctx.quadraticCurveTo((x + endX) / 2, endY + h * .15, endX, endY);
    ctx.stroke();
    for (let petal = 0; petal < 28; petal++) {
      ctx.globalAlpha = .24 + random() * .55;
      disk(ctx, endX + (random() - .5) * h * .46, endY + (random() - .5) * h * .23, 1 + random() * h * .043, light);
    }
  }
  ctx.globalAlpha = 1;
}

export function paintIllustration(level) {
  const art = document.createElement('canvas');
  const w = art.width = RULES.artWidth;
  const h = art.height = RULES.artHeight;
  const ctx = art.getContext('2d');
  const random = randomFrom(level.seed);
  const [sky, horizon, sun, far, near, water, dark, accent] = level.colors;
  const [sunX, sunY] = [level.sun[0] * w, level.sun[1] * h];
  ctx.fillStyle = gradient(ctx, 0, 0, 0, h * .67, sky, horizon);
  ctx.fillRect(0, 0, w, h);

  const halo = ctx.createRadialGradient(sunX, sunY, 34, sunX, sunY, 190);
  halo.addColorStop(0, sun + '92');
  halo.addColorStop(1, sun + '00');
  disk(ctx, sunX, sunY, 190, halo);
  disk(ctx, sunX, sunY, 61, gradient(ctx, sunX, sunY - 58, sunX, sunY + 61, '#fff8db', sun));
  for (let i = 0; i < 118; i++) {
    const x = random() * w;
    const y = 39 + random() * h * .45;
    ctx.fillStyle = i % 4 ? '#fff3d620' : '#fff3d64d';
    ctx.fillRect(x, y, 4 + random() ** 3 * 164, .5 + random() * 1.6);
  }

  const alpine = level.motif === 'alpine';
  const dunes = level.motif === 'dunes';
  const coast = level.motif === 'coast';
  ridge(ctx, random, far, h * .58, h * (alpine ? .45 : .32), w, true, alpine);
  ridge(ctx, random, near, h * .607, h * (coast ? .25 : .195), w, !dunes, false);

  const waterline = h * .598;
  ctx.fillStyle = gradient(ctx, 0, waterline, 0, h, near, water, dark);
  ctx.fillRect(0, waterline, w, h - waterline);
  for (let i = 0; i < 380; i++) {
    const depth = random();
    const y = waterline + depth * (h - waterline);
    const x = i % 3 ? random() * w : sunX + (random() - .5) * w * (.12 + depth * .53);
    ctx.fillStyle = Math.abs(x - sunX) < 48 + depth * 117 ? accent + '71' : i % 2 ? horizon + '31' : dark + '61';
    ctx.fillRect(x, y, 2 + random() ** 2 * (19 + depth * 157), .6 + random() * (1 + depth * 2));
  }

  if (dunes) {
    shore(ctx, -1, h * .51, near, accent + '80', w, h);
    shore(ctx, 1, h * .69, dark, accent + '61', w, h);
    ctx.strokeStyle = accent + '72';
    for (let i = 0; i < 30; i++) {
      ctx.beginPath();
      ctx.moveTo(w, h * .54 + i * 7);
      ctx.bezierCurveTo(w * .83, h * .52 + i * 7, w * .74, h * .64 + i * 9, w * .54, h * .71 + i * 9);
      ctx.stroke();
    }
    pine(ctx, w * .093, h * .82, 87, dark, accent + '76');
  } else {
    shore(ctx, -1, h * (coast ? .55 : .63), near, accent + '89', w, h);
    shore(ctx, 1, h * .74, dark, accent + '6a', w, h);
    if (level.motif === 'village') cabins(ctx, random, w, h, dark, accent);
    if (coast || level.motif === 'village' || alpine) {
      boat(ctx, w * .53, h * .741, 44, dark, sun);
      if (coast) boat(ctx, w * .25, h * .666, 27, dark, horizon);
    }
    for (let i = 0; i < 51; i++) {
      const x = random() * w * .47 - 13;
      const y = h * .79 + x * .32 + random() * 44;
      pine(ctx, x, y, 13 + random() ** 2 * 95, dark, near + '87');
    }
    for (let i = 0; i < 27; i++) {
      const x = w - random() * w * .26;
      const y = h * .79 + (w - x) * .14 + random() * 50;
      pine(ctx, x, y, 12 + random() ** 2 * 76, near, dark + 'b0');
    }
    if (level.motif === 'orchard') {
      blossom(ctx, random, w * .09, h * .95, h * .38, dark, accent);
      blossom(ctx, random, w * .89, h * .90, h * .32, dark, sun);
    } else if (coast) {
      polygon(ctx, dark, [w * .804, h * .61], [w * .83, h * .567], [w * .953, h * .553], [w, h * .565], [w, h * .613]);
      polygon(ctx, sun, [w * .887, h * .566], [w * .891, h * .458], [w * .911, h * .458], [w * .916, h * .564]);
      polygon(ctx, dark, [w * .885, h * .46], [w * .901, h * .438], [w * .918, h * .46]);
      ctx.fillStyle = accent;
      ctx.fillRect(w * .897, h * .46, 8, 9);
    }
  }

  ctx.strokeStyle = dark + 'b0';
  ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    const x = w * .24 + random() * w * .48;
    const y = h * .21 + random() * h * .17;
    const size = 6 + random() * 11;
    ctx.beginPath();
    ctx.moveTo(x - size, y);
    ctx.quadraticCurveTo(x - size * .5, y - 3, x, y + 3);
    ctx.quadraticCurveTo(x + size * .5, y - 3, x + size, y - 1);
    ctx.stroke();
  }

  for (let i = 0; i < 7400; i++) {
    ctx.fillStyle = i % 2 ? '#fff8d918' : '#10252219';
    const width = .5 + random() * 2.9;
    ctx.fillRect(random() * w, random() * h, width, .7 + random() * 1.3);
  }
  return art;
}
