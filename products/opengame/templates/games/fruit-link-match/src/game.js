import { COMBO_WINDOW, DIRECTIONS, FRUITS, STAGES } from './config.js';

// Keep one empty cell around every edge so links can wrap outside the board.
export function findPath(board, start, end) {
  const height = board.length;
  const width = board[0].length;
  const clear = (x, y) => x >= 0 && x < width && y >= 0 && y < height &&
    (board[y][x] === null || (x === end.x && y === end.y));
  const queue = [{ ...start, direction: -1, turns: 0, previous: null }];
  const seen = new Map();

  for (let i = 0; i < queue.length; i++) {
    const point = queue[i];
    for (let direction = 0; direction < DIRECTIONS.length; direction++) {
      if (point.direction >= 0 && (direction + 2) % 4 === point.direction) continue;
      const turns = point.turns + Number(point.direction >= 0 && direction !== point.direction);
      const [dx, dy] = DIRECTIONS[direction];
      const x = point.x + dx;
      const y = point.y + dy;
      if (turns > 2 || !clear(x, y)) continue;

      const next = { x, y, direction, turns, previous: point };
      if (x === end.x && y === end.y) {
        const path = [{ x, y }];
        for (let step = next; step.previous; step = step.previous) {
          const previous = step.previous;
          if (step.direction !== previous.direction) path.push({ x: previous.x, y: previous.y });
        }
        return path.reverse();
      }

      const visit = (y * width + x) * 4 + direction;
      if ((seen.get(visit) ?? Infinity) <= turns) continue;
      seen.set(visit, turns);
      queue.push(next);
    }
  }
  return null;
}

const same = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;

function occupied(board) {
  return board.flatMap((row, y) => row.flatMap((fruit, x) =>
    fruit === null ? [] : [{ x, y }]));
}

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function availablePair(board) {
  const cells = occupied(board);
  for (const [index, a] of cells.entries()) {
    for (let i = index + 1; i < cells.length; i++) {
      const b = cells[i];
      if (board[a.y][a.x] === board[b.y][b.x] && findPath(board, a, b)) return [a, b];
    }
  }
  return null;
}

// Assign fruits in a legal removal order. Any nonempty even layout has a
// removable geometric pair on its upper edge or along a single column.
function deal(board, fruits, random) {
  const remaining = board.map(row => [...row]);
  for (const fruit of shuffle(fruits, random)) {
    const cells = shuffle(occupied(remaining), random);
    let pair;
    for (let i = 0; i < cells.length && !pair; i++) {
      const a = cells[i];
      for (let j = i + 1; j < cells.length; j++) {
        const b = cells[j];
        if (findPath(remaining, a, b)) {
          pair = [a, b];
          break;
        }
      }
    }
    for (const { x, y } of pair) {
      board[y][x] = fruit;
      remaining[y][x] = null;
    }
  }
}

