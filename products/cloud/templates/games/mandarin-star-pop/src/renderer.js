import { BOARD, PALETTE, VIEW } from './config.js';

const { width: WIDTH, height: HEIGHT } = VIEW;
const TAU = Math.PI * 2;

function box(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x, y, endY, ...colors) {
  const fill = ctx.createLinearGradient(x, y, x, endY);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function star(ctx, x, y, radius, points = 5, inner = 0.48) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const angle = i * Math.PI / points - Math.PI / 2;
    const length = radius * (i % 2 ? inner : 1);
    ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
  }
  ctx.closePath();
}

function seal(ctx, color, x, y, size) {
  switch (color) {
    case 0:
      star(ctx, x, y, size);
      break;
    case 1:
      star(ctx, x, y, size, 4, 0.42);
      break;
    case 2:
      ctx.beginPath();
      ctx.arc(x, y, size * .82, 0, TAU);
      ctx.moveTo(x + size * .44, y);
      ctx.arc(x, y, size * .44, 0, TAU, true);
      break;
    case 3:
      ctx.beginPath();
      ctx.arc(x, y + size * .15, size * .63, Math.PI, 0);
      ctx.lineTo(x + size * .63, y + size * .55);
      ctx.lineTo(x - size * .63, y + size * .55);
      ctx.closePath();
      break;
    default:
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const angle = i * TAU / 5 - Math.PI / 2;
        const px = x + Math.cos(angle) * size * .47;
        const py = y + Math.sin(angle) * size * .47;
        ctx.moveTo(px + size * .43, py);
        ctx.arc(px, py, size * .43, 0, TAU);
      }
  }
}

function tileSprite(palette, color) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 120;
  const ctx = tile.getContext('2d');
  ctx.shadowColor = '#09040acc';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 6;
  box(ctx, 7, 5, 106, 104, 23, palette.edge);
  ctx.shadowColor = 'transparent';
  box(ctx, 8, 5, 104, 94, 21, gradient(ctx, 0, 5, 103, palette.light, palette.face, palette.shade), palette.light);
  box(ctx, 14, 11, 92, 81, 17, null, '#fff0d449');
  box(ctx, 16, 13, 88, 44, 16, gradient(ctx, 0, 13, 57, '#ffffff4a', '#ffffff00'));
  box(ctx, 24, 13, 43, 3, 1.5, '#ffffff8c');
  ctx.fillStyle = palette.edge;
  seal(ctx, color, 60, 55, 25);
  ctx.fill();
  ctx.fillStyle = gradient(ctx, 0, 26, 72, '#fff8dc', palette.ink);
  seal(ctx, color, 60, 52, 25);
  ctx.fill();
  return tile;
}

function ribbon(ctx, x, y, scale, flip = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);
  ctx.beginPath();
  ctx.moveTo(-42, 12);
  ctx.bezierCurveTo(-77, 12, -76, -18, -55, -18);
  ctx.bezierCurveTo(-45, -18, -43, -7, -34, -7);
  ctx.bezierCurveTo(-25, -7, -27, -30, -10, -30);
  ctx.bezierCurveTo(6, -30, 5, -13, 17, -13);
  ctx.bezierCurveTo(33, -13, 34, -22, 47, -16);
  ctx.bezierCurveTo(62, -11, 56, 7, 46, 7);
  ctx.lineTo(-42, 7);
  ctx.strokeStyle = '#f6b37147';
  ctx.stroke();
  ctx.restore();
}

function lantern(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.strokeStyle = '#bb7a4c';
  ctx.beginPath();
  ctx.moveTo(0, -73);
  ctx.lineTo(0, 30);
  ctx.stroke();
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 38);
  glow.addColorStop(0, '#fb794f4d');
  glow.addColorStop(1, '#fb794f00');
  ctx.fillStyle = glow;
  ctx.fillRect(-38, -38, 76, 76);
  box(ctx, -14, -13, 28, 27, 10, gradient(ctx, 0, -13, 14, '#f5a265', '#af403d', '#592637'), '#e39357');
  box(ctx, -8, -13, 16, 27, 6, null, '#ffca8459');
  box(ctx, -9, -16, 18, 5, 2, '#d39258');
  box(ctx, -9, 11, 18, 4, 2, '#b66649');
  box(ctx, -2, 23, 4, 10, 2, '#da8055');
  ctx.restore();
}

