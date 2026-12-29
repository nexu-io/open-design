import { COLORS, VIEW } from './config.js';
import { fits } from './game.js';

const { width, board, gap, radii } = VIEW;
const pegSize = (board - gap * 2) / 3;
const pitch = pegSize + gap;
const boardX = (width - board) / 2;
const TAU = Math.PI * 2;
const stars = Array.from({ length: 64 }, (_, i) => ({
  x: (i * 127.31) % 390, y: (i * 193.39) % 660, size: 0.55 + (i % 4) * 0.3,
}));

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, r, stops) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [at, color] of stops) fill.addColorStop(at, color);
  return fill;
}

function arc(ctx, x, y, radius, color, weight, from = 0, to = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, radius, from, to);
  ctx.lineWidth = weight;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function ring(ctx, r, weight, color, bloom = 10) {
  const shine = ctx.createLinearGradient(-r * 0.65, -r, r * 0.62, r);
  shine.addColorStop(0, color.light);
  shine.addColorStop(0.26, color.glow);
  shine.addColorStop(0.62, color.shade);
  shine.addColorStop(0.86, color.glow);
  shine.addColorStop(1, color.light);
  ctx.save();
  ctx.shadowColor = color.glow;
  ctx.shadowBlur = bloom;
  arc(ctx, 0, 2, r, color.shade, weight + 1.5);
  ctx.shadowBlur = 0;
  arc(ctx, 0, 0, r, shine, weight);
  arc(ctx, 0, 0, r + weight * 0.32, color.light + 'b3', 1.2, 3.42, 5.36);
  arc(ctx, 0, 0, r - weight * 0.28, color.light + '95', 1.05, 0.14, 1.72);
  ctx.restore();
}

export function measure(w, h) {
  const scale = Math.min(w / width, h / VIEW.minHeight, VIEW.maxScale);
  const height = Math.min(VIEW.maxHeight, h / scale);
  return {
    w, h, scale, height,
    x: (w - width * scale) / 2, y: (h - height * scale) / 2,
    boardY: 188 + (height - VIEW.minHeight) * 0.39,
    trayY: height - 107 - (height - VIEW.minHeight) * 0.125,
  };
}

export function pegPosition(view, cell) {
  return {
    x: boardX + (cell % 3) * pitch + pegSize / 2,
    y: view.boardY + Math.floor(cell / 3) * pitch + pegSize / 2,
  };
}

export function hitPeg(view, x, y) {
  const col = Math.floor((x - boardX + gap / 2) / pitch);
  const row = Math.floor((y - view.boardY + gap / 2) / pitch);
  return col < 0 || col > 2 || row < 0 || row > 2 ? -1 : row * 3 + col;
}

