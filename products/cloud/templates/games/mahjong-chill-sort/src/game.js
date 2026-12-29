import { FACES, LEVELS, RULES } from './config.js';

export function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffle(values, random) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

export function makeDeal(level, random) {
  const spec = LEVELS[level];
  const tiles = [];
  for (const [z, rows] of spec.layers.entries()) {
    const width = Math.max(...rows.map((row) => row.length));
    rows.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell === 'x') tiles.push({
        id: tiles.length, x: x - (width - 1) / 2, y: y - (rows.length - 1) / 2,
        z, face: 0, place: 'board', above: [],
      });
    }));
  }
  if (!tiles.length || tiles.length % RULES.match) {
    throw new Error(`Stage ${level + 1} must have tiles in complete sets of ${RULES.match}.`);
  }
  for (const tile of tiles) {
    tile.above = tiles.filter((other) => other.z > tile.z &&
      Math.abs(tile.x - other.x) < 0.94 && Math.abs(tile.y - other.y) < 0.94);
  }

  // Deal faces along a legal route from the top of the stack to the bottom.
  const order = [];
  const pending = new Set(tiles);
  while (pending.size) {
    const free = [...pending].filter((tile) => tile.above.every((top) => !pending.has(top)));
    const tile = free[Math.floor(random() * free.length)];
    pending.delete(tile);
    order.push(tile);
  }
  const faces = shuffle(FACES.map((_, face) => face), random).slice(0, spec.kinds);
  const unused = new Set(faces);
  // Each pattern clears its own sets before it can fill the tray.
  const patterns = [[0, 1, 0, 0, 1, 1], [0, 1, 0, 2, 1, 0, 2, 1, 2], [0, 1, 2, 0, 1, 0, 2, 1, 2]];
  let cursor = 0;
  while (cursor < order.length) {
    const remaining = order.length - cursor;
    const pattern = remaining === 3 ? [0, 0, 0] : remaining === 6 || level === 0
      ? patterns[0] : patterns[level < 4 ? 1 : 2];
    const group = shuffle([...faces], random).sort((a, b) => Number(unused.has(b)) - Number(unused.has(a)));
    for (const index of pattern) {
      const face = group[index];
      order[cursor++].face = face;
      unused.delete(face);
    }
  }
  return { tiles, order };
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.level = 0;
    this.tick = 0;
    this.phase = 'ready';
    this.deal();
  }

  deal() {
    const { tiles, order } = makeDeal(this.level, this.random);
    this.tiles = tiles;
    this.order = order;
    this.tray = [];
    this.history = [];
    this.events = [];
    this.score = 0;
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.elapsed = 0;
    this.hints = RULES.hints;
    this.undos = RULES.undos;
    this.highlight = null;
  }

  select(level) {
    if (this.phase !== 'ready' || !Number.isInteger(level) || !LEVELS[level]) return false;
    if (level !== this.level) {
      this.level = level;
      this.deal();
    }
    return true;
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.deal();
    this.phase = 'playing';
    return true;
  }

  home() {
    this.phase = 'ready';
    this.deal();
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.highlight && this.elapsed >= this.highlight.until) this.highlight = null;
    if (this.elapsed - this.lastMatch > 6) this.combo = 0;
  }

  isFree(tile) {
    return tile.place === 'board' && tile.above.every((top) => top.place !== 'board');
  }

  pick(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || !tile || tile.place !== 'board') return false;
    if (!this.isFree(tile)) {
      this.events.push({ type: 'blocked', tile });
      return false;
    }
    const last = this.tray.findLastIndex((item) => item.face === tile.face);
    this.tray.splice(last < 0 ? this.tray.length : last + 1, 0, tile);
    tile.place = 'tray';
    this.history.push(tile);
    this.highlight = null;
    const match = this.tray.filter((item) => item.face === tile.face);
    this.events.push({ type: 'pick', tile, match: match.length });
    if (match.length === RULES.match) {
      for (const item of match) item.place = 'cleared';
      this.tray = this.tray.filter((item) => item.place === 'tray');
      this.history = [];
      this.combo = this.elapsed - this.lastMatch <= 6 ? this.combo + 1 : 1;
      this.lastMatch = this.elapsed;
      const points = RULES.matchScore + Math.min(this.combo - 1, 5) * 75;
      this.score += points;
      this.events.push({ type: 'match', tile, points, combo: this.combo, tiles: match });
    }
    if (this.tiles.every((item) => item.place === 'cleared')) this.phase = 'win';
    else if (this.tray.length >= RULES.capacity) this.phase = 'loss';
    return true;
  }

  hint() {
    if (this.phase !== 'playing' || !this.hints) return false;
    const free = this.order.filter((tile) => this.isFree(tile));
    const count = (tile) => this.tray.filter((item) => item.face === tile.face).length;
    const tile = free.find((item) => count(item) === RULES.match - 1) ||
      free.find((item) => count(item) > 0) || free[0];
    if (!tile) return false;
    this.hints--;
    this.highlight = { id: tile.id, until: this.elapsed + 6 };
    this.events.push({ type: 'hint', tile });
    return true;
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.undos || !this.history.length) return false;
    const tile = this.history.pop();
    this.tray = this.tray.filter((item) => item !== tile);
    tile.place = 'board';
    this.phase = 'playing';
    this.undos--;
    this.highlight = null;
    this.events.push({ type: 'undo', tile });
    return true;
  }
}

