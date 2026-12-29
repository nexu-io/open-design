import { BOARD, FIELD, GEAR, GUESTS, LEVELS, PALETTE } from './config.js';

const TAU = Math.PI * 2;
const { width, height } = FIELD;
const cellWidth = (BOARD.width - BOARD.gap * (BOARD.columns - 1)) / BOARD.columns;
const cellHeight = (BOARD.height - BOARD.gap * (BOARD.rows - 1)) / BOARD.rows;

export function cellAt(x, y) {
  const col = Math.floor((x - BOARD.x) / (cellWidth + BOARD.gap));
  const row = Math.floor((y - BOARD.y) / (cellHeight + BOARD.gap));
  if (col < 0 || col >= BOARD.columns || row < 0 || row >= BOARD.rows) return -1;
  return row * BOARD.columns + col;
}

function cellFrame(index) {
  return {
    x: BOARD.x + (index % BOARD.columns) * (cellWidth + BOARD.gap),
    y: BOARD.y + Math.floor(index / BOARD.columns) * (cellHeight + BOARD.gap),
  };
}

function gradient(ctx, x, y, span, colors, horizontal = false) {
  const fill = ctx.createLinearGradient(x, y, x + (horizontal ? span : 0), y + (horizontal ? 0 : span));
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function rect(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, points, color, size = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = size;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function star(ctx, x, y, radius, color, rotation = 0) {
  ctx.beginPath();
  for (let index = 0; index < 10; index++) {
    const angle = rotation - Math.PI / 2 + index * Math.PI / 5;
    const r = radius * (index % 2 ? 0.45 : 1);
    ctx.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function text(ctx, label, x, y, { size = 12, color = PALETTE.ink, weight = 800, align = 'center' } = {}) {
  ctx.font = `${weight} ${size}px system-ui`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y);
}

function plant(ctx, x, y, scale, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  line(ctx, [[0, -10], [0, -39]], '#4a8a66', 2);
  for (let i = 0; i < 5; i++) {
    const angle = (i % 2 ? -1 : 1) * (0.65 + i * 0.1) + Math.sin(time * 1.7 + i) * 0.07;
    ctx.save();
    ctx.translate(0, -44 + 5 * i);
    ctx.rotate(angle);
    ellipse(ctx, 0, -9, 5, 12, gradient(ctx, 0, -20, 24, ['#d5e6a1', '#5b9c72']));
    ctx.restore();
  }
  rect(ctx, -10, -15, 20, 17, 4, gradient(ctx, 0, -15, 17, ['#ffe3b2', '#ce9275']));
  rect(ctx, -12, -16, 24, 5, 2, '#fff1ca');
  ctx.restore();
}

function chick(ctx, x, y, scale, guest, time, running = false) {
  const bird = GUESTS[guest];
  const bounce = Math.sin(time * (running ? 11 : 3.2) + guest) * (running ? 2.6 : 1.2);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 1, 28, 6, '#42694b42');
  const stride = running ? Math.sin(time * 14) * 6 : 0;
  ellipse(ctx, -11 + stride, -3, 10, 4, '#d98553', -0.14);
  ellipse(ctx, 11 - stride, -3, 10, 4, '#eaa15b', 0.15);
  ctx.translate(0, bounce);
  ellipse(ctx, -5, -65, 5, 12, bird.body, -0.65);
  ellipse(ctx, 4, -66, 5, 11, bird.light, 0.47);
  ellipse(ctx, 0, -33, 34, 34, gradient(ctx, 0, -66, 67, [bird.light, bird.body, bird.shade]));
  ellipse(ctx, 0, -19, 21, 14, '#fff8da86');
  ellipse(ctx, -29, -26, 9, 15, gradient(ctx, 0, -42, 30, [bird.body, bird.shade]), 0.55 + bounce * 0.06);
  ellipse(ctx, 29, -27, 8, 13, gradient(ctx, 0, -42, 30, [bird.light, bird.shade]), -0.65 - bounce * 0.06);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, -33, 33.5, 34, 0, 0, TAU);
  ctx.clip();
  rect(ctx, -35, -57, 70, 11, 4, bird.band);
  rect(ctx, -34, -55, 68, 2, 1, '#ffffff7c');
  ctx.restore();
  star(ctx, 0, -51.2, 4.1, '#fff8dc', 0.16);
  ellipse(ctx, -22, -31, 6, 3.8, '#e67e789c');
  ellipse(ctx, 22, -31, 6, 3.8, '#e67e789c');
  const blink = Math.cos(time * 1.8 + guest * 0.9) > 0.988;
  for (const eye of [-13, 13]) {
    ellipse(ctx, eye, -36, 3.1, blink ? 0.8 : 4.6, '#493b36');
    if (!blink) ellipse(ctx, eye - 0.7, -37.6, 0.9, 1.1, '#ffffff');
  }
  ellipse(ctx, 0, -30, 6.6, 3.7, '#bc6847');
  ellipse(ctx, 0, -31.8, 6.4, 3.2, '#ffa86a');
  ellipse(ctx, -8, -60, 9, 1.7, '#ffffff6e', -0.19);
  ctx.restore();
}

function equipment(ctx, rank, x, y, scale) {
  const { color, shade, light } = GEAR[rank];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 13, 17, 3.5, '#35420f30');
  const gloss = gradient(ctx, 0, -15, 29, [light, color, shade]);
  switch (rank) {
    case 0:
      ctx.rotate(0.19);
      rect(ctx, -8, -12, 16, 26, 6, gloss);
      rect(ctx, -5, -16, 10, 6, 2, shade);
      rect(ctx, -6, -17, 12, 3, 1, light);
      rect(ctx, -8, -2, 16, 9, 2, '#eaf8d6');
      ellipse(ctx, 0, 2, 2.4, 3, color);
      rect(ctx, -5.5, -9, 2, 6, 1, '#ffffff9c');
      break;
    case 1:
      ctx.rotate(-0.22);
      rect(ctx, -16, -8, 32, 21, 6, gloss);
      rect(ctx, -14, -9, 29, 14, 5, light);
      rect(ctx, -14, -8, 26, 11, 5, color);
      rect(ctx, -13, -6, 25, 3, 1.5, '#fff0ec9e');
      ellipse(ctx, 12, -2, 4, 6, shade);
      ellipse(ctx, 12, -2, 2.2, 4, light);
      line(ctx, [[-11, 9], [7, 9]], '#ffe1db', 1.4);
      break;
    case 2:
      ctx.rotate(-0.26);
      rect(ctx, -17, -3, 34, 7, 3, '#a5b5ba');
      rect(ctx, -9, -3, 18, 2, 1, '#e3f2eb');
      for (const side of [-1, 1]) {
        rect(ctx, side * 13 - 4, -8, 8, 17, 2.5, gloss);
        rect(ctx, side * 8 - 3, -11, 6, 23, 2.5, gloss);
        rect(ctx, side * 8 - 1.8, -9, 3, 2, 1, light);
      }
      break;
    case 3:
      rect(ctx, -8, -15, 16, 15, 5, color, shade);
      rect(ctx, -4, -11, 8, 7, 2, '#ffe0a6');
      ellipse(ctx, 0, 5, 13, 10, gloss);
      rect(ctx, -8, 12, 16, 3, 1.5, shade);
      star(ctx, 0, 4, 4, light);
      break;
    case 4:
      ctx.rotate(-0.12);
      rect(ctx, -18, -2, 36, 14, 5, shade);
      rect(ctx, -19, -7, 38, 13, 5, gloss);
      for (let i = -12; i <= 12; i += 6) line(ctx, [[i, -3], [i + 2, 1]], light, 1.5);
      break;
    case 5:
      treadmill(ctx, 0, 6, 0.43, 0);
      break;
  }
  ctx.restore();
}

