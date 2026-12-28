import { BEACON, CREATURES, FIELD, PALETTE } from './config.js';
import { stageFor } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function gradient(ctx, x, y, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
  return paint;
}

function halo(ctx, x, y, radius, stops) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
  return paint;
}

function ellipse(ctx, x, y, rx, ry, paint, stroke = false) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (stroke) {
    ctx.strokeStyle = paint;
    ctx.stroke();
  } else {
    ctx.fillStyle = paint;
    ctx.fill();
  }
}

function polygon(ctx, points, paint) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = paint;
  ctx.fill();
}

function line(ctx, points, paint, width = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = width;
  ctx.strokeStyle = paint;
  ctx.stroke();
}

function scatter(count, seed, make) {
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  return Array.from({ length: count }, () => make(rand));
}

function cover(ctx, image) {
  const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ctx.drawImage(image, (W - width) / 2, (H - height) / 2, width, height);
}

const stars = scatter(96, 31, rand => [rand() * W, 12 + rand() * 193, 0.4 + rand() * 1.25, rand()]);
const currents = scatter(400, 19, rand => [rand() * W, 210 + 512 * rand() ** 1.25, rand(), rand() * TAU]);
const stones = scatter(82, 68, rand => [rand() * TAU, Math.sqrt(rand()), 2 + rand() * 13, rand()]);
const dust = scatter(35, 25, rand => [rand() * W, rand() * H, rand() * 8, rand()]);
const titleEnemies = [
  ['skulk', 560, 488, -0.2], ['razor', 1129, 527, -2.65], ['shell', 1109, 321, 2.82],
  ['spitter', 683, 290, 0.5], ['skulk', 1043, 569, -2.15], ['razor', 1193, 381, 3.05],
];

function paintSky(ctx, image) {
  ctx.fillStyle = gradient(ctx, 0, 0, W, H, [[0, '#081c2d'], [0.48, '#234653'], [0.74, '#587576'], [1, '#1e3449']]);
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    ctx.globalAlpha = 0.32;
    cover(ctx, image);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = gradient(ctx, 0, 0, 0, 370, [[0, '#0922366e'], [0.4, '#183b4b44'], [0.65, '#47646560'], [1, '#132a37']]);
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = halo(ctx, 1001, 141, 285, [[0, '#ffce917a'], [0.36, '#ddb0832b'], [1, '#adad9000']]);
  ctx.fillRect(704, 0, 576, 420);
  for (const [x, y, size, alpha] of stars) ellipse(ctx, x, y, size, size * 0.8, `rgba(239,233,189,${0.13 + alpha * 0.52})`);
  ctx.save();
  ctx.shadowColor = '#ffdc9a91';
  ctx.shadowBlur = 32;
  ellipse(ctx, 1001, 141, 39, 39, gradient(ctx, 972, 111, 1025, 172, [[0, '#fff1c6'], [1, '#e6a971']]));
  ctx.restore();
  for (let i = 0; i < 8; i++) {
    const y = 150 + i * 7;
    ellipse(ctx, 1004 + Math.sin(i) * 49, y, 210 - (i % 4) * 26, 2 + i % 3, '#b3aba940');
  }
  polygon(ctx, [[0, 215], [146, 226], [294, 206], [439, 216], [590, 191], [665, 207], [711, 201],
    [812, 222], [916, 218], [1035, 233], [1280, 220], [1280, 280], [0, 280]], '#213a4a');
  polygon(ctx, [[0, 222], [52, 217], [170, 239], [280, 233], [397, 243], [546, 233], [708, 244],
    [850, 237], [967, 244], [1102, 224], [1280, 237], [1280, 295], [0, 295]], '#244553');
  ctx.fillStyle = gradient(ctx, 0, 233, 0, H, [[0, '#3f6369'], [0.23, '#265361'], [0.61, '#153946'], [1, '#0a2432']]);
  ctx.fillRect(0, 234, W, H - 234);
  ctx.fillStyle = gradient(ctx, 733, 244, 1206, 267, [[0, '#8d8b7300'], [0.54, '#efc5946b'], [1, '#8d8b7300']]);
  ctx.fillRect(710, 238, 560, 35);
}

