import { ICONS, LEVELS, MODES, RULES } from './config.js';

const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const matchTiles = new Map([2, 3].map(size => [size,
  Object.freeze(Array.from({ length: ICONS.length }, (_, kind) => Object.freeze({ kind, size }))),
]));

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shuffled(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const next = Math.floor(random() * (i + 1));
    [copy[i], copy[next]] = [copy[next], copy[i]];
  }
  return copy;
}

export function findPath(stacks, width, height, from, to) {
  if (from === to || !stacks[from]?.length || !stacks[to]?.length) return null;
  const start = [from % width, Math.floor(from / width)];
  const target = [to % width, Math.floor(to / width)];
  const stride = width + 2;
  const visited = new Uint8Array(stride * (height + 2) * 4).fill(255);
  const queue = [{ x: start[0], y: start[1], direction: -1, turns: 0, bends: [start] }];
  for (let head = 0; head < queue.length; head++) {
    const { x, y, direction, turns, bends } = queue[head];
    for (let next = 0; next < 4; next++) {
      if (direction !== -1 && (next + 2) % 4 === direction) continue;
      const nx = x + STEPS[next][0];
      const ny = y + STEPS[next][1];
      const changed = direction !== -1 && next !== direction;
      const count = turns + Number(changed);
      if (nx < -1 || ny < -1 || nx > width || ny > height || count > RULES.turns) continue;
      const end = nx === target[0] && ny === target[1];
      if (!end && nx >= 0 && ny >= 0 && nx < width && ny < height && stacks[ny * width + nx].length) continue;
      const visit = ((ny + 1) * stride + nx + 1) * 4 + next;
      if (visited[visit] <= count) continue;
      visited[visit] = count;
      const corners = changed ? [...bends, [x, y]] : bends;
      if (end) return [...corners, target];
      queue.push({ x: nx, y: ny, direction: next, turns: count, bends: corners });
    }
  }
  return null;
}

function findChain(stacks, width, height, order, size, matches = () => true) {
  const linked = (a, b) => matches(a, b) && findPath(stacks, width, height, a, b);
  for (const start of order) {
    for (const next of order) {
      if (start === next || !linked(start, next)) continue;
      if (size === 2) return [start, next];
      const last = order.find(id => id !== start && id !== next && linked(next, id));
      if (last !== undefined) return [start, next, last];
    }
  }
  return null;
}

function layoutStacks(depths, width, height, groups, seed) {
  for (let attempt = 0; attempt < 48; attempt++) {
    const random = randomSource(seed + attempt * 827);
    const open = depths.map(depth => Array(depth).fill(true));
    const stacks = depths.map(() => []);
    const solution = [];
    for (const tile of groups) {
      const order = shuffled(open.flatMap((stack, id) => stack.length ? [id] : []), random);
      const chain = findChain(open, width, height, order, tile.size);
      if (!chain) break;
      for (const id of chain) {
        open[id].pop();
        stacks[id].unshift(tile);
      }
      solution.push(chain);
    }
    if (solution.length === groups.length) return { stacks, solution };
  }
  return null;
}

const boards = LEVELS.map(level => {
  const widths = level.rows.map(row => row.length);
  const width = widths[0];
  const height = widths.length;
  if (widths.some(length => length !== width)) throw new Error('Stage rows must have equal widths.');
  const depths = [...level.rows.join('')].map(value => value === '.' ? 0 : Number(value));
  const count = depths.reduce((sum, depth) => sum + depth, 0);
  const pairs = (count - level.trios * 3) / 2;
  if (!Number.isInteger(pairs) || pairs < 0) throw new Error(`Invalid tile count in ${level.name}.`);
  const random = randomSource(level.seed);
  const kinds = shuffled(Array.from({ length: level.kinds }, (_, i) => i), random);
  const groups = Array.from({ length: level.trios + pairs }, (_, index) =>
    matchTiles.get(index < level.trios ? 3 : 2)[kinds[index % kinds.length]]);
  const board = layoutStacks(depths, width, height, groups, level.seed);
  if (!board) throw new Error(`No valid board for ${level.name}.`);
  return { ...board, width, height, count };
});

