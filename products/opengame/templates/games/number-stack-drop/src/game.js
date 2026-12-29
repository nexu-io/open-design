import { BOARD, ENDLESS, STAGES, TIMING } from './config.js';

const NEIGHBORS = [[0, -1], [-1, 0], [1, 0], [0, 1]];

export class StackGame {
  constructor(random = Math.random) {
    this.random = random;
    this.select(0);
  }

  select(index) {
    if (!Number.isInteger(index) || index < 0 || index > STAGES.length) return false;
    this.reset(index, 'ready');
    return true;
  }

  reset(index = this.index, phase = 'playing') {
    this.index = index;
    this.stage = STAGES[index] ?? ENDLESS;
    this.phase = phase;
    this.result = null;
    this.events = [];
    this.serial = 0;
    this.columns = this.stage.stacks.map(stack => stack.map(value => this.tile(value)));
    this.score = 0;
    this.turn = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.peak = Math.max(0, ...this.stage.stacks.flat());
    this.focus = 2;
    this.active = this.draw(0);
    this.next = this.draw(1);
    this.delay = 0;
    this.anchor = null;
  }

  tile(value) {
    return { id: ++this.serial, value };
  }

  draw(turn) {
    const opening = this.stage.opening;
    if (this.stage.goal || turn < opening.length) return opening[turn % opening.length];
    const tier = Math.max(1, Math.floor(Math.log2(this.peak || 2)) - 4);
    const sample = this.random();
    return 2 ** (tier + (sample < 0.64 ? 0 : sample < 0.91 ? 1 : 2));
  }

  aim(column) {
    if (!Number.isInteger(column) || column < 0 || column >= BOARD.columns) return false;
    this.focus = column;
    return true;
  }

  drop(column = this.focus) {
    if (this.phase !== 'playing' || this.anchor || !this.aim(column)) return false;
    const stack = this.columns[column];
    if (stack.length >= BOARD.rows) {
      this.events.push({ type: 'blocked', column });
      return false;
    }
    const row = stack.length;
    const tile = this.tile(this.active);
    stack.push(tile);
    this.turn++;
    this.combo = 0;
    this.active = this.next;
    this.next = this.draw(this.turn + 1);
    this.anchor = { column, row };
    this.delay = TIMING.drop;
    this.events.push({ type: 'drop', tile, column, row });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !this.anchor) return;
    this.delay -= dt;
    if (this.delay > 0) return;
    const pair = this.findPair();
    if (pair) {
      this.merge(...pair);
      this.delay = TIMING.merge;
      return;
    }

    this.anchor = null;
    this.events.push({ type: 'settle' });
    if (this.stage.goal && this.peak >= this.stage.goal) this.finish('win');
    else if (this.turn >= this.stage.moves || this.columns.every(stack => stack.length >= BOARD.rows)) {
      this.finish('loss');
    }
  }

  findPair() {
    const match = origin => {
      const { column, row } = origin;
      const value = this.columns[column][row].value;
      for (const [dx, dy] of NEIGHBORS) {
        const x = column + dx;
        const y = row + dy;
        if (this.columns[x]?.[y]?.value === value) return [origin, { column: x, row: y }];
      }
      return null;
    };
    const primary = match(this.anchor);
    if (primary) return primary;
    // Tiles pulled down by a merge can meet elsewhere on the board.
    for (let column = 0; column < BOARD.columns; column++) {
      for (let row = 0; row < this.columns[column].length; row++) {
        const pair = match({ column, row });
        if (pair) return pair;
      }
    }
    return null;
  }

  merge(origin, neighbor) {
    const { column, row } = origin;
    const source = this.columns[column][row];
    const targetStack = this.columns[neighbor.column];
    const [removed] = targetStack.splice(neighbor.row, 1);
    const finalRow = row - Number(column === neighbor.column && row > neighbor.row);
    const tile = { ...source, value: source.value * 2 };
    this.columns[column][finalRow] = tile;
    this.anchor = { column, row: finalRow };
    this.peak = Math.max(this.peak, tile.value);
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const points = tile.value * this.combo;
    this.score += points;
    this.events.push({
      type: 'merge', tile, removed, column, row: finalRow,
      origin, neighbor, shifted: targetStack.slice(neighbor.row).map(item => item.id),
      combo: this.combo, points,
    });
  }

  finish(result) {
    this.phase = result;
    this.result = result;
    this.events.push({ type: result });
  }

  drain() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      tests[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  const fresh = () => {
    const game = new StackGame(() => 0);
    game.reset();
    return game;
  };
  const settle = game => {
    for (let step = 0; game.anchor && step < 40; step++) game.update(1);
  };

  check('dropTiming', 'A drop consumes one move and blocks a second drop during resolution.', () => {
    const game = fresh();
    return game.drop(4) && !game.drop(4) && game.turn === 1 && game.columns[4][0].value === 2;
  });
  check('verticalMerge', 'Two equal tiles in a column double and award points.', () => {
    const game = fresh();
    game.drop(1);
    settle(game);
    return game.columns[1].length === 1 && game.columns[1][0].value === 4 && game.score === 4;
  });
  check('horizontalChain', 'A side merge can chain into a second merge after gravity.', () => {
    const game = fresh();
    game.columns = [[game.tile(8)], [game.tile(2), game.tile(8)], [], [], []];
    game.drop(2);
    settle(game);
    return game.score === 36 && game.bestCombo === 2 && game.peak === 16 &&
      game.columns[0][0]?.value === 16 && game.columns[1].length === 0;
  });
  check('fullColumn', 'A full column keeps the active tile and remaining moves.', () => {
    const game = fresh();
    game.columns[0] = Array.from({ length: BOARD.rows }, () => game.tile(8));
    return !game.drop(0) && game.turn === 0 && game.active === 2;
  });
  check('pauseFreeze', 'A paused board preserves the pending drop until play resumes.', () => {
    const game = fresh();
    game.drop(1);
    game.phase = 'paused';
    game.update(1);
    if (game.score || game.delay !== TIMING.drop) return false;
    game.phase = 'playing';
    settle(game);
    return game.result === 'win';
  });
  check('moveLimit', 'Missing the target on the final move ends a stage.', () => {
    const game = fresh();
    game.turn = game.stage.moves - 1;
    game.drop(4);
    settle(game);
    return game.result === 'loss';
  });
  check('stageRestart', 'Stage restart restores the handcrafted board and opening tiles.', () => {
    const game = fresh();
    game.reset(5);
    const opening = game.active;
    game.drop(0);
    game.reset();
    return game.index === 5 && game.turn === 0 && game.score === 0 && game.active === opening &&
      game.columns[2].map(tile => tile.value).join() === game.stage.stacks[2].join();
  });
  return tests;
}