function paintWater(ctx, time, tide) {
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = gradient(ctx, 0, 240, 0, H, [[0, '#12293800'], [0.49, tide], [1, '#13263900']]);
  ctx.fillRect(0, 235, W, H);
  ctx.globalAlpha = 1;
  for (const [x, y, size, phase] of currents) {
    if (y < 237) continue;
    const depth = (y - 236) / (H - 236);
    const ref = Math.max(0, 1 - Math.abs(x - 1000) / (35 + depth * 280));
    const alpha = (0.12 + ref * 0.43) * (0.64 + Math.sin(time * 1.8 + phase) * 0.36);
    ctx.fillStyle = ref > 0.22 ? `rgba(251,199,143,${alpha})` : `rgba(135,211,209,${alpha})`;
    ctx.fillRect(x + Math.sin(time * 0.83 + phase) * 14 * depth, y, 4 + size * (20 + depth * 52), 0.65 + depth * 1.5);
  }
  for (let i = 0; i < 9; i++) {
    const y = 242 + i * i * 6.7;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(365, y - 22 + Math.sin(time * 0.7 + i) * 22, 641, y + 32, W, y - 12);
    ctx.strokeStyle = '#85ceca1a';
    ctx.lineWidth = 1 + i * 0.21;
    ctx.stroke();
  }
}

const rim = Array.from({ length: 42 }, (_, index) => {
  const angle = index / 42 * TAU;
  const edge = 1.02 + Math.sin(index * 4.72) * 0.035 + Math.cos(index * 1.7) * 0.048;
  return [FIELD.x + Math.cos(angle) * FIELD.rx * edge, FIELD.y + Math.sin(angle) * FIELD.ry * edge];
});

function paintIsland(ctx, time) {
  const { x, y, rx, ry } = FIELD;
  ellipse(ctx, x + 10, y + 18, rx + 30, ry + 20, '#0b2530a8');
  for (let i = 0; i < 4; i++) {
    const shift = (time * 12 + 13 * i) % 52;
    ctx.globalAlpha = (1 - shift / 52) * 0.48;
    ellipse(ctx, x, y + 9, rx + shift + 7, ry + shift * 0.49 + 7, PALETTE.foam, true);
  }
  ctx.globalAlpha = 1;
  polygon(ctx, rim.map(([px, py]) => [px, py + 15]), '#24363b');
  polygon(ctx, rim.map(([px, py]) => [px, py + 7]), '#6b7e70');
  polygon(ctx, rim, gradient(ctx, x - 110, y - 121, x + 121, y + 119,
    [[0, '#80968a'], [0.32, '#6d8579'], [0.65, '#4e6d66'], [1, '#344d4d']]));
  for (const [angle, radius, size, light] of stones) {
    const px = x + Math.cos(angle) * rx * radius * 0.98;
    const py = y + Math.sin(angle) * ry * radius * 0.98;
    ellipse(ctx, px + 1, py + 2, size, size * 0.48, '#182e3468');
    polygon(ctx, [[px - size, py], [px - size * 0.36, py - size * 0.55], [px + size * 0.52, py - size * 0.42],
      [px + size, py + size * 0.22], [px + size * 0.11, py + size * 0.45]], light > 0.51 ? '#9aa89983' : '#536d68');
    if (light > 0.68) line(ctx, [[px - size * 0.65, py - size * 0.11], [px - size * 0.34, py - size * 0.52],
      [px + size * 0.47, py - size * 0.38]], '#b5cbb584');
  }
  for (const [px, py, size] of [[710, 413, 35], [728, 470, 23], [982, 502, 29], [1056, 406, 28], [800, 325, 28]]) {
    ellipse(ctx, px + 3, py + 5, size + 3, size * 0.43, '#182b359c');
    polygon(ctx, [[px - size, py], [px - size * 0.53, py - size * 0.56], [px + size * 0.46, py - size * 0.54],
      [px + size, py + 2], [px + size * 0.4, py + size * 0.28], [px - 4, py + size * 0.24]], '#455e61');
    polygon(ctx, [[px - size, py], [px - size * 0.53, py - size * 0.56], [px + size * 0.46, py - size * 0.54],
      [px + size * 0.17, py - size * 0.06], [px - 4, py + size * 0.12]], '#809891');
  }
  for (let i = 0; i < 17; i++) {
    const px = 749 + i * 7.7;
    const py = 489 - Math.sin(i / 17 * Math.PI * 0.57) * 72;
    ellipse(ctx, px, py, 6.5, 3, '#a6a8916b');
  }
}

