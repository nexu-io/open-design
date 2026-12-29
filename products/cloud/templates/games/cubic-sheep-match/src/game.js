import { FIELD, LEVELS, POINTS, TRAY } from './config.js';

const WEAVES = [
  [0, 0, 0],
  [0, 1, 0, 1, 0, 1],
  [0, 1, 2, 1, 0, 2, 1, 0, 2],
  [0, 1, 2, 0, 3, 1, 0, 2, 1, 3, 2, 3],
];

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function makeBoard(level) {
  const random = randomFrom(level.seed);
  const tiles = [];
  for (const [depth, { map, offset }] of level.layers.entries()) {
    const columns = Math.max(...map.map(row => row.length));
    for (const [row, cells] of map.entries()) {
      for (const [column, cell] of [...cells].entries()) {
        if (cell !== '#') continue;
        const x = (FIELD.width - FIELD.tile) / 2 + (column - (columns - 1) / 2) * FIELD.pitch + offset[0];
        const y = FIELD.boardY - FIELD.tile / 2 + (row - (map.length - 1) / 2) * FIELD.pitch + offset[1];
        tiles.push({ id: tiles.length, x, y, depth, kind: 0, covers: [], blockers: 0, removed: false });
      }
    }
  }

  if (tiles.length === 0 || tiles.length % TRAY.match !== 0) {
    throw new Error(`${level.name} must contain a positive multiple of three tiles.`);
  }

  for (const [index, upper] of tiles.entries()) {
    for (let i = 0; i < index; i++) {
      const lower = tiles[i];
      if (upper.depth === lower.depth) continue;
      if (Math.abs(upper.x - lower.x) >= FIELD.tile || Math.abs(upper.y - lower.y) >= FIELD.tile) continue;
      upper.covers.push(lower.id);
      lower.blockers++;
    }
  }

  // Deal each set of triples along a legal removal order, then interleave it.
  // The witness route stays within seven slots even on the deepest layouts.
  const blockers = tiles.map(tile => tile.blockers);
  const exposed = tiles.filter(tile => tile.blockers === 0);
  const solution = [];
  while (exposed.length) {
    const index = Math.floor(random() * exposed.length);
    const [tile] = exposed.splice(index, 1);
    solution.push(tile.id);
    for (const id of tile.covers) {
      if (--blockers[id] === 0) exposed.push(tiles[id]);
    }
  }

  for (let cursor = 0; cursor < solution.length;) {
    const width = Math.min(level.weave, (solution.length - cursor) / TRAY.match);
    const kinds = Array.from({ length: level.kinds }, (_, index) => index);
    const deal = Array.from({ length: width }, () => kinds.splice(Math.floor(random() * kinds.length), 1)[0]);
    for (const group of WEAVES[width - 1]) tiles[solution[cursor++]].kind = deal[group];
  }
  return { tiles, solution };
}

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.select(level);
  }

  select(level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.phase = 'title';
    this.resetRound();
    return true;
  }

  resetRound() {
    const { tiles } = makeBoard(LEVELS[this.level]);
    this.tiles = tiles;
    this.remaining = tiles.length;
    this.tray = [];
    this.score = 0;
    this.moves = 0;
    this.matches = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.chainTime = -Infinity;
  }

  start(level = this.level) {
    if (!this.select(level)) return false;
    this.phase = 'playing';
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    return this.phase === 'victory' && this.start(this.level + 1);
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.tick++;
    if (this.elapsed - this.chainTime > POINTS.chainWindow) this.combo = 0;
  }

  at(x, y) {
    return this.tiles.findLast(tile => !tile.removed &&
      x >= tile.x && x < tile.x + FIELD.tile &&
      y >= tile.y && y < tile.y + FIELD.tile);
  }

  pick(id) {
    const tile = Number.isInteger(id) ? this.tiles[id] : undefined;
    if (this.phase !== 'playing' || !tile || tile.removed) return null;
    if (tile.blockers) return { rejected: true, tile };

    tile.removed = true;
    const revealed = tile.covers.filter(lower => --this.tiles[lower].blockers === 0);
    this.remaining--;
    this.moves++;
    this.score += POINTS.pick;
    const last = this.tray.findLastIndex(item => item.kind === tile.kind);
    const slot = last === -1 ? this.tray.length : last + 1;
    this.tray.splice(slot, 0, tile);
    const matched = this.tray.flatMap((item, index) => item.kind === tile.kind ? [index] : []);
    let points = 0;

    if (matched.length === TRAY.match) {
      this.tray = this.tray.filter(item => item.kind !== tile.kind);
      this.matches++;
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      this.chainTime = this.elapsed;
      points = POINTS.match + (this.combo - 1) * POINTS.chain;
      this.score += points;
    }

    if (this.remaining === 0) this.phase = 'victory';
    else if (this.tray.length === TRAY.capacity) this.phase = 'gameover';
    return { tile, slot, revealed, matched: points ? matched : [], points, combo: this.combo, phase: this.phase };
  }

  state() {
    const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, remaining: this.remaining, total: this.tiles.length,
      tray: this.tray.length, moves: this.moves, matches: this.matches, combo: this.combo,
      bestCombo: this.bestCombo, tick: this.tick, elapsed: this.elapsed,
    };
  }
}