function paintScene(ctx, image) {
  ctx.fillStyle = gradient(ctx, 0, 0, HEIGHT, '#331a29', '#4b252a', '#1b111d');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.globalAlpha = .47;
    ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = gradient(ctx, 0, 0, HEIGHT, '#29162196', '#55282bd4', '#1a101ad9');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const glow = ctx.createRadialGradient(202, 182, 8, 202, 182, 232);
  glow.addColorStop(0, '#fdab542e');
  glow.addColorStop(1, '#fdab5400');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.strokeStyle = '#d69b6244';
  ctx.strokeRect(8.5, 8.5, WIDTH - 17, HEIGHT - 17);
  ctx.strokeStyle = '#d69b6229';
  ctx.strokeRect(13.5, 13.5, WIDTH - 27, HEIGHT - 27);
  for (const x of [18, WIDTH - 18]) {
    for (const y of [16, HEIGHT - 16]) {
      star(ctx, x, y, 5, 4, .35);
      ctx.fillStyle = '#e4a9679e';
      ctx.fill();
    }
  }
  lantern(ctx, 69, 98, 1.08);
  lantern(ctx, WIDTH - 69, 98, 1.08);
  ribbon(ctx, 45, 208, .8);
  ribbon(ctx, 364, 277, .74, -1);
  ribbon(ctx, 44, 600, .82);
  ribbon(ctx, 373, 644, .84, -1);
}

function drawCrest(ctx, clock) {
  const x = WIDTH / 2;
  const y = 111 + Math.sin(clock * 1.55) * 3;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 43, 0, TAU);
  ctx.fillStyle = '#251722ae';
  ctx.fill();
  ctx.strokeStyle = '#d6995d9a';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, TAU);
  ctx.strokeStyle = '#d6995d42';
  ctx.stroke();
  ctx.rotate(Math.PI / 4);
  box(ctx, -28, -28, 56, 56, 11, gradient(ctx, 0, -30, 30, '#e0985f', '#a43c42', '#5b273c'), '#ffc985');
  box(ctx, -23, -23, 46, 46, 8, null, '#ffd08d83');
  ctx.rotate(-Math.PI / 4);
  ctx.shadowColor = '#4d1d2b';
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 5;
  star(ctx, 0, 0, 24);
  ctx.fillStyle = gradient(ctx, 0, -25, 24, '#fff0bb', '#e4a156');
  ctx.fill();
  ctx.restore();
}

function layout(board) {
  const columns = board[0].length;
  const rows = board.length;
  const cell = Math.min(BOARD.width / columns, BOARD.height / rows);
  return { cell, x: BOARD.left + (BOARD.width - cell * columns) / 2,
    y: BOARD.top + (BOARD.height - cell * rows) / 2, columns, rows };
}

