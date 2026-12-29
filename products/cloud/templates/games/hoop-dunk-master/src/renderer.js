import { PALETTE, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const FLOOR = 455;

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function rect(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function linear(ctx, x, y, ex, ey, stops) {
  const gradient = ctx.createLinearGradient(x, y, ex, ey);
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
  return gradient;
}

function radial(ctx, x, y, r, inner, outer, fx = x, fy = y) {
  const gradient = ctx.createRadialGradient(fx, fy, 0, x, y, r);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  return gradient;
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function arena(ctx, art, tint, title) {
  ctx.fillStyle = linear(ctx, 0, 0, W, H, [[0, '#081019'], [.54, '#111e30'], [1, tint]]);
  ctx.fillRect(0, 0, W, H);
  if (art.naturalWidth) {
    const scale = Math.max(W / art.naturalWidth, H / art.naturalHeight);
    const w = art.naturalWidth * scale;
    const h = art.naturalHeight * scale;
    ctx.drawImage(art, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.fillStyle = radial(ctx, 947, 285, 640, tint + 'dd', tint + '00', 940, 260);
  ctx.fillRect(0, 0, W, FLOOR);
  ctx.fillStyle = linear(ctx, 0, 0, 0, FLOOR, [[0, '#050b15a8'], [.55, '#080f1900'], [1, '#07141ee8']]);
  ctx.fillRect(0, 0, W, FLOOR);

  for (let row = 0; row < 4; row++) {
    const y = 226 + row * 42;
    const shift = 27 * row;
    line(ctx, [[0, y + 43], [620, y + 43], [W, y - 30]], '#80c5dc18', 2);
    for (let column = 0; column < 43; column++) {
      const x = column * 33 - shift;
      const seatY = y + 27 - Math.max(0, x - 620) * .11;
      const alpha = ((column * 13 + row * 7) % 13) / 70 + .08;
      rect(ctx, x, seatY, 22, 11, 2, `rgba(5,14,25,${alpha + .42})`, `rgba(117,185,198,${alpha})`);
      if ((column + 3 * row) % 11 === 0) rect(ctx, x + 9, seatY - 4, 3, 2, 1, '#88ffe583');
    }
  }

  polygon(ctx, [[570, 127], [578, 131], [765, 389], [545, 409]],
    linear(ctx, 580, 125, 660, 410, [[0, '#afeaff25'], [1, '#afeaff00']]));
  polygon(ctx, [[1184, 82], [1217, 90], [1235, 360], [889, 382]],
    linear(ctx, 1200, 82, 1030, 390, [[0, '#7ce9ff42'], [1, '#7ce9ff00']]));
  for (const [x, y, size] of [[562, 126, 29], [1189, 86, 55]]) {
    ellipse(ctx, x, y, size * 1.15, 11, '#0b1a2a', '#8ad7eb37');
    for (let i = -2; i <= 2; i++) ellipse(ctx, x + i * size / 3, y + i * .6, size / 9, 2, '#c5faff');
    ellipse(ctx, x, y, size * 1.42, size * .22, radial(ctx, x, y, size * 1.42, '#9fefffaf', '#76eaff00'));
  }

  ctx.fillStyle = linear(ctx, 0, FLOOR - 35, 0, FLOOR, [[0, '#121d29'], [1, '#07111a']]);
  ctx.fillRect(0, FLOOR - 35, W, 35);
  line(ctx, [[0, FLOOR - 35], [W, FLOOR - 35]], '#79daed45', 2);
  line(ctx, [[0, FLOOR - 17], [W, FLOOR - 17]], '#5dd7f02a');
  for (let x = 25; x < W; x += 56) rect(ctx, x, FLOOR - 28, 32, 3, 1, x % 3 ? '#54d5e077' : '#9dfcfac8');

  ctx.fillStyle = linear(ctx, 0, FLOOR, 0, H, [[0, '#3a3535'], [.25, '#655045'], [.62, '#59382e'], [1, '#281b22']]);
  ctx.fillRect(0, FLOOR, W, H - FLOOR);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, FLOOR, W, H - FLOOR);
  ctx.clip();
  for (let i = -20; i < 23; i++) {
    const top = 800 + i * 26;
    const end = 800 + i * 100;
    polygon(ctx, [[top, FLOOR], [top + 26, FLOOR], [end + 100, H], [end, H]],
      i % 2 ? '#e4a47b0c' : '#0d0e171f');
    line(ctx, [[top, FLOOR], [end, H]], '#251c255f');
    for (let j = 0; j < 5; j++) {
      const depth = ((j * 71 + i * i * 11) % 234 + 234) % 234 + 11;
      const t = depth / (H - FLOOR);
      const x = top + (end - top) * t;
      const space = 26 + 74 * t;
      line(ctx, [[x, FLOOR + depth], [x + space, FLOOR + depth]], '#dd8f612a');
      line(ctx, [[x + space * .18, FLOOR + depth + 5], [x + space * .78, FLOOR + depth + 6]], '#f8c29c13');
    }
  }
  ctx.fillStyle = radial(ctx, 1020, 517, 388, '#b6f0ff4c', '#b6f0ff00', 997, 485);
  ctx.fillRect(0, FLOOR, W, H - FLOOR);
  ellipse(ctx, 828, 555, 398, 76, null, '#f3d9b680', 3);
  ellipse(ctx, 828, 555, 391, 70, null, '#f3d9b630');
  polygon(ctx, [[884, 467], [1103, 467], [1240, 606], [827, 606]], '#1a646454');
  line(ctx, [[884, 467], [1103, 467], [1240, 606], [827, 606], [884, 467]], '#d4e9dc83', 3);
  line(ctx, [[0, 642], [630, 642], [W, 683]], '#e2c3a05c', 3);
  ctx.restore();
  line(ctx, [[0, FLOOR], [W, FLOOR]], '#a4ede6a1', 2);
  ctx.fillStyle = radial(ctx, W * .58, H * .45, W * .72, '#03081100', '#030811dd');
  ctx.fillRect(0, 0, W, H);
  if (title) {
    ctx.fillStyle = linear(ctx, 0, 0, W, 0, [[0, '#071019f9'], [.38, '#071019e2'], [.62, '#07101936'], [1, '#07101900']]);
    ctx.fillRect(0, 0, W, H);
  }
}

function glass(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 129, 211, 107, 19, radial(ctx, 129, 211, 107, '#02070ac4', '#02070a00'));
  line(ctx, [[51, -40], [127, -90], [149, -63], [149, 196]], '#060f18', 29);
  line(ctx, [[59, -44], [127, -86], [144, -63], [144, 193]], '#355063', 15);
  line(ctx, [[71, -49], [127, -82], [139, -60], [139, 189]], '#8db4c07e', 3);
  rect(ctx, 125, 91, 32, 108, 5, linear(ctx, 125, 0, 157, 0, [[0, '#14212e'], [.43, '#294352'], [1, '#07121d']]), '#7095aa72');
  rect(ctx, 121, 192, 41, 12, 4, '#0c1721', '#778e9d5c');
  ctx.save();
  ctx.transform(1, -.13, .13, 1, 38, -36);
  ctx.shadowColor = '#050a11d9';
  ctx.shadowBlur = 23;
  ctx.shadowOffsetY = 9;
  rect(ctx, -89, -78, 186, 123, 8, '#061421');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  rect(ctx, -91, -84, 183, 124, 7, linear(ctx, -90, -84, 91, 40,
    [[0, '#e2ffff'], [.18, '#7eacb9'], [.51, '#324d5e'], [.78, '#9ebfcd'], [1, '#d8ffff']]));
  rect(ctx, -86, -79, 173, 114, 4, linear(ctx, -80, -79, 69, 35,
    [[0, '#a8e2ef'], [.19, '#508397'], [.46, '#17364c'], [.75, '#345969'], [1, '#537987']]), '#e1fcff95');
  polygon(ctx, [[-76, -69], [-35, -69], [53, 26], [22, 26]], '#d6faff2c');
  polygon(ctx, [[-18, -69], [-5, -69], [70, 26], [61, 26]], '#defbff26');
  line(ctx, [[-80, -72], [80, -72]], '#defbffc9', 2);
  rect(ctx, -37, -25, 75, 51, 2, '#22364926', '#020e20aa');
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#d6fdfbcc';
  ctx.stroke();
  for (const dx of [-79, 80]) {
    ellipse(ctx, dx, -66, 2.5, 2.5, '#152f3d', '#e3faffaa');
    ellipse(ctx, dx, 24, 2.5, 2.5, '#152f3d', '#e3faffaa');
  }
  ctx.restore();
  rect(ctx, 21, -17, 36, 19, 4, '#7f3121', '#ffae71');
  ctx.restore();
}

function hoop(ctx, x, y, scale, ripple, front) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (front) {
    ctx.beginPath();
    ctx.ellipse(0, 0, 43, 11, 0, 0, Math.PI);
    ctx.strokeStyle = '#a33521';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, -2, 43, 11, 0, 0, Math.PI);
    ctx.strokeStyle = '#ffac70';
    ctx.lineWidth = 4;
    ctx.stroke();
  } else {
    const rows = [0, 14, 28, 41, 52];
    const widths = [41, 35, 27, 22, 20];
    const node = (column, row) => {
      const a = (column + row * .5) * Math.PI / 5;
      return [Math.cos(a) * widths[row] + ripple * row * 2.6, rows[row] + Math.sin(a) * (8 - row) + Math.abs(ripple) * row * 2];
    };
    ctx.lineJoin = 'round';
    for (let r = 0; r < rows.length - 1; r++) {
      for (let i = 0; i < 10; i++) {
        const point = node(i, r);
        const color = i < 5 ? '#d5f6ffb2' : '#6fa7bf88';
        line(ctx, [node(i - 1, r + 1), point, node(i, r + 1)], '#0b151fac', 3.6);
        line(ctx, [node(i - 1, r + 1), point, node(i, r + 1)], color, 1.55);
      }
    }
    ellipse(ctx, ripple * 10.4, 52 + Math.abs(ripple) * 8, 20, 4, null, '#bbd8ec9a', 1.5);
    ellipse(ctx, 0, 0, 43, 11, '#14152544', '#72291e', 8);
    ellipse(ctx, 0, -2, 43, 11, null, '#f0804b', 3);
  }
  ctx.restore();
}

function basketball(ctx, x, y, r, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r / 40, r / 40);
  ellipse(ctx, 0, 0, 40, 40, radial(ctx, 4, 4, 46, '#ffc08a', '#7d2615', -15, -20), '#4b1d1a', 1.5);
  ellipse(ctx, 0, 0, 39, 39, radial(ctx, 5, 12, 52, '#fa742200', '#3b102250', -19, -19));
  ctx.beginPath();
  ctx.arc(0, 0, 39, 0, Math.PI * 2);
  ctx.clip();
  ctx.rotate(angle);
  ctx.fillStyle = '#55201165';
  for (let i = 0; i < pebble.length; i++) {
    const [px, py, size] = pebble[i];
    ctx.fillRect(px, py, size, size);
  }
  const seams = () => {
    ctx.beginPath();
    ctx.moveTo(-40, -5); ctx.bezierCurveTo(-14, 19, 22, 17, 40, 2);
    ctx.moveTo(-8, -41); ctx.bezierCurveTo(14, -22, 11, 21, -7, 42);
    ctx.moveTo(-30, -30); ctx.bezierCurveTo(-11, -13, -16, 12, -37, 25);
    ctx.moveTo(29, -32); ctx.bezierCurveTo(17, -17, 21, 16, 36, 24);
  };
  ctx.translate(0, .85);
  seams();
  ctx.strokeStyle = '#ffd6a180';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.translate(0, -.85);
  seams();
  ctx.strokeStyle = '#4e221d';
  ctx.lineWidth = 1.65;
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r / 40, r / 40);
  ctx.rotate(-.6);
  ellipse(ctx, 0, -29, 23, 7, radial(ctx, 0, -29, 21, '#fff3c873', '#ffdda000'));
  ctx.restore();
}

