import { FIELD, RULES, STAGES } from './config.js';

const { rows, cols } = FIELD;

export class CandyGame {
  constructor() {
    this.reset(0, 'title');
  }

  reset(stage, phase = 'playing') {
    this.stage = stage;
    this.phase = phase;
    this.score = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.cleared = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.lastClear = -Infinity;
    this.waves = 0;
    this.timeToDrop = this.level.interval;
    this.events = [];
    this.seed = (stage + 1) * 95131;
    this.nextId = 0;
    this.board = Array.from({ length: rows }, () => Array(cols).fill(null));

    this.level.opening.forEach((line, index) => {
      const row = rows - this.level.opening.length + index;
      [...line].forEach((color, col) => {
        if (color !== '.') this.board[row][col] = this.makeCandy(Number(color), row);
      });
    });
    this.compact();
    for (const line of this.board) {
      for (const candy of line) {
        if (candy) candy.motion = RULES.animationTime;
      }
    }
    this.incoming = this.planWave();
  }

  get level() {
    return STAGES[this.stage];
  }

  makeCandy(color, row) {
    return { id: this.nextId++, color, from: row, motion: RULES.animationTime };
  }

  random(limit) {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return Math.floor((this.seed / 4294967296) * limit);
  }

  planWave() {
    const first = this.random(cols - 1);
    const color = this.random(this.level.colors);
    const wave = [{ col: first, color }, { col: first + 1, color }];
    const available = Array.from({ length: cols }, (_, col) => col)
      .filter((col) => col !== first && col !== first + 1);

    while (wave.length < this.level.batch) {
      const [col] = available.splice(this.random(available.length), 1);
      const top = this.board.find((line) => line[col])?.[col];
      wave.push({ col, color: top && this.random(3) !== 0 ? top.color : this.random(this.level.colors) });
    }
    return wave.sort((a, b) => a.col - b.col);
  }

  groupAt(row, col) {
    const candy = this.board[row]?.[col];
    if (!candy) return [];

    const group = [{ row, col }];
    const seen = new Set([row * cols + col]);
    for (const cell of group) {
      const { row: r, col: c } = cell;
      for (const [y, x] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        const index = y * cols + x;
        if (this.board[y]?.[x]?.color === candy.color && !seen.has(index)) {
          seen.add(index);
          group.push({ row: y, col: x });
        }
      }
    }
    return group;
  }

  bestGroup() {
    let best = [];
    const visited = new Set();
    for (let row = rows - 1; row >= 0; row--) {
      for (let col = 0; col < cols; col++) {
        if (!this.board[row][col] || visited.has(row * cols + col)) continue;
        const group = this.groupAt(row, col);
        for (const cell of group) visited.add(cell.row * cols + cell.col);
        if (group.length > best.length) best = group;
      }
    }
    return best;
  }

  compact() {
    for (let col = 0; col < cols; col++) {
      let target = rows - 1;
      for (let row = rows - 1; row >= 0; row--) {
        const candy = this.board[row][col];
        if (!candy) continue;
        if (row !== target) {
          const progress = Math.min(1, candy.motion / RULES.animationTime);
          candy.from = row + (candy.from - row) * (1 - progress) ** 3;
          candy.motion = 0;
          this.board[row][col] = null;
          this.board[target][col] = candy;
        }
        target--;
      }
    }
  }

  match(row, col) {
    if (this.phase !== 'playing') return false;
    const group = this.groupAt(row, col);
    if (group.length < RULES.minGroup) {
      if (group.length) this.events.push({ type: 'miss', row, col });
      return false;
    }

    const color = this.board[row][col].color;
    const count = group.length;
    this.streak = this.elapsed - this.lastClear <= RULES.streakWindow
      ? Math.min(RULES.maxStreak, this.streak + 1) : 1;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    this.lastClear = this.elapsed;
    const points = count * (10 + (count - 2) * 5) + (this.streak - 1) * 10;
    this.score += points;
    this.cleared += count;
    const pieces = group.map(({ row: y, col: x }) => {
      const candy = this.board[y][x];
      const progress = Math.min(1, candy.motion / RULES.animationTime);
      this.board[y][x] = null;
      return { row: y + (candy.from - y) * (1 - progress) ** 3, col: x };
    });
    this.compact();
    this.events.push({ type: 'match', pieces, color, points, streak: this.streak, row, col });
    if (this.score >= this.level.goal) {
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
    }
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.stepLimit);
    this.tick++;
    this.elapsed += dt;
    this.timeToDrop -= dt;
    for (const line of this.board) {
      for (const candy of line) {
        if (candy && candy.motion < RULES.animationTime) candy.motion += dt;
      }
    }
    if (this.timeToDrop > 0) return;