export function createRenderer(canvas, reduced) {
  const ctx = canvas.getContext('2d');
  const scene = document.createElement('canvas');
  scene.width = WIDTH * 2;
  scene.height = HEIGHT * 2;
  const scenery = scene.getContext('2d');
  scenery.scale(2, 2);
  const image = new Image();
  image.onload = () => paintScene(scenery, image);
  paintScene(scenery, image);
  image.src = './assets/bg.jpg';

  const sprites = PALETTE.map(tileSprite);
  const positions = new Map();
  let effects = [];
  let labels = [];
  let time = 0;
  let shake = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * ratio) || 1;
    canvas.height = Math.round(rect.height * ratio) || 1;
  }

  function event(event, game) {
    if (event.type === 'start') {
      positions.clear();
      effects = [];
      labels = [];
      shake = 0;
    }
    if (event.type !== 'pop' && event.type !== 'single') return;
    const { x, y, cell } = layout(game.board);
    if (event.type === 'single') {
      labels.push({ x: x + (event.tile.x + .5) * cell, y: y + (event.tile.y + .5) * cell,
        text: 'Needs a match', sub: '', color: '#ffd6aa', life: .72 });
      return;
    }
    const { group, points, bonus } = event;
    let cx = 0;
    let cy = 0;
    for (const tile of group) {
      const tx = x + (tile.x + .5) * cell;
      const ty = y + (tile.y + .5) * cell;
      cx += tx;
      cy += ty;
      positions.delete(tile.id);
      for (let i = 0; i < (reduced ? 1 : 7); i++) {
        const angle = Math.random() * TAU;
        const speed = 30 + Math.random() * 140;
        effects.push({ x: tx, y: ty, dx: Math.cos(angle) * speed,
          dy: Math.sin(angle) * speed - 45, color: PALETTE[tile.color].light,
          size: 1.1 + Math.random() * 3.5, life: .36 + Math.random() * .39 });
      }
    }
    labels.push({ x: cx / group.length, y: cy / group.length, text: '+' + (points + bonus),
      sub: bonus ? 'BOARD CLEAR' : group.length >= 5 ? group.length + ' STAR CHAIN' : '',
      color: group.length >= 5 ? '#ffde90' : '#fff1ce', life: .95 });
    if (!reduced) shake = Math.min(6, Math.max(0, group.length - 3) * .58);
  }

  function drawBoard(game, dt, mark) {
    const { x, y, cell, columns, rows } = layout(game.board);
    const ambient = game.phase === 'title';
    if (ambient) {
      ctx.translate(Math.sin(time * .85) * (reduced ? 0 : 4), 34);
      ctx.globalAlpha = .42;
    }
    box(ctx, BOARD.left - 5, BOARD.top - 5, BOARD.width + 10, BOARD.height + 10, 20,
      gradient(ctx, 0, BOARD.top, BOARD.top + BOARD.height, '#311923ec', '#21121cea'), '#be855c9c');
    box(ctx, BOARD.left, BOARD.top, BOARD.width, BOARD.height, 16, null, '#d79c6438');
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        box(ctx, x + col * cell + 3, y + row * cell + 3, cell - 6, cell - 6, cell * .24, '#110d166b');
        const tile = game.board[row][col];
        if (!tile) continue;
        const toX = x + col * cell;
        const toY = y + row * cell;
        const pos = positions.get(tile.id) ?? { x: toX, y: toY };
        const ease = reduced || ambient ? 1 : 1 - Math.exp(-dt * 23);
        pos.x += (toX - pos.x) * ease;
        pos.y += (toY - pos.y) * ease;
        positions.set(tile.id, pos);
        ctx.drawImage(sprites[tile.color], pos.x, pos.y, cell, cell);
        if (mark?.x === col && mark?.y === row) {
          ctx.lineWidth = 2;
          box(ctx, pos.x + 3, pos.y + 2, cell - 6, cell - 4, cell * .2, null, '#fff5c8');
          ctx.lineWidth = 1;
        }
      }
    }
  }

  function draw(game, dt, mark) {
    time += reduced ? 0 : dt;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(scene, 0, 0, WIDTH, HEIGHT);
    for (let i = 0; i < 23; i++) {
      const y = (i * 131.27 - time * (6 + i % 4) % HEIGHT + HEIGHT) % HEIGHT;
      const x = (i * 89.53) % WIDTH + Math.sin(time + i) * 11;
      ctx.globalAlpha = .24 + .22 * Math.sin(i + time * 1.7);
      ctx.fillStyle = '#ffbe76';
      ctx.beginPath();
      ctx.arc(x, y, i % 3 === 0 ? 1.5 : .8, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.save();
    shake *= Math.exp(-dt * 14);
    if (shake > .08) ctx.translate(Math.sin(time * 136) * shake, Math.cos(time * 101) * shake * .48);
    drawBoard(game, dt, mark);
    ctx.restore();
    if (game.phase === 'title') drawCrest(ctx, time);
    if (game.phase !== 'paused') {
      effects = effects.filter(particle => particle.life > 0);
      labels = labels.filter(label => label.life > 0);
    }
    const effectDt = game.phase === 'paused' ? 0 : dt;
    for (const particle of effects) {
      particle.life -= effectDt;
      particle.x += particle.dx * effectDt;
      particle.y += particle.dy * effectDt;
      particle.dy += 205 * effectDt;
      ctx.globalAlpha = Math.max(0, Math.min(1, particle.life * 2.6));
      star(ctx, particle.x, particle.y, particle.size, 4);
      ctx.fillStyle = particle.color;
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of labels) {
      label.life -= effectDt;
      if (!reduced) label.y -= effectDt * 42;
      const x = Math.max(58, Math.min(WIDTH - 58, label.x));
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3.5));
      ctx.font = '800 24px system-ui, sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#2d1621';
      ctx.strokeText(label.text, x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, x, label.y);
      if (label.sub) {
        ctx.font = '800 10px system-ui, sans-serif';
        ctx.strokeText(label.sub, x, label.y + 18);
        ctx.fillText(label.sub, x, label.y + 18);
      }
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  }

  function hit(game, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const { x, y, cell } = layout(game.board);
    return { x: Math.floor(((clientX - rect.left) * WIDTH / rect.width - x) / cell),
      y: Math.floor(((clientY - rect.top) * HEIGHT / rect.height - y) / cell) };
  }

  return { resize, draw, event, hit };
}
