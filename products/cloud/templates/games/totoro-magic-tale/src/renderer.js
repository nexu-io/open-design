import { RUNE } from './config.js';

const WIDTH = 390;
const BOARD = 348;
const GOLD = '#ffdfa0';
const MINT = '#baf6cf';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  let height = 760;
  let scale = 1;
  let time = 0;
  let castAt = -10;
  let shake = 0;
  let invalid = null;
  let falls = new Map();
  let particles = [];
  let popups = [];
  let rings = [];
  const motes = Array.from({ length: 36 }, () => ({
    x: Math.random() * WIDTH, y: Math.random(), size: 0.7 + Math.random() * 2.5,
    speed: 0.3 + Math.random() * 1.1, phase: Math.random() * Math.PI * 2,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    scale = canvas.width / WIDTH;
    height = canvas.height / scale;
  }

  function round(x, y, w, h, radius, fill, stroke) {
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

  function gradient(y, h, first, last) {
    const fill = ctx.createLinearGradient(0, y, 0, y + h);
    fill.addColorStop(0, first);
    fill.addColorStop(1, last);
    return fill;
  }

  function ellipse(x, y, rx, ry, angle, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function star(x, y, size, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.quadraticCurveTo(x + size * 0.23, y - size * 0.18, x + size * 0.8, y);
    ctx.quadraticCurveTo(x + size * 0.23, y + size * 0.18, x, y + size);
    ctx.quadraticCurveTo(x - size * 0.23, y + size * 0.18, x - size * 0.8, y);
    ctx.quadraticCurveTo(x - size * 0.23, y - size * 0.18, x, y - size);
    ctx.fill();
  }

  function glow(x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    ctx.fillStyle = fill;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function scene(title) {
    ctx.fillStyle = gradient(0, height, '#203d42', '#0a2722');
    ctx.fillRect(0, 0, WIDTH, height);
    if (background.naturalWidth) {
      const cover = Math.max(WIDTH / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * cover;
      const h = background.naturalHeight * cover;
      ctx.drawImage(background, (WIDTH - w) * 0.77, (height - h) * 0.5, w, h);
    }
    const veil = ctx.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, '#071d23db');
    veil.addColorStop(0.44, title ? '#122b2833' : '#091e25a8');
    veil.addColorStop(1, '#071b18f5');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, WIDTH, height);
    glow(199, height * 0.51, 160, title ? '#8cefb737' : '#62bd8c2b');

    ctx.save();
    for (const mote of motes) {
      const x = mote.x + Math.sin(time * mote.speed + mote.phase) * 16;
      const y = (mote.y * height - time * (3 + mote.speed * 3) % height + height) % height;
      ctx.globalAlpha = 0.27 + (Math.sin(time * 1.9 + mote.phase) + 1) * 0.32;
      glow(x, y, mote.size * 5, '#c6ff8880');
      ellipse(x, y, mote.size * 0.65, mote.size * 0.65, 0, '#e9ffad');
    }
    ctx.restore();
  }

  function spirit(x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    const bob = Math.sin(time * 2) * 5;
    ellipse(0, 68, 47 - bob * 0.35, 9, 0, '#081d2190');
    ctx.translate(0, bob);
    glow(0, 8, 116, '#b9ffd643');
    const wing = gradient(-48, 104, '#d8ffaece', '#5ce0b560');
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.rotate(Math.sin(time * 3) * 0.12);
      ctx.beginPath();
      ctx.moveTo(22, 35);
      ctx.bezierCurveTo(32, -31, 87, -64, 84, -22);
      ctx.bezierCurveTo(84, 13, 49, 49, 22, 35);
      ctx.fillStyle = wing;
      ctx.fill();
      ctx.strokeStyle = '#e2ffb88a';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(36, 28);
      ctx.quadraticCurveTo(57, 12, 72, -24);
      ctx.stroke();
      ctx.restore();
    }

    ellipse(-26, 45, 12, 14, -0.5, '#679d73');
    ellipse(26, 45, 12, 14, 0.5, '#679d73');
    ellipse(0, 15, 43, 39, 0, gradient(-26, 82, '#f4ffd6', '#83be86'));
    ellipse(1, 5, 36, 29, 0, gradient(-24, 54, '#fbffdf', '#c5e5a4'));
    ellipse(-12, -13, 18, 6, -0.28, '#feffec9c');

    ctx.fillStyle = gradient(-67, 54, '#dbed87', '#38815b');
    ctx.beginPath();
    ctx.moveTo(2, -19);
    ctx.bezierCurveTo(-14, -27, -23, -44, -14, -61);
    ctx.bezierCurveTo(4, -57, 13, -46, 6, -31);
    ctx.bezierCurveTo(14, -47, 24, -49, 36, -45);
    ctx.quadraticCurveTo(28, -25, 2, -19);
    ctx.fill();
    ctx.strokeStyle = '#d7f6ac';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-10, -53);
    ctx.quadraticCurveTo(-2, -46, 2, -27);
    ctx.quadraticCurveTo(17, -38, 29, -42);
    ctx.stroke();

    const blink = time % 4.7 > 4.52;
    for (const side of [-1, 1]) {
      ellipse(side * 15, 6, 4.3, blink ? 1 : 6.1, 0, '#214238');
      if (!blink) ellipse(side * 15 - 1, 4, 1.35, 1.35, 0, '#ffffed');
      ellipse(side * 23, 15, 7.7, 3.4, 0, '#ed9d81aa');
    }
    ctx.beginPath();
    ctx.moveTo(-4, 13);
    ctx.quadraticCurveTo(0, 18, 4, 13);
    ctx.strokeStyle = '#365340';
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.stroke();
    acorn(0, 34, 1.22);
    ctx.restore();
  }

  function acorn(x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ellipse(0, 2, 5.1, 6.2, 0, gradient(-3, 12, '#fff5bf', '#e69249'));
    ellipse(0, -2, 6, 3.3, 0, gradient(-5, 6, '#fff6ba', '#b46b39'));
    ctx.strokeStyle = '#ffea9e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.quadraticCurveTo(0, -8, 3, -8);
    ctx.stroke();
    ellipse(-2, 2, 0.9, 2.1, 0.24, '#fffbd9');
    ctx.restore();
  }

  function sigil(kind, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (kind === 'L') {
      ctx.moveTo(-7, 6);
      ctx.quadraticCurveTo(-18, -8, 12, -12);
      ctx.quadraticCurveTo(12, 12, -7, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-10, 10);
      ctx.lineTo(6, -5);
      ctx.strokeStyle = '#23634e';
      ctx.stroke();
    } else if (kind === 'D') {
      ctx.moveTo(0, -13);
      ctx.bezierCurveTo(3, -7, 10, -1, 10, 4);
      ctx.bezierCurveTo(10, 15, -10, 15, -10, 4);
      ctx.bezierCurveTo(-10, -1, -3, -7, 0, -13);
      ctx.fill();
      ellipse(-4, 3, 1.6, 3.3, 0.3, '#fff');
    } else if (kind === 'M') {
      ctx.moveTo(4, -12);
      ctx.bezierCurveTo(-15, -16, -19, 12, 0, 12);
      ctx.quadraticCurveTo(7, 12, 11, 5);
      ctx.bezierCurveTo(-3, 11, -10, -3, 4, -12);
      ctx.fill();
      star(8, -5, 4.5, color);
    } else {
      star(0, 0, 14, color);
      ellipse(0, 0, 2.2, 2.2, 0, '#e1a15e');
    }
    ctx.restore();
  }

  function thorns(x, y, width) {
    round(x, y, width, width, 10, gradient(y, width, '#56445f', '#211e2f'), '#8a627d');
    ctx.save();
    ctx.translate(x + width / 2, y + width / 2);
    ctx.scale(width / 45, width / 45);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (const angle of [-0.9, 0.7]) {
      ctx.rotate(angle);
      ctx.strokeStyle = '#b885a2';
      ctx.beginPath();
      ctx.moveTo(-15, -4);
      ctx.bezierCurveTo(-9, 10, 6, -11, 16, 4);
      ctx.stroke();
      ctx.fillStyle = '#deb1b6';
      for (const i of [-9, 1, 10]) {
        ctx.beginPath();
        ctx.moveTo(i - 2, 1);
        ctx.lineTo(i, -7);
        ctx.lineTo(i + 4, 0);
        ctx.fill();
      }
      ctx.rotate(-angle);
    }
    ctx.restore();
  }

  function geometry(game) {
    return { x: (WIDTH - BOARD) / 2, y: height * 0.505 - BOARD / 2, cell: BOARD / game.size };
  }

  function center(place, index, size) {
    return {
      x: place.x + (index % size + 0.5) * place.cell,
      y: place.y + (Math.floor(index / size) + 0.5) * place.cell,
    };
  }

  function board(game, highlighted, cursor) {
    const place = geometry(game);
    const { x, y, cell } = place;
    const drop = REDUCED.matches ? 1 : clamp((time - castAt) / 0.32, 0, 1);
    const bounce = (1 - drop) ** 3;
    ctx.save();
    if (!REDUCED.matches) {
      const shift = shake * bounce;
      ctx.translate(Math.sin(time * 88) * shift, Math.cos(time * 70) * shift * 0.55);
    }
    ctx.shadowColor = '#061410d8';
    ctx.shadowBlur = 20;
    round(x - 8, y - 8, BOARD + 16, BOARD + 16, 19, '#112e29ef', '#e3d68a7a');
    ctx.shadowBlur = 0;
    round(x - 4, y - 4, BOARD + 8, BOARD + 8, 15, '#102521', '#9cbf8f4a');
    for (let index = 0; index < game.cells.length; index++) {
      const pt = center(place, index, game.size);
      round(pt.x - cell / 2 + 2, pt.y - cell / 2 + 2, cell - 4, cell - 4, 9, '#1b3d36', '#7db39d22');
    }
    const active = new Set(highlighted);
    for (let index = 0; index < game.cells.length; index++) {
      const tile = game.cells[index];
      if (!tile) continue;
      const pt = center(place, index, game.size);
      const from = falls.get(tile.id);
      if (from !== undefined) pt.y -= (Math.floor(index / game.size) - Math.floor(from / game.size)) * cell * bounce;
      if (!REDUCED.matches && invalid?.index === index && time - invalid.at < 0.28) {
        pt.x += Math.sin((time - invalid.at) * 65) * 4 * (1 - (time - invalid.at) / 0.28);
      }
      const size = cell - 6;
      const left = pt.x - size / 2;
      const top = pt.y - size / 2;
      const palette = RUNE[tile.kind];
      if (!palette) {
        thorns(left, top, size);
      } else {
        ctx.shadowColor = '#061a19c0';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetY = 3;
        round(left, top + 1, size, size, 11, palette.shade);
        ctx.shadowBlur = ctx.shadowOffsetY = 0;
        const face = gradient(top, size, palette.light, palette.shade);
        face.addColorStop(0.42, palette.face);
        round(left, top, size, size - 3, 11, face, palette.light + '99');
        round(left + 4, top + 3, size - 8, size * 0.28, 7, gradient(top + 3, size * 0.28, '#ffffff51', '#ffffff00'));
        ctx.shadowColor = palette.shade;
        ctx.shadowOffsetY = 2;
        ctx.shadowBlur = 3;
        sigil(tile.kind, pt.x, pt.y - 2, size / 43, palette.ink);
        ctx.shadowOffsetY = ctx.shadowBlur = 0;
        if (tile.acorn) {
          const ax = left + size - 8.5;
          const ay = top + size - 10;
          ellipse(ax, ay, 8.2, 8.2, 0, '#3d3428c9');
          glow(ax, ay, 15, '#ffcd6769');
          acorn(ax, ay, 0.88);
        }
      }
      if (active.has(index)) {
        ctx.lineWidth = 2;
        round(left + 1, top + 1, size - 2, size - 3, 10, '#f6ffb82c', '#fff5bb');
        ctx.lineWidth = 1;
      }
    }
    if (cursor >= 0) {
      const pt = center(place, cursor, game.size);
      ctx.lineWidth = 2;
      round(pt.x - cell / 2 + 2, pt.y - cell / 2 + 2, cell - 4, cell - 4, 10, null, '#ffffff');
      ctx.lineWidth = 1;
    }
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        star(WIDTH / 2 + sx * (BOARD / 2 + 5), y + BOARD / 2 + sy * (BOARD / 2 + 5), 5, GOLD);
      }
    }
    ctx.restore();
  }

  function effect(game, event) {
    const place = geometry(game);
    const origin = center(place, event.index, game.size);
    castAt = time;
    shake = event.spirit ? 10 : event.combo ? 7 : 3.5;
    falls = new Map(event.falls.map(({ id, from }) => [id, from]));
    const tint = event.spirit ? MINT : GOLD;
    rings.push({ ...origin, tint, age: 0, life: 0.45, radius: event.spirit ? place.cell * 2 : place.cell });
    for (const tile of event.burst) {
      const pt = center(place, tile.index, game.size);
      const color = RUNE[tile.kind]?.light ?? '#e9afd4';
      const count = REDUCED.matches ? 3 : tile.acorn ? 12 : 7;
      for (let i = 0; i < count; i++) {
        const angle = i / count * Math.PI * 2 + Math.random() * 0.7;
        const speed = 28 + Math.random() * 135;
        particles.push({
          ...pt, color: tile.acorn && i % 2 ? GOLD : color, age: 0, life: 0.35 + Math.random() * 0.55,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 26, size: 2 + Math.random() * 4,
        });
      }
    }
    const combo = event.combo > 1 ? `Chain ×${event.combo}` : event.charged ? 'Spirit charged' : 'Rune combo';
    popups.push({
      x: clamp(origin.x, 79, WIDTH - 79), y: origin.y - 14, age: 0, life: 1.1, tint,
      label: event.spirit ? 'Spirit Bloom' : event.combo ? combo : '',
      value: `+${event.points}`,
    });
    if (particles.length > 280) particles.splice(0, particles.length - 280);
  }

  function effects(dt) {
    ctx.save();
    rings = rings.filter(ring => (ring.age += dt) < ring.life);
    for (const ring of rings) {
      const t = ring.age / ring.life;
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = ring.tint;
      ctx.lineWidth = 2 * (1 - t);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 5 + ring.radius * t, 0, Math.PI * 2);
      ctx.stroke();
    }
    particles = particles.filter(p => (p.age += dt) < p.life);
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 154 * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      star(p.x, p.y, p.size, p.color);
    }
    popups = popups.filter(p => (p.age += dt) < p.life);
    ctx.textAlign = 'center';
    ctx.shadowColor = '#0b241b';
    ctx.shadowBlur = 5;
    for (const p of popups) {
      ctx.globalAlpha = Math.min(1, (p.life - p.age) * 3);
      ctx.fillStyle = p.tint;
      const y = p.y - p.age * 43;
      ctx.font = '800 21px system-ui';
      ctx.fillText(p.value, p.x, y);
      if (p.label) {
        ctx.font = '700 11px system-ui';
        ctx.fillText(p.label.toUpperCase(), p.x, y + 16);
      }
    }
    ctx.restore();
  }

  function draw(game, dt, highlighted, cursor) {
    if (!REDUCED.matches) time += dt;
    else if (game.phase !== 'ready') time += dt;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const title = game.phase === 'ready';
    scene(title);
    if (title) {
      const y = height * 0.515;
      spirit(WIDTH / 2, y, 1.22);
      star(84, y - 38, 8, GOLD);
      star(299, y - 41, 11, '#d4ffbb');
      star(273, y + 58, 6, GOLD);
    } else {
      board(game, highlighted, cursor);
      effects(dt);
    }
  }

  function hit(clientX, clientY, game) {
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * WIDTH / rect.width;
    const y = (clientY - rect.top) * height / rect.height;
    const place = geometry(game);
    const col = Math.floor((x - place.x) / place.cell);
    const row = Math.floor((y - place.y) / place.cell);
    return col < 0 || row < 0 || col >= game.size || row >= game.size ? -1 : row * game.size + col;
  }

  function reset() {
    falls.clear();
    rings = [];
    particles = [];
    popups = [];
    invalid = null;
    shake = 0;
    castAt = -10;
  }

  return { resize, draw, hit, effect, reset, reject: index => { invalid = { index, at: time }; } };
}