export const trayX = 195;
export function hitTray(view, x, y) {
  return Math.abs(x - trayX) <= 52 && Math.abs(y - view.trayY) <= 38;
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const background = new Image();
  const sprites = new Map();
  let view, dpr, time = 0, shake = 0, landing = null, invalid = null;
  let effects = [];

  background.onload = () => { if (view) paintBackdrop(); };
  background.src = './assets/bg.jpg';

  function paintBackdrop() {
    const bg = backdrop.getContext('2d');
    const { w, h, x, y, scale, height } = view;
    const fieldW = width * scale;
    bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.fillStyle = '#0e0d19';
    bg.fillRect(0, 0, w, h);
    bg.fillStyle = gradient(bg, w / 2, h * 0.44, Math.max(h, w * .52), [
      [0, '#37254e'], [0.56, '#18142a'], [1, '#0e0d19'],
    ]);
    bg.fillRect(0, 0, w, h);
    if (x > 35) {
      const r = Math.max(h * .62, fieldW);
      bg.save();
      bg.translate(w / 2, h * .46);
      bg.rotate(-0.37);
      bg.scale(1.7, 1);
      for (let i = 0; i < 8; i++) arc(bg, 0, 0, r + i * 22, '#c0a3fa12', 1);
      bg.restore();
    }
    bg.save();
    bg.beginPath();
    bg.roundRect(x, y, fieldW, height * scale, x > 8 && y > 6 ? 22 : 0);
    bg.clip();
    const color = bg.createLinearGradient(x, y, x + fieldW, y + height * scale);
    color.addColorStop(0, '#211834');
    color.addColorStop(.53, '#302041');
    color.addColorStop(1, '#181126');
    bg.fillStyle = color;
    bg.fillRect(x, y, fieldW, height * scale);
    if (background.naturalWidth) {
      const cover = Math.max(fieldW / background.naturalWidth, height * scale / background.naturalHeight);
      const bw = background.naturalWidth * cover;
      const bh = background.naturalHeight * cover;
      bg.globalAlpha = .51;
      bg.globalCompositeOperation = 'multiply';
      bg.drawImage(background, x + (fieldW - bw) / 2, y + (height * scale - bh) / 2, bw, bh);
      bg.globalAlpha = 1;
      bg.globalCompositeOperation = 'source-over';
    }
    bg.fillStyle = gradient(bg, x + fieldW * .5, y + height * scale * .31, fieldW * .8, [
      [0, '#9c5ee342'], [.55, '#7c51ba25'], [1, '#4a2e8d00'],
    ]);
    bg.fillRect(x, y, fieldW, height * scale);
    if (x > 8) {
      bg.strokeStyle = '#d6b9ff2b';
      bg.stroke();
    }
    bg.restore();
  }

  function resize(w, h, pixelRatio = 1) {
    view = measure(w, h);
    dpr = Math.min(pixelRatio, 2);
    canvas.width = backdrop.width = Math.round(w * dpr);
    canvas.height = backdrop.height = Math.round(h * dpr);
    paintBackdrop();
    return view;
  }

  function drawPiece(piece, x, y, scale = 1, alpha = 1) {
    if (!piece) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    for (let slot = piece.length - 1; slot >= 0; slot--) {
      const color = piece[slot];
      if (!color) continue;
      const id = color + slot;
      if (!sprites.has(id)) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = 220;
        const pen = sprite.getContext('2d');
        pen.setTransform(2, 0, 0, 2, 110, 110);
        ring(pen, radii[slot], 6.1, COLORS[color], 14);
        sprites.set(id, sprite);
      }
      ctx.drawImage(sprites.get(id), -55, -55, 110, 110);
    }
    ctx.restore();
  }

  function drawTitle(game) {
    const y = view.height * .274;
    const float = reducedMotion ? 0 : Math.sin(time * 1.55) * 6;
    const hue = COLORS[game.stage.colors[game.level % game.stage.colors.length]];
    ctx.fillStyle = gradient(ctx, 195, y + 12, 172, [[0, hue.glow + '48'], [.54, '#a96bff32'], [1, '#140d2000']]);
    ctx.fillRect(12, y - 153, 366, 326);
    for (const star of stars) {
      if (star.y > 344 || star.y < 65) continue;
      ctx.globalAlpha = .36 + Math.sin(star.x + time * 1.4) * .23;
      ctx.fillStyle = star.x % 2 < 1 ? '#e2caff' : '#bee5ff';
      ctx.fillRect(star.x, star.y + y - 189, star.size, star.size);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(195, y + float);
    ctx.rotate(-.36);
    ctx.scale(1, .63);
    ctx.setLineDash([2, 7]);
    arc(ctx, 0, 0, 153, '#d7baff65', 1);
    ctx.setLineDash([]);
    arc(ctx, 0, 0, 141, '#edccff29', 1);
    for (let i = 0; i < 3; i++) {
      const angle = .42 + i * TAU / 3 + (reducedMotion ? 0 : time * .14);
      const sx = Math.cos(angle) * 153;
      const sy = Math.sin(angle) * 153;
      ctx.fillStyle = '#e3cdfa';
      ctx.beginPath();
      ctx.arc(sx, sy, i ? 2 : 3.4, 0, TAU);
      ctx.fill();
    }
    const hero = [[117, 27, COLORS.v], [87, 0, COLORS.c], [54, -31, COLORS.l]];
    for (const [radius, offset, color] of hero) {
      ctx.save();
      ctx.translate(-offset * .15, offset);
      ring(ctx, radius, 15, color, 25);
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = gradient(ctx, 197, y + 142, 112, [[0, '#b27cfa36'], [1, '#1d0e3000']]);
    ctx.save();
    ctx.translate(0, (y + 142) * .7);
    ctx.scale(1, .3);
    ctx.fillRect(85, y + 30, 224, 224);
    ctx.restore();
  }

  function drawBoard(game, input) {
    box(ctx, boardX - 8, view.boardY - 8, board + 16, board + 16, 22, '#171125', '#d5b5ff28');
    for (let i = 0; i < game.board.length; i++) {
      const { x, y } = pegPosition(view, i);
      const selected = input.hover === i || input.keyboard === i;
      const bad = invalid?.cell === i || selected && !fits(game.board[i], game.piece);
      const shade = ctx.createLinearGradient(x, y - 49, x, y + 49);
      shade.addColorStop(0, selected ? (bad ? '#47233c' : '#3a3b3c') : '#2c2241');
      shade.addColorStop(1, '#21182f');
      box(ctx, x - pegSize / 2, y - pegSize / 2, pegSize, pegSize, 14, shade, selected ? (bad ? '#ed7b9c' : '#c8f86c') : '#a780d134');
      for (const radius of radii) arc(ctx, x, y, radius, '#b290d023', 1);
      arc(ctx, x, y, 2.4, '#c2a6eb65', 1.4);
      const bump = landing?.cell === i && !reducedMotion ? Math.sin(landing.life * 10) * landing.life * .22 : 0;
      drawPiece(game.board[i], x, y, 1 + bump);
      if (selected && !bad && game.phase === 'playing') drawPiece(game.piece, x, y, .97, .36);
    }

    const y = view.trayY;
    ctx.fillStyle = gradient(ctx, trayX, y, 65, [[0, '#b8ee7160'], [1, '#b8ee7100']]);
    ctx.fillRect(trayX - 65, y - 60, 130, 120);
    box(ctx, trayX - 49, y - 31, 98, 66, 15, '#2a2738', '#c7ee7959');
    box(ctx, 272, y - 27, 64, 58, 13, '#251c35', '#c4a0f433');
    drawPiece(game.piece, trayX, y + 2, .76, input.drag ? .25 : 1);
    drawPiece(game.next, 304, y + 2, .54, .83);
    if (input.drag) drawPiece(game.piece, input.drag.x, input.drag.y, 1.04);
  }

  function feedback(outcome) {
    landing = { cell: outcome.cell, life: .3 };
    if (!outcome.waves.length) return;
    effects = effects.filter(effect => effect.type !== 'score');
    outcome.waves.forEach((wave, i) => {
      const delay = i * .095;
      effects.push({ type: 'line', life: .44, max: .44, delay, wave });
      for (const hit of wave.rings) {
        for (let j = 0; j < (reducedMotion ? 2 : 8); j++) {
          const angle = j * TAU / 8 + Math.random() * .4;
          effects.push({
            type: 'spark', life: .53, max: .53, delay, hit,
            vx: Math.cos(angle) * (38 + Math.random() * 82),
            vy: Math.sin(angle) * (38 + Math.random() * 82),
            size: 1 + Math.random() * 2.5,
          });
        }
      }
    });
    const label = outcome.waves.length > 1 ? `CHAIN ×${outcome.waves.length}` : outcome.streak > 1 ? `STREAK ×${outcome.streak}` : 'MATCH';
    effects.push({ type: 'score', life: 1.1, max: 1.1, delay: .03, cell: outcome.cell, label, points: outcome.points });
    shake = reducedMotion ? 0 : Math.min(7, 2 + outcome.waves.length * 1.3);
  }

  function drawEffects(game) {
    for (const e of effects) {
      if (e.type === 'line' && e.delay > 0) {
        for (const hit of e.wave.rings) {
          if (game.board[hit.cell][hit.slot]) continue;
          const piece = [];
          piece[hit.slot] = hit.color;
          const { x, y } = pegPosition(view, hit.cell);
          drawPiece(piece, x, y, 1, .68);
        }
      }
      if (e.delay > 0) continue;
      const progress = 1 - e.life / e.max;
      ctx.globalAlpha = Math.min(1, e.life * 4);
      if (e.type === 'line') {
        const { wave } = e;
        const start = pegPosition(view, wave.line[0]);
        const end = pegPosition(view, wave.line.at(-1));
        const color = COLORS[wave.color];
        if (wave.line.length === 1) {
          arc(ctx, start.x, start.y, 17 + 38 * progress, color.light, 2.5);
        } else {
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
          ctx.lineCap = 'round';
          ctx.strokeStyle = color.glow + '7a';
          ctx.lineWidth = 15 * (1 - progress) + 1;
          ctx.stroke();
          ctx.strokeStyle = color.light;
          ctx.lineWidth = 2.6;
          ctx.stroke();
        }
      } else if (e.type === 'spark') {
        const { x, y } = pegPosition(view, e.hit.cell);
        const fly = reducedMotion ? .18 : progress;
        ctx.fillStyle = COLORS[e.hit.color].light;
        ctx.fillRect(x + fly * e.vx, y + fly * e.vy + 22 * fly ** 2, e.size, e.size);
      } else {
        const { x, y } = pegPosition(view, e.cell);
        const ty = y - 23 - (reducedMotion ? 0 : 46 * progress);
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#160e24';
        ctx.lineWidth = 5;
        ctx.font = '850 27px system-ui';
        const score = '+' + e.points.toLocaleString('en-US');
        ctx.strokeText(score, x, ty);
        ctx.fillStyle = '#ebffba';
        ctx.fillText(score, x, ty);
        ctx.font = '800 11px system-ui';
        ctx.strokeText(e.label, x, ty + 17);
        ctx.fillText(e.label, x, ty + 17);
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(game, input, dt) {
    if (game.phase !== 'paused') {
      time += reducedMotion ? 0 : dt;
      shake = Math.max(0, shake - dt * 24);
      if (landing && (landing.life -= dt) <= 0) landing = null;
      if (invalid && (invalid.life -= dt) <= 0) invalid = null;
      effects = effects.filter(e => {
        if (e.delay > 0) e.delay -= dt;
        else e.life -= dt;
        return e.life > 0;
      });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backdrop, 0, 0);
    const { scale, x, y } = view;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, x * dpr, y * dpr);
    if (game.phase === 'ready') {
      drawTitle(game);
      return;
    }
    ctx.save();
    ctx.translate(Math.sin(time * 92) * shake, Math.cos(time * 83) * shake * .52);
    drawBoard(game, input);
    drawEffects(game);
    ctx.restore();
  }

  return {
    resize, frame, feedback,
    reject: cell => { invalid = { cell, life: .22 }; },
    reset: () => { effects = []; shake = 0; landing = null; invalid = null; },
  };
}
