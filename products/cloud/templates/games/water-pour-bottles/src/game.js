import { CAPACITY, LEVELS, PALETTE, POINTS, POUR_TIME } from './config.js';

export const top = (bottle) => bottle.at(-1);
export const isPure = (bottle) => bottle.length === CAPACITY && bottle.every((color) => color === bottle[0]);
export const isSolved = (bottles) => bottles.every((bottle) => !bottle.length || isPure(bottle));

export function measurePour(bottles, from, to) {
  const source = bottles[from];
  const target = bottles[to];
  if (!source?.length || !target || from === to || target.length >= CAPACITY) return 0;
  const color = top(source);
  if (target.length && top(target) !== color) return 0;
  let run = 1;
  while (source[source.length - 1 - run] === color) run++;
  return Math.min(run, CAPACITY - target.length);
}

export function hasMove(bottles) {
  return bottles.some((source, from) => bottles.some((target, to) =>
    measurePour(bottles, from, to) &&
    (target.length || source.some((color) => color !== top(source)))
  ));
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.start(0);
    this.phase = 'title';
  }

  start(level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.bottles = LEVELS[level].bottles.map((bottle) => [...bottle]);
    this.phase = 'playing';
    this.selected = -1;
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.elapsed = 0;
    this.animation = null;
    this.history = [];
    this.emit('reset');
    return true;
  }

  pick(index) {
    if (this.phase !== 'playing' || this.animation || !Number.isInteger(index) || !this.bottles[index]) return false;
    if (index === this.selected) {
      this.selected = -1;
      this.emit('select', { index: -1 });
      return true;
    }
    if (this.selected >= 0) return this.pour(this.selected, index);
    if (!this.bottles[index].length) {
      this.emit('reject', { index, reason: 'Pick a flask with color first.' });
      return false;
    }
    this.selected = index;
    this.emit('select', { index });
    return true;
  }

  pour(from, to) {
    if (this.phase !== 'playing' || this.animation ||
        !Number.isInteger(from) || !Number.isInteger(to) || !this.bottles[to]) return false;
    const amount = measurePour(this.bottles, from, to);
    if (!amount) {
      this.emit('reject', {
        index: to,
        reason: this.bottles[to].length === CAPACITY ? 'That flask is full.' : 'Match the top color, or use an empty flask.'
      });
      return false;
    }
    this.selected = -1;
    this.animation = { from, to, amount, color: top(this.bottles[from]), elapsed: 0 };
    this.emit('pour', this.animation);
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (!this.animation) return;
    this.animation.elapsed += dt;
    if (this.animation.elapsed < POUR_TIME) return;

    const { from, to, amount, color } = this.animation;
    const source = this.bottles[from];
    const target = this.bottles[to];
    const pureBefore = Number(isPure(source)) + Number(isPure(target));
    this.history.push({ from, to, amount, score: this.score, combo: this.combo });
    target.push(...source.splice(-amount));
    this.moves++;
    const completed = Number(isPure(source)) + Number(isPure(target)) > pureBefore;
    this.combo = completed ? this.combo + 1 : 0;
    const earned = POINTS.pour + (completed ? POINTS.bottle + (this.combo - 1) * POINTS.combo : 0);
    this.score += earned;
    this.animation = null;
    if (isSolved(this.bottles)) {
      this.phase = 'victory';
      this.score += POINTS.finish;
    } else if (!hasMove(this.bottles)) {
      this.phase = 'gameover';
    }
    this.emit('land', { index: to, color, earned, completed, combo: this.combo });
    if (this.phase !== 'playing') this.emit(this.phase);
  }

  undo() {
    if (this.animation || !['playing', 'gameover'].includes(this.phase)) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    const { from, to, amount, score, combo } = previous;
    this.bottles[from].push(...this.bottles[to].splice(-amount));
    this.moves--;
    this.score = score;
    this.combo = combo;
    this.phase = 'playing';
    this.selected = -1;
    this.emit('undo');
    return true;
  }
}

export function runSelfTests() {
  const game = new Game();
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('level inventory', 'Each stage has two empty flasks and four units of each listed color.', () =>
    LEVELS.every(({ bottles }) => {
      const colors = bottles.join('');
      return bottles.filter((bottle) => !bottle).length === 2 &&
        bottles.every((bottle) => !bottle || bottle.length === CAPACITY) &&
        [...new Set(colors)].every((color) =>
          PALETTE[color] && [...colors].filter((unit) => unit === color).length === CAPACITY);
    }));
  check('pour rules', 'A transfer respects matching colors, contiguous runs and remaining capacity.', () =>
    measurePour([['P', 'R', 'R'], ['R', 'R', 'R']], 0, 1) === 1 &&
    measurePour([['P', 'R', 'R'], []], 0, 1) === 2 &&
    measurePour([['P', 'R'], ['P']], 0, 1) === 0 &&
    measurePour([['P', 'R'], ['R', 'R', 'R', 'R']], 0, 1) === 0);
  check('valid selection', 'An empty flask cannot be selected and a second tap deselects.', () => {
    game.start(0);
    return !game.pick(2) && game.pick(0) && game.selected === 0 && game.pick(0) && game.selected === -1;
  });
  check('pause during pour', 'Both the transfer and simulation tick wait while paused.', () => {
    game.pour(0, 2);
    game.phase = 'paused';
    const tick = game.tick;
    game.advance(POUR_TIME);
    return game.tick === tick && game.animation.elapsed === 0 && game.moves === 0;
  });
  check('undo', 'Undo restores the bottle arrangement, move count and score.', () => {
    game.phase = 'playing';
    game.advance(POUR_TIME);
    return game.moves === 1 && game.score > 0 && game.undo() &&
      game.moves === 0 && game.score === 0 && game.bottles[0].join('') === 'PPRR';
  });
  check('finish', 'Three legal pours clear the opening stage and award the finish bonus.', () => {
    for (const [from, to] of [[0, 2], [1, 0], [2, 1]]) {
      if (!game.pour(from, to)) return false;
      game.advance(POUR_TIME);
    }
    return game.phase === 'victory' && game.score >= POINTS.finish && isSolved(game.bottles);
  });
  check('dead end', 'Only moving an entire single-color flask into another empty flask cannot unblock a board.', () =>
    !hasMove([['P', 'R'], ['R', 'P']]) &&
    !hasMove([['P'], []]) && hasMove([['P', 'R'], []]));
  return checks;
}