function treadmill(ctx, x, y, scale, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 12, 55, 9, '#45664937');
  rect(ctx, -51, 0, 102, 13, 5, '#47766a');
  rect(ctx, -51, -6, 102, 13, 5, gradient(ctx, 0, -6, 13, ['#d3ead2', '#79ad9a', '#548d7f']));
  rect(ctx, -41, -6, 81, 6, 3, '#335d58');
  for (let i = -35; i <= 32; i += 11) {
    const stripe = i + (time * 18) % 7;
    line(ctx, [[stripe, -5], [stripe - 2, -2]], '#b1ccb4', 1);
  }
  line(ctx, [[35, 1], [40, -39], [30, -48]], '#518b80', 6);
  line(ctx, [[36, -4], [41, -38]], '#99cbbc', 2);
  rect(ctx, 21, -53, 27, 12, 4, '#498378');
  rect(ctx, 23, -52, 22, 7, 2, '#d9efbc');
  line(ctx, [[26, -48], [30, -48], [32, -50], [35, -47], [39, -48]], '#6e9c79', 1);
  ctx.restore();
}

function rack(ctx, x, y, scale, topRank) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 2, 42, 7, '#46694935');
  rect(ctx, -41, -44, 82, 47, 7, gradient(ctx, 0, -44, 47, ['#eabc96', '#c98c73']));
  rect(ctx, -36, -38, 72, 16, 4, '#a16d62');
  rect(ctx, -36, -19, 72, 16, 4, '#a16d62');
  for (let i = 0; i < 4; i++) equipment(ctx, Math.min(topRank, i % 2 + Number(i > 1)), i % 2 ? 19 : -19, i < 2 ? -31 : -11, 0.53);
  rect(ctx, -44, -47, 88, 7, 3, '#ffe4b6');
  ctx.restore();
}

