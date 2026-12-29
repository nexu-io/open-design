import { COMBO_WINDOW, MAX_LETTERS, MAX_PARTICLES, PALETTES, STAGES, WISHES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const TAU = Math.PI * 2;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export function parseWish(value) {
  const wish = typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  const glyphs = segmenter ? Array.from(segmenter.segment(wish), item => item.segment) : Array.from(wish);
  return { wish, glyphs, count: glyphs.filter(glyph => /[^\s\p{C}\p{M}]/u.test(glyph)).length };
}

export function randomWish(previous = '', random = Math.random) {
  const options = WISHES.filter(wish => wish !== previous);
  return options[Math.floor(random() * options.length)];
}

function layoutWish(glyphs, columns) {
  const rows = [[]];
  for (const word of glyphs.join('').split(' ')) {
    const letters = parseWish(word).glyphs.filter(glyph => /[^\p{C}\p{M}]/u.test(glyph));
    if (!letters.length) continue;
    const row = rows.at(-1);
    if (row.length && row.length + letters.length + 1 > columns) rows.push([]);
    else if (row.length) row.push(null);
    for (const glyph of letters) {
      if (rows.at(-1).length === columns) rows.push([]);
      rows.at(-1).push(glyph);
    }
  }
  // Balance short trailing words if wrapping would make the playfield too tall.
  if (rows.length > 5) {
    const compact = rows.flat().filter(Boolean);
    return Array.from({ length: Math.ceil(compact.length / columns) }, (_, index) => compact.slice(index * columns, (index + 1) * columns));
  }
  return rows;
}

export function createGame(random = Math.random, reducedMotion = false) {
  const game = {
    phase: 'title', level: 0, wish: '', glyphs: [], letters: [], total: 0, popped: 0,
    tick: 0, time: 0, score: 0, combo: 0, bestCombo: 0, lastPop: -Infinity,
    particles: [], rings: [], popups: [], shake: 0, width: 390, height: 844,
    cursorX: 0, cursorY: 0,
  };
  let columns = 0;
  let rows = [];

  function positionLetters() {
    const stepX = Math.min(63, (game.width - 38) / columns);
    const fieldTop = game.height < 500 ? 127 : 154;
    const fieldBottom = Math.max(fieldTop + 35, game.height - (game.height < 500 ? 100 : 132));
    const stepY = Math.min(62, (fieldBottom - fieldTop) / rows.length);
    const hit = Math.min(46, stepX - 3, stepY - 2);
    const motion = reducedMotion ? 0 : STAGES[game.level].motion;
    let id = 0;
    rows.forEach((row, rowIndex) => row.forEach((glyph, column) => {
      if (!glyph) return;
      const letter = game.letters[id++];
      const t = game.time * (1 + motion);
      const baseX = game.width / 2 + (column - (row.length - 1) / 2) * stepX;
      const baseY = (fieldTop + fieldBottom) / 2 + (rowIndex - (rows.length - 1) / 2) * stepY;
      const rise = reducedMotion ? 0 : Math.max(0, 1 - game.time * 1.65) ** 3 * Math.min(100, stepY * 1.7);
      letter.x = baseX + Math.sin(t + letter.id * 0.57) * motion * Math.min(8, stepX * 0.13);
      letter.y = Math.min(fieldBottom, baseY + rise + Math.cos(t * 0.77 + letter.id * 0.8) * motion * Math.min(9, stepY * 0.18));
      letter.hit = hit;
    }));
  }

  function layoutLetters() {
    columns = game.width < 375 ? 6 : game.width < 570 ? 7 : 9;
    rows = layoutWish(game.glyphs, columns);
    positionLetters();
  }

  function resize(width, height) {
    game.width = width;
    game.height = height;
    if (game.letters.length) layoutLetters();
  }

  function clear(phase = 'playing') {
    Object.assign(game, {
      phase, glyphs: [], letters: [], total: 0, popped: 0, score: 0, time: 0, combo: 0,
      bestCombo: 0, lastPop: -Infinity, particles: [], rings: [], popups: [], shake: 0, cursorX: 0, cursorY: 0,
    });
  }

  function release(value, stage = game.level) {
    const parsed = parseWish(value);
    if (!parsed.count || parsed.count > MAX_LETTERS) return false;
    clear();
    game.level = Number.isInteger(stage) ? clamp(stage, 0, STAGES.length - 1) : game.level;
    game.wish = parsed.wish;
    game.glyphs = parsed.glyphs;
    game.total = parsed.count;
    const palette = PALETTES[STAGES[game.level].palette];
    game.letters = game.glyphs.filter(glyph => /[^\s\p{C}\p{M}]/u.test(glyph))
      .map((glyph, id) => ({ id, glyph, color: palette[id % palette.length], popped: false }));
    layoutLetters();
    return true;
  }

  function burst(x, y, color, pattern, size = 1) {
    const count = Math.round((reducedMotion ? 31 : 72) * size);
    for (let index = 0; index < count; index++) {
      const turn = index / count;
      let angle = turn * TAU + random() * 0.13;
      let speed = 38 + random() * 147;
      if (pattern === 'ring') speed = index % 3 ? 124 + random() * 15 : 52 + random() * 25;
      if (pattern === 'willow') speed *= 0.75 + Math.abs(Math.cos(angle)) * 0.3;
      if (pattern === 'spiral') speed = 45 + (index % 13) * 11;
      if (pattern === 'comet') angle += Math.sin(turn * TAU * 3) * 0.45;
      if (pattern === 'finale') speed += (index % 4) * 24;
      const life = 0.46 + random() * (pattern === 'willow' ? 1.12 : 0.78);
      game.particles.push({
        x, y, px: x, py: y, vx: Math.cos(angle) * speed * size, vy: Math.sin(angle) * speed * size,
        life, duration: life, color: index % 7 === 0 ? '#fff3d5' : color,
        width: 0.7 + random() * 1.55, gravity: pattern === 'willow' ? 77 : 41,
        seed: random() * TAU,
      });
    }
    if (game.particles.length > MAX_PARTICLES) game.particles.splice(0, game.particles.length - MAX_PARTICLES);
    game.rings.push({ x, y, color, age: 0, size });
  }

  function pop(id) {
    const letter = game.letters[id];
    if (game.phase !== 'playing' || !letter || letter.popped) return false;
    letter.popped = true;
    game.popped++;
    game.combo = game.time - game.lastPop <= COMBO_WINDOW ? game.combo + 1 : 1;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.lastPop = game.time;
    const multiplier = Math.min(6, game.combo);
    game.score += 10 * multiplier;
    game.cursorX = letter.x;
    game.cursorY = letter.y;
    game.popups.push({ x: letter.x, y: letter.y, age: 0, color: letter.color, text: multiplier > 1 ? `+${10 * multiplier} · ×${game.combo}` : '+10' });
    const complete = game.popped === game.total;
    burst(letter.x, letter.y, letter.color, STAGES[game.level].pattern, complete ? 1.4 : 1);
    if (complete) game.phase = 'victory';
    if (!reducedMotion) game.shake = Math.min(7, game.shake + (complete ? 5 : 2.7));
    return true;
  }

  function hit(x, y) {
    let closest;
    let distance = Infinity;
    for (const letter of game.letters) {
      if (letter.popped) continue;
      const d = Math.hypot(x - letter.x, y - letter.y);
      if (d <= letter.hit * 0.57 && d < distance) {
        closest = letter;
        distance = d;
      }
    }
    return closest ? pop(closest.id) : false;
  }

  function step(dt) {
    if (game.phase === 'playing') {
      game.tick++;
      game.time += dt;
      if (game.letters.length && game.popped < game.total) positionLetters();
    }
    if (game.phase !== 'playing' && game.phase !== 'victory') return;
    const drag = Math.exp(-dt * 1.7);
    game.shake *= Math.exp(-dt * 13);
    for (const p of game.particles) {
      p.px = p.x;
      p.py = p.y;
      p.vx *= drag;
      p.vy = p.vy * drag + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    for (const item of [...game.rings, ...game.popups]) item.age += dt;
    game.particles = game.particles.filter(p => p.life > 0);
    game.rings = game.rings.filter(ring => ring.age < 0.7);
    game.popups = game.popups.filter(popup => popup.age < 0.95);
  }

  return { game, resize, clear, release, pop, hit, step };
}
