import { BOARD, PALETTE, RULES, TURN } from './config.js';
import { bunAngle, clamp, orbitPoint, targetAt } from './game.js';

const { centerX: X, centerY: Y, width: W, height: H } = BOARD;
const TARGET = orbitPoint(BOARD.catchAngle);
const CATCH_Y = TARGET.y - 8;

function gradient(ctx, top, bottom, stops) {
  const paint = ctx.createLinearGradient(0, top, 0, bottom);
  stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
  return paint;
}

function oval(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TURN);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, x1, y1, x2, y2, color, width) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function art(width, height, draw) {
  const layer = document.createElement('canvas');
  layer.width = width * 2;
  layer.height = height * 2;
  const ctx = layer.getContext('2d');
  ctx.scale(2, 2);
  draw(ctx);
  return layer;
}

function drawScenery(ctx) {
  const shade = gradient(ctx, 0, H, [
    [0, '#fff3c62b'], [0.41, '#eaffc712'], [0.56, '#3459410a'], [0.78, '#24513d4f'], [1, '#0e332cfa'],
  ]);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side < 0 ? -3 : W + 3, 314);
    ctx.scale(-side, 1);
    line(ctx, 0, 446, 15, -234, '#24583958', 5);
    line(ctx, -11, 326, 26, -60, '#42775079', 3.5);
    for (let leaf = 0; leaf < 13; leaf += 1) {
      ctx.save();
      ctx.translate(5 + Math.sin(leaf * 5) * 20, leaf * 29 - 200);
      ctx.rotate(-0.87 + Math.sin(leaf * 3.7) * 0.65);
      const length = 26 + (leaf * 29) % 38;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(length * 0.42, -14, length, 0);
      ctx.quadraticCurveTo(length * 0.4, 6, 0, 0);
      ctx.fillStyle = ['#295e4269', '#6b98578e', '#c7d98f83'][leaf % 3];
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawSteamer(ctx) {
  ctx.lineCap = 'round';
  const shadow = ctx.createRadialGradient(X, Y + 80, 10, X, Y + 80, 152);
  shadow.addColorStop(0, '#142b27cc');
  shadow.addColorStop(1, '#15342b00');
  ctx.save();
  ctx.translate(X, Y + 89);
  ctx.scale(1, 0.34);
  ctx.translate(-X, -Y - 80);
  oval(ctx, X, Y + 80, 164, 152, shadow);
  ctx.restore();

  const wall = gradient(ctx, Y - 12, Y + 125, [
    [0, '#8b451d'], [0.62, '#cf8846'], [0.8, '#a5592a'], [1, '#623117'],
  ]);
  ctx.beginPath();
  ctx.moveTo(X - 149, Y);
  ctx.bezierCurveTo(X - 151, Y + 37, X - 141, Y + 70, X - 130, Y + 83);
  ctx.bezierCurveTo(X - 88, Y + 139, X + 88, Y + 139, X + 130, Y + 83);
  ctx.bezierCurveTo(X + 141, Y + 70, X + 151, Y + 37, X + 149, Y);
  ctx.closePath();
  ctx.fillStyle = wall;
  ctx.fill();
  ctx.strokeStyle = '#64381c';
  ctx.lineWidth = 2;
  ctx.stroke();

  for (let i = 0; i < 48; i += 1) {
    const angle = Math.PI * i / 47;
    const x = X + Math.cos(angle) * 145;
    const y = Y + Math.sin(angle) * 92;
    line(ctx, x, y, X + (x - X) * 0.94, y + 11 + Math.sin(angle) * 17,
      i % 3 ? '#eec37b48' : '#66321755', i % 2 ? 1 : 2);
  }
  for (const [shift, color, width] of [[20, '#6d341c', 4], [22, '#e4a25b', 2], [27, '#7a381c', 2]]) {
    ctx.beginPath();
    ctx.ellipse(X, Y + shift, 140 - shift * 0.16, 89, 0, 0.17, Math.PI - 0.17);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  const rim = gradient(ctx, Y - 94, Y + 96, [
    [0, '#ffe7a0'], [0.24, '#d99953'], [0.55, '#a55827'], [0.83, '#ffdb91'], [1, '#c97b39'],
  ]);
  oval(ctx, X, Y, 151, 95, rim, '#83471f', 2);
  oval(ctx, X, Y, 145, 90, null, '#ffffc68f', 2);
  oval(ctx, X, Y, 138, 85, null, '#8a471e', 2);
  oval(ctx, X, Y, 133, 81, gradient(ctx, Y - 80, Y + 81, [
    [0, '#7b4623'], [0.36, '#bd7f3a'], [1, '#ca9b52'],
  ]), '#6e3a1d', 2);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(X, Y, 130, 78, 0, 0, TURN);
  ctx.clip();
  for (let row = -13; row < 14; row += 1) {
    const stripe = row * 15;
    line(ctx, 20, Y + stripe - 52, 340, Y + stripe + 52, '#5b391e82', 7);
    line(ctx, 20, Y + stripe - 53, 340, Y + stripe + 51, '#e3b8756e', 4);
  }
  for (let row = -13; row < 14; row += 1) {
    const stripe = row * 19;
    line(ctx, 20, Y + stripe + 63, 340, Y + stripe - 63, '#64432069', 7);
    line(ctx, 20, Y + stripe + 61, 340, Y + stripe - 65, '#edc37c63', 4);
  }
  const innerLight = ctx.createRadialGradient(X - 13, Y - 17, 23, X, Y, 124);
  innerLight.addColorStop(0, '#fff0a32d');
  innerLight.addColorStop(1, '#44270d51');
  ctx.fillStyle = innerLight;
  ctx.fillRect(40, Y - 84, 280, 168);
  ctx.restore();

  oval(ctx, X, Y, 111, 73, null, '#fff4c177', 1);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(X + side * 140, Y + 4);
    ctx.rotate(side * 0.55);
    oval(ctx, 0, 0, 6.5, 19, null, '#894923', 5);
    oval(ctx, -1, -1, 6.5, 19, null, '#edba70', 2);
    ctx.restore();
  }
}

const BUN_SKINS = {
  plain: { light: '#fffceb', middle: '#ffebc0', dark: '#d49662', fold: '#a979506b' },
  gold: { light: '#fffabc', middle: '#ffd277', dark: '#bd6a2e', fold: '#a95c2d85' },
  chili: { light: '#fff0cd', middle: '#f6a87c', dark: '#ad4f38', fold: '#aa594578' },
};

function drawBun(ctx, type) {
  const skin = BUN_SKINS[type];
  ctx.translate(32, 35);
  const dome = ctx.createRadialGradient(-7, -15, 3, 2, -6, 28);
  dome.addColorStop(0, skin.light);
  dome.addColorStop(0.54, skin.middle);
  dome.addColorStop(1, skin.dark);

  ctx.beginPath();
  ctx.moveTo(-22, 0);
  ctx.bezierCurveTo(-23, -10, -14, -24, -2, -25);
  ctx.bezierCurveTo(12, -26, 23, -11, 22, 0);
  ctx.bezierCurveTo(22, 16, -21, 16, -22, 0);
  ctx.fillStyle = dome;
  ctx.fill();
  ctx.strokeStyle = '#894c3384';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.lineCap = 'round';
  for (let fold = 0; fold < 11; fold += 1) {
    const arc = 0.15 + fold * TURN / 11;
    const x = Math.cos(arc);
    const y = Math.sin(arc);
    const outer = 0.75 + Math.sin(fold * 7.3) * 0.16;
    ctx.beginPath();
    ctx.moveTo(x * 2 - 1, y * 1.7 - 17);
    ctx.bezierCurveTo(x * 8 - y * 3, y * 5 - 19, x * 16, y * 10 - 18, x * 19 * outer, y * 14 * outer - 15);
    ctx.strokeStyle = skin.fold;
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  oval(ctx, -1, -17.8, 2.8, 1.5, '#9360438c');
  oval(ctx, -10, -9, 5.2, 2.3, '#fffef74a');
  oval(ctx, -17, -4, 2, 0.85, '#ffffe88e');
  if (type === 'gold') {
    ctx.fillStyle = '#fff7c5';
    ctx.beginPath();
    ctx.moveTo(10, -11);
    ctx.lineTo(12.5, -5.5);
    ctx.lineTo(18, -3);
    ctx.lineTo(12.5, -0.5);
    ctx.lineTo(10, 5);
    ctx.lineTo(7.5, -0.5);
    ctx.lineTo(2, -3);
    ctx.lineTo(7.5, -5.5);
    ctx.closePath();
    ctx.fill();
  }
  if (type === 'chili') {
    ctx.fillStyle = '#a82619';
    ctx.beginPath();
    ctx.moveTo(10, -8);
    ctx.bezierCurveTo(19, -8, 15, 3, 2, 5);
    ctx.bezierCurveTo(7, 1, 5, -7, 10, -8);
    ctx.fill();
    line(ctx, 11, -8, 14, -11, '#385734', 2.6);
    line(ctx, 9, -5, 8, -2, '#ffbd93', 1.2);
  }
}

function chopstick(ctx, x, y, endX, endY) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(endY - y, endX - x));
  const length = Math.hypot(endX - x, endY - y);
  ctx.beginPath();
  ctx.moveTo(0, -2.6);
  ctx.lineTo(length - 2, -6.6);
  ctx.quadraticCurveTo(length + 2, -6.8, length + 2, -2);
  ctx.lineTo(length + 2, 3.5);
  ctx.quadraticCurveTo(length + 2, 6.5, length - 2, 6.5);
  ctx.lineTo(0, 2.6);
  ctx.quadraticCurveTo(-3, 0, 0, -2.6);
  ctx.closePath();
  const lacquer = gradient(ctx, -7, 7, [[0, '#fff0b0'], [0.33, '#d99b56'], [0.56, '#915025'], [1, '#59301a']]);
  ctx.fillStyle = lacquer;
  ctx.shadowColor = '#2d1a14a0';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.clip();
  for (let grain = 0; grain < 5; grain += 1) {
    line(ctx, 5 + grain * 13, -1 + grain * 0.4, length, -4.2 + grain * 1.5, '#ffdaa06b', 0.6);
  }
  ctx.fillStyle = '#244d41';
  ctx.fillRect(length - 32, -7, 32, 14);
  for (const stripe of [29, 25, 9, 5]) {
    ctx.fillStyle = '#f0c276';
    ctx.fillRect(length - stripe, -7, stripe > 20 ? 1.4 : 2, 14);
  }
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const scenery = art(W, H, drawScenery);
  const steamer = art(W, 254, layer => {
    layer.translate(0, -(Y - 102));
    drawSteamer(layer);
  });
  const sprites = Object.fromEntries(Object.keys(BUN_SKINS).map(type =>
    [type, art(64, 54, layer => drawBun(layer, type))]));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const motes = [];
  const labels = [];
  let shake = 0;
  let clock = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    canvas.height = Math.max(1, Math.round(bounds.height * dpr));
  }

  function effect(event) {
    if (event.type === 'start') {
      motes.length = 0;
      labels.length = 0;
      shake = 0;
    }
    if (!['catch', 'miss', 'chili'].includes(event.type)) return;
    const caught = event.type === 'catch';
    const color = caught ? event.bun === 'gold' ? PALETTE.gold : PALETTE.mint : PALETTE.coral;
    const caption = caught ? event.perfect ? 'PERFECT!' : event.bun === 'gold' ? 'GOLDEN!' : ''
      : event.type === 'chili' ? 'CHILI!  −1.5s' : 'MISSED';
    labels.push({ text: caught ? '+' + event.points : caption, sub: caught ? caption : '', color, time: clock });
    if (reducedMotion.matches) return;
    shake = caught ? 2.2 : event.type === 'chili' ? 5 : 1;
    for (let particle = 0; particle < (caught ? 19 : 8); particle += 1) {
      const angle = (particle / 19 + Math.random() * 0.4) * TURN;
      const speed = 35 + Math.random() * 101;
      motes.push({
        x: TARGET.x, y: CATCH_Y, vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 62, color, size: 1.3 + Math.random() * 3,
        life: 0.35 + Math.random() * 0.4, age: 0,
      });
    }
  }

  function backgroundCover() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#fbebbd'], [0.5, '#9fdad7'], [1, '#467c4c']]);
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const cover = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const imageWidth = background.naturalWidth * cover;
      const imageHeight = background.naturalHeight * cover;
      ctx.drawImage(background, (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight);
    }
    ctx.scale(width / W, height / H);
    ctx.drawImage(scenery, 0, 0, W, H);
  }

  function steam(x, y, slot, scale) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let strand = 0; strand < 3; strand += 1) {
      const offset = (clock * 0.72 + slot * 0.19 + strand / 3) % 1;
      const head = y - 26 * scale - offset * 40;
      const wave = Math.sin(offset * 6 + slot) * 8;
      const start = x + strand * 5 - 5;
      ctx.beginPath();
      ctx.moveTo(start, head + 10);
      ctx.bezierCurveTo(start - 11, head + 2, start + wave + 13, head - 6, start + wave, head - 15);
      ctx.strokeStyle = 'rgba(255,252,228,' + Math.sin(offset * Math.PI) * 0.53 + ')';
      ctx.lineWidth = 1.5 + offset * 2.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  function burst(dt) {
    for (let i = motes.length - 1; i >= 0; i -= 1) {
      const mote = motes[i];
      mote.age += dt;
      if (mote.age >= mote.life) {
        motes.splice(i, 1);
        continue;
      }
      mote.x += mote.vx * dt;
      mote.y += mote.vy * dt;
      mote.vy += 190 * dt;
      ctx.globalAlpha = 1 - mote.age / mote.life;
      oval(ctx, mote.x, mote.y, mote.size, mote.size * 0.72, mote.color);
    }
    ctx.globalAlpha = 1;
    if (!labels.length) return;
    while (labels.length && clock - labels[0].time >= 0.87) labels.shift();
    for (const label of labels) {
      const age = clock - label.time;
      const lift = reducedMotion.matches ? 0 : age * 71;
      const bottom = CATCH_Y - 29 - lift;
      ctx.globalAlpha = clamp((0.87 - age) * 3.8, 0, 1);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.font = '900 ' + (label.text.startsWith('+') ? 35 : 20) + 'px system-ui, sans-serif';
      ctx.lineWidth = 5;
      ctx.strokeStyle = PALETTE.ink;
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text, X, bottom);
      ctx.fillText(label.text, X, bottom);
      if (label.sub) {
        ctx.font = '900 13px system-ui, sans-serif';
        ctx.strokeText(label.sub, X, bottom + 17);
        ctx.fillText(label.sub, X, bottom + 17);
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt) {
    if (state.phase !== 'paused') clock += dt;
    const visualDt = state.phase === 'paused' ? 0 : dt;
    const menu = state.phase === 'title';
    const elapsed = menu ? clock * (reducedMotion.matches ? 0.22 : 0.55) : state.elapsed;
    backgroundCover();
    ctx.save();
    if (shake > 0) {
      ctx.translate(Math.sin(clock * 92) * shake, Math.cos(clock * 68) * shake * 0.52);
      shake = Math.max(0, shake - visualDt * 17);
    }
    ctx.drawImage(steamer, 0, Y - 102, W, 254);
    const impact = elapsed + RULES.windup;
    const inReach = state.phase === 'playing' && !state.snap && state.remaining >= RULES.windup
      ? targetAt(state, impact).bun : null;
    if (!menu) {
      const spot = inReach?.type === 'chili' ? PALETTE.coral : inReach ? PALETTE.mint : PALETTE.cream;
      const fill = inReach?.type === 'chili' ? '#fa865d81' : inReach ? '#b4f5ad81' : '#53542675';
      oval(ctx, TARGET.x, TARGET.y + 2, 30, 12, fill, '#3b4028', 4);
      oval(ctx, TARGET.x, TARGET.y + 2, 29, 11, null, spot, 2.4);
      line(ctx, X, TARGET.y + 15, X, TARGET.y + 20, spot, 2.5);
    }

    const positions = state.buns.flatMap((bun, slot) => {
      if (bun.readyAt > elapsed) return [];
      const angle = bunAngle(bun, state.stage, elapsed);
      return [{ ...orbitPoint(angle), bun, slot, size: 0.91 + Math.sin(angle) * 0.13 }];
    }).sort((a, b) => a.y - b.y);
    for (const { x, y, bun, size, slot } of positions) {
      const opacity = bun.readyAt ? clamp((elapsed - bun.readyAt) * 6, 0, 1) : 1;
      ctx.globalAlpha = opacity;
      oval(ctx, x + 2, y + 2, 24 * size, 10 * size, '#55311553');
      ctx.drawImage(sprites[bun.type], x - 32 * size, y - 35 * size, 64 * size, 54 * size);
      steam(x, y, slot, size);
    }
    ctx.globalAlpha = 1;

    const age = state.snap?.age ?? 0;
    const closing = clamp(age / RULES.windup, 0, 1);
    const retract = clamp((age - RULES.windup) / RULES.recovery, 0, 1);
    const pinch = closing * (1 - retract);
    const lift = Math.sin(retract * Math.PI) * 37;
    const tipX = X + retract * 50;
    const tipY = CATCH_Y - lift;
    const gap = 19 - 5 * pinch;
    if (state.snap?.held && retract < 1) {
      ctx.globalAlpha = Math.min(1, (1 - retract) * 4);
      const size = 1 + lift * 0.004;
      ctx.drawImage(sprites[state.snap.held], tipX - 32 * size, tipY - 29 * size, 64 * size, 54 * size);
      ctx.globalAlpha = 1;
    }
    chopstick(ctx, tipX - gap, tipY + 3 + pinch * 3, 317, menu ? 505 : 519);
    chopstick(ctx, tipX + gap, tipY - 4 + pinch * 4, 335, menu ? 478 : 495);
    if (!menu) burst(visualDt);
    ctx.restore();
  }

  resize();
  return { draw, effect, resize };
}