function paintBeam(ctx, time, health) {
  const x = BEACON.x;
  const y = BEACON.y - 147;
  const angle = Math.sin(time * 0.55) * 0.68 + 0.08;
  const strength = health > 0 ? 0.63 + health * 0.0037 : 0.04;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = strength;
  polygon(ctx, [[0, -7], [632, -76], [632, 58], [0, 7]], gradient(ctx, 0, 0, 632, 0,
    [[0, '#ffdf8ecf'], [0.12, '#ffcc7885'], [0.52, '#ffd59d31'], [1, '#d3996600']]));
  polygon(ctx, [[0, -3], [-710, -46], [-710, 35], [0, 3]], gradient(ctx, 0, 0, -710, 0,
    [[0, '#ffe8ab72'], [0.44, '#ffd69c17'], [1, '#d3996600']]));
  ctx.restore();
}

function paintTower(ctx, time, health) {
  const { x, y } = BEACON;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 13, 9, 61, 25, '#172a32a3');
  ellipse(ctx, 0, 3, 42, 17, '#686f60');
  ellipse(ctx, 0, -2, 39, 14, '#b4ab8b');
  const body = [[-27, -3], [-17, -124], [17, -124], [28, -3], [14, 6], [-14, 6]];
  polygon(ctx, body, gradient(ctx, -29, 0, 29, 0, [[0, '#626e69'], [0.26, '#b7bca0'], [0.45, '#f1dabb'], [0.72, '#c2a88e'], [1, '#726d66']]));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(...body[0]);
  body.slice(1).forEach(point => ctx.lineTo(...point));
  ctx.closePath();
  ctx.clip();
  const red = gradient(ctx, -26, 0, 27, 0, [[0, '#694b52'], [0.46, '#ce7867'], [1, '#814754']]);
  polygon(ctx, [[-36, -96], [32, -111], [33, -80], [-36, -65]], red);
  polygon(ctx, [[-36, -40], [32, -55], [33, -34], [-36, -19]], red);
  for (const height of [-105, -89, -73, -57, -41, -25, -9]) line(ctx, [[-30, height], [33, height - 2]], '#ddcbae35');
  ctx.restore();
  polygon(ctx, [[-8, 1], [-8, -21], [0, -26], [9, -21], [9, 2]], '#374045');
  line(ctx, [[-5, -3], [-5, -19], [0, -22], [6, -19]], '#b18c73', 1.8);
  ctx.fillStyle = '#404b4d';
  ctx.fillRect(-4, -70, 8, 13);
  ctx.fillStyle = '#f1bf80';
  ctx.fillRect(-2, -68, 3, 8);
  polygon(ctx, [[-27, -127], [-26, -120], [-16, -115], [16, -115], [27, -121], [27, -127]], '#545c5e');
  ellipse(ctx, 0, -127, 28, 8, '#b9afa0');
  for (const column of [-26, -17, -7, 7, 17, 26]) line(ctx, [[column, -128], [column, -139]], '#3f4e52', 2);
  line(ctx, [[-26, -139], [-17, -136], [17, -136], [26, -139]], '#9eaba4', 2);
  const lamp = health > 0 ? '#fff1ad' : '#647173';
  ctx.fillStyle = gradient(ctx, -18, 0, 18, 0, [[0, '#b08157'], [0.48, lamp], [1, '#a47755']]);
  ctx.fillRect(-18, -158, 36, 30);
  if (health > 0) {
    const glow = halo(ctx, 0, -145, 76, [[0, '#fff1b7b3'], [0.21, '#ffc77a73'], [1, '#ffc77a00']]);
    ctx.globalAlpha = 0.86 + Math.sin(time * 5) * 0.1;
    ctx.fillStyle = glow;
    ctx.fillRect(-76, -221, 152, 152);
    ctx.globalAlpha = 1;
  }
  for (const column of [-17, -7, 8, 17]) line(ctx, [[column, -158], [column, -129]], '#4c5151', 2.6);
  polygon(ctx, [[-24, -157], [-21, -164], [0, -180], [22, -164], [25, -157]],
    gradient(ctx, -26, -164, 25, -157, [[0, '#526c72'], [0.45, '#879592'], [0.64, '#465b66'], [1, '#2d4552']]));
  line(ctx, [[-23, -158], [25, -158]], '#b7a28e', 2);
  line(ctx, [[0, -180], [0, -189]], '#bdccbe', 2);
  ellipse(ctx, 0, -189, 2.5, 2.5, '#f1c38c');
  ctx.restore();
}

