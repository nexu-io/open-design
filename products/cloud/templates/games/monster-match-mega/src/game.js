import { LEVELS, RULES } from './config.js';

const steps = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const same = (a, b) => a && b && a.x === b.x && a.y === b.y;
const adjacent = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;

export function groupAt(board, origin) {
  const color = board[origin.y]?.[origin.x]?.color;
  if (color == null) return [];
  const group = [origin];
  const seen = new Set([origin.y * board[0].length + origin.x]);
  for (const { x, y } of group) {
    for (const [dx, dy] of steps) {
      const cell = { x: x + dx, y: y + dy };
      const id = cell.y * board[0].length + cell.x;
      if (board[cell.y]?.[cell.x]?.color !== color || seen.has(id)) continue;
      seen.add(id);
      group.push(cell);
    }
  }
  return group;
}

export function linkPath(board, a, b) {
  if (same(a, b) || !board[a.y]?.[a.x] || board[a.y][a.x].color !== board[b.y]?.[b.x]?.color) return null;
  const width = board[0].length;
  const height = board.length;
  const queue = [{ ...a, direction: -1, turns: 0, path: [a] }];
  const seen = new Map();
  for (const node of queue) {
    for (let direction = 0; direction < steps.length; direction++) {
      const [dx, dy] = steps[direction];
      const x = node.x + dx;
      const y = node.y + dy;
      const turns = node.turns + Number(node.direction >= 0 && node.direction !== direction);
      if (x < -1 || y < -1 || x > width || y > height || turns > 2 || same(a, { x, y })) continue;
      const path = [...node.path, { x, y }];
      if (same(b, { x, y })) return path;
      const id = ((y + 1) * (width + 2) + x + 1) * 4 + direction;
      if (board[y]?.[x] || (seen.get(id) ?? 3) <= turns) continue;
      seen.set(id, turns);
      queue.push({ x, y, direction, turns, path });
    }
  }
  return null;
}

export function findMatches(board) {
  const matches = new Map();
  const height = board.length;
  const width = board[0].length;
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    board.forEach((row, y) => row.forEach((tile, x) => {
      if (!tile || board[y - dy]?.[x - dx]?.color === tile.color) return;
      let length = 1;
      while (board[y + dy * length]?.[x + dx * length]?.color === tile.color) length++;
      if (length < 3) return;
      for (let i = 0; i < length; i++) {
        const cell = { x: x + dx * i, y: y + dy * i };
        matches.set(cell.y * width + cell.x, cell);
      }
    }));
  }
  return Array.from(matches.values());
}

function exchange(board, a, b) {
  [board[a.y][a.x], board[b.y][b.x]] = [board[b.y][b.x], board[a.y][a.x]];
}

export function legalMove(board, mode) {
  const cells = board.flatMap((row, y) => row.flatMap((tile, x) => tile ? [{ x, y }] : []));
  if (mode === 'pop') {
    const seen = new Set();
    const width = board[0].length;
    let best = [];
    for (const cell of cells) {
      if (seen.has(cell.y * width + cell.x)) continue;
      const group = groupAt(board, cell);
      for (const point of group) seen.add(point.y * width + point.x);
      if (group.length > best.length) best = group;
    }
    return best.length > 1 ? [best[0]] : null;
  }
  for (let i = 0; i < cells.length; i++) {
    const a = cells[i];
    if (mode === 'link') {
      for (const b of cells.slice(i + 1)) if (linkPath(board, a, b)) return [a, b];
    }
    if (mode === 'classic') {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const b = { x: a.x + dx, y: a.y + dy };
        if (!board[b.y]?.[b.x]) continue;
        exchange(board, a, b);
        const matches = findMatches(board);
        exchange(board, a, b);
        if (matches.length) return [a, b];
      }
    }
  }
  return null;
}