function studio(ctx, x, y, scale, time, game, showcase) {
  const stage = LEVELS[game.level];
  const finish = game.phase === 'win';
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 57, 169, 29, '#2b583e29');
  ellipse(ctx, 0, 50, 167, 34, gradient(ctx, 0, 16, 70, ['#fff2c8', '#efca9a', '#c99270']));
  ellipse(ctx, 0, 46, 164, 30, '#ffe5b5');
  for (let i = -3; i <= 3; i++) line(ctx, [[i * 34, 24], [i * 42, 63]], '#d5a77c69');
  rect(ctx, -146, -66, 292, 106, 18, gradient(ctx, 0, -66, 106, ['#fff0ce', '#f1c5a3', '#dfae90']));
  rect(ctx, -139, -60, 278, 93, 14, '#fff9dc78');
  rect(ctx, -133, 19, 266, 14, 5, '#ce9678');
  for (const side of [-1, 1]) {
    const windowX = side * 97 - 19;
    rect(ctx, windowX, -46, 38, 44, [15, 15, 6, 6], '#c49170');
    rect(ctx, windowX + 3, -43, 32, 37, [12, 12, 4, 4], gradient(ctx, 0, -43, 37, ['#b6dce0', '#fff3c9']));
    line(ctx, [[windowX + 19, -42], [windowX + 19, -7]], '#fff1cf', 2);
    line(ctx, [[windowX + 4, -24], [windowX + 33, -24]], '#fff1cf', 2);
  }
  rect(ctx, -148, -69, 296, 13, 6, '#ba886d');
  for (let i = 0; i < 12; i++) {
    const start = -144 + i * 24;
    rect(ctx, start, -79, 24, 19, [5, 5, 7, 7], gradient(ctx, 0, -79, 19, i % 2 ? ['#fff8d9', '#f9d8aa'] : [stage.theme, '#df9c81']));
  }
  rect(ctx, -51, -91, 102, 27, 8, '#b47e63');
  rect(ctx, -51, -94, 102, 26, 8, '#fff2cf');
  star(ctx, -37, -81, 5, '#d89057');
  star(ctx, 37, -81, 5, '#d89057');
  text(ctx, 'GYM CLUB', 0, -81, { size: 11, color: '#7c644a' });

  ellipse(ctx, 3, 52, 88, 17, '#cda57b5e');
  ellipse(ctx, 3, 48, 87, 16, finish ? '#78b294' : '#9dc9a5');
  ellipse(ctx, 3, 46, 82, 13, finish ? '#a5dfae' : '#c4e0aa');
  plant(ctx, -134, 46, 0.9, time);
  plant(ctx, 135, 45, 0.84, time + 1);
  rack(ctx, 108, 34, 0.75, Math.min(game.level + 1, 3));
  const installed = showcase || game.level > 5 || (finish && game.level === 5);
  if (game.level > 8 || (finish && game.level === 8)) treadmill(ctx, -77, 44, 0.72, time);
  if (installed) treadmill(ctx, 3, 45, 1.03, time);
  if (!installed) {
    rect(ctx, -35, 35, 77, 13, 6, finish ? '#c6896d' : '#6ba68b');
    rect(ctx, -35, 33, 77, 8, 4, finish ? stage.theme : '#aed6a2');
  }
  chick(ctx, -79, 43, 0.77, 1, time);
  chick(ctx, -2, installed ? 40 : 34, 1.15, 0, time, installed);
  chick(ctx, 75, 54, 0.82, 2, time + 0.7);
  if (finish && game.level < 5) equipment(ctx, game.level, 105, 47, 0.91);
  if (finish || showcase) {
    star(ctx, -105, -26, 5 + Math.sin(time * 2), '#fff5be', time * 0.3);
    star(ctx, 54, -42, 6 + Math.cos(time * 2), '#fff7ca', -time * 0.25);
    star(ctx, 125, -2, 4, '#fff8d3', time * 0.2);
  }
  ctx.restore();
}

