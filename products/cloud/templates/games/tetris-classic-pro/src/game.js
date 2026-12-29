import { FIELD, PIECES, RULES, STAGES } from './config.js';

const { columns, rows, lockTime, lockResets } = FIELD;
const kinds = Object.keys(PIECES);
const kicks = [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1], [-1, -1], [1, -1], [0, -2]];

export function cells(piece) {
  return piece.shape.flatMap((row, y) => [...row].flatMap((kind, x) => (
    kind === '.' ? [] : [{ x: piece.x + x, y: piece.y + y, kind }]
  )));
}

function makeBoard(pattern = []) {
  return Array.from({ length: rows }, (_, y) => [...(pattern[y - rows + pattern.length] ?? '.'.repeat(columns))]);
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.phase = 'title';
    this.mode = 'circuit';
    this.stage = 0;
    this.board = makeBoard();
    this.events = [];
    this.bag = [];
    this.piece = null;
    this.tick = this.score = this.lines = this.combo = this.prisms = this.elapsed = 0;
  }

  select(stage, mode) {
    this.stage = Math.min(STAGES.length - 1, Math.max(0, stage));
    this.mode = mode === 'endless' ? 'endless' : 'circuit';
  }

  get level() {
    return this.mode === 'endless' ? 1 + Math.floor(this.lines / RULES.linesPerRank) : this.stage + 1;
  }

  get goal() {
    return this.mode === 'endless' ? 0 : STAGES[this.stage].goal;
  }

  get gravity() {
    return this.mode === 'endless'
      ? Math.max(RULES.minGravity, RULES.endlessGravity * 0.86 ** (this.level - 1))
      : STAGES[this.stage].gravity;
  }

  draw() {
    if (!this.bag.length) {
      this.bag = [...kinds];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop();
  }

  start() {
    this.board = makeBoard(this.mode === 'circuit' ? STAGES[this.stage].rows : []);
    this.score = this.lines = this.combo = this.prisms = this.elapsed = 0;
    this.events = [{ type: 'start' }];
    this.bag = [];
    this.next = this.draw();
    this.phase = 'playing';
    this.spawn();
  }

  spawn() {
    const kind = this.next;
    const shape = PIECES[kind];
    this.next = this.draw();
    this.piece = { kind, shape, x: Math.floor((columns - shape.length) / 2), y: kind === 'I' ? -1 : 0 };
    this.fallTime = this.groundTime = this.resets = 0;
    this.softFalling = false;
    if (!this.fits(this.piece)) this.finish('gameover');
  }

  fits(piece) {
    return cells(piece).every(({ x, y }) => (
      x >= 0 && x < columns && y < rows && (y < 0 || this.board[y][x] === '.')
    ));
  }

  landing() {
    const piece = { ...this.piece };
    while (this.fits({ ...piece, y: piece.y + 1 })) piece.y++;
    return piece;
  }

  move(dx) {
    return this.place([{ ...this.piece, x: this.piece.x + dx }], 'move');
  }

  rotate(direction) {
    const { shape, x, y } = this.piece;
    if (this.piece.kind === 'O') return false;
    const n = shape.length;
    const rotated = shape.map((row, r) => [...row].map((_, c) => (
      direction > 0 ? shape[n - c - 1][r] : shape[c][n - r - 1]
    )).join(''));
    return this.place(kicks.map(([dx, dy]) => ({ ...this.piece, shape: rotated, x: x + dx, y: y + dy })), 'rotate');
  }

  place(candidates, type) {
    const target = candidates.find((piece) => this.fits(piece));
    if (!target) return false;
    if (this.groundTime > 0 && this.resets < lockResets) {
      this.groundTime = 0;
      this.resets++;
    }
    this.piece = target;
    this.events.push({ type });
    return true;
  }

  step(soft = false) {
    const target = { ...this.piece, y: this.piece.y + 1 };
    if (!this.fits(target)) return false;
    this.piece = target;
    if (soft) this.score++;
    return true;
  }

  drop() {
    const target = this.landing();
    this.score += (target.y - this.piece.y) * 2;
    this.piece = target;
    this.lock(true);
  }

  lock(hard = false) {
    const blocks = cells(this.piece);
    if (blocks.some(({ y }) => y < 0)) {
      this.finish('gameover');
      return;
    }

    for (const { x, y, kind } of blocks) this.board[y][x] = kind;
    const cleared = [];
    const remaining = this.board.filter((row, y) => {
      if (row.includes('.')) return true;
      cleared.push({ row, y });
      return false;
    });
    this.events.push({ type: 'lock', hard, blocks });

    if (cleared.length) {
      const count = cleared.length;
      this.combo++;
      const points = ([0, 120, 330, 620, 1100][count] + (this.combo - 1) * 90) * this.level;
      this.score += points;
      this.lines += count;
      if (count === 4) this.prisms++;
      this.board = Array.from({ length: count }, () => Array(columns).fill('.')).concat(remaining);
      this.events.push({ type: 'clear', cleared, points, combo: this.combo });
    } else {
      this.combo = 0;
    }

    if (this.goal && this.lines >= this.goal) this.finish('victory');
    else this.spawn();
  }

  finish(phase) {
    this.phase = phase;
    this.piece = null;
    this.events.push({ type: phase });
  }

  update(dt, soft = false) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (soft !== this.softFalling) {
      this.softFalling = soft;
      this.fallTime = 0;
    }
    const interval = soft ? RULES.softDrop : this.gravity;
    this.fallTime += dt;

    while (this.fallTime >= interval) {
      this.fallTime -= interval;
      if (!this.step(soft)) break;
    }

    if (!this.fits({ ...this.piece, y: this.piece.y + 1 })) {
      this.groundTime += dt;
      if (this.groundTime >= lockTime) this.lock();
    }
  }

  act(action) {
    switch (action) {
      case 'start':
        if (this.phase !== 'playing' && this.phase !== 'paused') this.start();
        return;
      case 'restart': this.start(); return;
      case 'pause': if (this.phase === 'playing') this.phase = 'paused'; return;
      case 'resume': if (this.phase === 'paused') this.phase = 'playing'; return;
      case 'next_level':
        if (this.mode === 'circuit' && this.stage < STAGES.length - 1) {
          this.select(this.stage + 1, this.mode);
          this.start();
        }
        return;
    }

    if (this.phase !== 'playing') return;
    switch (action) {
      case 'left': this.move(-1); break;
      case 'right': this.move(1); break;
      case 'rotate': this.rotate(1); break;
      case 'rotate_ccw': this.rotate(-1); break;
      case 'soft_drop': this.step(true); break;
      case 'drop': this.drop(); break;
    }
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const game = new Game(() => 0.31);
      results[name] = { pass: Boolean(test(game)), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('stageLayouts', 'All ten layouts fit the field and leave room to spawn.', (game) => (
    STAGES.length === 10 && STAGES.every(({ rows: pattern, goal, gravity }, index) => {
      game.select(index, 'circuit');
      game.start();
      return pattern.every((row) => row.length === columns && row.includes('.')) &&
        game.phase === 'playing' && game.goal === goal && game.gravity === gravity;
    })
  ));
  check('pieceBag', 'Each group of seven contains every piece once.', (game) => (
    [0, 1].every(() => new Set(Array.from({ length: 7 }, () => game.draw())).size === 7)
  ));
  check('wallRotation', 'A rotation with a wall kick stays inside the field.', (game) => {
    game.start();
    game.piece = { kind: 'T', shape: ['.T.', '.TT', '.T.'], x: -1, y: 2 };
    return game.rotate(1) && game.piece.x === 0 && game.fits(game.piece);
  });
  check('prismClear', 'A four-row drop scores, removes the rows, and completes the first stage.', (game) => {
    game.start();
    for (let y = rows - 4; y < rows; y++) game.board[y] = [...'IIII.IIII'];
    game.piece = { kind: 'I', shape: ['..I.', '..I.', '..I.', '..I.'], x: 2, y: 0 };
    game.drop();
    return game.phase === 'victory' && game.lines === 4 && game.prisms === 1 &&
      game.score > 1100 && game.board.every((row) => row.every((cell) => cell === '.'));
  });
  check('pauseAndTick', 'Only playing updates advance the tick and gravity.', (game) => {
    game.start();
    const y = game.piece.y;
    Array.from({ length: 60 }, () => game.update(1 / 60));
    game.act('pause');
    game.update(1);
    return game.tick === 60 && game.piece.y === y + 1 && game.phase === 'paused';
  });
  check('topOutRecovery', 'An obstructed spawn ends the run and restart resets the board.', (game) => {
    game.start();
    game.board[0].fill('T');
    game.spawn();
    if (game.phase !== 'gameover') return false;
    game.act('restart');
    return game.phase === 'playing' && game.board[0].every((cell) => cell === '.');
  });
  check('lockDelay', 'A grounded piece locks only after its lock delay.', (game) => {
    game.start();
    game.piece = game.landing();
    game.update(lockTime / 2);
    if (game.board.at(-1).some((cell) => cell !== '.')) return false;
    game.update(lockTime / 2 + 0.001);
    return game.board.at(-1).some((cell) => cell !== '.');
  });

  return results;
}
