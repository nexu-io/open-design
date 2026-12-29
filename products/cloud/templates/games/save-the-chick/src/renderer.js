import { COLORS as C, COOP_Y, LANES, RELEASE_Y, ROWS, VIEW } from './config.js';
import { isSlider } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const seed = value => {
  const wave = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return wave - Math.floor(wave);
};

function fill(ctx, color) {
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, colors) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  fill(ctx, color);
}

function box(ctx, x, y, w, h, r, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  fill(ctx, color);
}

function polygon(ctx, points, paint) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  points.slice(1).forEach(point => ctx.lineTo(...point));
  ctx.closePath();
  fill(ctx, paint);
}

function line(ctx, x, y, endX, endY, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function flower(ctx, x, y, size, color) {
  line(ctx, x, y + size * 1.5, x, y, '#50793e', Math.max(1, size * 0.25));
  for (let i = 0; i < 5; i++) {
    const angle = i * TAU / 5;
    ellipse(ctx, x + Math.cos(angle) * size * 0.68, y + Math.sin(angle) * size * 0.68,
      size * 0.67, size * 0.48, color, angle);
  }
  ellipse(ctx, x, y, size * 0.48, size * 0.48, '#eeb149');
}

function hill(ctx, y, rise, color, shift) {
  ctx.beginPath();
  ctx.moveTo(-30, H);
  ctx.lineTo(-30, y);
  ctx.bezierCurveTo(90, y - rise + shift, 113, y + rise, 223, y);
  ctx.bezierCurveTo(300, y - rise * 0.75, 360, y - rise - shift, 426, y + 15);
  ctx.lineTo(426, H);
  fill(ctx, color);
}

function canopy(ctx, x, y, scale, dark) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  line(ctx, 0, 56, 6, 0, dark ? '#588876' : '#8aa895', 8);
  line(ctx, 3, 29, -15, 11, '#719783', 4);
  ellipse(ctx, 0, -15, 29, 32, dark ? '#528d78' : '#77a998');
  ellipse(ctx, -18, 4, 22, 23, dark ? '#68a584' : '#8fba9e');
  ellipse(ctx, 18, 5, 23, 23, dark ? '#72a98b' : '#9ac4a4');
  ellipse(ctx, 5, -23, 18, 16, dark ? '#80b294' : '#accfb1', -0.3);
  ctx.restore();
}

function drawBackdrop(ctx, img, time, title) {
  const sky = gradient(ctx, 0, 0, 90, H, ['#7bb8a7', '#d9e7bd', '#9fc080', '#467c62']);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  if (img.naturalWidth) {
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.globalAlpha = 0.53;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  const light = ctx.createRadialGradient(252, 154, 10, 252, 154, 285);
  light.addColorStop(0, '#fff5c5cc');
  light.addColorStop(0.52, '#fff4c63b');
  light.addColorStop(1, '#fff4c600');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);
  const drift = Math.sin(time * 0.3) * 10;
  for (const [x, y, size] of [[65, 110, 40], [306, 150, 52], [150, 178, 25]]) {
    ellipse(ctx, x + drift, y, size, 8, '#fff9e469');
    ellipse(ctx, x + 10 + drift, y - 5, size * 0.45, 10, '#fff9e471');
  }
  if (title) {
    hill(ctx, 297, 76, '#78a79b', 6);
    canopy(ctx, 329, 253, 1.23, false);
    canopy(ctx, 371, 276, 0.78, true);
    canopy(ctx, 29, 296, 1.02, false);
    hill(ctx, 350, 67, '#8cbc9d', -24);
    hill(ctx, 400, 55, gradient(ctx, 0, 360, 0, 660, ['#a9cb8b', '#5c986e', '#3c7355']), 6);
    ctx.beginPath();
    ctx.moveTo(299, 340);
    ctx.bezierCurveTo(352, 373, 183, 390, 144, 457);
    ctx.lineTo(314, 469);
    ctx.bezierCurveTo(288, 429, 379, 361, 304, 338);
    fill(ctx, '#ecce9561');
  } else {
    hill(ctx, 548, 48, '#91b89d76', -22);
    hill(ctx, 588, 50, gradient(ctx, 0, 550, 0, H, ['#a1c48fba', '#518e73']), 12);
    for (const [x, y, size] of [[10, 495, .66], [388, 469, .82], [22, 551, .7], [367, 549, .58]]) {
      canopy(ctx, x, y, size, false);
    }
  }
  for (let i = 0; i < 42; i++) {
    const x = seed(i + 251) * W;
    const y = (title ? 338 : 575) + seed(i + 821) * (title ? 352 : 120);
    const size = 1.2 + seed(i + 13) * 3.1;
    if (i % 3 === 0) flower(ctx, x, y, size, i % 2 ? '#fff0bc' : '#eec17f');
    else line(ctx, x, y + size, x + 2, y, '#43815c69', size * 0.66);
  }
  if (reduced.matches) return;
  for (let i = 0; i < 18; i++) {
    const x = (seed(i + 31) * W + time * (3 + i % 3)) % W;
    const y = 100 + seed(i + 62) * 480 + Math.sin(time + i) * 10;
    ellipse(ctx, x, y, 1 + seed(i) * 2, 1 + seed(i) * 2, i % 2 ? '#fff6cd99' : '#f9fae466');
  }
}