export function drawOrderIcon(canvas, order) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(canvas.width / 90, canvas.height / 56);
  chick(ctx, 25, 47, 0.51, order.guest, 0);
  equipment(ctx, order.rank, 66, 29, 0.89);
  ctx.restore();
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  let particles = [];
  let popups = [];
  let pulses = new Map();
  let shake = 0;
  let time = 0;

  function burst(x, y, color, count) {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 28 + 140 * Math.random();
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
        life: 0.5 + Math.random() * 0.55, color, size: 1.5 + Math.random() * 3.5, spin: angle });
    }
    if (particles.length > 160) particles = particles.slice(-160);
  }

  function effect(event) {
    if (event.type === 'start' || event.type === 'title') {
      particles = [];
      popups = [];
      pulses = new Map();
      shake = 0;
    }
    if (event.type === 'merge' || event.type === 'serve') {
      const cell = cellFrame(event.index);
      const x = cell.x + cellWidth / 2;
      const y = cell.y + cellHeight / 2;
      const label = event.type === 'serve' ? `+${event.reward} ${event.reward === 1 ? 'star' : 'stars'}`
        : event.combo > 1 ? `${event.combo}× combo` : GEAR[event.rank].name;
      burst(x, y, event.type === 'serve' ? PALETTE.gold : GEAR[event.rank].color, 19);
      popups.push({ x: Math.max(62, Math.min(width - 62, x)), y, label, life: 0.9 });
      pulses.set(event.index, 0.27);
      if (!reducedMotion && (event.combo > 1 || event.type === 'serve')) shake = 0.16;
    }
    if (event.type === 'move') pulses.set(event.index, 0.17);
    if (event.type === 'supply') {
      for (const index of event.slots) pulses.set(index, 0.3);
    }
    if (event.type === 'renovate') {
      for (const x of [65, 130, 195, 260, 325]) burst(x, 204, x % 2 ? PALETTE.gold : PALETTE.mint, 15);
      if (!reducedMotion) shake = 0.22;
    }
  }

  function drawBackdrop() {
    ctx.fillStyle = gradient(ctx, 0, 0, height, PALETTE.sky);
    ctx.fillRect(0, 0, width, height);
    if (backdrop.complete && backdrop.naturalWidth) {
      const fit = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * fit;
      const h = backdrop.naturalHeight * fit;
      ctx.drawImage(backdrop, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, height, ['#fcf0cd51', '#dbf1d32a', '#38664446']);
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 12; i++) {
      const x = (i * 79 + Math.sin(time * 0.23 + i) * 21 + width) % width;
      const y = (i * 53 + 720 - time * 7 % 694) % 694;
      ellipse(ctx, x, y, 1.5 + i % 3 * 0.6, 1.5 + i % 3 * 0.6, '#fff8d29e');
    }
  }

  function drawBoard(game, pointer, keyboardCell) {
    rect(ctx, 14, 390, 362, 224, 16, gradient(ctx, 14, 390, 224, ['#688977', '#789881', '#597d6e']), '#eff5cf');
    for (let index = 0; index < game.board.length; index++) {
      const { x, y } = cellFrame(index);
      const rank = game.board[index];
      const selected = game.selected === index || pointer?.from === index;
      const focused = keyboardCell === index || (pointer?.target === index && pointer.from !== index);
      rect(ctx, x, y + 2, cellWidth, cellHeight, 9, '#3d6559');
      rect(ctx, x, y, cellWidth, cellHeight, 9, rank === null
        ? gradient(ctx, x, y, cellHeight, ['#91b299', '#a7c1a1'])
        : gradient(ctx, x, y, cellHeight, ['#fff9e6', '#f1deb4']));
      if (selected || focused) {
        ctx.lineWidth = 2.4;
        rect(ctx, x + 1, y + 1, cellWidth - 2, cellHeight - 2, 8, null, selected ? '#bf7a47' : '#fff2a6');
        ctx.lineWidth = 1;
      }
      if (rank === null) {
        ellipse(ctx, x + cellWidth / 2, y + cellHeight / 2, 1.8, 1.8, '#5475625d');
        continue;
      }
      rect(ctx, x + 5, y + 4, cellWidth - 10, 2, 1, '#ffffff85');
      if (pointer?.from === index) continue;
      const pulse = reducedMotion ? 0 : Math.sin(Math.min(1, (pulses.get(index) || 0) / 0.31) * Math.PI) * 0.22;
      equipment(ctx, rank, x + cellWidth / 2, y + cellHeight / 2, 1 + pulse);
      text(ctx, String(rank + 1), x + cellWidth - 9, y + cellHeight - 8, { size: 8, color: '#6a7051' });
    }
    if (pointer && game.board[pointer.from] !== null) {
      ellipse(ctx, pointer.x, pointer.y + 18, 24, 8, '#21493955');
      equipment(ctx, game.board[pointer.from], pointer.x, pointer.y, 1.3);
    }
  }

  function drawEffects(dt) {
    for (const particle of particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 180 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, particle.life * 2));
      star(ctx, particle.x, particle.y, particle.size, particle.color, particle.spin + time * 2);
    }
    particles = particles.filter(particle => particle.life > 0);
    for (const popup of popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      const y = popup.y - 13 - (reducedMotion ? 0 : (0.9 - popup.life) * 44);
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.font = '800 12px system-ui';
      const w = ctx.measureText(popup.label).width + 20;
      rect(ctx, popup.x - w / 2, y - 11, w, 22, 11, '#264f42');
      text(ctx, popup.label, popup.x, y, { color: '#fff1bd' });
    }
    popups = popups.filter(popup => popup.life > 0);
    ctx.globalAlpha = 1;
  }

  function draw(dt, game, pointer, keyboardCell) {
    if (!reducedMotion) time += dt;
    shake = Math.max(0, shake - dt);
    for (const [index, remaining] of pulses) {
      if (remaining <= dt) pulses.delete(index);
      else pulses.set(index, remaining - dt);
    }
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    drawBackdrop();
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 125) * shake * 16, Math.sin(time * 84) * shake * 9);
    if (game.phase === 'ready') studio(ctx, 195, 378, 1.05, time, game, true);
    else studio(ctx, 195, 197, 0.91, time, game, false);
    if (game.phase !== 'ready') drawBoard(game, pointer, keyboardCell);
    drawEffects(dt);
    ctx.restore();
  }

  return { draw, effect };
}
