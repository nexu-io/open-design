import { BIKE, PALETTE as ink, VIEW } from './config.js';
import { gateOpen } from './game.js';

const { width: W, height: H, horizon, riderY, drawDistance } = VIEW;
const hash = (value) => Math.abs(Math.sin(value * 127.1 + 31.7) * 43758.5453) % 1;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effects = [];
  const labels = [];
  let shake = 0;
  let flash = 0;
  let travel = 0;
  let titleMix = 1;

  function resize() {
    const pixelRatio = Math.min(devicePixelRatio || 1, 2, 2560 / Math.max(1, canvas.clientWidth));
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
  }

  function poly(color, ...points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let index = 2; index < points.length; index += 2) ctx.lineTo(points[index], points[index + 1]);
    ctx.closePath();
    ctx.fill();
  }

  function rect(color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }

  function ellipse(color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function gradient(y, bottom, ...colors) {
    const fill = ctx.createLinearGradient(0, y, 0, bottom);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function halo(x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    ellipse(fill, x, y, radius, radius);
  }

  function project(distance, lane, z, bend) {
    const depth = 1 / (1 + distance * 0.027);
    const center = W * (0.5 + titleMix * 0.215) +
      (1 - depth) * (Math.sin((z + distance) * 0.009) * 165 * bend - titleMix * 35);
    const half = 413 * depth;
    return { x: center + half * lane * 0.605, y: horizon + (riderY - horizon) * depth, half, depth };
  }

  function landscape(palette, time) {
    rect(gradient(0, 510, '#101b3e', '#503957', palette.haze), 0, 0, W, H);
    if (backdrop.complete && backdrop.naturalWidth) {
      const scale = Math.max(W / backdrop.naturalWidth, H / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (W - w) / 2, (H - h) / 2, w, h);
      rect(gradient(0, 520, '#13132e30', '#22152c10', '#331b2c33'), 0, 0, W, H);
    }
    halo(753, 307, 153, '#ff9a776c');
    halo(753, 307, 95, '#ffc18d80');
    ellipse(gradient(247, 352, '#ffe3a7', '#ffb573', '#ec7768'), 753, 298, 50, 50);
    rect(gradient(323, H, '#785061', palette.sand, '#211b2c', '#120f1c'), 0, 328, W, H - 328);

    poly(gradient(240, 374, palette.ridge, palette.rock), 0, 307, 76, 283, 132, 289, 199, 250, 247, 244, 289, 260, 354, 261,
      420, 299, 504, 304, 590, 330, 704, 335, 838, 303, 878, 276, 913, 269, 960, 281,
      1021, 235, 1078, 228, 1128, 261, 1160, 257, 1280, 283, 1280, 378, 1130, 351, 944, 351, 844, 341, 718, 336,
      573, 345, 444, 364, 280, 371, 0, 409);
    poly('#ffaf7b42', 133, 289, 199, 250, 247, 244, 289, 260, 238, 256, 214, 266, 186, 274);
    poly('#ffaf7b40', 964, 278, 1021, 235, 1078, 228, 1128, 261, 1060, 246, 1023, 249);
    poly(palette.rock, 0, 254, 75, 253, 120, 275, 169, 278, 202, 314, 258, 329, 313, 354, 217, 374, 0, 421);
    poly('#1c1d36b0', 0, 271, 68, 267, 81, 284, 143, 294, 167, 317, 201, 324, 231, 357, 0, 423);
    poly(palette.rock, 1280, 253, 1213, 247, 1170, 264, 1120, 268, 1085, 311, 1028, 336, 975, 354, 1134, 363, 1280, 410);
    poly('#25203bba', 1280, 267, 1221, 263, 1190, 279, 1155, 285, 1100, 335, 1052, 355, 1280, 415);
    poly('#ffb38722', 0, 414, 180, 367, 347, 358, 482, 347, 386, 375, 178, 397, 0, 459);
    poly('#ffb38717', 1280, 400, 1158, 363, 1043, 351, 926, 348, 1110, 385, 1280, 441);
    poly('#150f2158', 0, 522, 260, 426, 363, 411, 250, 458, 0, 539);
    poly('#150f2158', 1280, 557, 1111, 472, 1001, 438, 1118, 461, 1280, 527);

    for (let i = 0; i < 34; i++) {
      const x = ((hash(i) * 1320 + time * (7 + hash(i + 2) * 10)) % 1320) - 20;
      const y = 75 + hash(i + 110) * 435;
      const size = 0.6 + hash(i + 18) * 1.4;
      ellipse('#ffc18e48', x, y, size * 1.7, size);
    }
  }

  function road(z, bend, palette) {
    const slices = [];
    for (let d = 210; d >= -10; d -= 4) slices.push(project(d, 0, z, bend));
    function strip(left, right, color) {
      const points = slices.flatMap(({ x, y, half }) => [x + half * left, y]);
      for (let index = slices.length - 1; index >= 0; index--) {
        const { x, y, half } = slices[index];
        points.push(x + half * right, y);
      }
      poly(color, ...points);
    }
    strip(-1.24, 1.24, gradient(horizon, H, '#805361', palette.sand, '#1c1626'));
    strip(-1.065, 1.065, gradient(horizon, H, palette.edge, '#a95455', '#764154'));
    strip(-1.019, 1.019, '#191522');
    strip(-1, 1, gradient(horizon, H, '#82707d', ink.road, ink.roadDark));
    strip(-0.89, 0.89, gradient(horizon, H, '#786373', '#333141', '#202331'));
    strip(-0.98, -0.962, '#f2a37ca0');
    strip(0.962, 0.98, '#f2a37ca0');

    function mark(a, b, left, right, color) {
      poly(color, a.x + a.half * left, a.y, a.x + a.half * right, a.y,
        b.x + b.half * right, b.y, b.x + b.half * left, b.y);
    }

    const first = Math.floor((z - 10) / 9) * 9 + 9;
    for (let position = first + 189; position >= first; position -= 9) {
      const a = project(position - z, 0, z, bend);
      const b = project(position - z + 3.6, 0, z, bend);
      const color = Math.round(position / 9) % 2 ? '#f9b688' : '#793c50';
      mark(a, b, -1.055, -1, color);
      mark(a, b, 1, 1.055, color);
      mark(a, b, -0.313, -0.302, '#eac8b074');
      mark(a, b, 0.302, 0.313, '#eac8b074');
      mark(a, b, -0.63, -0.627, '#cfad9b20');
      mark(a, b, 0.627, 0.63, '#cfad9b20');
    }
  }

  function roadside(z, bend, palette) {
    const end = Math.floor((z + drawDistance) / 12);
    for (let index = end; index >= Math.floor((z - 7) / 12) + 1; index--) {
      for (const side of [-1, 1]) {
        const variation = hash(index * 2 + side);
        const p = project(index * 12 - z, side * (1.93 + variation * 0.95), z, bend);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(p.depth, p.depth);
        if (index % 4 === (side > 0 ? 0 : 2)) {
          ellipse('#140f1dae', 8, 4, 35, 8);
          poly('#161a29', -4, 0, 6, 0, 6, -76, -36 * side, -76, -36 * side, -70, -4, -70);
          rect(palette.edge, -37 * side - 5, -75, 10, 3);
          halo(-37 * side, -73, 27, '#ff9b6248');
          rect('#ffdfac', -37 * side - 8, -73, 16, 3);
          rect('#ffd0a1', -3, -15, 6, 4);
        } else {
          const size = 10 + variation * 26;
          ellipse('#170f1d96', 0, 2, size * 1.2, 6);
          poly(palette.rock, -size, 0, -size * 0.68, -size * 0.5, 2, -size * 0.84, size * 0.7, -size * 0.47, size, 0);
          poly(palette.ridge, -size * 0.68, -size * 0.5, 2, -size * 0.84, size * 0.25, -size * 0.23);
        }
        ctx.restore();
      }
    }
  }

  function stripeBoard(y, width, height) {
    rect(gradient(y, y + height, '#ffdd8c', '#ff9e62', '#ae4a49'), -width / 2, y, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-width / 2, y, width, height);
    ctx.clip();
    for (let x = -width / 2 - 15; x < width / 2 + 12; x += 33) {
      poly('#262335', x, y + height, x + 15, y + height, x + 37, y, x + 22, y);
    }
    ctx.restore();
    rect('#fff4beaa', -width / 2, y, width, 2);
  }

  function object(kind, p, time, open) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.depth, p.depth);
    if (kind === 'C') {
      const hover = -48 + Math.sin(time * 5 + p.x * 0.025) * 6;
      const width = 15 + Math.abs(Math.cos(time * 2.5)) * 9;
      ellipse('#081b27a9', 0, 1, 30, 8);
      halo(0, hover, 53, '#55ffe268');
      poly('#238c94', 0, hover - 28, width, hover - 10, width, hover + 13, 0, hover + 29, -width, hover + 13, -width, hover - 10);
      poly(ink.cyan, 0, hover - 27, width, hover - 10, 0, hover - 2, -width, hover - 10);
      poly('#a7ffed', 0, hover - 2, width, hover - 10, width, hover + 13, 0, hover + 29);
      poly('#f0fff0', -4, hover - 11, 9, hover - 11, 3, hover - 1, 9, hover - 1, -5, hover + 14, -2, hover + 3, -9, hover + 3);
    } else if (kind === 'B') {
      ellipse('#0c0b14a0', 4, 1, 71, 12);
      for (const x of [-49, 49]) {
        poly('#171924', x - 13, 1, x + 12, 1, x + 7, -46, x - 6, -46);
        rect('#645264', x - 5, -54, 10, 51);
      }
      rect('#773d4b', -65, -49, 130, 30);
      stripeBoard(-55, 130, 29);
      for (const x of [-51, 51]) {
        halo(x, -54, 22, '#ff6c5f70');
        ellipse('#fff5c4', x, -54, 3, 3);
      }
    } else if (kind === 'S') {
      ellipse('#090a15b8', 0, 2, 68, 13);
      poly('#552738', -65, 2, 65, 2, 54, -19, -54, -19);
      rect(ink.danger, -62, 0, 124, 3);
      for (let x = -46; x <= 46; x += 23) {
        poly('#b64d61', x - 11, -4, x + 12, -4, x + 3, -32);
        poly('#ffbc92', x - 9, -6, x + 2, -30, x + 2, -7);
      }
    } else if (kind === 'G') {
      const color = open ? ink.cyan : ink.danger;
      ellipse('#100d18b0', 0, 0, 75, 12);
      for (const x of [-70, 60]) {
        rect(gradient(-77, 2, '#766681', '#302a40', '#161525'), x, -77, 10, 79);
        rect(color, x + 2, -75, 6, 11);
      }
      rect('#34293b', -70, -77, 140, 7);
      if (!open) {
        rect('#ff52495c', -60, -59, 120, 45);
        for (let y = -57; y < -12; y += 10) rect(color, -60, y, 120, 1.8);
      }
      halo(0, -76, 20, open ? '#53ffdb66' : '#ff534f88');
      ellipse(color, 0, -76, 5, 5);
    }
    ctx.restore();
  }

  function finish(p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.depth, p.depth);
    const half = 408;
    for (let index = 0; index < 24; index++) {
      const x = -half + index * 34;
      rect(index % 2 ? '#20202c' : '#fff0d9', x, -7, 34, 8);
      rect(index % 2 ? '#fff0d9' : '#20202c', x, 1, 34, 8);
    }
    for (const x of [-half, half - 9]) rect('#272333', x, -160, 9, 160);
    rect('#222030', -half, -160, half * 2, 35);
    rect(ink.amber, -half, -160, half * 2, 3);
    ctx.fillStyle = ink.white;
    ctx.font = '900 22px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('F I N I S H', 0, -134);
    ctx.restore();
  }

  function rider(p, state, time, title) {
    const boost = state.boost > 0;
    const lift = title ? 0 : state.height * 54;
    ellipse('#0708128a', p.x + 7, p.y + 5, 61 - lift * 0.24, 15 - lift * 0.075);
    ctx.save();
    ctx.translate(p.x, p.y - lift + Math.sin(time * 18) * 1.6);
    ctx.scale(1.12 + titleMix * 0.28, 1.12 + titleMix * 0.28);
    ctx.rotate(title ? -0.24 : state.lean * 0.24);
    if (state.grace > 0 && !reduced) ctx.globalAlpha = 0.58 + Math.abs(Math.sin(state.elapsed * 33)) * 0.42;
    if (boost) {
      halo(0, 11, 78, '#62ffe991');
      poly('#53fce48c', -13, -15, -21, 36, 0, 22, 17, 49, 10, -15);
      poly('#e3ffeb', -7, -10, -3, 28, 6, -9);
    }
    const metal = gradient(-89, 0, '#af9fac', '#4c475b', '#202033');
    const paint = gradient(-95, -17, '#ffe4a0', '#ff9663', '#ab3c51');
    const suit = gradient(-123, -34, '#6d647b', '#3c3c52', '#171c2a');
    ellipse('#111017', 1, -13, 17, 31);
    ellipse('#46414e', 1, -13, 11, 27);
    ellipse('#211f2d', 3, -12, 6, 23);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      poly(metal, 9, -64, 29, -59, 44, -30, 40, -19, 20, -13, 14, -29);
      poly('#171d2c', 25, -44, 42, -37, 47, -23, 39, -15, 28, -18);
      poly('#9990a1', 32, -33, 43, -28, 44, -24, 33, -26);
      poly(suit, 11, -74, 31, -83, 44, -62, 36, -43, 28, -42, 23, -59, 11, -56);
      poly('#c96a60', 27, -77, 34, -73, 43, -63, 38, -55, 32, -66);
      poly(paint, 5, -60, 19, -61, 32, -49, 24, -33, 7, -34);
      poly('#ffcf8d', 13, -58, 20, -58, 31, -49, 24, -47);
      poly(metal, 20, -94, 38, -92, 47, -86, 45, -81, 21, -85);
      ellipse('#242333', 46, -88, 9, 4);
      poly(suit, 12, -113, 26, -109, 35, -100, 43, -91, 37, -84, 25, -91, 16, -97);
      poly('#fb936b', 17, -111, 28, -107, 32, -101, 21, -103);
      ctx.restore();
    }
    poly(suit, -20, -109, -13, -119, 13, -119, 21, -109, 17, -79, 12, -68, -13, -68, -18, -79);
    poly('#e37e6b', -17, -110, 0, -104, 17, -110, 13, -103, 0, -99, -13, -103);
    poly('#edd0ad', -7, -92, 7, -92, 5, -89, -5, -89);
    ellipse('#191722', 0, -120, 17, 19);
    ellipse(gradient(-143, -104, '#fff1c2', '#ffa271', '#b64956'), 0, -123, 16, 17);
    poly('#332a42', -15, -125, -9, -118, 9, -118, 15, -125, 13, -115, 5, -109, -7, -110);
    poly('#ffe5ab', -8, -135, 1, -138, 9, -134, -1, -133);
    poly('#282636', -15, -66, 15, -66, 21, -53, 14, -43, -14, -43, -21, -53);
    poly(paint, -22, -54, 22, -54, 19, -35, 10, -26, -10, -26, -19, -35);
    halo(0, -37, 42, '#ff604e84');
    poly('#ff574c', -17, -45, 17, -45, 13, -35, -13, -35);
    poly('#fff2b9', -15, -43, 15, -43, 12, -40, -12, -40);
    rect('#ecb7a2', -7, -29, 14, 3);
    ctx.restore();
  }

  function events(list, state) {
    for (const event of list) {
      if (event.type === 'start') {
        effects.length = 0;
        labels.length = 0;
        shake = flash = 0;
      }
      if (!['charge', 'clear', 'hit', 'boost', 'win'].includes(event.type)) continue;
      const p = project(0, event.lane ?? state.x, state.z, state.stage.bend);
      const color = event.type === 'hit' ? ink.danger : event.type === 'clear' ? ink.amber : ink.cyan;
      const count = reduced ? 5 : event.type === 'win' ? 46 : 23;
      for (let index = 0; index < count; index++) {
        const life = 0.27 + Math.random() * 0.63;
        effects.push({ x: p.x, y: p.y - 44, vx: (Math.random() - 0.5) * 380,
          vy: -55 - Math.random() * 245, life, max: life, color, size: 1 + Math.random() * 4 });
      }
      const message = event.type === 'hit' ? 'IMPACT' : event.type === 'boost' ? 'OVERDRIVE'
        : event.points ? '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '') : '';
      if (message) labels.push({ x: p.x, y: p.y - 123, life: 0.95, color, message });
      if (event.type === 'hit') shake = flash = 1;
      if (event.type === 'boost') shake = 0.36;
    }
  }

  function particles(dt) {
    for (let index = effects.length - 1; index >= 0; index--) {
      const p = effects[index];
      p.life -= dt;
      if (p.life <= 0) {
        effects.splice(index, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 410 * dt;
      ctx.globalAlpha = p.life / p.max;
      poly(p.color, p.x - p.size, p.y, p.x, p.y - p.size, p.x + p.size * 2, p.y, p.x, p.y + p.size);
    }
    for (let index = labels.length - 1; index >= 0; index--) {
      const label = labels[index];
      label.life -= dt;
      if (label.life <= 0) {
        labels.splice(index, 1);
        continue;
      }
      label.y -= 67 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.textAlign = 'center';
      ctx.font = 'italic 900 26px system-ui';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#22182c';
      ctx.strokeText(label.message, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.message, label.x, label.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt, time, compactTitle) {
    const title = state.phase === 'title';
    const motionDt = state.phase === 'paused' ? 0 : dt;
    const target = title && !compactTitle ? 1 : 0;
    titleMix += (target - titleMix) * (1 - Math.exp(-9 * dt));
    if (title) travel += reduced ? 0 : dt * 21;
    else travel = 0;
    const z = title ? travel : state.z;
    const { palette, bend } = state.stage;
    shake = Math.max(0, shake - motionDt * 3.5);
    flash = Math.max(0, flash - motionDt * 3.8);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    landscape(palette, time);
    ctx.save();
    if (!reduced && shake > 0) ctx.translate(Math.sin(time * 104) * shake * 12, Math.cos(time * 87) * shake * 7);
    road(z, bend, palette);
    roadside(z, bend, palette);

    if (!title) {
      const finishDepth = state.stage.length - z;
      if (finishDepth < drawDistance) finish(project(finishDepth, 0, z, bend));
      for (let index = state.rows.length - 1; index >= 0; index--) {
        const row = state.rows[index];
        const d = row.z - z;
        if (d < -6 || d > drawDistance) continue;
        row.cells.forEach(({ kind, taken }, lane) => {
          if (kind !== '.' && !taken) object(kind, project(d, lane - 1, z, bend), time, gateOpen(state.elapsed, row.gates));
        });
      }
    } else {
      for (const [d, lane, kind] of [[130, 1, 'C'], [92, -1, 'B'], [69, 1, 'C'], [47, -1, 'C']]) {
        object(kind, project(d + Math.sin(time * 0.7) * 4, lane, z, bend), time, true);
      }
    }

    if ((title || state.boost) && !reduced) {
      for (let i = 0; i < 15; i++) {
        const side = i % 2 ? -1 : 1;
        const offset = (hash(i + 205) + time * (state.boost ? 1.4 : 0.4)) % 1;
        const p = project(180 - offset * 186, side * (1 + hash(i) * 0.9), z, bend);
        poly('#ffd0a245', p.x, p.y, p.x + side * p.depth * 8, p.y, p.x + side * p.depth * 47, p.y + p.depth * 18);
      }
    }
    rider(project(0, title ? Math.sin(time * 0.9) * 0.17 : state.x, z, bend), state, time, title);
    particles(motionDt);
    ctx.restore();
    const shade = ctx.createRadialGradient(W * 0.61, H * 0.47, 160, W * 0.57, H * 0.5, 780);
    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, '#070610b8');
    rect(shade, 0, 0, W, H);
    if (flash > 0 && !reduced) rect('rgba(255,80,71,' + flash * 0.16 + ')', 0, 0, W, H);
  }

  return { resize, draw, events };
}
