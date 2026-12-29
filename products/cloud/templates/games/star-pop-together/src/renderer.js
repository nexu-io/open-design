import { FIELD, PALETTE, RULES } from './config.js';

const { width, height, cell: defaultCell, top } = FIELD;
const TAU = Math.PI * 2;

function makeLayer(w, h) {
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  return layer;
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function starPath(ctx, cx, cy, size, rounding = .16) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const angle = i * Math.PI / 5 - Math.PI / 2;
    const radius = size * (i % 2 ? .54 : 1);
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
  ctx.beginPath();
  for (const [i, point] of points.entries()) {
    const prev = points[(i + 9) % 10];
    const next = points[(i + 1) % 10];
    const [x, y] = point;
    const startX = x + (prev[0] - x) * rounding;
    const startY = y + (prev[1] - y) * rounding;
    if (i === 0) ctx.moveTo(startX, startY);
    else ctx.lineTo(startX, startY);
    ctx.quadraticCurveTo(x, y, x + (next[0] - x) * rounding, y + (next[1] - y) * rounding);
  }
  ctx.closePath();
}

function gradient(ctx, y0, y1, colors) {
  const paint = ctx.createLinearGradient(0, y0, 0, y1);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function glow(ctx, x, y, radius, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, '#00000000');
  ctx.fillStyle = paint;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function makeGem([light, tint, face, shade]) {
  const image = makeLayer(256, 256);
  const ctx = image.getContext('2d');
  ctx.translate(128, 125);
  ctx.shadowColor = '#050014d9';
  ctx.shadowBlur = 11;
  ctx.shadowOffsetY = 10;
  starPath(ctx, 0, 9, 103);
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  starPath(ctx, 0, 0, 103);
  ctx.fillStyle = gradient(ctx, -99, 84, [light, tint, face, shade]);
  ctx.fill();
  ctx.strokeStyle = gradient(ctx, -99, 84, [light, '#ffffff84', shade]);
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  starPath(ctx, 0, -1, 86);
  ctx.fillStyle = gradient(ctx, -87, 73, [light, tint, face, face]);
  ctx.fill();
  glow(ctx, -21, -23, 81, '#ffffff81');
  for (const [i, color] of ['#ffffff48', '#1b06462b', '#34072b3c', '#ffffff37', '#ffffff77'].entries()) {
    const angle = i * TAU / 5 - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(-3, -4);
    ctx.lineTo(Math.cos(angle - .34) * 60, Math.sin(angle - .34) * 60);
    ctx.lineTo(Math.cos(angle) * 101, Math.sin(angle) * 101);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(-22, -33, 32, 11, -.52, 0, TAU);
  ctx.fillStyle = '#fffdf784';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-27, -36, 17, 5, -.52, 0, TAU);
  ctx.fillStyle = '#ffffffb0';
  ctx.fill();
  ctx.restore();
  return image;
}

function sparkle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + radius * .14, y - radius * .14, x + radius, y);
  ctx.quadraticCurveTo(x + radius * .14, y + radius * .14, x, y + radius);
  ctx.quadraticCurveTo(x - radius * .14, y + radius * .14, x - radius, y);
  ctx.quadraticCurveTo(x - radius * .14, y - radius * .14, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = makeLayer(width * 2, height * 2);
  const backdrop = background.getContext('2d');
  const gems = Object.fromEntries(Object.entries(PALETTE).map(([color, colors]) => [color, makeGem(colors)]));
  const photo = new Image();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let positions = new Map();
  let slots = [];
  let particles = [];
  let popups = [];
  let rings = [];
  let time = 0;
  let shake = 0;
  let miss = null;
  let board;
  let scaleX = 1;
  let scaleY = 1;

  const dust = Array.from({ length: 64 }, (_, i) => ({
    x: ((i * 158.31 + 27) % width), y: ((i * 97.53 + 28) % height), size: .45 + (i % 7) * .18,
    hue: ['#bcb2ff', '#8afaff', '#ffe3a5'][i % 3],
  }));

  function paintBackground() {
    backdrop.setTransform(2, 0, 0, 2, 0, 0);
    backdrop.fillStyle = gradient(backdrop, 0, height, ['#111630', '#151732', '#0a0d24']);
    backdrop.fillRect(0, 0, width, height);
    glow(backdrop, width / 2, 244, 350, '#5834799e');
    if (photo.naturalWidth) {
      const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      backdrop.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    }
    backdrop.fillStyle = '#10102b5a';
    backdrop.fillRect(0, 0, width, height);
  }
  paintBackground();
  photo.addEventListener('load', paintBackground);
  photo.src = './assets/bg.jpg';

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    scaleX = canvas.width / width;
    scaleY = canvas.height / height;
  }

  function layout(grid, reset = false) {
    const cols = grid[0].length;
    const rows = grid.length;
    const extent = defaultCell * 8;
    const cell = extent / Math.max(6, cols, rows);
    board = { x: (width - cols * cell) / 2, y: top + (extent - rows * cell) / 2, cols, rows, cell };
    const next = new Map();
    for (const [row, line] of grid.entries()) {
      for (const [col, star] of line.entries()) {
        if (!star) continue;
        const { x, y } = center(row, col);
        const old = !reset && positions.get(star.id);
        next.set(star.id, { ...star, row, col, x: old ? old.x : x, y: old ? old.y : y, toX: x, toY: y });
      }
    }
    positions = next;
    slots = grid.map((line) => line.map((star) => positions.get(star?.id)));
    if (reset) {
      particles = [];
      popups = [];
      rings = [];
      shake = 0;
      miss = null;
    }
  }

  function center(row, col) {
    const { x, y, cell } = board;
    return { x: x + (col + .5) * cell, y: y + (row + .5) * cell };
  }

  function hit(x, y) {
    const { cell } = board;
    if (x < board.x || y < board.y || x >= board.x + board.cols * cell || y >= board.y + board.rows * cell) return null;
    let nearest = null;
    let best = (cell * .59) ** 2;
    for (const star of positions.values()) {
      const distance = (star.x - x) ** 2 + (star.y - y) ** 2;
      if (distance >= best) continue;
      best = distance;
      nearest = star;
    }
    return nearest;
  }

  function effect(event, state) {
    if (event.type === 'miss') {
      const { x, y } = slots[event.row][event.col];
      miss = { x, y, age: 0, life: .75 };
      return;
    }
    if (event.type !== 'pop') return;
    const { group, color, points } = event;
    const big = group.length >= 5;
    let x = 0;
    let y = 0;
    let index = 0;
    for (const spot of group) {
      const { x: starX, y: starY } = slots[spot.row][spot.col];
      x += starX;
      y += starY;
      if (group.length > 18 && index++ % 2) continue;
      const count = reduced.matches ? 2 : big ? 8 : 5;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 28 + Math.random() * (big ? 180 : 110);
        particles.push({
          x: starX, y: starY, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 36,
          age: 0, life: .28 + Math.random() * .51, size: 1 + Math.random() * 3.3,
          color: PALETTE[color][i % 3], glint: i % 3 === 0,
        });
      }
    }
    x /= group.length;
    y /= group.length;
    if (particles.length > 360) particles.splice(0, particles.length - 360);
    rings.push({ x, y, age: 0, life: .4, size: 30 + group.length * 2, color: PALETTE[color][1] });
    popups.push({
      x: Math.min(width - 86, Math.max(86, x)), y: Math.max(top + 28, y),
      copy: state.bonus ? 'PERFECT CLEAR' : big ? `${group.length} STAR COMBO` : '',
      points: points + state.bonus, age: 0, life: state.bonus ? 1.05 : .86, color: PALETTE[color][0],
    });
    if (!reduced.matches) shake = Math.min(6, 1 + group.length * .55);
  }

  function update(dt) {
    time += dt;
    const ease = reduced.matches ? 1 : 1 - Math.exp(-21 * dt);
    for (const star of positions.values()) {
      star.x += (star.toX - star.x) * ease;
      star.y += (star.toY - star.y) * ease;
    }
    for (const spark of particles) {
      spark.x += spark.dx * dt;
      spark.y += spark.dy * dt;
      spark.dy += 215 * dt;
    }
    for (const effects of [particles, rings, popups]) {
      for (let i = effects.length - 1; i >= 0; i--) {
        effects[i].age += dt;
        if (effects[i].age >= effects[i].life) effects.splice(i, 1);
      }
    }
    if (miss) {
      miss.age += dt;
      if (miss.age >= miss.life) miss = null;
    }
    shake = Math.max(0, shake - dt * 27);
  }

  function gem(color, x, y, size, angle = 0) {
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.drawImage(gems[color], -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function paintTitle() {
    const t = reduced.matches ? 0 : time;
    const x = width / 2;
    const y = 143 + Math.sin(t * 1.7) * 4;
    glow(ctx, x, y, 185, '#692e976c');
    glow(ctx, x, y, 88, '#f99a7d53');
    ctx.save();
    ctx.translate(x, y + 14);
    ctx.rotate(-.28);
    for (const [rx, ry, color] of [[145, 49, '#b9a8ff68'], [119, 38, '#e4b1fe67'], [164, 63, '#7884f139']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    gem('V', 111, 159 + Math.sin(t * 2 + 1) * 6, 72, -.29);
    gem('B', 293, 163 + Math.sin(t * 1.8 + 3) * 6, 70, .32);
    gem('R', 263, 89 + Math.sin(t * 1.5 + 2) * 4, 43, .2);
    gem('Y', x, y, 167, Math.sin(t * 1.4) * .1 - .09);
    sparkle(ctx, 155, 91, 12 + Math.sin(t * 2) * 3, '#ffefd0');
    sparkle(ctx, 316, 112, 9 + Math.sin(t * 2 + 1) * 2, '#c4fcff');
    sparkle(ctx, 77, 124, 8, '#ead2ff');
    sparkle(ctx, 265, 204, 7, '#f9ceff');
    sparkle(ctx, 111, 220, 5, '#c5f8ff');
  }

  function paintBoard(selection, cursor, state) {
    const { x, y, cols, rows, cell } = board;
    const w = cols * cell;
    const h = rows * cell;
    box(ctx, x - 9, y - 9, w + 18, h + 18, 19, '#030619c9');
    ctx.strokeStyle = '#beb0ff3b';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (const edge of [x, x + w - 12]) {
      box(ctx, edge, y - 10, 12, 2, 1, '#a69affb3');
      box(ctx, edge, y + h + 8, 12, 2, 1, '#a69aff89');
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        box(ctx, x + col * cell + 2, y + row * cell + 2, cell - 4, cell - 4, 9,
          (row + col) % 2 ? '#2221449d' : '#1b1b38ae');
      }
    }
    const half = cell / 2;
    for (const star of positions.values()) {
      const selected = selection.has(star.row * cols + star.col);
      if (selected) {
        glow(ctx, star.x, star.y, cell * .56, PALETTE[star.color][2] + '9c');
        box(ctx, star.x - half + 3, star.y - half + 3, cell - 6, cell - 6, 9, PALETTE[star.color][2] + '32');
        ctx.strokeStyle = PALETTE[star.color][1] + 'd9';
        ctx.stroke();
      }
      gem(star.color, star.x, star.y, cell * (selected ? 1.14 : 1.07));
    }
    if (cursor) {
      const pointer = center(cursor.row, cursor.col);
      ctx.beginPath();
      ctx.roundRect(pointer.x - half + 1, pointer.y - half + 1, cell - 2, cell - 2, 10);
      ctx.strokeStyle = '#efffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const copy = state.score >= state.target ? 'Stage ends when no matches remain' : 'Bigger groups earn more points';
    ctx.font = '600 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#cec3e8';
    ctx.fillText(copy, width / 2, 615);
    ctx.font = '500 10.5px system-ui';
    ctx.fillStyle = '#b6a9d6';
    ctx.fillText(`Clear all stars for +${RULES.perfectBonus} points`, width / 2, 634);
  }

  function paintEffects() {
    for (const ring of rings) {
      const part = ring.age / ring.life;
      ctx.globalAlpha = (1 - part) * .72;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 8 + part * ring.size, 0, TAU);
      ctx.stroke();
    }
    for (const spark of particles) {
      ctx.globalAlpha = 1 - spark.age / spark.life;
      if (spark.glint) sparkle(ctx, spark.x, spark.y, spark.size * 1.6, spark.color);
      else box(ctx, spark.x, spark.y, spark.size, spark.size, spark.size / 2, spark.color);
    }
    ctx.textAlign = 'center';
    for (const popup of popups) {
      ctx.globalAlpha = Math.min(1, (popup.life - popup.age) * 5);
      const y = popup.y - 16 - popup.age * 53;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1b0f38';
      ctx.fillStyle = popup.color;
      ctx.font = '900 28px system-ui';
      ctx.strokeText(`+${popup.points}`, popup.x, y);
      ctx.fillText(`+${popup.points}`, popup.x, y);
      if (popup.copy) {
        ctx.font = '900 11px system-ui';
        ctx.strokeText(popup.copy, popup.x, y - 28);
        ctx.fillText(popup.copy, popup.x, y - 28);
      }
    }
    if (miss) {
      ctx.globalAlpha = Math.min(1, (miss.life - miss.age) * 4);
      ctx.font = '800 11px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#15112c';
      ctx.fillStyle = '#fff0d7';
      const y = miss.y - 19 - miss.age * 12;
      const x = Math.max(45, Math.min(width - 45, miss.x));
      ctx.strokeText('Needs a match', x, y);
      ctx.fillText('Needs a match', x, y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, selection, cursor) {
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.drawImage(background, 0, 0, width, height);
    for (const [i, mote] of dust.entries()) {
      const motion = reduced.matches ? 0 : time;
      const y = (mote.y - motion * (3 + (i % 5)) % height + height) % height;
      ctx.globalAlpha = .21 + (Math.sin(motion * 1.7 + i) + 1) * .18;
      if (i % 9 === 0) sparkle(ctx, mote.x, y, mote.size * 2.3, mote.hue);
      else box(ctx, mote.x, y, mote.size * 2, mote.size * 2, mote.size, mote.hue);
    }
    ctx.globalAlpha = 1;
    if (state.phase === 'ready') {
      paintTitle();
      return;
    }
    ctx.fillStyle = gradient(ctx, 38, 233, ['#0a0b2394', '#0a0b236b', '#0a0b2300']);
    ctx.fillRect(0, 0, width, 233);
    ctx.save();
    if (shake > 0) ctx.translate(Math.sin(time * 107) * shake, Math.cos(time * 89) * shake * .5);
    paintBoard(selection, cursor, state);
    paintEffects();
    ctx.restore();
  }

  return { resize, layout, update, draw, effect, hit };
}
