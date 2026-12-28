import { BOARD, LEVELS } from './config.js';

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function buildBoard(level) {
  const { tile, pitch, centerX, centerY } = BOARD;
  const random = randomSequence(level.seed);
  const tiles = [];

  level.layers.forEach(([offsetX, offsetY, rows], layer) => {
    rows.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell !== 'X') return;
      tiles.push({
        id: tiles.length, layer, kind: 0, taken: false,
        x: centerX + (x - (row.length - 1) / 2 + offsetX) * pitch - tile / 2,
        y: centerY + (y - (rows.length - 1) / 2 + offsetY) * pitch - tile / 2,
      });
    }));
  });

  if (!tiles.length || tiles.length % 3) {
    throw new Error(level.name + ' must contain a positive multiple of three tiles.');
  }

  tiles.forEach(tile => {
    tile.coveredBy = tiles.filter(other => other.layer > tile.layer &&
      Math.abs(other.x - tile.x) < BOARD.tile &&
      Math.abs(other.y - tile.y) < BOARD.tile).map(other => other.id);
  });

  // Assign symbols along one legal route. Interleave groups without overfilling the tray.
  const remaining = new Set(tiles.map(tile => tile.id));
  const route = [];
  while (remaining.size) {
    const open = [...remaining].filter(id => tiles[id].coveredBy.every(above => !remaining.has(above)));
    const firstStage = level === LEVELS[0];
    const id = firstStage ? open.at(-1) : open[Math.floor(random() * open.length)];
    route.push(id);
    remaining.delete(id);
  }

  let cursor = 0;
  let nextKind = 0;
  while (cursor < route.length) {
    const groups = Math.min(level.weave, (route.length - cursor) / 3);
    for (let copy = 0; copy < 3; copy++) {
      for (let group = 0; group < groups; group++) {
        tiles[route[cursor++]].kind = (nextKind + group) % level.symbols;
      }
    }
    nextKind = (nextKind + groups) % level.symbols;
  }
  return { tiles, route };
}

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level, 'ready');
  }

  load(level = this.level, phase = 'playing') {
    this.level = Math.min(LEVELS.length - 1, Math.max(0, level));
    const { tiles } = buildBoard(LEVELS[this.level]);
    this.tiles = tiles;
    this.remaining = tiles.length;
    this.tray = [];
    this.score = 0;
    this.matches = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.lastMatch = -Infinity;
    this.combo = 0;
    this.phase = phase;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed - this.lastMatch > BOARD.comboWindow) this.combo = 0;
  }

  isOpen(tile) {
    return Boolean(tile && !tile.taken && tile.coveredBy.every(id => this.tiles[id].taken));
  }

  hit(x, y) {
    for (let i = this.tiles.length - 1; i >= 0; i--) {
      const tile = this.tiles[i];
      if (!tile.taken && x >= tile.x && x <= tile.x + BOARD.tile &&
        y >= tile.y && y <= tile.y + BOARD.tile + BOARD.thickness) return tile;
    }
    return null;
  }

  pick(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || !tile || tile.taken) return null;
    if (!this.isOpen(tile)) return { type: 'blocked', tile };

    const previous = this.tray.slice();
    const lastSame = this.tray.findLastIndex(item => item.kind === tile.kind);
    const slot = lastSame < 0 ? this.tray.length : lastSame + 1;
    this.tray.splice(slot, 0, tile);
    const placed = this.tray.slice();
    tile.taken = true;
    this.remaining--;
    this.moves++;

    const matched = this.tray.filter(item => item.kind === tile.kind).length === 3;
    let points = 0;
    if (matched) {
      this.tray = this.tray.filter(item => item.kind !== tile.kind);
      this.combo++;
      this.lastMatch = this.elapsed;
      this.matches++;
      points = 100 + 25 * Math.min(8, this.combo - 1);
      this.score += points;
    }

    if (this.remaining === 0 && this.tray.length === 0) this.phase = 'win';
    else if (this.tray.length >= BOARD.slots) this.phase = 'loss';
    return { type: matched ? 'match' : 'pick', tile, previous, placed, slot, points, combo: this.combo };
  }

  action(type, level) {
    switch (type) {
      case 'start':
        this.load(Number.isInteger(level) ? level - 1 : this.level);
        return true;
      case 'restart':
        this.load();
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level >= LEVELS.length - 1) return false;
        this.load(this.level + 1);
        return true;
      default:
        return false;
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, predicate) => {
    try {
      checks[name] = { pass: Boolean(predicate()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };

  test('layerCoverage', 'Covered tiles reject taps and unlock when their last blocker leaves.', () => {
    const game = new Game();
    game.action('start');
    const covered = game.tiles.find(tile => tile.coveredBy.length === 1);
    if (game.pick(covered.id)?.type !== 'blocked' || game.moves) return false;
    return game.pick(covered.coveredBy[0])?.type === 'pick' && game.isOpen(covered);
  });
  test('groupedTray', 'A third matching tile clears all three and scores points.', () => {
    const game = new Game();
    game.action('start');
    const { route } = buildBoard(LEVELS[0]);
    route.slice(0, 3).forEach(id => game.pick(id));
    return game.tray.length === 0 && game.matches === 1 && game.score === 100;
  });
  test('lastSlotMatch', 'A triple landing in the seventh slot clears before the loss check.', () => {
    const game = new Game();
    game.action('start');
    const tile = game.tiles.find(tile => game.isOpen(tile));
    game.tray = [tile, tile, ...Array.from({ length: 4 }, () => ({ kind: -1 }))];
    return game.pick(tile.id)?.type === 'match' && game.tray.length === 4 && game.phase === 'playing';
  });
  test('trayOverflow', 'Seven unmatched tiles end the round and block further picks.', () => {
    const game = new Game(9);
    game.action('start');
    while (game.phase === 'playing' && game.moves < BOARD.slots) {
      const safe = game.tiles.find(tile => game.isOpen(tile) &&
        game.tray.filter(item => item.kind === tile.kind).length < 2);
      if (!safe) return false;
      game.pick(safe.id);
    }
    return game.phase === 'loss' && game.tray.length === 7 && game.pick(0) === null;
  });
  test('liveClock', 'Simulation ticks advance while playing and freeze during pause.', () => {
    const game = new Game();
    game.update(.03);
    game.action('start');
    game.update(.03);
    game.action('pause');
    game.update(.03);
    game.action('resume');
    game.update(.03);
    return game.tick === 2 && game.elapsed === .06;
  });
  test('comboAndRestart', 'Consecutive matches increase the score and restart clears the round.', () => {
    const game = new Game();
    game.action('start');
    buildBoard(LEVELS[0]).route.slice(0, 6).forEach(id => game.pick(id));
    if (game.combo !== 2 || game.score !== 225) return false;
    game.action('restart');
    return game.combo === 0 && game.score === 0 && game.remaining === 12;
  });
  test('allStagesSolvable', 'Each of the ten stages clears through legal moves and advances correctly.', () => {
    const game = new Game();
    game.action('start');
    return LEVELS.every((level, index) => {
      const { route } = buildBoard(level);
      const picks = route.every(id => game.pick(id) !== null);
      return picks && game.phase === 'win' && game.remaining === 0 && !game.tray.length &&
        game.matches * 3 === route.length && game.action('next_level') === (index < LEVELS.length - 1);
    });
  });
  return checks;
}
