import { DIRECTIONS, LEVELS, RULES } from './config.js';

export class Game {
  constructor() {
    this.tick = 0;
    this.load();
  }

  load(level = 0, phase = 'title') {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.phase = phase;
    this.rows = LEVELS[level].rows;
    this.width = Math.max(...this.rows.map(row => row.length));
    this.height = this.rows.length;
    this.walls = new Set();
    this.floor = new Set();
    this.goals = new Set();
    this.crates = [];
    this.history = [];
    this.moves = 0;
    this.pushes = 0;
    this.combo = 0;
    this.elapsed = 0;
    this.facing = 'down';
    this.rows.forEach((row, y) => {
      Array.from(row).forEach((tile, x) => {
        const cell = x + y * this.width;
        if (tile === '#') this.walls.add(cell);
        else if (tile !== '_') this.floor.add(cell);
        if (tile === '.' || tile === '*') this.goals.add(cell);
        if (tile === '$' || tile === '*') this.crates.push(cell);
        if (tile === '@') this.player = cell;
      });
    });
    return true;
  }

  get placed() {
    return this.crates.filter(cell => this.goals.has(cell)).length;
  }

  get score() {
    return this.placed * RULES.placementPoints + (this.phase === 'victory' ? RULES.clearPoints : 0);
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.elapsed += dt;
  }

  move(direction) {
    if (this.phase !== 'playing' || !Object.hasOwn(DIRECTIONS, direction)) return;
    const [x, y] = DIRECTIONS[direction];
    const offset = x + y * this.width;
    const next = this.player + offset;
    const index = this.crates.indexOf(next);
    const beyond = next + offset;
    const facing = this.facing;
    this.facing = direction;

    if (!this.floor.has(next) || (index >= 0 && (!this.floor.has(beyond) || this.crates.includes(beyond)))) {
      return { type: 'bump', direction, cell: next };
    }

    this.history.push({
      player: this.player, crates: this.crates.slice(), moves: this.moves,
      pushes: this.pushes, combo: this.combo, facing,
    });
    this.player = next;
    this.moves += 1;
    if (index < 0) return { type: 'step', cell: next };

    this.crates[index] = beyond;
    this.pushes += 1;
    const docked = this.goals.has(beyond) && !this.goals.has(next);
    if (docked) this.combo += 1;
    else this.combo = 0;
    if (this.placed === this.goals.size) this.phase = 'victory';
    return { type: docked ? 'dock' : 'push', cell: beyond, combo: this.combo };
  }

  undo() {
    if (this.phase !== 'playing' && this.phase !== 'victory') return false;
    const previous = this.history.pop();
    if (!previous) return false;
    Object.assign(this, previous, { phase: 'playing' });
    return true;
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, verify) {
    try {
      tests[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  check('Stage layouts', 'Every stage has one worker, a closed perimeter and matching crate and dock counts.', () =>
    LEVELS.every(({ rows }, index) => {
      const game = new Game();
      game.load(index);
      return rows.join('').split('@').length === 2 && game.crates.length > 0 &&
        game.crates.length === game.goals.size && [...game.floor].every(cell => {
          const x = cell % game.width;
          return x > 0 && x < game.width - 1 && [-1, 1, -game.width, game.width].every(offset =>
            game.floor.has(cell + offset) || game.walls.has(cell + offset));
        });
    }));
  check('Wall collision', 'Walking into a wall leaves position and moves unchanged.', () => {
    const game = new Game();
    game.load(0, 'playing');
    game.move('up');
    const position = game.player;
    return game.move('up').type === 'bump' && game.player === position && game.moves === 1;
  });
  check('Blocked crates', 'Two touching crates cannot be pushed as a pair.', () => {
    const game = new Game();
    game.load(0, 'playing');
    game.crates.push(game.player + 2);
    return game.move('right').type === 'bump' && game.pushes === 0;
  });
  check('Dock and victory', 'The last dock credits points and completes the stage.', () => {
    const game = new Game();
    game.load(0, 'playing');
    return game.move('right').type === 'dock' && game.placed === 1 && game.phase === 'victory' && game.score === 350;
  });
  check('Undo', 'Undo restores worker, crates, score and playable phase.', () => {
    const game = new Game();
    game.load(0, 'playing');
    const position = game.player;
    game.move('right');
    return game.undo() && game.player === position && game.moves === 0 &&
      game.pushes === 0 && game.score === 0 && game.phase === 'playing';
  });
  check('Simulation clock', 'Only active simulation steps advance time and ticks.', () => {
    const game = new Game();
    game.update(0.02);
    game.load(0, 'playing');
    game.update(0.02);
    game.phase = 'paused';
    game.update(0.02);
    return game.elapsed === 0.02 && game.tick === 1;
  });
  return tests;
}
