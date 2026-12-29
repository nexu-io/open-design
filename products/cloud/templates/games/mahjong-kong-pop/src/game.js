import { LEVELS, RULES, SUITS, TABLE } from './config.js';

const FACE_COUNT = SUITS.length * 9;

export function meldType(faces) {
  const ordered = [...faces].sort((a, b) => a - b);
  const first = ordered[0];
  if (ordered.length === 4 && ordered.every(face => face === first)) return 'Kong';
  if (ordered.length !== 3) return null;
  if (ordered.every(face => face === first)) return 'Pong';
  if (first % 9 < 7 && ordered[1] === first + 1 && ordered[2] === first + 2) return 'Chow';
  return null;
}

function* melds(counts, face) {
  if (counts[face] >= 4) yield [face, face, face, face];
  if (counts[face] >= 3) yield [face, face, face];
  if (face % 9 < 7 && counts[face + 1] && counts[face + 2]) yield [face, face + 1, face + 2];
}

// The lowest remaining face must be the start of its sequence or part of a set.
function solve(counts, failed = new Set()) {
  const face = counts.findIndex(count => count > 0);
  if (face === -1) return [];
  const signature = counts.join('');
  if (failed.has(signature)) return null;
  for (const meld of melds(counts, face)) {
    for (const tile of meld) counts[tile]--;
    const tail = solve(counts, failed);
    for (const tile of meld) counts[tile]++;
    if (tail) return [meld, ...tail];
  }
  failed.add(signature);
  return null;
}

function deal(stage) {
  const faces = stage.groups.flatMap(([suit, ...ranks]) =>
    ranks.map(rank => 'DBC'.indexOf(suit) * 9 + Number(rank) - 1));
  let seed = stage.seed;
  const draw = limit => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * limit);
  };
  for (let end = faces.length - 1; end > 0; end--) {
    const next = draw(end + 1);
    [faces[end], faces[next]] = [faces[next], faces[end]];
  }
  const slots = TABLE.cols * TABLE.rows;
  const offset = Math.floor((slots - faces.length) / (2 * TABLE.cols)) * TABLE.cols;
  return faces.map((face, id) => ({ id, face, slot: id + offset }));
}

export class MahjongGame {
  constructor() {
    this.phase = 'ready';
    this.level = 0;
    this.tick = 0;
    this.resetRound();
  }

  resetRound() {
    this.tiles = deal(LEVELS[this.level]);
    this.total = this.tiles.length;
    this.selected = [];
    this.highlight = [];
    this.history = [];
    this.time = LEVELS[this.level].seconds;
    this.score = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.hints = RULES.hints;
    this.solution = this.getSolution();
  }

  get type() {
    return meldType(this.selected.map(id => this.tiles.find(tile => tile.id === id).face));
  }

  getSolution() {
    const counts = Array(FACE_COUNT).fill(0);
    for (const { face } of this.tiles) counts[face]++;
    return solve(counts);
  }

  choose(level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.phase = 'ready';
    this.resetRound();
    return true;
  }

  start() {
    this.resetRound();
    this.phase = 'playing';
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time = Math.max(0, this.time - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (!this.time) this.phase = 'loss';
  }

  select(id) {
    if (this.phase !== 'playing' || !this.tiles.some(tile => tile.id === id)) return false;
    const index = this.selected.indexOf(id);
    if (index !== -1) this.selected.splice(index, 1);
    else if (this.selected.length < 4) this.selected.push(id);
    else return false;
    return true;
  }

  clear() {
    this.selected = [];
    this.highlight = [];
  }

  commit() {
    if (this.phase !== 'playing') return null;
    const type = this.type;
    if (!type) return null;
    this.history.push({ tiles: this.tiles, score: this.score });
    const removed = this.tiles.filter(tile => this.selected.includes(tile.id));
    this.tiles = this.tiles.filter(tile => !this.selected.includes(tile.id));
    this.combo = Math.min(RULES.maxCombo, this.combo + 1);
    this.comboTime = RULES.streakSeconds;
    const points = RULES.points[type] * this.combo;
    this.score += points;
    this.clear();
    this.solution = this.getSolution();
    if (!this.tiles.length) {
      this.score += Math.ceil(this.time) * RULES.timeBonus;
      this.phase = 'win';
    }
    return { type, removed, points, combo: this.combo };
  }

  undo() {
    if (this.phase !== 'playing' || !this.history.length) return false;
    const { tiles, score } = this.history.pop();
    this.tiles = tiles;
    this.score = score;
    this.combo = this.comboTime = 0;
    this.clear();
    this.solution = this.getSolution();
    return true;
  }

  hint() {
    if (this.phase !== 'playing' || !this.hints || !this.solution?.length) return false;
    if (this.highlight.length) return true;
    const available = [...this.tiles];
    this.highlight = this.solution[0].map(face =>
      available.splice(available.findIndex(tile => tile.face === face), 1)[0].id);
    this.selected = [];
    this.hints--;
    return true;
  }
}

export function runSelfTests() {
  function check(pass, detail) { return { pass: Boolean(pass), detail }; }
  const game = new MahjongGame();
  const deals = LEVELS.map((_, level) => {
    game.choose(level);
    return game.solution?.flat().length === game.total && game.total <= TABLE.cols * TABLE.rows;
  });
  game.choose(0);
  game.start();
  const clears = [];
  while (game.solution?.length) {
    game.hint();
    game.highlight.forEach(id => game.select(id));
    const result = game.commit();
    if (!result) break;
    clears.push(result);
  }
  const won = game.phase === 'win' && game.score > 0 && game.tiles.length === 0;
  game.start();
  const hints = game.hint() && game.highlight.length >= 3 && game.hints === RULES.hints - 1;
  game.highlight.forEach(id => game.select(id));
  game.commit();
  const undo = game.undo() && game.tiles.length === game.total && game.score === 0;
  game.update(0.05);
  const tick = game.tick;
  game.phase = 'paused';
  const pausedTime = game.time;
  game.update(1);
  const paused = tick === 1 && game.tick === tick && game.time === pausedTime;
  game.phase = 'playing';
  game.update(game.time);
  return {
    chow: check(meldType([2, 0, 1]) === 'Chow' && !meldType([7, 8, 9]), 'Chow needs three consecutive ranks of one suit.'),
    matchingSets: check(meldType([10, 10, 10]) === 'Pong' && meldType([10, 10, 10, 10]) === 'Kong' && !meldType([10, 10, 10, 11]), 'Pong and Kong require three or four identical tiles.'),
    solvableStages: check(deals.every(Boolean), 'Every authored stage has a complete solution and fits the table.'),
    fullClear: check(won && clears.length === 3 && clears[2]?.combo === 3, 'Three melds clear the first table, stack combos and award a time bonus.'),
    hintAndUndo: check(hints && undo, 'Hints highlight a complete meld, and undo restores tiles and score.'),
    clock: check(paused && game.phase === 'loss' && game.tick === tick + 1, 'Only live simulation advances ticks and running out of time loses the stage.'),
  };
}