export function runSelfTests() {
  const results = {};
  const fresh = () => new Game(randomSource(427));
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('Ready state', 'A new table starts idle with an empty tray.', () => {
    const game = fresh();
    game.step(0.016);
    return game.phase === 'ready' && game.tick === 0 && game.tray.length === 0;
  });
  check('Valid deals', 'Every stage uses its configured faces in complete sets of three.', () => LEVELS.every((stage, level) => {
    const game = fresh();
    game.start(level);
    return new Set(game.tiles.map((tile) => tile.face)).size === stage.kinds && FACES.every((_, face) => game.tiles.filter((tile) => tile.face === face).length % RULES.match === 0);
  }));
  check('Layer blocking', 'An overlapping upper tile prevents selection until it is removed.', () => {
    const game = fresh();
    game.start(1);
    const tile = game.tiles.find((item) => item.above.length);
    return !game.pick(tile.id) && tile.above.every((item) => game.pick(item.id)) && game.isFree(tile);
  });
  check('Stage solutions', 'The generated route clears all ten stages across multiple seeds.', () =>
    [17, 42, 177, 891].every((seed) => LEVELS.every((_, level) => {
      const game = new Game(randomSource(seed));
      game.start(level);
      return game.order.every((tile) => game.pick(tile.id)) && game.phase === 'win' &&
        game.score >= RULES.matchScore && !game.tray.length;
    })));
  check('Tray overflow', 'Filling the tray without a match loses. Undo returns the last tile.', () => {
    const game = fresh();
    game.start(9);
    while (game.phase === 'playing') {
      const tile = game.tiles.find((item) => game.isFree(item) &&
        game.tray.filter((held) => held.face === item.face).length < RULES.match - 1);
      if (!tile) return false;
      game.pick(tile.id);
    }
    return game.phase === 'loss' && game.tray.length === RULES.capacity &&
      game.undo() && game.phase === 'playing' && game.tray.length === RULES.capacity - 1;
  });
  check('Hint and pause', 'Hints target a free tile, and a paused simulation does not advance.', () => {
    const game = fresh();
    game.start();
    game.step(0.016);
    game.hint();
    game.phase = 'paused';
    game.step(0.016);
    return game.tick === 1 && game.hints === RULES.hints - 1 &&
      game.isFree(game.tiles[game.highlight.id]) && !game.pick(game.highlight.id);
  });
  return results;
}