export function createGame() {
  const game = {
    phase: 'title', result: null, level: 0, mode: 'cozy', score: 0, tick: 0,
    elapsed: 0, combo: 0, comboLeft: 0, bestCombo: 0, moves: 0, mixes: 0,
    hints: 0, selected: [], hint: [], events: [], blocked: false,
    get stage() { return LEVELS[this.level]; },
    get remainingSeconds() { return Math.max(0, this.stage.seconds - this.elapsed); },
    top(id) { return this.stacks[id]?.at(-1); },
    path(from, to) { return findPath(this.stacks, this.width, this.height, from, to); },
    load(level = this.level, phase = 'playing') {
      if (!Number.isInteger(level) || !boards[level]) return false;
      const board = boards[level];
      Object.assign(this, {
        phase, level, result: null, score: 0, elapsed: 0, combo: 0, comboLeft: 0,
        bestCombo: 0, moves: 0, mixes: 0, hints: 0, selected: [], hint: [], events: [],
        blocked: false, width: board.width, height: board.height, total: board.count,
        remaining: board.count, stacks: board.stacks.map(stack => [...stack]),
      });
      return true;
    },
    step(dt) {
      if (this.phase !== 'playing') return;
      this.tick++;
      this.elapsed += dt;
      this.comboLeft = Math.max(0, this.comboLeft - dt);
      if (!this.comboLeft) this.combo = 0;
      if (this.mode === 'rush' && this.remainingSeconds === 0) {
        this.phase = 'gameover';
        this.result = 'loss';
        this.events.push({ type: 'loss' });
      }
    },
    available() {
      const open = this.stacks.flatMap((stack, id) => stack.length ? [id] : []);
      for (const size of [2, 3]) {
        const order = open.filter(id => this.top(id).size === size);
        const chain = findChain(this.stacks, this.width, this.height, order, size,
          (a, b) => this.top(a).kind === this.top(b).kind);
        if (chain) return chain;
      }
      return [];
    },
    tap(id) {
      if (!Number.isInteger(id)) return false;
      const tile = this.top(id);
      if (this.phase !== 'playing' || !tile) return false;
      this.hint = [];
      const existing = this.selected.indexOf(id);
      if (existing >= 0) {
        this.selected = this.selected.slice(0, existing);
        this.events.push({ type: 'select', size: this.selected.length });
        return true;
      }
      const last = this.selected.at(-1);
      const previous = this.top(last);
      if (!previous) {
        this.selected = [id];
        this.events.push({ type: 'select', size: 1 });
        return true;
      }
      const matches = previous.kind === tile.kind && previous.size === tile.size;
      if (!matches || !this.path(last, id)) {
        this.selected = [id];
        this.events.push({ type: 'miss', id, blocked: matches });
        return true;
      }
      this.selected.push(id);
      if (this.selected.length < tile.size) {
        this.events.push({ type: 'select', size: this.selected.length });
        return true;
      }
      const ids = this.selected;
      const paths = ids.slice(1).map((next, index) => this.path(ids[index], next));
      for (const match of ids) this.stacks[match].pop();
      this.selected = [];
      this.remaining -= ids.length;
      this.moves++;
      this.combo = Math.min(RULES.comboCap, this.combo + 1);
      this.comboLeft = RULES.comboSeconds;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = tile.size * RULES.pointsPerTile * this.combo;
      this.score += points;
      this.events.push({ type: 'match', ids, paths, tile, points, combo: this.combo });
      if (this.remaining === 0) {
        this.phase = 'victory';
        this.result = 'win';
        this.events.push({ type: 'win' });
      } else {
        this.blocked = !this.available().length;
      }
      return true;
    },
    mix() {
      const counts = new Map();
      for (const tile of this.stacks.flat()) counts.set(tile, (counts.get(tile) || 0) + 1);
      const groups = [...counts].flatMap(([tile, count]) => Array(count / tile.size).fill(tile));
      groups.sort((a, b) => b.size - a.size);
      const depths = this.stacks.map(stack => stack.length);
      const seed = this.stage.seed + (this.mixes + 1) * 425;
      const board = layoutStacks(depths, this.width, this.height, groups, seed);
      if (!board) {
        // Compact the surviving stacks only when their shape cannot support the remaining groups.
        const compact = depths.map((_, id) => Math.floor((this.remaining + depths.length - id - 1) / depths.length));
        const compacted = layoutStacks(compact, this.width, this.height, groups, seed);
        if (!compacted) return false;
        this.stacks = compacted.stacks;
      } else {
        this.stacks = board.stacks;
      }
      Object.assign(this, { mixes: this.mixes + 1, selected: [], hint: [], blocked: false, combo: 0, comboLeft: 0 });
      this.events.push({ type: 'mix' });
      return true;
    },
    action(input) {
      const action = typeof input === 'string' ? { type: input } : input;
      switch (action?.type) {
        case 'start': {
          if (action.mode !== undefined && !Object.hasOwn(MODES, action.mode)) return false;
          if (!this.load(action.level ?? this.level)) return false;
          this.mode = action.mode ?? this.mode;
          return true;
        }
        case 'restart': return this.load();
        case 'title': return this.load(this.level, 'title');
        case 'select_level': return this.phase === 'title' && this.load(action.level, 'title');
        case 'select_mode':
          if (this.phase !== 'title' || !Object.hasOwn(MODES, action.mode)) return false;
          this.mode = action.mode;
          return true;
        case 'next_level': return this.phase === 'victory' && this.load(this.level + 1);
        case 'pause':
          if (this.phase !== 'playing') return false;
          this.phase = 'paused';
          return true;
        case 'resume':
          if (this.phase !== 'paused') return false;
          this.phase = 'playing';
          return true;
        case 'tap':
        case 'select':
          if (action.id !== undefined) return this.tap(action.id);
          if (!Number.isInteger(action.row) || !Number.isInteger(action.col) ||
            action.col < 0 || action.col >= this.width) return false;
          return this.tap(action.row * this.width + action.col);
        case 'hint':
          if (this.phase !== 'playing' || this.blocked) return false;
          this.hint = this.available();
          this.selected = [];
          this.hints++;
          this.events.push({ type: 'hint' });
          return true;
        case 'shuffle': return this.phase === 'playing' && this.mix();
        default: return false;
      }
    },
  };
  game.load(0, 'title');
  return game;
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('connectAroundEdges', 'An outside route stays within two turns.', () => {
    const path = findPath([[1], [1], [1]], 3, 1, 0, 2);
    return path?.length === 4 && path[1][1] !== 0;
  });
  check('rejectBlockedAndInvalid', 'Surrounded tiles, empty slots, and repeated endpoints cannot connect.', () => {
    const full = Array.from({ length: 25 }, () => [1]);
    return !findPath(full, 5, 5, 6, 18) && !findPath(full, 5, 5, 3, 3) &&
      !findPath([[1], []], 2, 1, 0, 1);
  });
  check('handcraftedStages', 'Every authored stage can be cleared using real tile taps.', () =>
    boards.every((board, level) => {
      const game = createGame();
      game.action({ type: 'start', level });
      for (const chain of board.solution) chain.forEach(id => game.tap(id));
      return game.remaining === 0 && game.result === 'win' && game.moves === board.solution.length;
    }));
  check('pairAndTrioScoring', 'A trio waits for its third tile and consecutive matches multiply points.', () => {
    const game = createGame();
    game.load(3);
    const [first, second] = boards[3].solution;
    game.tap(first[0]);
    game.tap(first[1]);
    if (game.score !== 0 || game.selected.length !== 2) return false;
    game.tap(first[2]);
    second.forEach(id => game.tap(id));
    return game.score === 450 && game.combo === 2;
  });
  check('peelAndMix', 'A clear reveals lower tiles and mixing preserves the tile inventory.', () => {
    const game = createGame();
    game.load(4);
    const solution = [...boards[4].solution];
    while (!solution[0].some(id => game.stacks[id].length > 1)) solution.shift().forEach(id => game.tap(id));
    const chain = solution[0];
    const id = chain.find(cell => game.stacks[cell].length > 1);
    const below = game.stacks[id].at(-2);
    chain.forEach(cell => game.tap(cell));
    const inventory = () => game.stacks.flat().map(tile => tile.kind * 10 + tile.size).sort().join();
    const before = inventory();
    return game.top(id) === below && game.action('shuffle') && inventory() === before && game.available().length > 0;
  });
  check('liveClockAndPause', 'Only a playing simulation step advances the clock and tick. Rush can time out.', () => {
    const game = createGame();
    game.step(1);
    game.action({ type: 'start', mode: 'rush' });
    game.step(0.2);
    game.action('pause');
    game.step(1);
    if (game.tick !== 1 || game.elapsed !== 0.2) return false;
    game.action('resume');
    game.step(game.stage.seconds);
    return game.tick === 2 && game.result === 'loss';
  });
  check('progressionAndRestart', 'A win advances the stage and restarting restores a fresh board.', () => {
    const game = createGame();
    game.action('start');
    if (game.action('next_level')) return false;
    for (const chain of boards[0].solution) chain.forEach(id => game.tap(id));
    if (!game.action('next_level') || game.level !== 1) return false;
    game.available().forEach(id => game.tap(id));
    return game.action('restart') && game.level === 1 && game.score === 0 && game.remaining === game.total;
  });
  return checks;
}