export function runSelfTests() {
  const sample = kinds => {
    const game = new Game();
    game.start();
    game.tiles = kinds.map((kind, id) => ({ id, kind, blockers: 0, covers: [], removed: false }));
    game.remaining = kinds.length;
    return game;
  };
  const pickAll = (game, ids) => ids.forEach(id => game.pick(id));
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} ${error.message}` }; }
  };

  return {
    stages: check('Every stage has a legal route that clears the board and tray.', () =>
      LEVELS.every((stage, level) => {
        const game = new Game(level);
        const { solution } = makeBoard(stage);
        game.start();
        return solution.every(id => {
          const result = game.pick(id);
          return result && !result.rejected && result.phase !== 'gameover';
        }) && game.state().result === 'win' && !game.tray.length &&
          game.moves === solution.length && game.matches * TRAY.match === solution.length;
      })),
    covering: check('Covered tiles reject input and become playable after their blockers leave.', () => {
      const game = new Game();
      game.start();
      const tile = game.tiles.find(item => item.blockers > 0);
      const blocked = game.pick(tile.id)?.rejected && game.moves === 0;
      for (const id of makeBoard(LEVELS[0]).solution) {
        if (id === tile.id) break;
        game.pick(id);
      }
      return blocked && game.pick(tile.id)?.rejected !== true && tile.removed;
    }),
    lastSlotMatch: check('A triple on slot seven clears before the loss check.', () => {
      const game = sample([0, 0, 1, 1, 2, 3, 0, 4]);
      pickAll(game, [0, 1, 2, 3, 4, 5, 6]);
      return game.phase === 'playing' && game.tray.length === 4 && game.score === 7 * POINTS.pick + POINTS.match;
    }),
    loss: check('Seven unmatched picks end the round and further picks are ignored.', () => {
      const game = sample([0, 1, 2, 3, 4, 5, 6, 7]);
      pickAll(game, [0, 1, 2, 3, 4, 5, 6]);
      return game.state().result === 'loss' && game.tray.length === 7 && game.pick(7) === null;
    }),
    lifecycle: check('Ready, pause, resume, victory, next stage and restart have the expected state.', () => {
      const game = new Game();
      const ready = game.state().phase === 'ready' && !game.next();
      game.start();
      const paused = game.pause() && game.state().phase === 'paused' && game.pick(0) === null;
      const resumed = game.resume() && game.state().phase === 'playing';
      pickAll(game, makeBoard(LEVELS[0]).solution);
      const won = game.state().result === 'win' && game.next() && game.stats().level === 2;
      return ready && paused && resumed && won && game.start() && game.score === 0 && game.tray.length === 0;
    }),
    clock: check('Reads, title and pause leave the tick unchanged.', () => {
      const game = new Game();
      game.step(1 / 60);
      const ready = game.stats().tick === 0;
      game.start();
      game.step(1 / 60);
      const running = game.stats().tick === 1 && game.stats().tick === 1;
      game.pause();
      game.step(1 / 60);
      return ready && running && game.stats().tick === 1;
    }),
    combos: check('Timed triples increase the combo and inactivity resets it.', () => {
      const game = sample([0, 0, 0, 1, 1, 1, 2, 2, 2]);
      pickAll(game, [0, 1, 2, 3, 4, 5]);
      const chained = game.combo === 2 && game.score === 6 * POINTS.pick + 2 * POINTS.match + POINTS.chain;
      game.step(POINTS.chainWindow + 0.1);
      return chained && game.combo === 0 && game.bestCombo === 2;
    }),
  };
}
