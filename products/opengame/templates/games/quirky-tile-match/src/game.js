import { LEVELS, RULES } from './config.js';

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function mix(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function createTiles(level) {
  const tiles = [];
  level.layers.forEach(([dx, dy, ...rows], depth) => {
    rows.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell === '#') tiles.push({
        id: tiles.length, kind: 0, depth,
        x: (x + dx) * RULES.columnStep + depth * 4,
        y: (y + dy) * RULES.rowStep - depth * RULES.layerOffset,
        covers: [],
      });
    }));
  });

  const left = Math.min(...tiles.map(tile => tile.x));
  const right = Math.max(...tiles.map(tile => tile.x));
  const top = Math.min(...tiles.map(tile => tile.y));
  const bottom = Math.max(...tiles.map(tile => tile.y));

  for (const tile of tiles) {
    tile.x -= (left + right) / 2;
    tile.y -= (top + bottom) / 2;
  }
  for (const tile of tiles) {
    tile.covers = tiles.filter(other => other.depth > tile.depth
      && Math.abs(tile.x - other.x) < RULES.tileSize - 3
      && Math.abs(tile.y - other.y) < RULES.tileSize - 3).map(other => other.id);
  }
  return tiles;
}

function removalOrder(tiles, random) {
  const remaining = new Map(tiles.map(tile => [tile.id, tile]));
  const order = [];
  while (remaining.size) {
    const exposed = [...remaining.values()].filter(tile => tile.covers.every(id => !remaining.has(id)));
    const tile = exposed[Math.floor(random() * exposed.length)];
    order.push(tile.id);
    remaining.delete(tile.id);
  }
  return order;
}

function wovenTriples(groups, weave) {
  const order = [];
  for (let i = 0; i < groups.length; i += weave) {
    const wave = groups.slice(i, i + weave);
    const held = Math.min(wave.length, RULES.traySize - 1 - wave.length);
    order.push(...wave, ...wave.slice(0, held));
    wave.forEach((kind, index) => {
      order.push(kind);
      if (index >= held) order.push(kind);
    });
  }
  return order;
}

function deal(tiles, kinds, random) {
  const order = removalOrder(tiles, random);
  const byId = new Map(tiles.map(tile => [tile.id, tile]));
  order.forEach((id, index) => { byId.get(id).kind = kinds[index]; });
  return order;
}

function makeBoard(level) {
  const tiles = createTiles(level);
  const random = randomFrom(level.seed);
  const groups = mix(Array.from({ length: tiles.length / 3 }, (_, i) => i % level.kinds), random);
  for (let i = 0; i < groups.length; i += level.weave) {
    const seen = new Set();
    for (let j = i; j < Math.min(i + level.weave, groups.length); j++) {
      if (seen.has(groups[j])) {
        const swap = groups.findIndex((kind, index) => index >= i + level.weave && !seen.has(kind));
        if (swap >= 0) [groups[j], groups[swap]] = [groups[swap], groups[j]];
      }
      seen.add(groups[j]);
    }
  }
  const solution = deal(tiles, wovenTriples(groups, level.weave), random);
  return { tiles, solution };
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.phase = 'title';
    this.level = 0;
    this.score = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.tiles = [];
    this.tray = [];
    this.history = [];
    this.shuffles = 0;
    this.undos = 0;
    this.total = 0;
    this.shuffleCount = 0;
  }

  get remaining() { return this.tiles.filter(tile => !tile.removed); }
  get cleared() { return this.total - this.remaining.length - this.tray.length; }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.emit('change');
    return true;
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    const { tiles } = makeBoard(LEVELS[level]);
    this.phase = 'playing';
    this.level = level;
    this.score = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.tiles = tiles;
    this.total = tiles.length;
    this.tray = [];
    this.history = [];
    this.shuffles = LEVELS[level].boosts;
    this.undos = LEVELS[level].boosts;
    this.shuffleCount = 0;
    this.emit('start');
    return true;
  }

  setPhase(phase) {
    this.phase = phase;
    this.emit(phase);
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  isExposed(tile) {
    return !tile.removed && tile.covers.every(id => this.tiles[id].removed);
  }

  remember(move) {
    this.history.push({ ...move, tray: [...this.tray], score: this.score,
      combo: this.combo, lastMatch: this.lastMatch });
  }

  pick(id) {
    if (this.phase !== 'playing' || !Number.isInteger(id)) return false;
    const tile = this.tiles[id];
    if (!tile || tile.removed) return false;
    if (!this.isExposed(tile)) {
      this.emit('blocked', { tile });
      return false;
    }

    this.remember({ tile });
    tile.removed = true;
    const lastSibling = this.tray.findLastIndex(item => item.kind === tile.kind);
    const slot = lastSibling < 0 ? this.tray.length : lastSibling + 1;
    this.tray.splice(slot, 0, tile);
    this.score += RULES.pickPoints;
    const matched = this.tray.filter(item => item.kind === tile.kind);
    const isMatch = matched.length === 3;
    const matchStart = isMatch ? this.tray.indexOf(matched[0]) : -1;
    let points = 0;

    if (isMatch) {
      this.tray.splice(matchStart, 3);
      this.combo = this.elapsed - this.lastMatch <= RULES.comboTime ? this.combo + 1 : 1;
      this.lastMatch = this.elapsed;
      points = RULES.matchPoints + (this.combo - 1) * 25;
      this.score += points;
    }
    this.emit('pick', { tile, slot, matchStart, points, combo: this.combo });
    if (this.cleared === this.total) return this.setPhase('victory');
    if (this.tray.length === RULES.traySize) return this.setPhase('gameover');
    return true;
  }

  shuffle() {
    if (this.phase !== 'playing' || !this.shuffles) return false;
    const remaining = this.remaining;
    this.remember({ kinds: remaining.map(tile => [tile, tile.kind]) });
    const level = LEVELS[this.level];
    const seed = level.seed + ++this.shuffleCount * 997;
    const kinds = [];
    const counts = Array.from({ length: level.kinds }, (_, kind) =>
      remaining.filter(tile => tile.kind === kind).length);
    const trayKinds = [...new Set(this.tray.map(tile => tile.kind))]
      .sort((a, b) => counts[a] % 3 - counts[b] % 3);
    for (const kind of trayKinds) {
      const need = 3 - this.tray.filter(tile => tile.kind === kind).length;
      kinds.push(...Array(need).fill(kind));
      counts[kind] -= need;
    }
    const groups = counts.flatMap((count, kind) => Array(count / 3).fill(kind));
    kinds.push(...wovenTriples(mix(groups, randomFrom(seed + 1)), level.weave));
    deal(remaining, kinds, randomFrom(seed));
    this.shuffles--;
    this.emit('shuffle');
    return true;
  }

  undo() {
    if (this.phase !== 'playing' || !this.undos || !this.history.length) return false;
    const { tile, kinds, tray, score, combo, lastMatch } = this.history.pop();
    if (tile) tile.removed = false;
    if (kinds) {
      for (const [item, kind] of kinds) item.kind = kind;
      this.shuffles++;
      this.shuffleCount--;
    }
    Object.assign(this, { tray, score, combo, lastMatch });
    this.undos--;
    this.emit('undo', { tile });
    return true;
  }

  action(action) {
    const { type, level, id } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start': return this.start(level);
      case 'restart': return this.start();
      case 'select_level': return this.select(level);
      case 'pause': return this.phase === 'playing' && this.setPhase('paused');
      case 'resume': return this.phase === 'paused' && this.setPhase('playing');
      case 'next_level': return this.phase === 'victory' && this.start(this.level + 1);
      case 'title': return this.setPhase('title');
      case 'pick': return this.pick(id);
      case 'shuffle': return this.shuffle();
      case 'undo': return this.undo();
      default: return false;
    }
  }
}