function build(stage, random) {
  const width = stage.rows[0].length + 2;
  const board = [
    Array(width).fill(null),
    ...stage.rows.map(row => [null, ...Array.from(row, cell => cell === '#' ? 0 : null), null]),
    Array(width).fill(null),
  ];
  const fruits = Array.from({ length: occupied(board).length / 2 }, (_, i) => i % stage.kinds);
  deal(board, fruits, random);
  return board;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.stageIndex = 0;
    this.phase = 'title';
    this.best = 0;
    this.score = 0;
    this.tick = 0;
    this.events = [];
  }

  get stage() { return STAGES[this.stageIndex]; }

  start(index = this.stageIndex, score = 0) {
    this.stageIndex = index;
    this.board = build(this.stage, this.random);
    this.time = this.stage.seconds;
    this.hints = this.stage.hints;
    this.score = score;
    this.left = occupied(this.board).length / 2;
    this.combo = 0;
    this.comboUntil = 0;
    this.selected = null;
    this.highlight = null;
    this.events = [];
    this.phase = 'playing';
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time = Math.max(0, this.time - dt);
    if (this.highlight && this.time <= this.highlight.until) this.highlight = null;
    if (this.time < this.comboUntil) this.combo = 0;
    if (this.time === 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }

  action(action) {
    const request = typeof action === 'string' ? { type: action } : action;
    switch (request?.type) {
      case 'start': {
        if (this.phase !== 'title') return false;
        if (request.level !== undefined && !this.select(request.level)) return false;
        this.start();
        return true;
      }
      case 'select_stage': return this.select(request.level);
      case 'restart': this.start(); return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory') return false;
        if (this.stageIndex === STAGES.length - 1) return this.action('title');
        this.start(this.stageIndex + 1, this.score);
        return true;
      case 'title':
        this.phase = 'title';
        this.events = [];
        return true;
      case 'hint': return this.hint();
      case 'tap': return this.tap(request.x, request.y);
      default: return false;
    }
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
    this.stageIndex = level - 1;
    return true;
  }

  hint() {
    if (this.phase !== 'playing' || !this.hints || this.highlight) return false;
    const pair = availablePair(this.board);
    if (!pair) return false;
    this.hints--;
    this.highlight = { pair, until: this.time - 2.5 };
    this.events.push({ type: 'hint' });
    return true;
  }

  tap(x, y) {
    if (this.phase !== 'playing' || !Number.isInteger(x) || !Number.isInteger(y)) return false;
    const point = { x: x + 1, y: y + 1 };
    const fruit = this.board[point.y]?.[point.x];
    if (fruit == null) return false;

    const previous = this.selected;
    if (same(previous, point)) {
      this.selected = null;
      return true;
    }
    this.selected = point;
    if (!previous) {
      this.events.push({ type: 'pick', fruit });
      return true;
    }
    const path = this.board[previous.y][previous.x] === fruit && findPath(this.board, previous, point);
    if (!path) {
      this.events.push({ type: 'miss', point });
      return true;
    }

    this.selected = null;
    this.highlight = null;
    this.board[previous.y][previous.x] = this.board[point.y][point.x] = null;
    this.combo++;
    this.comboUntil = this.time - COMBO_WINDOW;
    const points = 120 + Math.min(this.combo - 1, 5) * 45 + (path.length - 2) * 15;
    this.score += points;
    this.left--;
    this.events.push({ type: 'match', path, fruit, points, combo: this.combo });

    if (this.left === 0) {
      this.score += Math.ceil(this.time) * 10;
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    } else if (!availablePair(this.board)) {
      const fruitCounts = Array(FRUITS.length).fill(0);
      for (const cell of occupied(this.board)) fruitCounts[this.board[cell.y][cell.x]]++;
      deal(this.board, fruitCounts.flatMap((count, kind) => Array(count / 2).fill(kind)), this.random);
      this.events.push({ type: 'shuffle' });
    }
    this.best = Math.max(this.best, this.score);
    return true;
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  };
  const fresh = () => {
    let seed = 397;
    return new Game(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    });
  };
  check('straightLink', 'Adjacent fruit connects in a single segment.', () =>
    findPath([[0, 0]], { x: 0, y: 0 }, { x: 1, y: 0 }).length === 2);
  check('rimLink', 'A blocked row can be linked around its outside edge.', () =>
    findPath([[null, null, null], [0, 1, 0]], { x: 0, y: 1 }, { x: 2, y: 1 }).length === 4);
  check('turnLimit', 'A corridor that requires three bends is rejected.', () =>
    findPath([[0, null, 1, 1], [1, null, null, null], [1, 1, 1, 0]], { x: 0, y: 0 }, { x: 3, y: 2 }) === null);
  check('validStages', 'Every layout has an even crop and clears through legal taps.', () => {
    const game = fresh();
    return STAGES.every((stage, index) => {
      if (!stage.rows.every(row => row.length === stage.rows[0].length)) return false;
      game.start(index);
      const limit = game.left;
      for (let move = 0; move < limit; move++) {
        const pair = availablePair(game.board);
        if (!pair) return false;
        for (const { x, y } of pair) game.tap(x - 1, y - 1);
      }
      return game.phase === 'victory';
    });
  });
  check('clock', 'Only active updates advance ticks, and expiry triggers loss.', () => {
    const game = fresh();
    game.update(1);
    game.action('start');
    game.update(1);
    game.action('pause');
    game.update(20);
    if (game.tick !== 1 || game.time !== game.stage.seconds - 1) return false;
    game.action('resume');
    game.update(game.time);
    return game.phase === 'gameover' && game.tick === 2;
  });
  check('hintAndScore', 'A hint reveals a legal pair and matching it awards points.', () => {
    const game = fresh();
    game.action('start');
    const hints = game.hints;
    if (!game.action('hint') || game.hints !== hints - 1 || game.action('hint')) return false;
    for (const { x, y } of game.highlight.pair) game.tap(x - 1, y - 1);
    return game.score >= 120 && game.combo === 1 && game.highlight === null;
  });
  check('progression', 'Clearing a stage unlocks Next, carries score, and can be restarted.', () => {
    const game = fresh();
    game.action('start');
    if (game.action('next_level')) return false;
    while (game.left) {
      for (const { x, y } of availablePair(game.board)) game.tap(x - 1, y - 1);
    }
    const score = game.score;
    return game.action('next_level') && game.stageIndex === 1 && game.score === score &&
      game.action('restart') && game.score === 0 && game.phase === 'playing';
  });
  return checks;
}