function chick(ctx, x, y, scale, time, look = 1, wingUp = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * look, scale);
  ellipse(ctx, 0, 17, 17, 3, '#435d4b36');
  for (const foot of [-6, 7]) {
    line(ctx, foot, 9, foot, 16, '#bd6e36', 2.5);
    ellipse(ctx, foot + 1.6, 16, 4.8, 2.3, '#f69a46', -0.07);
  }
  const feather = gradient(ctx, -14, -24, 10, 16, ['#fff5a4', '#ffd555', '#e99939']);
  ctx.beginPath();
  ctx.moveTo(-18, -1);
  ctx.bezierCurveTo(-22, -8, -15, -11, -13, -13);
  ctx.bezierCurveTo(-12, -22, -4, -24, 2, -23);
  ctx.bezierCurveTo(13, -23, 19, -14, 18, -4);
  ctx.bezierCurveTo(22, 9, 12, 15, 1, 15);
  ctx.bezierCurveTo(-10, 15, -19, 11, -18, -1);
  ctx.closePath();
  fill(ctx, feather);
  ctx.strokeStyle = '#bf793781';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  line(ctx, -3, -21, -6, -27, '#f3b447', 3);
  line(ctx, 0, -22, 1, -28, '#ffdc64', 3.5);
  ellipse(ctx, -5, -16, 8, 3, '#fffad3a3', -0.25);
  ellipse(ctx, -10, 4, 7.5, 4.9, '#efaf45', wingUp ? .75 : -.36);
  ellipse(ctx, -10, 2.5, 5.7, 3.1, '#ffde6d', wingUp ? .75 : -.36);
  const blink = Math.sin(time * 1.67) > 0.989;
  for (const eye of [-1, 11]) {
    ellipse(ctx, eye, -8, 2.65, blink ? 0.72 : 3.85, '#382f32');
    if (!blink) ellipse(ctx, eye + 0.7, -9.4, 0.9, 1, '#fffbed');
  }
  ellipse(ctx, 13, -1, 3.7, 2, '#f79365a6');
  ellipse(ctx, -3, -1, 3.5, 1.9, '#f793658c');
  polygon(ctx, [[3, -5], [10, -3], [6, 1.5]], '#aa5d2f');
  polygon(ctx, [[3, -5], [9, -5], [10, -3], [3, -3]], '#ffad4b');
  ctx.restore();
}

function fox(ctx, x, y, scale, time, sheltered) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 13, 33, 6, '#344e3a37');
  ctx.save();
  ctx.translate(19, 4);
  ctx.rotate(Math.sin(time * 2.5) * 0.11);
  ellipse(ctx, 12, 0, 24, 10, '#be603a', -.35);
  ellipse(ctx, 28, -6, 8, 5.7, '#f9e0b7', -.42);
  ctx.restore();
  ellipse(ctx, 5, 3, 23, 13, '#c6653f');
  ellipse(ctx, -12, 10, 12, 5, '#853e35');
  const coat = gradient(ctx, -20, -30, 0, 16, ['#fbb563', '#ec8950', '#b95a3f']);
  polygon(ctx, [[-26, -8], [-28, -31], [-12, -22], [1, -20], [10, -31], [13, -7], [-7, 12]], coat);
  polygon(ctx, [[-24, -19], [-25, -28], [-16, -21]], '#8d483c');
  polygon(ctx, [[4, -20], [9, -27], [10, -17]], '#8d483c');
  polygon(ctx, [[-24, -8], [-12, -3], [7, -8], [-7, 12]], '#ffe9c1');
  ellipse(ctx, -7.5, 9.2, 4, 2.5, '#3c3438');
  const eye = sheltered ? '#83574c' : '#402f34';
  line(ctx, -19, -10, -14, -7, eye, 2);
  line(ctx, -1, -7, 4, -10, eye, 2);
  ctx.restore();
}