    if (this.incoming.some(({ col }) => this.board[0][col])) {
      this.phase = 'gameover';
      this.events.push({ type: 'gameover' });
      return;
    }
    for (const { col, color } of this.incoming) {
      let row = rows - 1;
      while (this.board[row][col]) row--;
      this.board[row][col] = { ...this.makeCandy(color, -1), motion: 0 };
    }
    this.waves++;
    this.timeToDrop += this.level.interval;
    this.incoming = this.planWave();
    this.events.push({ type: 'drop' });
  }

  takeEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const checks = {
    stageOpenings() {
      const valid = STAGES.every((stage, index) => {
        const game = new CandyGame();
        game.reset(index);
        return stage.opening.length <= rows &&
          stage.opening.every((row) => row.length === cols && [...row].every((v) => v === '.' || Number(v) < stage.colors)) &&
          game.bestGroup().length >= RULES.minGroup;
      });
      return STAGES.length === 10 && valid;
    },
    orthogonalMatches() {
      const game = new CandyGame();
      game.reset(0);
      game.board = Array.from({ length: rows }, () => Array(cols).fill(null));
      for (const [r, c] of [[0, 0], [0, 1], [1, 1], [2, 2]]) game.board[r][c] = game.makeCandy(0, r);
      return game.groupAt(0, 0).length === 3 && game.groupAt(2, 2).length === 1 && !game.match(2, 2);
    },
    gravityAndPoints() {
      const game = new CandyGame();
      game.reset(0);
      const group = game.bestGroup();
      const before = game.board.flat().filter(Boolean).length;
      if (!game.match(group[0].row, group[0].col)) return false;
      const packed = game.board.every((line, row) =>
        row === rows - 1 || line.every((candy, col) => !candy || game.board[row + 1][col]));
      return packed && game.cleared === group.length && game.score > 0 &&
        game.board.flat().filter(Boolean).length === before - group.length;
    },
    previewedDrops() {
      const game = new CandyGame();
      game.reset(0);
      const before = game.board.flat().filter(Boolean).length;
      const wave = game.incoming;
      const landings = wave.map(({ col }) => game.board.filter((line) => !line[col]).length - 1);
      game.timeToDrop = 0.01;
      game.step(0.02);
      return game.waves === 1 && game.board.flat().filter(Boolean).length === before + wave.length &&
        wave.every(({ col, color }, index) => game.board[landings[index]][col]?.color === color);
    },
    liveClockAndPause() {
      const game = new CandyGame();
      game.step(1);
      if (game.tick !== 0) return false;
      game.reset(0);
      game.step(1);
      game.phase = 'paused';
      game.step(1);
      return game.tick === 1 && game.elapsed === RULES.stepLimit;
    },
    goalEndsStage() {
      const game = new CandyGame();
      game.reset(0);
      const [cell] = game.bestGroup();
      game.score = game.level.goal - 1;
      return game.match(cell.row, cell.col) && game.phase === 'victory' && !game.match(cell.row, cell.col);
    },
    fullColumnEndsStage() {
      const game = new CandyGame();
      game.reset(0);
      const col = game.incoming[0].col;
      for (let row = 0; row < rows; row++) game.board[row][col] = game.makeCandy(0, row);
      const before = game.board.flat().filter(Boolean).length;
      game.timeToDrop = 0.01;
      game.step(0.02);
      return game.phase === 'gameover' && game.waves === 0 && game.board.flat().filter(Boolean).length === before;
    },
  };

  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Verified' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
