import { FIELD, MODES, SCORING, SHAPES, TIMING } from './config.js';

const { columns, rows } = FIELD;
const blank = () => Array(columns).fill(null);
const clockwise = cells => cells.map(([x, y]) => [-y, x]);
const kicks = [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1], [-1, -1], [1, -1], [0, -2]];

export class BlockGame {
  constructor(emit = () => {}, random = Math.random) {
    this.emit = emit;
    this.random = random;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.stage = MODES[index];
    this.phase = phase;
    this.board = Array.from({ length: rows - this.stage.rows.length }, blank);
    this.board.push(...this.stage.rows.map(row => Array.from(row, cell => cell === '#' ? 'slag' : null)));
    this.queue = [...this.stage.opening];
    this.piece = null;
    this.score = this.lines = this.combo = this.bestCombo = this.quads = this.pieces = this.tick = 0;
    this.fallTime = this.lockTime = this.lockResets = 0;
    this.spawn();
  }

  get speedTier() {
    return this.stage.goal ? 1 : 1 + Math.floor(this.lines / 6);
  }

  spawn() {
    if (this.queue.length < 2) {
      const bag = Object.keys(SHAPES);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.queue.push(...bag);
    }
    const kind = this.queue.shift();
    this.piece = { kind, shape: SHAPES[kind], x: Math.floor((columns - 1) / 2), y: 1 };
    this.fallTime = this.lockTime = this.lockResets = 0;
    if (!this.fits(this.piece)) this.finish('gameover');
  }

  cells(piece = this.piece) {
    return piece.shape.map(([x, y]) => [x + piece.x, y + piece.y]);
  }

  fits(piece) {
    return piece.shape.every(([dx, dy]) => {
      const x = piece.x + dx;
      const y = piece.y + dy;
      return x >= 0 && x < columns && y < rows && (y < 0 || !this.board[y][x]);
    });
  }

  landingY() {
    const ghost = { ...this.piece };
    while (this.fits({ ...ghost, y: ghost.y + 1 })) ghost.y++;
    return ghost.y;
  }

  shift(dx) {
    return this.change(this.piece.shape, [[dx, 0]], 'shift');
  }

  rotate() {
    return this.change(clockwise(this.piece.shape), kicks, 'rotate');
  }

  change(shape, offsets, type) {
    const wasGrounded = !this.fits({ ...this.piece, y: this.piece.y + 1 });
    for (const [dx, dy] of offsets) {
      const candidate = { ...this.piece, shape, x: this.piece.x + dx, y: this.piece.y + dy };
      if (!this.fits(candidate)) continue;
      this.piece = candidate;
      if (wasGrounded && this.lockResets < TIMING.lockResets) {
        this.lockResets++;
        this.lockTime = 0;
      }
      this.emit({ type });
      return true;
    }
    return false;
  }

  descend() {
    const candidate = { ...this.piece, y: this.piece.y + 1 };
    if (!this.fits(candidate)) return false;
    this.piece = candidate;
    this.lockTime = 0;
    return true;
  }

  action(type) {
    if (this.phase !== 'playing') return false;
    if (type === 'left') return this.shift(-1);
    if (type === 'right') return this.shift(1);
    if (type === 'rotate') return this.rotate();
    if (type === 'soft_drop') {
      if (!this.descend()) return false;
      this.score += SCORING.softDrop;
      this.fallTime = 0;
      return true;
    }
    if (type !== 'hard_drop') return false;
    const from = this.piece.y;
    this.piece.y = this.landingY();
    this.score += (this.piece.y - from) * SCORING.hardDrop;
    this.emit({ type: 'drop', from, cells: this.cells(), kind: this.piece.kind });
    this.lock();
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.fallTime += dt;
    const interval = Math.max(0.08, this.stage.gravity * 0.82 ** (this.speedTier - 1));
    if (this.fallTime >= interval) {
      this.fallTime -= interval;
      if (this.descend()) return;
    }
    if (this.fits({ ...this.piece, y: this.piece.y + 1 })) return;
    this.lockTime += dt;
    if (this.lockTime >= TIMING.lock) this.lock();
  }