export class ArcadeGame {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    if (!LEVELS[index] || !Number.isInteger(index)) return false;
    this.index = index;
    this.stage = LEVELS[index];
    this.phase = phase;
    this.score = this.progress = this.combo = this.bestCombo = this.time = 0;
    this.lastClear = -Infinity;
    this.moves = this.stage.moves;
    this.randomState = 8191 + index * 7919;
    this.sequence = 0;
    this.events.length = 0;
    this.selection = this.pending = this.reason = null;
    this.board = this.stage.grid.map(row => Array.from(row, color => color === '.' ? null : this.tile(Number(color))));
    this.hint = legalMove(this.board, this.stage.mode);
    return true;
  }

  tile(color) {
    return { color, id: ++this.sequence };
  }

  randomColor() {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return ((this.randomState % 65536) * this.stage.colors) >>> 16;
  }

  input(from, to) {
    if (this.phase !== 'playing' || this.pending || !this.board[from.y]?.[from.x]) return false;
    const mode = this.stage.mode;
    if (mode === 'pop') {
      const group = groupAt(this.board, from);
      if (group.length < 2) return this.reject(from);
      this.moves--;
      this.clear(group);
      this.drop();
      this.checkEnd();
      return true;
    }

    if (to && !this.board[to.y]?.[to.x]) return this.reject(from);
    const a = to ? from : this.selection;
    const b = to ?? from;
    if (same(a, b)) {
      this.selection = null;
      return true;
    }
    if (!a || (mode === 'classic' && !to && !adjacent(a, b))) {
      this.selection = b;
      this.events.push({ type: 'select' });
      return true;
    }
    this.selection = null;
    if (mode === 'link') {
      const path = linkPath(this.board, a, b);
      if (!path) {
        this.selection = b;
        return this.reject(b);
      }
      this.moves--;
      this.clear([a, b], path);
      this.checkEnd();
      return true;
    }

    if (!adjacent(a, b)) return this.reject(b);
    exchange(this.board, a, b);
    const matches = findMatches(this.board);
    if (!matches.length) {
      exchange(this.board, a, b);
      return this.reject(b);
    }
    this.moves--;
    this.cascade(matches);
    return true;
  }

  reject(cell) {
    this.events.push({ type: 'reject', cell });
    return false;
  }

  clear(cells, path) {
    this.combo = this.time - this.lastClear <= RULES.comboWindow ? Math.min(this.combo + 1, RULES.maxCombo) : 1;
    this.lastClear = this.time;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const bonus = this.stage.mode === 'pop' ? Math.max(0, cells.length - 2) * 50 : 0;
    const points = (cells.length * RULES.pointsPerTile + bonus) * this.combo;
    const tiles = cells.map(cell => ({ ...cell, color: this.board[cell.y][cell.x].color }));
    for (const { x, y } of cells) this.board[y][x] = null;
    this.score += points;
    this.progress += this.stage.mode === 'link' ? 1 : cells.length;
    this.events.push({ type: 'clear', tiles, path, points, combo: this.combo, mode: this.stage.mode });
  }

  drop() {
    const height = this.board.length;
    const fresh = [];
    for (let x = 0; x < this.board[0].length; x++) {
      let target = height - 1;
      for (let y = target; y >= 0; y--) {
        if (this.board[y][x]) this.board[target--][x] = this.board[y][x];
      }
      const rise = target + 1;
      for (; target >= 0; target--) {
        const tile = this.stage.mode === 'classic' ? this.tile(this.randomColor()) : null;
        this.board[target][x] = tile;
        if (tile) fresh.push({ id: tile.id, x, y: target - rise });
      }
    }
    if (fresh.length) this.events.push({ type: 'refill', fresh });
    if (this.stage.mode !== 'pop') return;
    let target = 0;
    for (let x = 0; x < this.board[0].length; x++) {
      if (!this.board[height - 1][x]) continue;
      for (const row of this.board) row[target] = row[x];
      target++;
    }
    for (const row of this.board) row.fill(null, target);
  }

  cascade(matches) {
    this.clear(matches);
    this.pending = this.time + RULES.cascadeDelay;
  }

  checkEnd() {
    if (this.progress >= this.stage.goal) {
      this.finish('win', 'Goal reached');
      return;
    }
    this.hint = legalMove(this.board, this.stage.mode);
    if (this.moves <= 0) this.finish('loss', 'Out of moves');
    else if (!this.hint) this.finish('loss', this.stage.mode === 'link' ? 'No open pairs' : 'No matches left');
  }

  finish(phase, reason) {
    this.phase = phase;
    this.reason = reason;
    this.events.push({ type: phase });
  }

  get activeCombo() {
    return this.time - this.lastClear <= RULES.comboWindow ? this.combo : 0;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time += dt;
    if (!this.pending || this.time < this.pending) return;
    this.pending = null;
    this.drop();
    const matches = findMatches(this.board);
    if (matches.length) this.cascade(matches);
    else this.checkEnd();
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: detail + ' ' + error.message };
    }
  };
  check('popScoring', 'A four-tile group awards 500 points, drops tiles, and costs one move.', () => {
    const game = new ArcadeGame();
    game.load(0);
    const before = game.board[0][0].id;
    return game.input({ x: 0, y: 0 }) && game.score === 500 && game.progress === 4 &&
      game.moves === 9 && game.board[0][0] === null &&
      !game.board.some(row => row.some(tile => tile?.id === before));
  });
  check('connectTurns', 'A matching edge pair can route around a blocker in two turns. Different colors cannot link.', () => {
    const board = [[0, 1, 0], [2, 2, 2]].map(row => row.map(color => ({ color })));
    const a = { x: 0, y: 0 };
    const path = linkPath(board, a, { x: 2, y: 0 });
    return path?.length === 5 && path.some(p => p.y === -1) && !linkPath(board, a, { x: 1, y: 0 });
  });
  check('classicSwap', 'An invalid swap preserves the board and move count. A valid swap clears a line and refills.', () => {
    const game = new ArcadeGame();
    game.load(6);
    const snapshot = JSON.stringify(game.board);
    if (game.input({ x: 0, y: 0 }, { x: 1, y: 0 }) || JSON.stringify(game.board) !== snapshot || game.moves !== 12) return false;
    if (!game.input(...game.hint)) return false;
    for (let i = 0; i < 120 && game.pending; i++) game.update(RULES.frameLimit);
    return game.moves === 11 && game.progress >= 3 && !game.pending && game.board.every(row => row.every(Boolean));
  });
  check('comboClock', 'Quick clears add a multiplier that expires when the simulation advances past the combo window.', () => {
    const game = new ArcadeGame();
    game.load(0);
    game.input(...game.hint);
    const first = game.score;
    game.input(...game.hint);
    if (game.combo !== 2 || game.score <= first) return false;
    for (let i = 0; i <= RULES.comboWindow / RULES.frameLimit; i++) game.update(RULES.frameLimit);
    game.input(...game.hint);
    return game.combo === 1 && game.bestCombo === 2;
  });
  check('terminalStates', 'The last move wins if the goal is reached, otherwise it loses. Terminal input is ignored.', () => {
    const game = new ArcadeGame();
    game.load(0);
    game.moves = 1;
    game.input(...game.hint);
    if (game.phase !== 'loss' || game.input({ x: 2, y: 1 })) return false;
    game.load(0);
    game.progress = game.stage.goal - 1;
    game.moves = 1;
    game.input(...game.hint);
    return game.phase === 'win' && game.moves === 0;
  });
  check('stageRoutes', 'All nine authored boards have a reproducible winning route within their move limits.', () =>
    LEVELS.every((stage, index) => {
      const game = new ArcadeGame();
      game.load(index);
      for (let turn = 0; turn < stage.moves && game.phase === 'playing'; turn++) {
        const move = game.hint;
        if (!move || !game.input(...move)) return false;
        for (let frame = 0; frame < 200 && game.pending; frame++) game.update(RULES.frameLimit);
        if (game.pending) return false;
      }
      return game.phase === 'win';
    })
  );
  return checks;
}