function coop(ctx, x, y, scale, open) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 29, 61, 11, '#36574348');
  box(ctx, -38, 14, 76, 21, 5, '#84593e');
  box(ctx, -48, 27, 96, 8, 4, '#c59765');
  box(ctx, -44, -37, 88, 63, 9, gradient(ctx, 0, -33, 0, 26, ['#f5d99e', '#d69b61', '#ae6947']));
  for (let i = -30; i <= 30; i += 15) {
    line(ctx, i, -29, i, 22, '#95553869', 1);
    line(ctx, i + 2, -29, i + 2, 22, '#ffdfa168', 1);
  }
  polygon(ctx, [[-58, -30], [-14, -68], [27, -59], [57, -30], [49, -24], [-49, -24]], '#8f4f3c');
  polygon(ctx, [[-56, -32], [-15, -72], [24, -65], [57, -32], [4, -36]],
    gradient(ctx, 0, -71, 0, -31, ['#f3c979', '#da9153', '#b46646']));
  line(ctx, -53, -34, -14, -70, '#ffe4a9', 2.8);
  line(ctx, -15, -70, 22, -63, '#ffdf9a', 2.5);
  line(ctx, -48, -37, -3, -38, '#be794b', 1.5);
  line(ctx, 8, -54, 35, -51, '#af684c9e', 1.6);
  line(ctx, 23, -43, 46, -42, '#af684c9e', 1.6);
  box(ctx, -24, -19, 48, 47, [23, 23, 3, 3], '#9b613f');
  box(ctx, -19, -15, 38, 41, [19, 19, 2, 2],
    gradient(ctx, 0, -13, 0, 26, open ? ['#583f38', '#926036', '#ffc66e'] : ['#604238', '#3d4035']));
  box(ctx, -27, 26, 54, 6, 3, '#f4c181');
  ellipse(ctx, -32, -11, 3, 3, '#ffe3a6');
  ellipse(ctx, 32, -11, 3, 3, '#ffe3a6');
  ctx.restore();
}

function rope(ctx, chickState, time, focus) {
  const { x, y } = chickState;
  line(ctx, x - 20, y - 48, x + 20, y - 48, '#67937c66', 5);
  line(ctx, x, y - 49, x, y - 17, '#8c6444', 4);
  line(ctx, x - 1, y - 47, x - 1, y - 19, '#e3bb83', 1);
  ellipse(ctx, x, y - 29, 12, 12, focus ? '#fff1aa' : '#fff6d2aa');
  ctx.beginPath();
  ctx.arc(x, y - 29, 6.7, 0, TAU);
  ctx.strokeStyle = '#b06f44';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x - .6, y - 29.7, 6.7, 3.6, 5.5);
  ctx.strokeStyle = '#ffe1a3';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  const bob = Math.sin(time * 3 + x) * 1.4;
  chick(ctx, x, y + bob, .77, time + x, x > W / 2 ? -1 : 1);
}

function rail(ctx, tile, y, focus) {
  const x = LANES[tile.lane];
  const end = LANES[tile.slot];
  const adjustable = Boolean(tile.id);
  const direction = Math.sign(end - x);
  if (adjustable) {
    for (const slot of tile.slots) {
      if (slot === tile.slot) continue;
      const dest = LANES[slot];
      ctx.setLineDash([3, 5]);
      line(ctx, x, y + 2, dest, y + 38, '#4b85738c', 2);
      ctx.setLineDash([]);
      ellipse(ctx, dest, y + 38, 5, 3, '#e8f3d6d9');
    }
  }
  const startX = x - (direction || 1) * 17;
  const endX = end + (direction || 1) * 17;
  line(ctx, startX, y + 5, endX, y + 43, '#385c4f43', 15);
  line(ctx, startX, y - 3, endX, y + 35, adjustable ? C.deepTeal : '#895f47', 13);
  line(ctx, startX, y - 4, endX, y + 34, adjustable ? C.teal : '#c28b57', 9);
  line(ctx, startX, y - 7, endX, y + 31, adjustable ? '#a5dbc1' : '#f3d59a', 2.4);
  if (!adjustable) return;
  ellipse(ctx, x, y, focus ? 17 : 14, focus ? 17 : 14, focus ? '#fff1ad' : '#dbf0d7a8');
  ellipse(ctx, x, y, 11, 11, '#286e60');
  ellipse(ctx, x, y - .8, 8.5, 8.5, '#78c2a2');
  ctx.beginPath();
  ctx.arc(x, y, 4.5, -2.6, 1.5);
  ctx.strokeStyle = '#fff3d3';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  polygon(ctx, [[x + 4, y - 5], [x + 6.6, y - 1], [x + 2, y - 1]], C.cream);
}