const pebble = Array.from({ length: 430 }, (_, i) => {
  const angle = i * 2.399963;
  const r = Math.sqrt((i + .5) / 430) * 39;
  return [Math.cos(angle) * r, Math.sin(angle) * r, .24 + i % 7 * .075];
});

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const scenery = document.createElement('canvas');
  scenery.width = W;
  scenery.height = H;
  const scene = scenery.getContext('2d');
  const art = new Image();
  art.src = './assets/bg.jpg';
  let sceneId = '';
  let clock = 0;
  let trail = [];
  let effects = [];
  let popups = [];
  let shake = 0;
  let net = 0;
  let lastShot = null;
  let lastPhase;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  }

  function event({ type, x, y, points, streak, direction }) {
    if (type === 'start' || type === 'menu') {
      effects = [];
      popups = [];
      trail = [];
      shake = net = 0;
    }
    if (x === undefined) return;
    const made = points > 0;
    const color = made ? (type === 'swish' ? PALETTE.teal : PALETTE.orange) : PALETTE.miss;
    const label = { swish: 'SWISH!', rim: 'RIM IN', short: 'TOO SHORT', long: 'TOO LONG' }[type];
    popups.push({ x, y: y - 48, points, streak, label, color, age: 0 });
    shake = motion.matches ? 0 : made ? 6 + Math.min(streak, 7) : 4;
    net = made ? (type === 'swish' ? 1 : .64) : 0;
    const count = motion.matches ? 0 : made ? 33 : 12;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 58 + Math.random() * (made ? 260 : 125);
      effects.push({
        x, y, vx: Math.cos(angle) * speed + (made ? 0 : direction * 28),
        vy: Math.sin(angle) * speed, age: 0, life: .28 + Math.random() * .58,
        color: i % 3 ? color : PALETTE.ice, size: 2 + Math.random() * 4,
      });
    }
  }

  function frame(game, dt) {
    const { state } = game;
    const title = state.phase === 'title';
    const { tint, rimX, rimY, ballX } = game.stage();
    const paused = state.phase === 'paused';
    const step = paused ? 0 : dt;
    if (state.phase !== lastPhase && title) event({ type: 'menu' });
    lastPhase = state.phase;
    clock += step;
    const key = `${state.level}:${title}:${art.naturalWidth}`;
    if (key !== sceneId) {
      arena(scene, art, tint, title);
      sceneId = key;
    }
    const x = title ? 950 : rimX;
    const y = title ? 319 : rimY;
    const size = title ? 1.35 : 1;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(scenery, 0, 0);
    ctx.save();
    shake = Math.max(0, shake - step * 35);
    if (shake) ctx.translate(Math.sin(clock * 91) * shake, Math.cos(clock * 77) * shake * .55);

    const drift = motion.matches ? 0 : clock;
    for (let i = 0; i < 23; i++) {
      const px = (i * 101.77 + drift * (5 + i % 4)) % W;
      const py = 117 + (i * 47.11 + drift * 4) % 300;
      ctx.globalAlpha = .15 + .13 * Math.sin(drift + i);
      ctx.fillStyle = PALETTE.ice;
      ctx.fillRect(px, py, i % 4 ? 1 : 2, i % 4 ? 1 : 2);
    }
    ctx.globalAlpha = 1;
    glass(ctx, x, y, size);
    net = Math.max(0, net - step * 1.9);
    hoop(ctx, x, y, size, net * Math.sin(net * 14), false);

    const { shot, power, charging } = state;
    if (shot !== lastShot) trail = [];
    lastShot = shot;
    if (shot && step > 0 && !motion.matches) {
      trail.unshift([shot.x, shot.y]);
      if (trail.length > 10) trail.pop();
    }
    for (let i = trail.length - 1; i > 0; i--) {
      const [tx, ty] = trail[i];
      ctx.globalAlpha = (1 - i / trail.length) * .22;
      ellipse(ctx, tx, ty, 19 - i, 19 - i, shot.kind === 'swish' ? PALETTE.teal : PALETTE.orange);
    }
    ctx.globalAlpha = 1;

    if (title) {
      const bounce = Math.sin(drift * 1.85) * 7;
      ctx.save();
      ctx.translate(827, 600);
      ctx.scale(1, .20);
      ellipse(ctx, 0, 0, 158, 158, radial(ctx, 0, 0, 158, '#02060bef', '#02060b00'));
      ctx.restore();
      basketball(ctx, 829, 490 + bounce, 105, -.32 + Math.sin(drift * .8) * .13);
    } else if (shot || state.phase === 'playing' || paused) {
      const ballY = shot ? shot.y : 505 - power * 22 + Math.sin(drift * 3.1) * 3;
      const bx = shot ? shot.x : ballX;
      const height = Math.max(0, 555 - ballY);
      ellipse(ctx, bx + 10, 561, 46 - height * .035, 7, '#05080b70');
      if (charging) {
        const aura = 33 + power * 29;
        ellipse(ctx, bx, ballY, aura, aura, radial(ctx, bx, ballY, aura, '#ffba574e', '#ff953300'));
        ellipse(ctx, bx, ballY, 29 + power * 12, 29 + power * 12, null,
          power >= game.target().min && power <= game.target().max ? PALETTE.teal : '#ffad6b92', 2);
      }
      basketball(ctx, bx, ballY, shot ? 22 - Math.min(6, shot.age * 8) : 26, shot ? shot.age * 9 : -.28 + power * 2.9);
    }
    hoop(ctx, x, y, size, 0, true);

    effects = effects.filter(p => p.age < p.life);
    effects.forEach(p => {
      p.age += step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.vy += 340 * step;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      line(ctx, [[p.x, p.y], [p.x - p.vx * .034, p.y - p.vy * .034]], p.color, p.size);
    });
    popups = popups.filter(p => p.age < 1.22);
    popups.forEach(p => {
      p.age += step;
      ctx.globalAlpha = Math.min(1, Math.max(0, (1.22 - p.age) * 3.8));
      const rise = motion.matches ? 0 : 46 * (1 - Math.exp(-p.age * 4));
      const px = Math.min(W - 172, p.x - 115);
      const py = p.y - rise;
      ctx.textAlign = 'center';
      ctx.font = 'italic 950 42px system-ui';
      ctx.lineWidth = 7;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#08141f';
      ctx.fillStyle = p.color;
      const headline = p.points ? `${p.label}  +${p.points}` : p.label;
      ctx.strokeText(headline, px, py);
      ctx.fillText(headline, px, py);
      if (p.streak > 1) {
        ctx.font = 'italic 850 23px system-ui';
        ctx.strokeText(`${p.streak} IN A ROW`, px, py + 28);
        ctx.fillText(`${p.streak} IN A ROW`, px, py + 28);
      }
    });
    ctx.restore();
  }

  return { resize, event, frame };
}