function creature(ctx, enemy, time) {
  const { x, y, radius: r, kind, angle, flash } = enemy;
  const { color, dark } = CREATURES[kind];
  const bob = Math.sin(time * 5 + x * 0.04);
  ellipse(ctx, x, y + r * 0.4, r * 1.42, r * 0.59, '#081c294f');
  ctx.save();
  ctx.translate(x, y + bob * 1.9);
  ctx.rotate(angle);
  ctx.lineCap = 'round';
  for (const sign of [-1, 1]) {
    const fin = kind === 'razor' ? 0.11 : 0.52;
    ctx.beginPath();
    ctx.moveTo(r * 0.39, sign * r * 0.28);
    ctx.quadraticCurveTo(-r * 0.22, sign * r * (1.35 + bob * 0.09), -r * 1.12, sign * r * (1.23 + fin));
    ctx.quadraticCurveTo(-r * 0.46, sign * r * 0.76, -r * 0.69, sign * r * 0.28);
    ctx.fillStyle = dark;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.52;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  polygon(ctx, [[-r * 0.5, 0], [-r * 1.65, -r * 0.43], [-r * 1.28, 0], [-r * 1.65, r * 0.41]], dark);
  const shell = gradient(ctx, 0, -r, 0, r, [[0, flash > 0 ? '#fff3d8' : color], [0.6, dark], [1, '#132733']]);
  ellipse(ctx, -r * 0.1, 0, r * 0.92, r * (kind === 'razor' ? 0.57 : 0.78), shell);
  if (kind === 'shell' || kind === 'leviathan') {
    for (let i = 0; i < 3; i++) {
      const px = (-0.6 + i * 0.37) * r;
      polygon(ctx, [[px - r * 0.22, -r * 0.47], [px, -r * 0.95], [px + r * 0.11, -r * 0.4],
        [px + r * 0.27, 0], [px, r * 0.23]], i === 1 ? color : '#d4b3af');
    }
  }
  ellipse(ctx, r * 0.47, 0, r * 0.5, r * 0.55, shell);
  ctx.shadowColor = kind === 'spitter' ? '#d6fc74' : '#ffba70';
  ctx.shadowBlur = 9;
  for (const sign of [-1, 1]) ellipse(ctx, r * 0.57, sign * r * 0.28, r * 0.16, r * 0.095, '#ffe4a1');
  ctx.restore();
  if (enemy.maxHealth >= 3 && enemy.health < enemy.maxHealth) {
    ctx.fillStyle = '#102733';
    ctx.fillRect(x - r, y - r - 10, r * 2, 3);
    ctx.fillStyle = color;
    ctx.fillRect(x - r, y - r - 10, r * 2 * enemy.health / enemy.maxHealth, 3);
  }
}

function keeper(ctx, p, time, title) {
  const y = p.y + (title ? Math.sin(time * 2.4) * 1.8 : 0);
  ellipse(ctx, p.x + 2, y + 7, 15, 8, '#10232eaa');
  ctx.save();
  ctx.translate(p.x, y);
  if (p.guard > 0 && Math.sin(time * 42) > 0) ctx.globalAlpha = 0.55;
  ctx.rotate(p.angle);
  for (const side of [-1, 1]) ellipse(ctx, -8, side * 6, 7, 4, '#223740');
  ellipse(ctx, -2, 0, 13, 12, gradient(ctx, 0, -11, 0, 11, [[0, '#ffd294'], [0.55, '#c48155'], [1, '#714a42']]));
  ellipse(ctx, -1, 0, 7.6, 7.6, gradient(ctx, -5, -6, 5, 6, [[0, '#ffe1a0'], [1, '#b86c4c']]));
  line(ctx, [[-5, 7], [8, 5], [22, 5]], '#172b37', 6);
  line(ctx, [[4, 4], [21, 4]], '#abc6c5', 2);
  ellipse(ctx, 22, 5, 2, 3, '#60e2d3');
  ctx.restore();
}

const burstStyles = {
  spawn: [10, PALETTE.foam, 65], shot: [6, PALETTE.gold, 120], hit: [7, PALETTE.foam, 96],
  kill: [22, PALETTE.keeper, 210], hurt: [17, PALETTE.hit, 155], dash: [14, PALETTE.keeper, 150],
  trail: [2, PALETTE.foam, 31], flare: [48, PALETTE.gold, 420], spit: [8, '#cde986', 105],
  repair: [22, PALETTE.keeper, 137], win: [45, PALETTE.gold, 235], loss: [22, PALETTE.hit, 164],
};

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const sky = document.createElement('canvas');
  sky.width = W;
  sky.height = H;
  const skyContext = sky.getContext('2d');
  const image = new Image();
  image.addEventListener('load', () => paintSky(skyContext, image));
  image.src = './assets/bg.jpg';
  paintSky(skyContext, image);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [];
  const popups = [];
  const ripples = [];
  let shake = 0;
  let resizePending = true;
  new ResizeObserver(() => { resizePending = true; }).observe(canvas);

  function resize() {
    if (!resizePending) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    resizePending = false;
  }

  function react(events) {
    for (const event of events) {
      const { type, x, y, kind, points, combo } = event;
      const style = burstStyles[type];
      if (!style) continue;
      const [count, color, speed] = style;
      const muzzle = type === 'shot' ? 21 : 0;
      const ox = muzzle * Math.cos(event.angle || 0);
      const oy = muzzle * Math.sin(event.angle || 0);
      for (let i = 0; i < (reduced ? Math.ceil(count / 3) : count); i++) {
        const angle = type === 'shot' ? event.angle + (Math.random() - 0.5) * 0.9 : Math.random() * TAU;
        const velocity = speed * (0.22 + Math.random() * 0.78);
        const life = 0.18 + Math.random() * 0.46;
        particles.push({ x: x + ox, y: y + oy, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
          size: 1.2 + Math.random() * 3.4, color: kind && i % 2 ? CREATURES[kind].color : color, life, maxLife: life });
      }
      if (type === 'kill') popups.push({ x, y: y - 14, life: 0.95, text: `+${points}${combo > 1 ? `  ·  ×${combo}` : ''}` });
      if (type === 'repair') popups.push({ x, y: y - 14, life: 0.95, text: 'REPAIRED' });
      if (type === 'spawn' || type === 'kill' || type === 'flare') ripples.push({ x, y, age: 0, max: type === 'flare' ? 415 : 46, color });
      if (!reduced && (type === 'hurt' || type === 'flare' || type === 'loss' || kind === 'leviathan' && type === 'kill')) shake = type === 'flare' ? 15 : 9;
    }
  }

  function effects(dt) {
    for (let i = ripples.length - 1; i >= 0; i--) {
      const ring = ripples[i];
      ring.age += dt * 1.8;
      if (ring.age >= 1) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = (1 - ring.age) * 0.7;
      ctx.lineWidth = 3;
      const radius = 5 + ring.age * ring.max;
      ellipse(ctx, ring.x, ring.y, radius, radius * 0.61, ring.color, true);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 2;
      p.vy *= 1 - dt * 2;
      ctx.globalAlpha = p.life / p.maxLife;
      line(ctx, [[p.x - p.vx * 0.032, p.y - p.vy * 0.032], [p.x, p.y]], p.color, p.size);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 19px system-ui';
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      popup.y -= 31 * dt;
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#142431';
      ctx.strokeText(popup.text, popup.x, popup.y);
      ctx.fillStyle = PALETTE.light;
      ctx.fillText(popup.text, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  function render(game, time, dt, portraitTitle) {
    resize();
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'title';
    const motion = reduced ? time * 0.25 : time;
    ctx.drawImage(sky, 0, 0);
    ctx.save();
    if (title && portraitTitle) ctx.translate(-174, 0);
    if (shake > 0.15) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      shake *= Math.exp(-dt * 13);
    }
    paintWater(ctx, motion, stageFor(game).tide);
    paintIsland(ctx, motion);
    for (const [x, y, drift, size] of dust) {
      const px = (x + motion * (5 + drift)) % W;
      const py = y + Math.sin(motion + x) * 4;
      ellipse(ctx, px, py, 0.7 + size, 0.6 + size, size > 0.66 ? '#f7ce958e' : '#b8e0d44d');
    }
    paintBeam(ctx, motion, game.beacon);
    const enemies = title ? titleEnemies.map(([kind, x, y, angle]) => ({
      kind, x: x + Math.sin(motion + y) * 6, y, angle, radius: CREATURES[kind].radius,
    })) : game.enemies;
    const actors = [...enemies, game.player, BEACON].sort((a, b) => a.y - b.y);
    for (const actor of actors) {
      if (actor === BEACON) paintTower(ctx, motion, game.beacon);
      else if (actor === game.player) keeper(ctx, actor, motion, title);
      else creature(ctx, actor, motion);
    }
    for (const drop of game.drops) {
      const lift = Math.sin(motion * 5) * 5;
      const y = drop.y + lift;
      ellipse(ctx, drop.x, drop.y + 4, 12, 5, '#183138a8');
      ellipse(ctx, drop.x, y, 19, 19, halo(ctx, drop.x, y, 19, [[0, '#7ce7d9a8'], [1, '#7ce7d900']]));
      polygon(ctx, [[drop.x, y - 10], [drop.x + 9, y], [drop.x, y + 10], [drop.x - 9, y]], '#63e1cd');
      line(ctx, [[drop.x - 4, y], [drop.x + 4, y]], '#123544', 2);
      line(ctx, [[drop.x, y - 4], [drop.x, y + 4]], '#123544', 2);
    }
    for (const bullet of game.bullets) {
      line(ctx, [[bullet.x - bullet.vx * 0.029, bullet.y - bullet.vy * 0.029], [bullet.x, bullet.y]], '#ffbd5875', 7);
      line(ctx, [[bullet.x - bullet.vx * 0.016, bullet.y - bullet.vy * 0.016], [bullet.x, bullet.y]], '#fff1b0', 3);
    }
    for (const bolt of game.bolts) {
      line(ctx, [[bolt.x - bolt.vx * 0.09, bolt.y - bolt.vy * 0.09], [bolt.x, bolt.y]], '#ade16ca1', 4);
      ellipse(ctx, bolt.x, bolt.y, 7, 7, '#d0ef86');
      ellipse(ctx, bolt.x + 1, bolt.y - 1, 3, 3, '#f7ffd2');
    }
    effects(dt);
    ctx.restore();
    if (title && !portraitTitle) {
      ctx.fillStyle = gradient(ctx, 0, 0, 864, 0, [[0, '#041620f2'], [0.43, '#071b25d9'], [0.72, '#0618224d'], [1, '#06182200']]);
      ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#06141e55'], [0.2, '#06141e00'], [0.79, '#05182100'], [1, '#05171fc9']]);
    ctx.fillRect(0, 0, W, H);
  }

  function clear() {
    particles.length = 0;
    popups.length = 0;
    ripples.length = 0;
    shake = 0;
  }

  return { render, react, clear };
}