export function runSelfTests() {
  const test = (check, detail) => {
    try { return { pass: Boolean(check()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  const fresh = (level = 0) => {
    const game = new Game();
    game.start(level);
    return game;
  };
  return {
    lifecycle: test(() => {
      const game = new Game();
      const ready = game.phase === 'title' && game.tick === 0;
      game.action('start');
      game.update(0.02);
      game.action('pause');
      game.update(0.02);
      const paused = game.phase === 'paused' && game.tick === 1;
      game.action('resume');
      game.update(0.02);
      return ready && paused && game.phase === 'playing' && game.tick === 2
        && game.action('restart') && game.tick === 0;
    }, 'Start, pause, resume and restart advance live simulation only while playing.'),
    exposure: test(() => {
      const game = fresh();
      const blocked = game.tiles.find(tile => !game.isExposed(tile));
      const overlapped = game.tiles.filter(tile => game.tiles.some(other => other.depth > tile.depth
        && Math.abs(tile.x - other.x) < RULES.tileSize - 3
        && Math.abs(tile.y - other.y) < RULES.tileSize - 3));
      return Boolean(blocked) && overlapped.every(tile => !game.isExposed(tile))
        && !game.pick(blocked.id) && game.tray.length === 0;
    }, 'Overlapping higher tiles prevent covered picks.'),
    triples: test(() => {
      const game = fresh();
      const { solution } = makeBoard(LEVELS[0]);
      solution.slice(0, 3).forEach(id => game.pick(id));
      return game.tray.length === 0 && game.cleared === 3 && game.score === 130 && game.combo === 1;
    }, 'Three like tiles clear together and award the match bonus.'),
    overload: test(() => {
      const game = fresh(9);
      for (const id of [0, 1, 2, 3, 4, 5, 6]) {
        game.tiles[id].covers = [];
        game.tiles[id].kind = id;
        game.pick(id);
      }
      return game.phase === 'gameover' && game.tray.length === RULES.traySize && !game.pick(7);
    }, 'A full tray without a triple ends the round.'),
    undo: test(() => {
      const game = fresh();
      const { solution } = makeBoard(LEVELS[0]);
      solution.slice(0, 3).forEach(id => game.pick(id));
      return game.undo() && game.tray.length === 2 && game.score === 20
        && game.isExposed(game.tiles[solution[2]]) && game.undos === LEVELS[0].boosts - 1;
    }, 'Undo restores a matched pick, its tray contents and its previous score.'),
    shuffle: test(() => {
      const game = fresh(9);
      const { solution } = makeBoard(LEVELS[9]);
      solution.slice(0, 6).forEach(id => game.pick(id));
      const before = game.remaining.map(tile => tile.kind).sort().join(',');
      const held = game.tray.map(tile => tile.id).join(',');
      if (!game.shuffle() || game.shuffles !== 0 || game.shuffle()
        || game.remaining.map(tile => tile.kind).sort().join(',') !== before
        || game.tray.map(tile => tile.id).join(',') !== held) return false;
      const order = removalOrder(game.remaining, randomFrom(LEVELS[9].seed + 997));
      return order.every(id => game.pick(id)) && game.phase === 'victory';
    }, 'Shuffle preserves the objects and the tray, and deals a viable way out.'),
    stages: test(() => LEVELS.every((level, index) => {
      const game = fresh(index);
      const { solution } = makeBoard(level);
      return solution.every(id => game.pick(id)) && game.phase === 'victory'
        && game.cleared === game.total && game.tray.length === 0;
    }), 'All ten stage layouts can be cleared using legal picks without boosts.'),
  };
}