function hazard(ctx, tile, y, covered, time) {
  const x = LANES[tile.lane];
  if (tile.type === 'fox') {
    fox(ctx, x, y + 19, .84, time, covered);
    return;
  }
  ellipse(ctx, x, y + 21, 39, 10, '#4c6453b7');
  for (let i = 0; i < 7; i++) {
    const bx = x - 31 + i * 10;
    const peak = y + (i % 2 ? 0 : 6);
    polygon(ctx, [[bx - 5, y + 23], [bx - 1, peak], [bx + 8, y + 22]], '#435d4d');
    polygon(ctx, [[bx - 1, peak], [bx + 8, y + 22], [bx + 3, y + 20]], '#96876f');
  }
}

function track(ctx, tile, y) {
  const locations = tile.slots.map(slot => LANES[slot]);
  line(ctx, Math.min(...locations), y - 4, Math.max(...locations), y - 4, '#42635473', 5);
  for (const x of locations) {
    ellipse(ctx, x, y - 4, 6.6, 6.6, '#709787da');
    ellipse(ctx, x, y - 4, 3.7, 3.7, '#e7eac3');
  }
}

function slider(ctx, tile, x, y, focus, faded = false) {
  const gate = tile.type === 'gate';
  ctx.save();
  if (faded) ctx.globalAlpha = .35;
  if (focus) box(ctx, x - 36, y - 20, 72, 30, 10, '#fff1a9');
  box(ctx, x - 32, y - 12, 64, 26, 8, '#41695152');
  box(ctx, x - 31, y - 16, 62, 25, 7,
    gradient(ctx, x, y - 16, x, y + 9, gate ? ['#f8d892', '#c08650'] : ['#bbdfed', '#5b9cae']));
  line(ctx, x - 24, y - 13, x + 24, y - 13, gate ? '#fff0bd' : '#d8f6f4', 1.7);
  const ink = gate ? '#8e603f' : '#42788b';
  line(ctx, x - 21, y - 7, x - 21, y + 4, ink, 2);
  line(ctx, x + 21, y - 7, x + 21, y + 4, ink, 2);
  for (const offset of [-4, 0, 4]) line(ctx, x + offset, y - 6, x + offset, y + 1, ink, 1.5);
  ctx.restore();
}

function board(ctx, game, time, pointer) {
  ellipse(ctx, LANES[game.stage.coop], 633, 52, 8, '#b4d69ba6');
  coop(ctx, LANES[game.stage.coop], 598, .87, game.rescued > 0);
  for (let i = 0; i < game.rescued; i++) {
    chick(ctx, LANES[game.stage.coop] - 12 + i * 12, 618 - (i % 2) * 3, .38, time + i, i % 2 ? -1 : 1);
  }
  for (const tile of game.tiles) {
    if (isSlider(tile)) track(ctx, tile, ROWS[tile.row]);
  }
  for (const tile of game.tiles) {
    const y = ROWS[tile.row];
    if (tile.type === 'spikes' || tile.type === 'fox') {
      const matchingType = tile.type === 'fox' ? 'gate' : 'bridge';
      hazard(ctx, tile, y, game.tiles.some(other => other.type === matchingType && other.row === tile.row &&
        other.slot === tile.lane), time);
    }
  }
  for (const tile of game.tiles) {
    if (tile.type === 'fork' || tile.type === 'rail') rail(ctx, tile, ROWS[tile.row], pointer.focus === tile.id);
  }
  for (const tile of game.tiles) {
    if (!isSlider(tile)) continue;
    const moving = pointer.drag?.id === tile.id && pointer.drag.moved;
    const y = ROWS[tile.row];
    slider(ctx, tile, LANES[tile.slot], y, pointer.focus === tile.id, moving);
    if (moving) {
      const x = Math.max(LANES[Math.min(...tile.slots)], Math.min(LANES[Math.max(...tile.slots)], pointer.drag.x));
      slider(ctx, tile, x, y - 3, true);
    }
  }
  for (const bird of game.chicks) {
    if (bird.mode === 'waiting') rope(ctx, bird, time, pointer.focus === bird.id);
    if (bird.mode === 'falling' || bird.mode === 'sliding') {
      chick(ctx, bird.x, bird.y, .74, time, bird.rail && bird.x > LANES[bird.rail.lane] ? -1 : 1,
        Math.sin(time * 31 + bird.x) > 0);
    }
  }
}

