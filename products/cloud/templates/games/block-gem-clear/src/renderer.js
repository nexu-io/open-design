import { BACKGROUND, PALETTE, SIZE, TRAY_SIZE } from './config.js';

const TAU = Math.PI * 2;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function layout(width, height) {
  const compact = height <= 660;
  const top = compact ? 121 : 154;
  const bottom = height < 480 ? 91 : 132;
  const span = Math.max(8, Math.min(width - 36, height - top - bottom, 384));
  const x = (width - span) / 2;
  const y = top + Math.max(0, (height - top - bottom - span) * 0.36);
  const trayY = y + span + (height < 480 ? 13 : 27);
  const trayHeight = height < 480 ? 52 : 78;
  return {
    width, height, span, x, y, cell: span / SIZE, trayY, trayHeight,
    slots: Array.from({ length: TRAY_SIZE }, (_, i) => ({
      x: x + i * (span + 8) / TRAY_SIZE, y: trayY, width: (span - 16) / TRAY_SIZE, height: trayHeight,
    })),
  };
}

function rounded(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, stops) {
  const result = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([point, color]) => result.addColorStop(point, color));
  return result;
}

function sparkle(ctx, x, y, radius, color) {
  polygon(ctx, [[x, y - radius], [x + radius * 0.22, y - radius * 0.22], [x + radius * 0.75, y],
    [x + radius * 0.22, y + radius * 0.22], [x, y + radius], [x - radius * 0.22, y + radius * 0.22],
    [x - radius * 0.75, y], [x - radius * 0.22, y - radius * 0.22]], color);
}

function makeGem(palette) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 144;
  const ctx = tile.getContext('2d');
  ctx.scale(1.44, 1.44);
  const [light, glow, mid, dark] = palette;
  ctx.shadowColor = '#130726a3';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 4, 3, 92, 92, 16);
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  rounded(ctx, 4, 3, 92, 87, 16);
  ctx.fillStyle = gradient(ctx, 12, 3, 85, 90, [[0, light], [0.37, glow], [1, mid]]);
  ctx.fill();
  ctx.save();
  ctx.clip();
  polygon(ctx, [[3, 16], [17, 3], [30, 20], [23, 62], [5, 80]], light + '90');
  polygon(ctx, [[17, 3], [89, 3], [73, 20], [30, 20]], '#ffffff75');
  polygon(ctx, [[89, 3], [96, 15], [96, 82], [77, 68], [73, 20]], dark + '80');
  polygon(ctx, [[5, 80], [23, 62], [77, 68], [96, 82], [87, 92], [12, 92]], dark + 'a0');
  polygon(ctx, [[30, 20], [73, 20], [77, 68], [23, 62]], gradient(ctx, 30, 20, 74, 68, [[0, light + '88'], [1, glow]]));
  polygon(ctx, [[30, 20], [73, 20], [23, 62]], '#ffffff24');
  polygon(ctx, [[23, 62], [77, 68], [45, 51]], '#ffffff35');
  ctx.restore();
  ctx.strokeStyle = light + 'c0';
  ctx.lineWidth = 2;
  rounded(ctx, 5, 4, 90, 85, 15);
  ctx.stroke();
  sparkle(ctx, 26, 23, 10, '#ffffffdb');
  return tile;
}

