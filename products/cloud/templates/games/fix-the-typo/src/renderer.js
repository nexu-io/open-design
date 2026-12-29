import { DESIGN_WIDTH as W, MODES, PALETTE as C, RULES } from './config.js';
import { EDITIONS } from './game.js';

const PREVENT_LINE_START = /^[，。？！、；：”’）》]/u;
const FONT = 'system-ui, -apple-system, sans-serif';
const two = value => String(value).padStart(2, '0');

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  const backdropContext = backdrop.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = new URL('../assets/bg.jpg', import.meta.url).href;
  let height = 694;
  let scaleX = 1;
  let scaleY = 1;
  let backdropDirty = true;
  let elapsed = 0;
  let shake = 0;
  let flash = null;
  let cells = [];
  let board = {};
  let layoutLevel = -1;
  const particles = [];
  const popups = [];
  background.addEventListener('load', () => { backdropDirty = true; });

  function resize() {
    const { width, height: cssHeight } = canvas.getBoundingClientRect();
    if (!width || !cssHeight) return;
    const density = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(cssHeight * density);
    height = cssHeight * W / width;
    scaleX = canvas.width / W;
    scaleY = canvas.height / height;
    layoutLevel = -1;
    backdropDirty = true;
  }

  function layout(edition, level) {
    if (layoutLevel === level) return;
    layoutLevel = level;
    const rows = [[]];
    edition.letters.forEach((letter, index) => {
      const row = rows.at(-1);
      const next = edition.letters[index + 1];
      if (row.length >= 9 || (row.length === 8 && next && PREVENT_LINE_START.test(next.printed))) rows.push([]);
      rows.at(-1).push(index);
    });

    const top = Math.round(height * .292);
    const bottom = Math.round(height - Math.min(152, height * .21));
    board = { top, bottom };
    const cellWidth = 34;
    const textTop = top + 76;
    const rowHeight = Math.min(44, (bottom - textTop - 32) / rows.length);
    cells = rows.flatMap((row, r) => row.map((index, column) => ({
      index, x: 42 + column * cellWidth, y: textTop + r * rowHeight, w: cellWidth, h: rowHeight,
    })));
  }

  function box(x, y, w, h, radius, fill, stroke) {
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

  function line(x, y, endX, endY, stroke, width = 1) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function circle(x, y, radius, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  function gradient(x, y, endX, endY, start, end) {
    const paint = ctx.createLinearGradient(x, y, endX, endY);
    paint.addColorStop(0, start);
    paint.addColorStop(1, end);
    return paint;
  }

  function type(label, x, y, size, color, weight = 700, align = 'left') {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }

  function shadow(color, blur, y) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = y;
  }

  function cover(ctx) {
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.fillStyle = gradient(0, 0, W, height, '#214a3d', '#102721');
    ctx.fillRect(0, 0, W, height);
    if (background.naturalWidth) {
      const fit = Math.max(W / background.naturalWidth, height / background.naturalHeight);
      const width = background.naturalWidth * fit;
      const tall = background.naturalHeight * fit;
      ctx.globalAlpha = .25;
      ctx.drawImage(background, (W - width) / 2, (height - tall) / 2, width, tall);
      ctx.globalAlpha = 1;
      ctx.fillStyle = gradient(0, 0, 0, height, '#102a22d4', '#102a22a0');
      ctx.fillRect(0, 0, W, height);
    }
    const glow = ctx.createRadialGradient(260, height * .48, 15, 205, height * .48, height * .58);
    glow.addColorStop(0, '#8fbe6b32');
    glow.addColorStop(1, '#091b18b5');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, height);
    ctx.fillStyle = '#d8f4b82b';
    for (let x = 28; x < W; x += 24) {
      for (let y = 22; y < height; y += 24) ctx.fillRect(x, y, 1, 1);
    }
    ctx.fillStyle = '#cbe7af29';
    ctx.fillRect(28, 78, 334, 1);
    backdropDirty = false;
  }

  function star(x, y, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
    ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
    ctx.fill();
  }

  function titleArt() {
    const y = height * .546 + 5;
    const float = reducedMotion ? 0 : Math.sin(elapsed * 1.6) * 5;
    ctx.save();
    ctx.translate(0, y);
    ctx.beginPath();
    ctx.ellipse(196, 4, 166, 88, -.17, 0, Math.PI * 2);
    ctx.setLineDash([3, 6]);
    ctx.strokeStyle = '#b9d6a352';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.save();
    ctx.translate(181, float);
    ctx.rotate(-.135);
    shadow('#08160ec0', 26, 13);
    box(-116, -76, 223, 163, 13, gradient(-108, -60, 110, 87, '#e4b980', '#8e6447'));
    shadow('transparent', 0, 0);
    box(-120, -82, 223, 163, 12, '#b4c58b');
    box(-125, -88, 225, 163, 12, gradient(-95, -77, 99, 73, '#fff9e4', '#e8d0a3'), '#fffbe9');
    type('校 样', -101, -57, 19, C.ink, 900);
    type('PROOF SHEET', -99, -35, 7, '#5b7460', 850);
    line(-100, -23, 71, -23, '#b8a37b');
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        const x = -100 + col * 27;
        box(x, -6 + row * 22, 17 - (row + col) % 3 * 3, 5, 2.5, '#8b9c768c');
      }
    }
    ctx.save();
    ctx.translate(-57, 45);
    ctx.rotate(-.12);
    box(-41, 0, 73, 20, 3, null, '#a7403496');
    type('请 校 对', -4, 10, 9, C.redInk, 900, 'center');
    ctx.restore();
    ctx.restore();

    ctx.save();
    ctx.translate(235, -12 - float * .55);
    ctx.rotate(.83);
    shadow('#0a160ec9', 18, 8);
    box(52, -11, 83, 22, 10, gradient(53, -12, 53, 12, '#fcb88d', '#a44433'));
    shadow('transparent', 0, 0);
    box(59, -7, 71, 4, 2, '#ffe3b9a0');
    box(49, -12, 20, 24, 4, gradient(50, -12, 50, 12, '#d9eab5', '#6e8e66'));
    ctx.rotate(-.83);
    shadow('#091d16aa', 18, 7);
    circle(0, 0, 64, gradient(-42, -49, 49, 53, '#eff6c6', '#4d7658'));
    shadow('transparent', 0, 0);
    circle(0, 0, 55, gradient(-45, -41, 35, 49, '#14342b', '#7c9872'));
    circle(0, 0, 50, gradient(-40, -39, 34, 47, '#fffdeb', '#d4e4b0'));
    line(-46, 19, 46, 19, '#b2bd98');
    type('错', 0, 1, 47, C.redInk, 900, 'center');
    ctx.beginPath();
    ctx.ellipse(0, 0, 29, 28, -.26, .24, 6.05);
    ctx.strokeStyle = C.redInk;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 45, 3.65, 4.61);
    ctx.lineCap = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffffb5';
    ctx.stroke();
    ctx.restore();

    star(67, -49 + float, 13, C.mint);
    star(321, -55 - float, 12, C.cream);
    star(335, -28 + float, 5, C.coral);
    star(65, 69 - float, 6, C.coral);
    ctx.restore();
  }

  function drawPlay(state, cursor, hover) {
    const edition = EDITIONS[state.level];
    layout(edition, state.level);
    const { top, bottom } = board;
    const timed = MODES[state.mode].timed;
    const headerY = top - 107;
    const meter = state.fixed.size / edition.typos;
    type(`稿件 ${two(state.level + 1)} / ${two(EDITIONS.length)}  ·  ${edition.kind}`, 28, headerY + 5, 12, C.mint, 800);
    type(edition.title, 27, headerY + 40, 34, C.cream, 900);
    type('总分', 362, headerY + 27, 11, C.mint, 750, 'right');
    type(state.score, 362, headerY + 48, 24, C.cream, 900, 'right');
    box(28, top - 31, 334, 5, 2.5, '#cce2bb33');
    if (meter) box(28, top - 31, 334 * meter, 5, 2.5, C.mint);

    ctx.save();
    if (shake > 0 && !reducedMotion) ctx.translate(Math.sin(elapsed * 110) * shake * 20, 0);
    shadow('#061913bf', 28, 14);
    box(32, top + 6, 326, bottom - top, 15, '#9c805b');
    shadow('transparent', 0, 0);
    box(28, top, 334, bottom - top, 16, gradient(28, top, 365, bottom, C.paper, C.paperShade), '#fff8e4');
    line(40, top + 59, 350, top + 59, '#a9865a77');
    type('校对稿', 44, top + 31, 16, C.ink, 900);
    type(`已修正 ${state.fixed.size} / ${edition.typos}`, 346, top + 31, 13, C.redInk, 850, 'right');

    let rowY = -1;
    for (const { index, x, y, w, h } of cells) {
      if (y !== rowY) {
        line(42, y + h - 3, 348, y + h - 3, '#97795633');
        rowY = y;
      }
      const letter = edition.letters[index];
      const fixed = state.fixed.has(index);
      const target = hover === index || cursor === index;
      if (fixed || target) box(x + 1, y + 1, w - 2, h - 3, 6, fixed ? '#98b47780' : '#597f5f2b');
      if (cursor === index) box(x + 2, y + 2, w - 4, h - 5, 6, null, '#355d44');
      if (flash?.index === index && flash.type === 'miss') {
        ctx.globalAlpha = Math.min(1, flash.life * 2.4);
        box(x + 1, y + 1, w - 2, h - 3, 6, '#d66b5762', C.redInk);
        ctx.globalAlpha = 1;
      }
      type(fixed ? letter.correction : letter.printed, x + w / 2, y + h / 2 - 1, 21, C.ink, fixed ? 850 : 650, 'center');
      if (fixed) line(x + 8, y + h - 6, x + w - 8, y + h - 6, '#3a7053', 2);
    }
    ctx.restore();

    const trayY = bottom + 31;
    if (timed) {
      const seconds = Math.ceil(state.remaining);
      const clockColor = seconds <= 10 ? C.coral : C.cream;
      type('剩余时间', 28, trayY, 11, C.mint);
      type(`${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`, 28, trayY + 24, 22, clockColor, 850);
      type('试错机会', 362, trayY, 11, C.mint, 700, 'right');
      for (let i = 0; i < RULES.maxMistakes; i++) {
        const available = i < RULES.maxMistakes - state.mistakes;
        circle(354 - (RULES.maxMistakes - 1 - i) * 19, trayY + 24, 5.5, available ? C.coral : '#e0a98d19', '#f5b29466');
      }
    } else {
      type('自由练习', 28, trayY, 11, C.mint);
      type('不限时', 28, trayY + 24, 19, C.cream, 850);
      type(`误点 ${state.mistakes}`, 362, trayY + 24, 16, C.cream, 800, 'right');
    }
  }

  function effect(event) {
    if (event.type === 'reset') {
      particles.length = popups.length = 0;
      flash = null;
      shake = 0;
      return;
    }
    if (event.type !== 'hit' && event.type !== 'miss') return;
    const cell = cells[event.index];
    if (!cell) return;
    const x = cell.x + cell.w / 2;
    const y = cell.y + cell.h / 2;
    flash = { ...event, life: .5 };
    if (event.type === 'miss') shake = .23;
    const hit = event.type === 'hit';
    const color = hit ? '#245c42' : C.redInk;
    const label = hit ? `+${event.points}${event.combo > 1 ? `  ×${event.combo} 连击` : ''}` : '原字正确';
    popups.push({ x: Math.min(309, Math.max(81, x)), y: y - 20, life: .87, color, label });
    if (reducedMotion) return;
    for (let i = 0; i < (hit ? 16 : 7); i++) {
      const angle = (i + Math.random()) * .7;
      const speed = 40 + Math.random() * 95;
      const tint = hit && i % 2 ? '#538b4d' : C.coral;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38, life: .35 + Math.random() * .35, tint });
    }
  }

  function drawEffects(dt) {
    if (flash && (flash.life -= dt) <= 0) flash = null;
    shake = Math.max(0, shake - dt);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 158 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      star(p.x, p.y, 3 + p.life * 2.5, p.tint);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      if (!reducedMotion) p.y -= dt * 43;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = `900 13px ${FONT}`;
      const width = ctx.measureText(p.label).width + 18;
      box(p.x - width / 2, p.y - 13, width, 26, 8, C.cream, p.color);
      type(p.label, p.x, p.y, 13, p.color, 900, 'center');
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt, cursor, hover) {
    elapsed += dt;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    if (backdropDirty) cover(backdropContext);
    ctx.drawImage(backdrop, 0, 0, W, height);
    if (state.phase === 'ready') {
      titleArt();
    } else {
      drawPlay(state, cursor, hover);
      drawEffects(dt);
    }
  }

  function indexAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * W / rect.width;
    const y = (clientY - rect.top) * height / rect.height;
    return cells.find(cell => x >= cell.x && x < cell.x + cell.w && y >= cell.y && y < cell.y + cell.h)?.index ?? -1;
  }

  function verticalIndex(index, direction) {
    const current = cells[index];
    if (!current) return index;
    const nextRow = cells.find(cell => Math.abs(cell.y - current.y - direction * current.h) < .5);
    if (!nextRow) return index;
    const row = cells.filter(cell => cell.y === nextRow.y);
    return row.reduce((nearest, cell) => Math.abs(cell.x - current.x) < Math.abs(nearest.x - current.x) ? cell : nearest).index;
  }

  return { resize, draw, indexAt, verticalIndex, effect };
}