function titleArt(ctx, time) {
  coop(ctx, 287, 298, .94, false);
  fox(ctx, 58, 320, .92, time, false);
  ellipse(ctx, 190, 364, 124, 17, '#2d63413a');
  ellipse(ctx, 184, 357, 112, 15, '#82b46c');
  flower(ctx, 89, 354, 4, '#fff0cc');
  flower(ctx, 259, 348, 4.5, '#fff0cc');
  flower(ctx, 286, 372, 3.6, '#ffc1a1');
  const bob = Math.sin(time * 2.5) * 3;
  chick(ctx, 183, 308 + bob, 3.08, time);
  chick(ctx, 120, 347 - bob * .5, 1.43, time + 1.2);
  chick(ctx, 247, 347 + bob * .6, 1.29, time + 2.1, -1);
  for (const [x, y, s] of [[131, 257, 8], [223, 235, 9], [254, 268, 5], [102, 284, 4]]) {
    const size = s * (.85 + Math.sin(time * 2.8 + x) * .15);
    polygon(ctx, [[x, y - size], [x + size * .26, y - size * .21], [x + size * .75, y],
      [x + size * .25, y + size * .25], [x, y + size], [x - size * .25, y + size * .25],
      [x - size * .75, y], [x - size * .25, y - size * .22]], '#fffae3');
  }
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const img = new Image();
  img.src = new URL('../assets/bg.jpg', import.meta.url).href;
  const particles = [];
  const popups = [];
  let shake = 0;
  let time = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const dpi = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(bounds.width * dpi));
    const height = Math.max(1, Math.round(bounds.height * dpi));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  function effect(event) {
    const { type, x, y } = event;
    if (type === 'roll') return;
    const count = { release: 9, rescue: 24, win: 48, loss: 18 }[type] ?? 8;
    const palette = type === 'loss' ? ['#d2856f', '#fbe1bb'] : [C.cream, C.leaf, C.sun, '#f1a793'];
    if (!reduced.matches) {
      for (let i = 0; i < count; i++) {
        particles.push({
          x: x + (type === 'win' ? (Math.random() - .5) * 212 : 0), y,
          vx: (Math.random() - .5) * (type === 'win' ? 310 : 185),
          vy: -35 - Math.random() * (type === 'win' ? 260 : 130),
          size: 1.4 + Math.random() * 3.5, life: .38 + Math.random() * .65,
          color: palette[i % palette.length], spin: Math.random() * TAU, confetti: type === 'win',
        });
      }
      if (type === 'loss' || type === 'rescue') shake = type === 'loss' ? 6 : 2.5;
    }
    if (type === 'rescue') {
      const pair = popups.filter(popup => Math.abs(popup.x - x) < 38 && popup.life > .7).length;
      popups.push({ x: Math.min(W - 58, Math.max(58, x + (pair ? (pair % 2 ? 36 : -36) : 0))),
        y: y - 38 - pair * 26, points: event.points, combo: event.combo, life: 1.38 });
    }
  }

  function paintEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 280 * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2.6);
      if (particle.confetti) {
        ctx.save();
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.spin + time * 5);
        box(ctx, -particle.size / 2, -particle.size, particle.size, particle.size * 1.7, 1, particle.color);
        ctx.restore();
      } else {
        ellipse(ctx, particle.x, particle.y, particle.size, particle.size * .7, particle.color);
      }
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      if (!reduced.matches) popup.y -= 31 * dt;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#315d47';
      ctx.lineWidth = 4.5;
      ctx.font = '900 24px system-ui';
      ctx.strokeText('+' + popup.points, popup.x, popup.y);
      ctx.fillStyle = C.cream;
      ctx.fillText('+' + popup.points, popup.x, popup.y);
      if (popup.combo > 1) {
        ctx.font = '800 11px system-ui';
        ctx.lineWidth = 3.5;
        const label = popup.combo + '× RESCUE COMBO';
        ctx.strokeText(label, popup.x, popup.y + 16);
        ctx.fillText(label, popup.x, popup.y + 16);
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, dt, pointer) {
    const decorDt = game.phase === 'paused' || reduced.matches ? 0 : dt;
    time += decorDt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'ready';
    drawBackdrop(ctx, img, time, title);
    ctx.save();
    if (shake > .1) {
      ctx.translate(Math.sin(time * 180) * shake, Math.cos(time * 142) * shake * .65);
      shake *= Math.exp(-decorDt * 15);
    }
    if (title) titleArt(ctx, time);
    else board(ctx, game, time, pointer);
    paintEffects(game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  return {
    resize, effect, draw,
    reset() { particles.length = 0; popups.length = 0; shake = 0; },
  };
}
