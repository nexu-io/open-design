import { RULES, STAGES } from './config.js';

const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const cellId = (x, y, z) => `${x},${y},${z}`;
const isExposed = (board, { x, y, z }) =>
  AXES.some(([dx, dy, dz]) => !board.has(cellId(x + dx, y + dy, z + dz)));

function createPuzzle(stage) {
  let seed = stage.seed;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const tiles = stage.floors.flatMap((floor, y) => floor.split('/').flatMap((row, z) =>
    Array.from(row).flatMap((cell, x) => cell === '#' ? [{ id: cellId(x, y, z), x, y, z }] : [])));
  if (tiles.length % RULES.matchSize) throw new Error(`Incomplete triple in ${stage.name}`);
  const board = new Map(tiles.map(tile => [tile.id, tile]));
  const remaining = new Map(board);
  const solution = [];
  let previousKinds = [];
  // Assign symbols along a legal peel order so each authored shape has a tray-safe solution.
  while (remaining.size) {
    const groups = Math.min(stage.weave, remaining.size / RULES.matchSize);
    const kinds = [];
    for (let g = 0; g < groups; g++) {
      const candidates = Array.from({ length: stage.kinds }, (_, kind) => kind)
        .filter(kind => !kinds.includes(kind) && !previousKinds.includes(kind));
      const available = candidates.length ? candidates : Array.from({ length: stage.kinds }, (_, kind) => kind)
        .filter(kind => !kinds.includes(kind));
      kinds.push(available[Math.floor(random() * available.length)]);
    }
    // With six slots, finish the leading triple before taking the sixth unmatched cube.
    const sequence = groups === 3 && stage.slots === 6
      ? [0, 1, 2, 0, 1, 0, 2, 1, 2].map(index => kinds[index])
      : [...kinds, ...kinds, ...kinds];
    for (const kind of sequence) {
      const exposed = Array.from(remaining.values()).filter(tile => isExposed(remaining, tile));
      const tile = exposed[Math.floor(random() * exposed.length)];
      tile.kind = kind;
      solution.push(tile.id);
      remaining.delete(tile.id);
    }
    previousKinds = kinds;
  }
  return { board, solution };
}

export class CubeGame {
  constructor(level = 1) {
    this.load(level, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = Math.max(1, Math.min(STAGES.length, Math.trunc(Number(level)) || 1));
    this.stage = STAGES[this.level - 1];
    const { board, solution } = createPuzzle(this.stage);
    this.board = board;
    this.solution = solution;
    this.total = board.size;
    this.phase = phase;
    this.tray = [];
    this.score = 0;
    this.combo = 0;
    this.peakCombo = 0;
    this.matches = 0;
    this.picksSinceMatch = 0;
    this.tick = 0;
    this.elapsed = 0;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  exposed(id) {
    const tile = this.board.get(id);
    return Boolean(tile && isExposed(this.board, tile));
  }

  pick(id) {
    if (this.phase !== 'playing' || !this.exposed(id)) return null;
    const tile = this.board.get(id);
    this.board.delete(id);
    this.tray.push(tile);
    this.picksSinceMatch++;

    const matched = this.tray.filter(item => item.kind === tile.kind);
    let points = 0;
    let slots = [];
    if (matched.length === RULES.matchSize) {
      slots = this.tray.flatMap((item, index) => item.kind === tile.kind ? [index] : []);
      this.tray = this.tray.filter(item => item.kind !== tile.kind);
      this.combo = this.picksSinceMatch <= RULES.matchSize ? Math.min(this.combo + 1, RULES.maxCombo) : 1;
      this.picksSinceMatch = 0;
      this.matches++;
      this.peakCombo = Math.max(this.combo, this.peakCombo);
      points = RULES.pointsPerTriple * this.combo;
      this.score += points;
    }
    if (!this.board.size && !this.tray.length) this.phase = 'win';
    else if (this.tray.length >= this.stage.slots) this.phase = 'loss';
    return { tile, points, slots, combo: this.combo };
  }

  getState() {
    const { phase } = this;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level, tick: this.tick,
      remaining: this.board.size, total: this.total, cleared: this.matches * RULES.matchSize,
      tray: this.tray.length, capacity: this.stage.slots, matches: this.matches,
      combo: this.combo, peakCombo: this.peakCombo, seconds: Math.floor(this.elapsed),
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, test) => {
    try {
      const detail = test();
      checks[name] = { pass: Boolean(detail), detail: detail || 'Unexpected result' };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('stageSolutions', () => STAGES.every((_, index) => {
    const game = new CubeGame(index + 1);
    game.load(index + 1);
    return game.solution.every(id => Boolean(game.pick(id))) && game.phase === 'win';
  }) && 'All ten stages clear via legal picks within their tray limits');
  check('buriedTile', () => {
    const game = new CubeGame(4);
    game.load(4);
    return !game.pick('1,1,1') && game.pick('1,1,0') && game.exposed('1,1,1') &&
      'Removing a neighbor exposes the center cube';
  });
  check('tripleBeforeOverflow', () => {
    const game = new CubeGame(9);
    game.load(9);
    const picks = game.solution.slice(0, 5).map(id => game.pick(id));
    return picks[4].points === RULES.pointsPerTriple && game.tray.length === 2 &&
      game.phase === 'playing' && 'A triple can use the final open slot';
  });
  check('overflow', () => {
    const game = new CubeGame(10);
    game.load(10);
    const used = new Set();
    while (game.phase === 'playing') {
      const tile = Array.from(game.board.values()).find(item => game.exposed(item.id) && !used.has(item.kind));
      if (!tile) return false;
      used.add(tile.kind);
      game.pick(tile.id);
    }
    return game.getState().result === 'loss' && 'A full tray without a triple ends the run';
  });
  check('scoreAndCombo', () => {
    const game = new CubeGame(1);
    game.load(1);
    for (let group = 0; group < 2; group++) {
      const kind = game.board.get(game.solution[group]).kind;
      for (const tile of game.board.values()) if (tile.kind === kind) game.pick(tile.id);
    }
    return game.score === 360 && game.peakCombo === 2 && 'Two clean triples earn 120 and 240 points';
  });
  check('liveClock', () => {
    const game = new CubeGame();
    game.step(0.02);
    if (game.getStats().tick !== 0) return false;
    game.load(1);
    game.step(0.02);
    game.getStats();
    game.phase = 'paused';
    game.step(0.02);
    return game.getStats().tick === 1 && 'Only playing simulation steps advance the tick';
  });
  return checks;
}