  lock() {
    const cells = this.cells();
    if (cells.some(([, y]) => y < 0)) {
      this.finish('gameover');
      return;
    }
    for (const [x, y] of cells) this.board[y][x] = this.piece.kind;
    this.pieces++;
    this.emit({ type: 'lock', cells, kind: this.piece.kind });
    const cleared = [];
    this.board = this.board.filter((row, y) => {
      if (!row.every(Boolean)) return true;
      cleared.push({ y, row });
      return false;
    });
    const count = cleared.length;
    if (count) {
      this.board.unshift(...Array.from({ length: count }, blank));
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      if (count >= 4) this.quads++;
      const gain = (SCORING.clears[Math.min(4, count)] + Math.max(0, count - 4) * SCORING.extraRow
        + (this.combo - 1) * SCORING.combo) * this.speedTier;
      this.lines += count;
      this.score += gain;
      this.emit({ type: 'clear', cleared, count, combo: this.combo, gain });
    } else {
      this.combo = 0;
    }
    if (this.stage.goal && this.lines >= this.stage.goal) {
      this.finish('victory');
    } else {
      this.spawn();
    }
  }

  finish(phase) {
    this.piece = null;
    this.phase = phase;
    this.emit({ type: phase });
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      const game = new BlockGame(undefined, () => 0.42);
      game.load(MODES.length - 1);
      checks[name] = { pass: Boolean(test(game)), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  check('stage_foundations', 'Every stage has a valid foundation and a playable opening.', game =>
    MODES.every((stage, index) => {
      game.load(index);
      return game.phase === 'playing' && game.board.length === rows &&
        game.board.every(row => row.length === columns && !row.every(Boolean));
    }));
  check('wall_rotation', 'The rail rotates away from the right wall when it turns horizontal.', game => {
    game.piece = { kind: 'rail', shape: clockwise(SHAPES.rail), x: columns - 1, y: 4 };
    return game.action('rotate') && game.fits(game.piece) && game.piece.x < columns - 1;
  });
  check('hard_drop', 'Hard drop places the ghost cells, scores distance, and spawns the preview.', game => {
    const cells = game.cells({ ...game.piece, y: game.landingY() });
    const kind = game.piece.kind;
    const next = game.queue[0];
    return game.action('hard_drop') && game.score > 0 && game.piece.kind === next &&
      cells.every(([x, y]) => game.board[y][x] === kind);
  });
  check('four_line_victory', 'The First Light well awards a four-line clear and completes the stage.', game => {
    game.load(0);
    game.action('rotate');
    for (let i = 0; i < 5; i++) game.action('right');
    game.action('hard_drop');
    return game.lines === 4 && game.quads === 1 && game.score >= 1100 && game.phase === 'victory';
  });
  check('combo_bonus', 'Consecutive clears earn a bonus and an empty placement resets the chain.', game => {
    const dropped = () => {
      game.board[rows - 1] = Array.from({ length: columns }, (_, x) => x < 3 ? null : 'slag');
      game.piece = { kind: 'beam', shape: SHAPES.beam, x: 1, y: rows - 1 };
      game.action('hard_drop');
    };
    dropped();
    dropped();
    const chained = game.score === 285 && game.combo === 2;
    game.action('hard_drop');
    return chained && game.combo === 0 && game.bestCombo === 2;
  });
  check('pause_clock', 'Only a playing update advances time and a grounded piece locks on schedule.', game => {
    game.piece.y = game.landingY();
    game.phase = 'paused';
    game.update(TIMING.lock);
    const frozen = game.tick === 0 && game.pieces === 0;
    game.phase = 'playing';
    game.update(TIMING.lock);
    return frozen && game.tick === 1 && game.pieces === 1;
  });
  check('top_out', 'A blocked spawn produces a loss and clears the active piece.', game => {
    game.board[1].fill('slag');
    game.spawn();
    return game.phase === 'gameover' && game.piece === null;
  });
  return checks;
}
