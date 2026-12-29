import { GEMS, LEVELS, PALETTES } from './config.js';

const TAU = Math.PI * 2;
const TEAM = ['#91ffe2', '#ffb2ce'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const ICONS = [
  'M0 -31 29 0 0 33 -29 0Z',
  'M0 -31 8 -21 22 -22 22 -8 32 0 22 8 22 22 8 21 0 32 -8 21 -22 22 -22 8 -32 0 -22 -8 -22 -22 -8 -21Z M0 -13a13 13 0 1 0 0 26 13 13 0 1 0 0 -26Z',
  'M15 -29C-5 -34 -25 -21 -28 -3c-4 20 11 34 29 34 12 0 23 -6 30 -16C7 20 -11 1 15 -29Z',
  'M0 -33 10 -12 33 -10 16 6 21 30 0 18 -21 30 -16 6 -33 -10 -10 -12Z',
  'M26 -28C32 -6 22 23 2 26c-9 1 -16 -4 -19 -9l-8 11 -4 -4 8 -12C-30 -8 -13 -27 26 -28Z M19 -19 -16 14 -13 17Z',
  'M0 -30 27 -20 24 7C21 18 11 27 0 32 -11 27 -21 18 -24 7l-3 -27Z',
  'M0 -29a29 29 0 1 0 0 58 29 29 0 1 0 0 -58Z M0 -15a15 15 0 1 0 0 30 15 15 0 1 0 0 -30Z',
  'M0 -33 8 -9 31 0 8 8 0 33 -8 8 -31 0 -8 -9Z',
  'M0 28C-7 19 -30 6 -30 -10c0 -19 24 -22 30 -6 7 -16 30 -13 30 6C30 6 7 19 0 28Z',
  'M0 -32C10 -15 27 -3 27 10a27 22 0 1 1 -54 0C-27 -3 -10 -15 0 -32Z',
  'M5 -32 -26 6 -3 6 -8 33 26 -8 3 -8Z',
  'M-30 -21 -13 -7 0 -27 13 -7 30 -21 24 21 -24 21Z',
  'M0 -16C-19 -44 -40 -12 -19 0c-21 12 0 44 19 16 19 28 40 -4 19 -16C40 -12 19 -44 0 -16Z',
  'M0 -32 12 -17 5 -17 5 4 20 -4 20 -13 32 -13 30 4 5 18 5 30 -5 30 -5 18 -30 4 -32 -13 -20 -13 -20 -4 -5 4 -5 -17 -12 -17Z',
  'M-25 -27 25 -27 25 -18 9 0 25 18 25 27 -25 27 -25 18 -9 0 -25 -18Z',
  'M0 -33 28 -17 28 17 0 33 -28 17 -28 -17Z M0 -16 14 -8 14 8 0 16 -14 8 -14 -8Z',
].map((shape) => new Path2D(shape));

function rounded(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function stripe(ctx, x, y, span, stops) {
  const gradient = ctx.createLinearGradient(x, y, x + span * .2, y + span);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function bloom(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawGem(ctx, x, y, size, symbol) {
  const path = ICONS[symbol];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 66, size / 66);
  ctx.shadowColor = GEMS[symbol][1];
  ctx.shadowBlur = 10;
  ctx.fillStyle = stripe(ctx, -20, -32, 67, [[0, '#fff'], [.24, GEMS[symbol][1]], [.7, GEMS[symbol][1]], [1, '#4c7280']]);
  ctx.fill(path, 'evenodd');
  ctx.shadowBlur = 0;
  ctx.save();
  ctx.clip(path, 'evenodd');
  ctx.fillStyle = '#07162a38';
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(41, -18);
  ctx.lineTo(34, 38);
  ctx.lineTo(-31, 36);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffffff4a';
  ctx.beginPath();
  ctx.moveTo(-34, -34);
  ctx.lineTo(19, -32);
  ctx.lineTo(0, 5);
  ctx.lineTo(-31, -3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#ffffff91';
  ctx.lineWidth = .9;
  ctx.stroke(path);
  ctx.restore();
}

function drawCard(ctx, width, height, flip, symbol, owner, palette, focus = false) {
  const face = flip >= .5;
  const w = width * Math.max(.035, Math.abs(Math.cos(flip * Math.PI)));
  const radius = Math.min(w * .22, height * .105);
  const edge = owner === null ? palette.light : TEAM[owner];
  ctx.save();
  ctx.shadowColor = focus ? edge : '#020710cf';
  ctx.shadowBlur = focus ? 12 : 9;
  ctx.shadowOffsetY = focus ? 0 : 4;
  rounded(ctx, -w / 2, -height / 2, w, height, radius);
  ctx.fillStyle = face
    ? stripe(ctx, -w / 2, -height / 2, height, [[0, '#324a60'], [.46, '#1a2c40'], [1, '#0b1729']])
    : stripe(ctx, -w / 2, -height / 2, height, [[0, palette.mid], [.5, palette.dark], [1, '#0a1525']]);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = focus || owner !== null ? edge : '#d1fff05c';
  ctx.lineWidth = focus ? 2.5 : 1;
  ctx.stroke();
  ctx.clip();
  ctx.fillStyle = stripe(ctx, -w / 2, -height / 2, height * .48, [[0, '#ffffff45'], [1, '#ffffff00']]);
  ctx.fillRect(-w / 2, -height / 2, w, height * .55);
  if (w > 10) {
    const inset = Math.min(w * .11, 8);
    rounded(ctx, -w / 2 + inset, -height / 2 + inset, w - inset * 2, height - inset * 2, radius * .65);
    ctx.strokeStyle = '#d1fff023';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (!face) {
      ctx.save();
      ctx.globalAlpha = .15;
      ctx.strokeStyle = palette.light;
      ctx.beginPath();
      for (let x = -height; x < w; x += 8) {
        ctx.moveTo(x, height / 2);
        ctx.lineTo(x + height, -height / 2);
      }
      ctx.stroke();
      ctx.restore();
    }
    const gemSize = Math.min(w * .49, height * .43);
    drawGem(ctx, 0, 0, face ? gemSize : gemSize * .73, face ? symbol : 7);
    if (owner !== null) {
      ctx.fillStyle = edge;
      rounded(ctx, -w * .17, height * .32, w * .34, 3, 1.5);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function createRenderer(canvas, boardArea) {
  const ctx = canvas.getContext('2d');
  const background = document.createElement('canvas');
  const bg = background.getContext('2d');
  const image = new Image();
  let backgroundDirty = true;
  image.onload = () => { backgroundDirty = true; };
  image.src = './assets/bg.jpg';

  let width = 1;
  let height = 1;
  let ratio = 1;
  let area = null;
  let cachedPalette = null;
  let layoutTag = '';
  let board = { cards: [], columns: 1 };
  let particles = [];
  let popups = [];
  let shake = 0;

  function resize() {
    const box = canvas.getBoundingClientRect();
    const bounds = boardArea.getBoundingClientRect();
    width = Math.max(1, box.width);
    height = Math.max(1, box.height);
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.round(width * ratio);
    canvas.height = background.height = Math.round(height * ratio);
    area = { x: bounds.left - box.left, y: bounds.top - box.top, width: bounds.width, height: bounds.height };
    layoutTag = '';
    backgroundDirty = true;
  }

  function layout(state) {
    const count = state.deck.length;
    const tag = `${state.level}/${count}`;
    if (layoutTag === tag) return board;
    layoutTag = tag;
    const columns = Math.min(count || 1, width < height ? (count >= 26 ? 5 : 4) : LEVELS[state.level].columns);
    const rows = Math.ceil(count / columns) || 1;
    const gap = Math.max(5, Math.min(13, area.width * .015, area.height * .036));
    const cardHeight = Math.max(1, Math.min(145, (area.height - (rows - 1) * gap - 12) / rows,
      (area.width - (columns - 1) * gap - 12) / columns / .75));
    const cardWidth = cardHeight * .75;
    const gridHeight = rows * cardHeight + (rows - 1) * gap;
    const gridWidth = columns * cardWidth + (columns - 1) * gap;
    const midX = area.x + area.width / 2;
    const top = area.y + (area.height - gridHeight) / 2;
    const cards = Array.from({ length: count }, (_, index) => {
      const row = Math.floor(index / columns);
      const rowCount = Math.min(columns, count - row * columns);
      const column = index % columns;
      return { x: midX + (column - (rowCount - 1) / 2) * (cardWidth + gap),
        y: top + cardHeight / 2 + row * (cardHeight + gap), w: cardWidth, h: cardHeight };
    });
    board = { cards, columns, x: midX - gridWidth / 2 - 7, y: top - 7, w: gridWidth + 14, h: gridHeight + 14 };
    return board;
  }

  function backdrop(palette) {
    if (!backgroundDirty && palette === cachedPalette) return;
    bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    bg.fillStyle = stripe(bg, 0, 0, height, [[0, '#203f52'], [.65, '#102436'], [1, '#070e1a']]);
    bg.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      bg.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      bg.fillStyle = stripe(bg, 0, 0, height, [[0, '#081627ca'], [.5, '#0b1c2bd9'], [1, '#070e1aed']]);
      bg.fillRect(0, 0, width, height);
    }
    bloom(bg, width * .72, height * .44, Math.max(width, height) * .51, palette.glow);
    backgroundDirty = false;
    cachedPalette = palette;
  }

  function titleArt(time, palette) {
    const narrow = width < height;
    const x = width * (narrow ? .51 : .734);
    const y = height * (narrow ? .29 : .51);
    const size = Math.min(height * (narrow ? .19 : .41), width * (narrow ? .38 : .237));
    const drift = reducedMotion.matches ? 0 : Math.sin(time * 1.25) * size * .034;
    bloom(ctx, x, y, size * 1.34, palette.glow);
    ctx.save();
    ctx.strokeStyle = '#b4fff337';
    ctx.lineWidth = 1;
    for (const radius of [.91, 1.09]) {
      ctx.beginPath();
      ctx.ellipse(x, y, size * radius, size * radius * .84, -.18, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < 20; i++) {
      const angle = i * 2.39996 + (reducedMotion.matches ? 0 : time * .045);
      const distance = size * (.77 + (i % 5) * .115);
      ctx.globalAlpha = .28 + (i % 4) * .17;
      ctx.fillStyle = i % 3 === 0 ? '#ffcdad' : palette.light;
      ctx.beginPath();
      ctx.arc(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance * .82, 1 + (i % 3), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const [offset, lift, tilt, symbol, face] of [[-.42, .07, -.29, 11, 1], [.42, .03, .28, 3, 1], [0, -.07, -.07, 0, 1]]) {
      ctx.save();
      ctx.translate(x + offset * size, y + lift * size + drift * (offset + 1));
      ctx.rotate(tilt);
      drawCard(ctx, size * .72, size, face, symbol, null, palette);
      ctx.restore();
    }
    ctx.restore();
  }

  function clearEffects() {
    particles = [];
    popups = [];
    shake = 0;
  }

  function effect(event, info, state) {
    if (event === 'start') { clearEffects(); return; }
    if (event !== 'match' && event !== 'miss') return;
    const matched = event === 'match';
    const positions = layout(state).cards;
    const point = positions[info.picks[1]];
    if (!point) return;
    const color = matched ? TEAM[info.turn] : '#ffd3a3';
    if (!reducedMotion.matches) {
      shake = matched ? Math.min(6, info.streak + 1) : 3;
      for (const index of info.picks) {
        const card = positions[index];
        for (let i = 0; i < (matched ? 18 : 6); i++) {
          const angle = Math.random() * TAU;
          const speed = 35 + Math.random() * 150;
          particles.push({ x: card.x, y: card.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            life: .45 + Math.random() * .28, size: 1 + Math.random() * 3, color });
        }
      }
    }
    if (matched) {
      const label = info.streak > 1 ? `+${info.points} · ${info.streak}× combo` : `+${info.points}`;
      popups.push({ x: point.x, y: point.y - point.h * .25, life: 1, color, label });
    }
  }

  function effects(dt) {
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 110 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2));
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    particles = particles.filter((p) => p.life > 0);
    ctx.font = '800 15px system-ui';
    ctx.textAlign = 'center';
    for (const popup of popups) {
      popup.life -= dt;
      if (!reducedMotion.matches) popup.y -= 45 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, popup.life * 3));
      ctx.strokeStyle = '#081522';
      ctx.lineWidth = 4;
      ctx.fillStyle = popup.color;
      const x = Math.min(width - 65, Math.max(65, popup.x));
      ctx.strokeText(popup.label, x, popup.y);
      ctx.fillText(popup.label, x, popup.y);
    }
    ctx.globalAlpha = 1;
    popups = popups.filter((p) => p.life > 0);
  }

  function draw(state, time, dt, hover, keyboardFocus) {
    const palette = PALETTES[LEVELS[state.level].palette];
    backdrop(palette);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(background, 0, 0, width, height);
    if (state.phase === 'ready') {
      titleArt(time, palette);
      return;
    }

    const grid = layout(state);
    ctx.save();
    if (shake > 0 && !reducedMotion.matches) {
      ctx.translate(Math.sin(time * 91) * shake, Math.cos(time * 77) * shake * .55);
      shake = Math.max(0, shake - dt * 27);
    }
    rounded(ctx, grid.x, grid.y, grid.w, grid.h, 16);
    ctx.fillStyle = '#0713229e';
    ctx.fill();
    const hideFaces = state.phase === 'paused';
    grid.cards.forEach((rect, index) => {
      const card = state.deck[index];
      const highlight = state.phase === 'playing' && (keyboardFocus ? index === state.activeCard :
        index === hover && card.owner === null && !state.pending && state.preview === 0 && !state.picks.includes(index));
      ctx.save();
      ctx.translate(rect.x, rect.y);
      const flip = hideFaces && card.owner === null ? 0 : reducedMotion.matches ? Math.round(card.flip) : card.flip;
      drawCard(ctx, rect.w, rect.h, flip, card.symbol, card.owner, palette, highlight);
      ctx.restore();
    });
    effects(dt);
    ctx.restore();
  }

  function hit(state, x, y) {
    return layout(state).cards.findIndex((card) => Math.abs(x - card.x) <= card.w / 2 && Math.abs(y - card.y) <= card.h / 2);
  }

  resize();
  return { resize, draw, hit, layout, effect, clearEffects };
}
