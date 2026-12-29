import { CAPACITY, LEVELS, PALETTE, STITCH_SCORE } from './config.js';

export function transferCount(trays, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return 0;
  const source = trays[from];
  const target = trays[to];
  if (from === to || !source?.length || !target || target.length >= CAPACITY) return 0;
  const color = source.at(-1);
  if (target.length && target.at(-1) !== color) return 0;
  let count = 0;
  for (let index = source.length - 1; index >= 0 && source[index] === color; index--) count++;
  return Math.min(count, CAPACITY - target.length);
}

function makePatches(level) {
  const patches = {};
  for (const color of Object.keys(PALETTE)) {
    const count = level.trays.join('').split(color).length - 1;
    if (!count) continue;
    const cells = level.art.flatMap((row, y) => [...row].flatMap((cell, x) => cell === color ? [y * row.length + x] : []));
    const groups = count / CAPACITY;
    patches[color] = Array.from({ length: groups }, (_, index) => {
      return cells.slice(Math.floor(index * cells.length / groups), Math.floor((index + 1) * cells.length / groups));
    });
  }
  return patches;
}

export class YarnGame {
  constructor() {
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    this.levelIndex = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.trays = this.level.trays.map(tray => [...tray]);
    this.patches = makePatches(this.level);
    this.total = Object.values(this.patches).reduce((sum, patches) => sum + patches.length, 0);
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.lastStitch = -Infinity;
    this.woven = {};
    this.cells = new Set();
    this.history = [];
    this.selected = null;
    this.stitches = 0;
    this.elapsed = 0;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  choose(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !this.trays[index]) return null;
    if (index === this.selected) {
      this.selected = null;
      return { type: 'cancel' };
    }
    if (this.selected !== null) return this.move(this.selected, index);
    if (!this.trays[index].length) return null;
    this.selected = index;
    return { type: 'pick', index, color: this.trays[index].at(-1) };
  }

  move(from, to) {
    if (this.phase !== 'playing') return null;
    const count = transferCount(this.trays, from, to);
    if (!count) return { type: 'blocked', index: Number.isInteger(to) ? to : null };

    this.history.push({
      trays: this.trays.map(tray => [...tray]), moves: this.moves, score: this.score,
      combo: this.combo, lastStitch: this.lastStitch, woven: { ...this.woven },
      cells: new Set(this.cells), stitches: this.stitches,
    });
    const source = this.trays[from];
    const target = this.trays[to];
    const color = source.at(-1);
    const start = target.length;
    target.push(...source.splice(-count));
    this.moves++;
    this.selected = null;
    const event = { type: 'move', from, to, color, count, start };

    if (target.length === CAPACITY && target.every(bundle => bundle === color)) {
      target.length = 0;
      const patch = this.woven[color] ?? 0;
      const cells = this.patches[color][patch];
      this.woven[color] = patch + 1;
      for (const cell of cells) this.cells.add(cell);
      this.stitches++;
      this.combo = this.moves - this.lastStitch <= 2 ? this.combo + 1 : 1;
      this.lastStitch = this.moves;
      const points = STITCH_SCORE + (this.combo - 1) * 40;
      this.score += points;
      Object.assign(event, { type: 'stitch', cells, points, combo: this.combo });
    }

    if (this.stitches === this.total) this.phase = 'win';
    else if (this.moves >= this.level.budget || !this.hasMove()) this.phase = 'loss';
    return event;
  }

  hasMove() {
    return this.trays.some((tray, from) => tray.length && this.trays.some((_, to) => transferCount(this.trays, from, to)));
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.history.length) return null;
    Object.assign(this, this.history.pop(), { selected: null, phase: 'playing' });
    return { type: 'undo' };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, condition, detail) => {
    try {
      checks[name] = { pass: Boolean(condition()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('curriculum', () => LEVELS.length === 10 && LEVELS.every((level, index) => {
    const game = new YarnGame();
    game.load(index);
    const cloth = level.art.join('').replaceAll('.', '');
    const patches = Object.values(game.patches).flat();
    return level.art.length === 9 && level.art.every(row => row.length === 9) &&
      level.trays.every(tray => tray.length <= CAPACITY && !(tray.length === CAPACITY && new Set(tray).size === 1)) &&
      level.trays.join('').length === game.total * CAPACITY &&
      patches.every(patch => patch.length > 0) && new Set(patches.flat()).size === cloth.length &&
      Object.keys(game.patches).every(color => PALETTE[color]);
  }), 'Ten stages with valid trays and complete tapestry coverage.');
  check('transfer', () => transferCount([['A', 'B', 'B'], ['B']], 0, 1) === 2 &&
    transferCount([['A', 'B'], ['A']], 0, 1) === 0 &&
    transferCount([['A'], []], 0, 0) === 0, 'Matching bundles move together and incompatible transfers are blocked.');
  check('stitch', () => {
    const game = new YarnGame();
    game.load(0);
    game.choose(2);
    const event = game.choose(3);
    return event.type === 'stitch' && game.stitches === 1 && game.score === STITCH_SCORE && game.cells.size > 0 && !game.trays[3].length;
  }, 'A triple clears the tray, awards points, and reveals a patch.');
  check('undo', () => {
    const game = new YarnGame();
    game.load(0);
    game.move(2, 3);
    game.undo();
    return game.trays[2].join('') === 'CC' && game.trays[3].join('') === 'C' &&
      game.score === 0 && game.stitches === 0 && game.cells.size === 0 && game.moves === 0;
  }, 'Undo restores the tray, score, and cloth.');
  check('completion', () => {
    const game = new YarnGame();
    game.load(0);
    [[2, 3], [0, 4], [1, 0], [1, 4]].forEach(([from, to]) => game.move(from, to));
    return game.phase === 'win' && game.stitches === game.total && game.combo === 3;
  }, 'The first stage can be completed and consecutive stitches build a combo.');
  check('clock', () => {
    const game = new YarnGame();
    game.update(.02);
    game.load(0);
    game.update(.02);
    game.phase = 'paused';
    game.update(.02);
    return game.tick === 1 && game.elapsed === .02;
  }, 'Only an active simulation advances the clock.');
  check('loss', () => {
    const game = new YarnGame();
    game.load(0);
    game.moves = game.level.budget - 1;
    game.move(0, 4);
    return game.phase === 'loss' && game.undo()?.type === 'undo' && game.phase === 'playing';
  }, 'Running out of moves ends the round and undo can recover it.');
  return checks;
}