function crownGem(ctx) {
  const a = [-74, -29], b = [-43, -64], c = [43, -64], d = [74, -29], tip = [0, 65];
  const left = [-28, -29], right = [28, -29], innerLeft = [-15, -64], innerRight = [15, -64];
  ctx.save();
  ctx.shadowColor = '#6e36a88a';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 16;
  polygon(ctx, [a, b, c, d, tip], '#7740ba');
  ctx.restore();
  polygon(ctx, [a, b, innerLeft, left], '#dfb7ff');
  polygon(ctx, [b, c, innerRight, innerLeft], '#f6e9ff');
  polygon(ctx, [innerLeft, innerRight, right, left], '#eeccff');
  polygon(ctx, [innerRight, c, d, right], '#ae74ed');
  polygon(ctx, [a, left, tip], '#984dde');
  polygon(ctx, [left, right, tip], gradient(ctx, 0, -28, 0, 58, [[0, '#d997ff'], [1, '#6936bb']]));
  polygon(ctx, [right, d, tip], '#6230ad');
  polygon(ctx, [a, [-6, -25], [54, -29], right, left], '#ffffff8c');
  ctx.strokeStyle = '#fff9';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(...a);
  [b, c, d, tip, a].forEach(point => ctx.lineTo(...point));
  ctx.stroke();
  sparkle(ctx, -42, -50, 19, '#fff');
  sparkle(ctx, 41, -10, 10, '#fbe8ff');
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = document.createElement('canvas');
  const backdrop = background.getContext('2d');
  const image = new Image();
  const gems = Object.fromEntries(Object.entries(PALETTE).map(([id, colors]) => [id, makeGem(colors)]));
  const particles = [];
  const popups = [];
  const ripples = [];
  const beams = [];
  const motes = Array.from({ length: 38 }, (_, i) => ({
    x: ((i * 367) % 509) / 509, y: ((i * 157) % 491) / 491, size: 1 + (i % 6) * 0.66,
  }));
  let area, ratio, time = 0, shake = 0;

  function cacheBackground() {
    if (!area) return;
    const { width, height } = area;
    backdrop.setTransform(ratio, 0, 0, ratio, 0, 0);
    backdrop.fillStyle = gradient(backdrop, 0, 0, width * 0.45, height,
      [[0, '#d9f2ff'], [0.45, '#e9ddfb'], [1, '#ffe4d4']]);
    backdrop.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      backdrop.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    }
    backdrop.fillStyle = gradient(backdrop, 0, 0, width * 0.52, height, [[0, '#b3aff23c'], [0.54, '#e4d0fa6c'], [1, '#ffe1d045']]);
    backdrop.fillRect(0, 0, width, height);
  }

  image.onload = cacheBackground;
  image.src = BACKGROUND;

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    area = layout(width, height);
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.max(1, Math.round(width * ratio));
    canvas.height = background.height = Math.max(1, Math.round(height * ratio));
    cacheBackground();
    return area;
  }

  function gem(color, x, y, size) {
    ctx.drawImage(gems[color], x, y, size, size);
  }

  function pieceAt(piece, x, y, step) {
    for (const [dx, dy] of piece.cells) gem(piece.color, x + dx * step, y + dy * step, step);
  }

  function ambient() {
    const { width, height } = area;
    ctx.drawImage(background, 0, 0, width, height);
    ctx.save();
    for (const [i, mote] of motes.entries()) {
      const y = (mote.y * height - time * (4 + i % 8) % height + height) % height;
      ctx.globalAlpha = 0.24 + (Math.sin(time * 1.9 + i * 2) + 1) * 0.24;
      sparkle(ctx, mote.x * width + Math.sin(time + i) * 7, y, mote.size, '#fff');
    }
    ctx.restore();
  }

  function titleScene() {
    const { width, height } = area;
    if (height <= 430) return;
    const centerX = width / 2;
    const centerY = Math.min(height * 0.27, height / 2 - (height > 660 ? 155 : 131));
    const heroScale = clamp((height - 350) / 370, 0.46, 1.1);
    ctx.save();
    ctx.translate(centerX, Math.max(70, centerY));
    ctx.scale(heroScale, heroScale);
    const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, 150);
    halo.addColorStop(0, '#fff');
    halo.addColorStop(0.45, '#fff7ff8c');
    halo.addColorStop(1, '#ffffff00');
    ctx.fillStyle = halo;
    ctx.fillRect(-150, -150, 300, 300);
    ctx.strokeStyle = '#fff9';
    ctx.lineWidth = 1.2;
    for (const angle of [-0.23, 0.29]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 131, 54, angle, 0, TAU);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(0, Math.sin(time * 1.65) * 6);
    crownGem(ctx);
    ctx.restore();
    const satellites = [[-122, -36, 'aqua', -0.24], [108, 31, 'rose', 0.31], [92, -61, 'topaz', 0.2]];
    satellites.forEach(([x, y, color, angle], index) => {
      ctx.save();
      ctx.translate(x, y + Math.sin(time * 1.5 + index) * 8);
      ctx.rotate(angle);
      gem(color, -21, -21, 42);
      ctx.restore();
    });
    sparkle(ctx, -86, 47, 13, '#fff');
    sparkle(ctx, 73, 64, 9, '#fff');
    ctx.restore();
  }

  function board(game, aim) {
    const { x, y, span, cell } = area;
    ctx.save();
    if (shake && !motion.matches) ctx.translate(Math.sin(time * 97) * shake, Math.cos(time * 119) * shake * 0.55);
    ctx.shadowColor = '#43247965';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 7;
    rounded(ctx, x - 9, y - 9, span + 18, span + 18, 19);
    ctx.fillStyle = gradient(ctx, x, y, x + span, y + span, [[0, '#7357a5'], [0.38, '#342358'], [1, '#1f1539']]);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#f4dfffaf';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const socket = gradient(ctx, 0, y, 0, y + span, [[0, '#221737'], [1, '#30224b']]);
    game.board.forEach((row, iy) => row.forEach((color, ix) => {
      const px = x + ix * cell, py = y + iy * cell;
      rounded(ctx, px + 1.4, py + 1.4, Math.max(0, cell - 2.8), Math.max(0, cell - 2.8), Math.min(8, cell * 0.19));
      ctx.fillStyle = socket;
      ctx.fill();
      ctx.strokeStyle = '#a188cf33';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (color) gem(color, px, py, cell);
      if (aim?.lines?.rows.includes(iy) || aim?.lines?.cols.includes(ix)) {
        ctx.fillStyle = '#fff0aa49';
        ctx.fill();
      }
    }));
    if (aim && (aim.valid || aim.cursor)) {
      ctx.globalAlpha = aim.valid ? 0.62 : 0.36;
      if (aim.valid) pieceAt(aim.piece, x + aim.x * cell, y + aim.y * cell, cell);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = aim.valid ? '#fff0b0' : '#ff97b9';
      ctx.lineWidth = 2;
      for (const [dx, dy] of aim.piece.cells) {
        const col = aim.x + dx, row = aim.y + dy;
        if (col < 0 || row < 0 || col >= SIZE || row >= SIZE) continue;
        rounded(ctx, x + col * cell + 2, y + row * cell + 2, Math.max(0, cell - 4), Math.max(0, cell - 4), 7);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function tray(game, selected, dragging) {
    const { slots, cell } = area;
    slots.forEach((slot, index) => {
      const { x, y, width, height } = slot;
      rounded(ctx, x, y, width, height, 15);
      ctx.fillStyle = selected === index ? '#f9eeff' : '#fff9';
      ctx.fill();
      ctx.strokeStyle = selected === index ? '#8b59ca' : '#fffd';
      ctx.lineWidth = selected === index ? 2 : 1;
      ctx.stroke();
      const piece = game.tray[index];
      if (!piece) {
        ctx.beginPath();
        ctx.arc(x + width / 2, y + height / 2, 2.3, 0, TAU);
        ctx.fillStyle = '#9276ab66';
        ctx.fill();
        return;
      }
      const step = Math.max(1, Math.min(24, cell * 0.62, (width - 9) / piece.width, (height - 10) / piece.height));
      ctx.globalAlpha = selected === index && dragging ? 0.25 : 1;
      pieceAt(piece, x + (width - step * piece.width) / 2, y + (height - step * piece.height) / 2, step);
      ctx.globalAlpha = 1;
    });
  }

  function drawEffects(dt) {
    const { x, y, span, cell } = area;
    for (let i = beams.length - 1; i >= 0; i--) {
      const beam = beams[i];
      if ((beam.life -= dt) <= 0) { beams.splice(i, 1); continue; }
      const spread = cell * (0.2 + beam.life * 2);
      const across = beam.axis === 'row';
      ctx.globalAlpha = Math.min(1, beam.life * 3.8);
      ctx.fillStyle = '#ffeab8';
      ctx.fillRect(across ? x : x + (beam.index + 0.5) * cell - spread / 2,
        across ? y + (beam.index + 0.5) * cell - spread / 2 : y, across ? span : spread, across ? spread : span);
    }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const ring = ripples[i];
      if ((ring.life -= dt) <= 0) { ripples.splice(i, 1); continue; }
      const progress = 1 - ring.life / 0.29;
      ctx.globalAlpha = ring.life * 2.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x + ring.x * cell, y + ring.y * cell, cell * (0.2 + progress * 0.75), 0, TAU);
      ctx.stroke();
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const shard = particles[i];
      if ((shard.life -= dt) <= 0) { particles.splice(i, 1); continue; }
      shard.x += shard.vx * dt;
      shard.y += shard.vy * dt;
      shard.vy += 11 * dt;
      shard.spin += dt * shard.speed;
      ctx.save();
      ctx.translate(x + shard.x * cell, y + shard.y * cell);
      ctx.rotate(shard.spin);
      ctx.globalAlpha = Math.min(1, shard.life * 4);
      sparkle(ctx, 0, 0, cell * shard.size, shard.color);
      ctx.restore();
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      if ((popup.life -= dt) <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 ' + (popup.big ? 26 : 17) + 'px system-ui';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#422063';
      ctx.fillStyle = popup.big ? '#fff0a6' : '#fff';
      const px = clamp(x + popup.x * cell, x + span * 0.28, x + span * 0.72);
      const py = y + popup.y * cell - (motion.matches ? 10 : (1 - popup.life) * 42);
      ctx.strokeText(popup.label, px, py);
      ctx.fillText(popup.label, px, py);
    }
    ctx.globalAlpha = 1;
  }

  function render(game, dt, input) {
    if (!motion.matches) time += dt;
    shake = Math.max(0, shake - dt * 23);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ambient();
    if (game.phase === 'title') {
      titleScene();
      return;
    }
    board(game, input.aim);
    tray(game, input.selected, !!input.drag);
    drawEffects(dt);
    if (input.drag) {
      const { piece, x, y } = input.drag;
      ctx.globalAlpha = input.aim?.valid ? 0.9 : 0.72;
      pieceAt(piece, x, y, area.cell);
      ctx.globalAlpha = 1;
    }
  }

  function reward(event) {
    const { rows, cols, shattered, cleared, combo, earned, piece, x, y } = event;
    ripples.push({ x: x + piece.width / 2, y: y + piece.height / 2, color: PALETTE[piece.color][0], life: 0.29 });
    if (cleared) {
      shake = Math.min(8, 2 + cleared * 1.5 + combo);
      if (!motion.matches) {
        rows.forEach(index => beams.push({ axis: 'row', index, life: 0.29 }));
        cols.forEach(index => beams.push({ axis: 'col', index, life: 0.29 }));
        for (const tile of shattered) for (let i = 0; i < 5 && particles.length < 420; i++) {
          const angle = Math.random() * TAU;
          const speed = 0.7 + Math.random() * 5.3;
          particles.push({ x: tile.x + 0.5, y: tile.y + 0.5, vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 1.9, spin: angle, speed: i % 2 ? 6 : -8,
            color: PALETTE[tile.color][i % 3], size: 0.05 + Math.random() * 0.16, life: 0.24 + Math.random() * 0.62 });
        }
      }
    }
    const prefix = combo > 1 ? combo + '× COMBO  ' : cleared > 1 ? cleared + ' LINES  ' : '';
    if (popups.length > 5) popups.shift();
    popups.push({ x: x + piece.width / 2, y: y + 0.5, label: prefix + '+' + earned, big: !!cleared, life: 1 });
  }

  function reset() {
    particles.length = beams.length = popups.length = ripples.length = 0;
    shake = 0;
  }

  return { resize, render, reward, reset };
}
