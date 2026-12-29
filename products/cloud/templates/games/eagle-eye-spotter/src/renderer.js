import { SCENE } from './config.js';
import { drawProp } from './props.js';

const { width: W, height: H } = SCENE;
const TAU = Math.PI * 2;

function polygon(ctx, color, ...points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}

function disk(ctx, x, y, r, color, ry = r) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, r, ry, 0, 0, TAU);
  ctx.fill();
}

function line(ctx, color, width, ...points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.stroke();
}

function gradient(ctx, y, end, ...colors) {
  const paint = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function arches(ctx, colors, train) {
  const [, dusk, light, mid, dark] = colors;
  ctx.fillStyle = gradient(ctx, 0, 112, dark, mid, dark);
  ctx.fillRect(0, 0, W, 114);
  for (let x = -7; x < W; x += 89) {
    ctx.beginPath();
    ctx.roundRect(x + 10, 12, 67, 75, train ? 14 : [31, 31, 1, 1]);
    ctx.fillStyle = gradient(ctx, 10, 90, dusk, light);
    ctx.fill();
    ctx.strokeStyle = '#372f48';
    ctx.lineWidth = 5;
    ctx.stroke();
    polygon(ctx, '#ece9d438', x + 16, 45, x + 37, 16, x + 56, 16, x + 17, 71);
    line(ctx, dark, 3, x + 43, 13, x + 43, 86);
    line(ctx, dark, 2, x + 13, 57, x + 74, 57);
    line(ctx, light, 1.3, x + 8, 91, x + 79, 91);
  }
}

function vista(ctx, { setting, colors }) {
  const [sky, dusk, light, mid, dark] = colors;
  const interior = ['train', 'workshop', 'vault', 'cinema'].includes(setting);
  if (interior) {
    arches(ctx, colors, setting === 'train');
    if (setting === 'vault') {
      disk(ctx, 180, 55, 39, dark);
      disk(ctx, 180, 55, 32, '#a5e5e4');
      disk(ctx, 180, 55, 28, dusk);
      for (let t = 0; t < TAU; t += TAU / 12) disk(ctx, 180 + 31 * Math.cos(t), 55 + 31 * Math.sin(t), 1.5, '#e4f2dc');
      polygon(ctx, '#adc9f2', 180, 32, 196, 54, 180, 74, 164, 54);
      polygon(ctx, '#f7efda', 180, 32, 180, 54, 164, 54);
    }
    if (setting === 'cinema') {
      for (let x = 0; x <= W; x += 20) {
        polygon(ctx, x % 40 ? '#994f67' : '#5c3b57', x, 0, x + 15, 0, x + 9, 58 - Math.sin(x / 50) * 12, x - 8, 48);
      }
    }
    return;
  }
  ctx.fillStyle = gradient(ctx, 0, 116, dusk, sky, light);
  ctx.fillRect(0, 0, W, 116);
  disk(ctx, setting === 'harbor' ? 286 : 255, 35, 24, '#fce3b782');
  disk(ctx, setting === 'harbor' ? 286 : 255, 35, 18, '#fff0cc');
  for (let i = 0; i < 7; i++) {
    const x = (i * 73 + 23) % W;
    const y = 15 + (i * 17) % 43;
    disk(ctx, x, y, 28, '#fae6cd38', 3);
  }
  polygon(ctx, '#50415d5c', 0, 100, 0, 67, 36, 53, 79, 78, 115, 69, 154, 89, 201, 74, 238, 89, 296, 56, W, 82, W, 108);
  polygon(ctx, dark, 0, 110, 0, 86, 44, 70, 111, 96, 160, 86, 220, 94, 295, 77, W, 83, W, 112);

  switch (setting) {
    case 'market':
      for (let i = 0; i < 9; i++) {
        const x = i * 43 - 8;
        const top = 57 + (i * 17) % 26;
        polygon(ctx, i % 2 ? light : mid, x, top, x + 29, top, x + 29, 108, x, 108);
        polygon(ctx, dark, x - 5, top, x + 15, top - 17, x + 33, top, x + 33, top + 3, x - 5, top + 3);
        for (let j = 0; j < 2; j++) {
          ctx.fillStyle = '#5c4053';
          ctx.beginPath();
          ctx.roundRect(x + 6 + 12 * j, top + 10, 6, 11, [3, 3, 0, 0]);
          ctx.fill();
        }
      }
      line(ctx, dark, 1.5, 0, 19, 75, 35, 150, 43, 240, 38, 360, 12);
      for (let i = 0; i < 13; i++) {
        const x = i * 29;
        const y = 42 - Math.pow((x - 155) / 34, 2);
        polygon(ctx, ['#bd5464', '#f9c883', '#78a69e'][i % 3], x, y, x + 16, y, x + 9, y + 13);
      }
      break;
    case 'harbor':
      ctx.fillStyle = gradient(ctx, 65, 112, '#8ca9c1', '#536382');
      ctx.fillRect(0, 82, W, 30);
      for (let i = 0; i < 4; i++) {
        const x = i * 98 + 8;
        const y = 92 - (i % 2) * 7;
        line(ctx, dark, 2, x + 22, y - 42, x + 22, y);
        polygon(ctx, light, x + 24, y - 37, x + 49, y - 10, x + 24, y - 10);
        polygon(ctx, mid, x + 19, y - 32, x + 19, y - 12, x + 5, y - 12);
        polygon(ctx, dark, x, y - 7, x + 57, y - 7, x + 46, y + 2, x + 9, y + 2);
        line(ctx, '#d9e3dc75', 1, x - 3, y + 7, x + 54, y + 7);
      }
      break;
    case 'garden':
      polygon(ctx, '#984d67', 137, 47, 224, 47, 227, 54, 134, 54);
      polygon(ctx, '#b75d6a', 142, 63, 219, 63, 219, 68, 142, 68);
      line(ctx, '#bd696c', 7, 153, 51, 151, 110);
      line(ctx, '#bd696c', 7, 208, 51, 210, 110);
      for (let i = 0; i < 24; i++) {
        const x = i < 12 ? i * 12 - 12 : 229 + (i - 12) * 12;
        disk(ctx, x, 55 + Math.sin(i * 2) * 15, 15, i % 2 ? '#ba7f98' : '#e8a0ab', 10);
      }
      break;
    case 'polar':
      polygon(ctx, '#ebf1e9', 0, 90, 65, 31, 99, 61, 126, 45, 189, 94, 302, 30, W, 83, W, 112, 0, 112);
      polygon(ctx, '#9bbdce', 65, 31, 55, 61, 75, 61, 43, 94, 139, 91, 99, 61);
      polygon(ctx, '#b3cdd9', 303, 30, 289, 58, 307, 53, 288, 85, W, 83);
      polygon(ctx, '#b9746f', 30, 104, 67, 66, 107, 104);
      polygon(ctx, '#e8bd9e', 30, 104, 67, 66, 75, 104);
      break;
    case 'desert':
      polygon(ctx, mid, 0, 74, 26, 69, 36, 46, 87, 46, 109, 80, 159, 84, 175, 106, 0, 110);
      polygon(ctx, dark, 212, 108, 244, 78, 278, 70, 291, 48, 321, 48, 343, 78, W, 77, W, 108);
      line(ctx, '#543d53', 4, 185, 101, 185, 48);
      line(ctx, '#543d53', 2, 161, 48, 210, 48, 185, 77, 161, 48);
      disk(ctx, 185, 77, 3, '#ffde94');
      break;
    case 'expo':
      polygon(ctx, light, 72, 103, 83, 72, 116, 48, 149, 70, 160, 103);
      polygon(ctx, dusk, 93, 103, 102, 75, 116, 56, 131, 76, 143, 103);
      line(ctx, '#e0e6d2', 3, 192, 104, 211, 63, 211, 30);
      disk(ctx, 211, 62, 28, '#536782', 8);
      disk(ctx, 211, 59, 24, '#d6e0cf', 6);
      break;
  }
}

function buildArtwork(level) {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const [, , light, mid, dark] = level.colors;

  ctx.fillStyle = gradient(ctx, 95, H, mid, light, dark);
  ctx.fillRect(0, 0, W, H);
  vista(ctx, level);
  const rows = [
    [111, 23, 345], [173, 12, 349], [248, 23, 345],
    [326, 12, 348], [420, 10, 351]
  ];
  rows.forEach(([y, left, right], row) => {
    const fascia = row === 0 ? 9 : 17;
    polygon(ctx, dark, left + 11, y + 1, right - 11, y + 1, right, y + 15, right - 1, y + fascia + 17, left + 2, y + fascia + 17, left, y + 14);
    polygon(ctx, gradient(ctx, y - 18, y + 2, mid, light), left + 12, y - 15, right - 12, y - 15, right, y, left, y);
    polygon(ctx, gradient(ctx, y, y + fascia, mid, dark), left, y + 1, right, y + 1, right, y + fascia, left, y + fascia);
    line(ctx, '#fff0ca77', 1.4, left + 2, y, right - 2, y);
    for (let x = left + 12; x < right - 11; x += 32) {
      line(ctx, '#39314a4f', 1, x, y + 3, x + 8, y + 3, x + 17, y + 5);
      if (row) disk(ctx, x + 4, y + 10, 1.1, '#eac099a3');
    }
    for (const x of [left + 12, right - 19]) {
      ctx.fillStyle = '#392d435f';
      ctx.fillRect(x, y + fascia, 7, 33);
      line(ctx, '#fcdfb149', 1, x + 7, y + fascia, x + 7, y + fascia + 31);
    }
  });
  for (let y = 119; y < H; y += 16) {
    for (let x = (y % 3) * 4 + 4; x < W; x += 12) {
      disk(ctx, x, y, .9, '#2d284036');
    }
  }
  [...level.props, ...level.clues].sort((a, b) => a.y - b.y).forEach(item => drawProp(ctx, item));
  const edge = ctx.createRadialGradient(W / 2, H / 2, 105, W / 2, H / 2, 275);
  edge.addColorStop(0, '#20153200');
  edge.addColorStop(1, '#26193076');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
  return canvas;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  let cachedLevel;
  let artwork;
  let sparks = [];
  let callouts = [];
  let shake = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clear() {
    sparks = [];
    callouts = [];
    shake = 0;
  }

  function react(event) {
    if (!event || !['found', 'win', 'miss', 'loss'].includes(event.kind) || event.x === undefined) return;
    const correct = event.points > 0;
    const color = correct ? '#a7ffe1' : '#ff938a';
    callouts.push({ ...event, label: correct ? '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '') : event.penalty ? '−' + event.penalty + 's' : 'No clue', life: 1.03, color });
    if (reducedMotion) return;
    shake = correct ? 2.3 : 5.5;
    for (let i = 0; i < (correct ? 23 : 9); i++) {
      const theta = i * 2.399;
      const speed = 26 + Math.random() * 113;
      sparks.push({ x: event.x, y: event.y, vx: Math.cos(theta) * speed, vy: Math.sin(theta) * speed, life: .34 + Math.random() * .49, color: i % 4 === 0 ? '#fff2b1' : color });
    }
  }

  function draw(view, box, game, dt, now, activeCursor) {
    const scale = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(view.width * scale));
    const height = Math.max(1, Math.round(view.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / view.width, 0, 0, height / view.height, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, view.height, '#283b51', '#141e32', '#101929');
    ctx.fillRect(0, 0, view.width, view.height);
    if (background.naturalWidth) {
      const cover = Math.max(view.width / background.naturalWidth, view.height / background.naturalHeight);
      const dw = background.naturalWidth * cover;
      const dh = background.naturalHeight * cover;
      ctx.drawImage(background, (view.width - dw) / 2, (view.height - dh) / 2, dw, dh);
      ctx.fillStyle = gradient(ctx, 0, view.height, '#0f192dea', '#1727419e', '#121b2ef7');
      ctx.fillRect(0, 0, view.width, view.height);
    }
    if (box.width < 1 || box.height < 1) return;
    if (game.level !== cachedLevel) {
      cachedLevel = game.level;
      artwork = buildArtwork(game.level);
    }
    shake = Math.max(0, shake - dt * 23);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.clip();
    ctx.translate(box.x, box.y);
    ctx.scale(box.width / W, box.height / H);
    ctx.drawImage(artwork, 0, 0, W, H);
    ctx.translate(Math.sin(now * 83) * shake, Math.cos(now * 59) * shake * .5);
    if (shake) ctx.drawImage(artwork, 0, 0, W, H);

    for (const i of game.found) {
      const target = game.level.clues[i];
      ctx.strokeStyle = '#afffde';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(target.x, target.y, target.radius + 4, 0, TAU);
      ctx.stroke();
      const x = target.x + target.radius - 1;
      const y = target.y - target.radius;
      disk(ctx, x, y, 7, '#153850');
      line(ctx, '#afffde', 1.65, x - 3, y, x - .7, y + 2.5, x + 3.5, y - 2.8);
    }

    if (game.phase === 'ready' && !reducedMotion) {
      const x = W / 2 + Math.sin(now * .81) * 126;
      const y = 145 + Math.cos(now * .96) * 69;
      const light = ctx.createRadialGradient(x, y, 11, x, y, 69);
      light.addColorStop(0, '#fff6b434');
      light.addColorStop(.64, '#fff6b41b');
      light.addColorStop(1, '#fff6b400');
      disk(ctx, x, y, 69, light);
      for (let i = 0; i < 14; i++) {
        const ox = (i * 83 + Math.sin(now + i) * 13 + W) % W;
        const oy = (i * 41 + H - (now * (3 + i % 3)) % H) % H;
        disk(ctx, ox, oy, 1 + i % 3 * .3, '#fff0b989');
      }
    }

    if (activeCursor && game.phase === 'playing') {
      const { x, y } = game.cursor;
      ctx.strokeStyle = '#15233c';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(x, y, 12, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = '#fff9d9';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      line(ctx, '#fff9d9', 1.1, x - 17, y, x - 7, y);
      line(ctx, '#fff9d9', 1.1, x + 7, y, x + 17, y);
      line(ctx, '#fff9d9', 1.1, x, y - 17, x, y - 7);
      line(ctx, '#fff9d9', 1.1, x, y + 7, x, y + 17);
    }

    ctx.lineJoin = 'round';
    for (const spark of sparks) {
      spark.life -= dt;
      if (spark.life <= 0) continue;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 110 * dt;
      ctx.globalAlpha = Math.min(1, spark.life * 3.2);
      polygon(ctx, spark.color, spark.x - 3, spark.y, spark.x, spark.y - 4, spark.x + 3, spark.y, spark.x, spark.y + 4);
    }
    for (const callout of callouts) {
      callout.life -= dt;
      if (callout.life <= 0) continue;
      const x = Math.max(37, Math.min(W - 37, callout.x));
      const y = Math.max(19, callout.y - 18 - (reducedMotion ? 0 : (1 - callout.life) * 31));
      ctx.globalAlpha = Math.min(1, callout.life * 3);
      ctx.font = '900 18px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#202034';
      ctx.fillStyle = callout.color;
      ctx.strokeText(callout.label, x, y);
      ctx.fillText(callout.label, x, y);
    }
    sparks = sparks.filter(spark => spark.life > 0);
    callouts = callouts.filter(callout => callout.life > 0);
    ctx.restore();
  }

  return { clear, draw, react };
}
