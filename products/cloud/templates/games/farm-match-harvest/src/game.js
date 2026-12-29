import { BOARD_SIZE as SIZE, CROPS, POINTS, SOIL, STAGES, TIMING } from './config.js';

const COUNT = SIZE * SIZE;
const row = index => Math.floor(index / SIZE);
const col = index => index % SIZE;
const adjacent = (a, b) => Math.abs(row(a) - row(b)) + Math.abs(col(a) - col(b)) === 1;

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function matches(board) {
  const lines = [];
  for (let lane = 0; lane < SIZE; lane++) {
    for (const vertical of [false, true]) {
      const path = Array.from({ length: SIZE }, (_, i) => vertical ? i * SIZE + lane : lane * SIZE + i);
      let run = [];
      for (const index of [...path, -1]) {
        if (run.length && board[index]?.kind !== board[run[0]].kind) {
          if (run.length >= 3) lines.push({ cells: run, vertical });
          run = [];
        }
        if (board[index]) run.push(index);
      }
    }
  }
  return lines;
}

function exchange(board, a, b) {
  [board[a], board[b]] = [board[b], board[a]];
}

function findMove(board) {
  for (let a = 0; a < COUNT; a++) {
    if (!board[a]) continue;
    for (const b of [col(a) < SIZE - 1 ? a + 1 : -1, a + SIZE]) {
      if (!board[b]) continue;
      if (board[a].boost || board[b].boost) return [a, b];
      if (board[a].kind === board[b].kind) continue;
      exchange(board, a, b);
      const found = matches(board).length > 0;
      exchange(board, a, b);
      if (found) return [a, b];
    }
  }
  const booster = board.findIndex(tile => tile?.boost);
  return booster < 0 ? null : [booster];
}

export class Game {
  constructor(notify = () => {}) {
    this.notify = notify;
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.random = seededRandom(this.stage.seed);
    const layout = this.stage.rows?.join('') ?? '.'.repeat(COUNT);
    this.planted = Array.from(layout, char => char !== '#');
    this.soil = Array.from(layout, char => char === '~');
    this.goals = { ...this.stage.goals };
    this.moves = this.stage.moves;
    this.score = this.tick = this.combo = this.bestCombo = this.gathered = 0;
    this.selected = -1;
    this.motion = null;
    this.idle = 0;
    this.deal(level === 0);
    this.notify({ type: 'load' });
  }

  tile(kind = Math.floor(this.random() * this.stage.crops)) {
    return { kind, boost: null };
  }

  deal(opening = false) {
    do {
      this.board = Array(COUNT).fill(null);
      if (opening) {
        for (const [index, kind] of [[16, 0], [17, 0], [18, 1], [25, 0]]) this.board[index] = this.tile(kind);
      }
      for (let i = 0; i < COUNT; i++) {
        if (!this.planted[i] || this.board[i]) continue;
        do {
          this.board[i] = this.tile();
        } while (matches(this.board).length);
      }
      this.hint = findMove(this.board);
    } while (!this.hint || matches(this.board).length);
    if (opening) this.hint = [25, 18];
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  get available() {
    return this.phase === 'playing' && !this.motion;
  }

  pick(index) {
    if (!this.available || !this.board[index]) return false;
    this.idle = 0;
    if (this.selected === index) {
      if (this.board[index].boost) return this.activate(index);
      this.selected = -1;
    } else if (this.selected >= 0 && adjacent(this.selected, index)) {
      return this.swap(this.selected, index);
    } else {
      this.selected = index;
      this.notify({ type: 'select' });
    }
    return true;
  }

  swap(a, b) {
    if (!this.available || !Number.isInteger(a) || !Number.isInteger(b) ||
        !this.board[a] || !this.board[b] || !adjacent(a, b)) return false;
    exchange(this.board, a, b);
    this.selected = -1;
    this.idle = 0;
    this.motion = { type: 'swap', age: 0, duration: TIMING.swap, a, b };
    this.notify({ type: 'swap' });
    return true;
  }

  activate(index = this.selected) {
    if (!this.available || !this.board[index]?.boost) return false;
    this.moves--;
    this.combo = 0;
    this.selected = -1;
    this.harvest([], [index]);
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    const motion = this.motion;
    if (!motion) {
      this.idle += dt;
      return;
    }
    motion.age += dt;
    if (motion.age < motion.duration) return;
    this.motion = null;
    if (motion.type === 'swap') this.resolveSwap(motion.a, motion.b);
    if (motion.type === 'harvest') this.refill();
    if (motion.type === 'fall') {
      const lines = matches(this.board);
      if (lines.length) this.harvest(lines);
      else this.settle();
    }
  }

  resolveSwap(a, b) {
    const lines = matches(this.board);
    const triggers = [a, b].filter(index => this.board[index].boost);
    if (!lines.length && !triggers.length) {
      exchange(this.board, a, b);
      this.motion = { type: 'back', age: 0, duration: TIMING.swap, a, b };
      this.notify({ type: 'reject' });
      return;
    }
    this.moves--;
    this.combo = 0;
    const basketKinds = new Map(triggers.map(index => [index, this.board[index === a ? b : a].kind]));
    this.harvest(lines, triggers, [b, a], basketKinds);
  }

  harvest(lines, triggers = [], preferred = [], basketKinds = new Map()) {
    const cleared = new Set([...lines.flatMap(line => line.cells), ...triggers]);
    const powers = [];
    for (const index of cleared) {
      const tile = this.board[index];
      if (!tile?.boost) continue;
      powers.push({ index, boost: tile.boost });
      for (let i = 0; i < COUNT; i++) {
        if (!this.board[i]) continue;
        const sameRow = row(i) === row(index);
        const sameCol = col(i) === col(index);
        if ((tile.boost === 'row' && sameRow) ||
            (tile.boost === 'column' && sameCol) ||
            (tile.boost === 'bloom' && Math.abs(row(i) - row(index)) <= 1 && Math.abs(col(i) - col(index)) <= 1) ||
            (tile.boost === 'basket' && this.board[i].kind === (basketKinds.get(index) ?? tile.kind))) {
          cleared.add(i);
        }
      }
    }

    const upgrades = new Map();
    // Merge intersecting runs so one connected match creates one booster.
    const groups = [];
    for (const line of lines) {
      const group = { cells: new Set(line.cells), lines: [line] };
      for (let i = groups.length - 1; i >= 0; i--) {
        if (!line.cells.some(index => groups[i].cells.has(index))) continue;
        for (const index of groups[i].cells) group.cells.add(index);
        group.lines.push(...groups[i].lines);
        groups.splice(i, 1);
      }
      groups.push(group);
    }
    for (const group of groups) {
      const longest = group.lines.reduce((max, line) => line.cells.length > max.cells.length ? line : max);
      const boost = longest.cells.length >= 5 ? 'basket' : group.lines.length > 1 ? 'bloom' :
        longest.cells.length === 4 ? (longest.vertical ? 'column' : 'row') : null;
      const order = [...preferred, ...longest.cells.slice(1), ...group.cells];
      const index = order.find(i => group.cells.has(i) && !this.board[i].boost);
      if (boost && index !== undefined) upgrades.set(index, { ...this.board[index], boost });
    }

    const taken = [];
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    let points = 0;
    for (const index of cleared) {
      const tile = this.board[index];
      if (!tile) continue;
      taken.push({ index, ...tile });
      this.gathered++;
      const id = CROPS[tile.kind].id;
      if (this.goals[id] > 0) this.goals[id]--;
      points += POINTS.crop * this.combo;
      if (this.soil[index]) {
        this.soil[index] = false;
        if (this.goals[SOIL] > 0) this.goals[SOIL]--;
        points += POINTS.soil;
      }
      this.board[index] = upgrades.get(index) ?? null;
    }
    this.score += points;
    this.motion = { type: 'harvest', age: 0, duration: TIMING.harvest, taken };
    this.notify({ type: 'harvest', taken, powers, points, combo: this.combo, upgrades });
  }

  refill() {
    const falls = new Map();
    for (let c = 0; c < SIZE; c++) {
      const slots = [];
      const pieces = [];
      for (let r = SIZE - 1; r >= 0; r--) {
        const index = r * SIZE + c;
        if (this.planted[index]) slots.push(index);
        if (this.board[index]) pieces.push({ tile: this.board[index], r });
      }
      slots.forEach((index, order) => {
        const piece = pieces[order];
        const from = piece?.r ?? row(slots.at(-1)) - 1 - (order - pieces.length);
        this.board[index] = piece?.tile ?? this.tile();
        if (from !== row(index)) falls.set(index, from);
      });
    }
    this.motion = { type: 'fall', age: 0, duration: TIMING.fall, falls };
    this.notify({ type: 'fall' });
  }

  settle() {
    this.idle = this.combo = 0;
    if (Object.values(this.goals).every(count => count === 0)) this.phase = 'victory';
    else if (this.moves <= 0) this.phase = 'gameover';
    if (this.phase !== 'playing') {
      this.notify({ type: this.phase });
      return;
    }
    this.hint = findMove(this.board);
    if (!this.hint) {
      this.deal();
      this.notify({ type: 'shuffle' });
    }
  }
}

export function selfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try {
      const pass = Boolean(test());
      tests[name] = { pass, detail: pass ? detail : 'Assertion failed' };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  };
  const finish = game => {
    for (let i = 0; game.motion && i < 120; i++) game.update(0.1);
    return !game.motion;
  };
  check('stage_layouts', 'All ten layouts start with a legal move and reachable soil goals.', () =>
    STAGES.every((stage, i) => {
      const game = new Game();
      game.load(i);
      return game.board.length === COUNT && matches(game.board).length === 0 && game.hint &&
        game.soil.filter(Boolean).length === (stage.goals.soil ?? 0);
    }));
  check('swap_validation', 'Nonadjacent swaps are ignored and empty swaps roll back for free.', () => {
    const game = new Game();
    game.load(0);
    const before = game.board.slice();
    return !game.swap(0, 8) && game.swap(1, 2) && finish(game) &&
      game.board.every((tile, i) => tile === before[i]) && game.moves === game.stage.moves;
  });
  check('harvest_and_gravity', 'The opening harvest scores, spends a move, fills the board, and settles.', () => {
    const game = new Game();
    game.load(0);
    game.swap(...game.hint);
    return finish(game) && game.score > 0 && game.goals.carrot <= 9 &&
      game.moves === game.stage.moves - 1 && game.board.every(Boolean) && !matches(game.board).length;
  });
  check('four_crop_booster', 'A four-crop match creates a sweep that can clear a full planted row.', () => {
    const game = new Game();
    game.load(0);
    const cells = [14, 15, 16, 17];
    for (const index of cells) game.board[index] = game.tile(0);
    game.harvest([{ cells, vertical: false }], [], [15]);
    const created = game.board[15]?.boost === 'row';
    game.motion = null;
    for (const index of [14, 16, 17]) game.board[index] = game.tile(0);
    const prior = game.gathered;
    return created && game.activate(15) && game.gathered - prior === SIZE;
  });
  check('soil_goal', 'A matched soil tile can be tilled exactly once.', () => {
    const game = new Game();
    game.load(4);
    const index = game.soil.indexOf(true);
    game.harvest([], [index]);
    return !game.soil[index] && game.goals.soil === STAGES[4].goals.soil - 1;
  });
  check('terminal_phases', 'Winning on the final move takes priority over running out of moves.', () => {
    const game = new Game();
    game.load(0);
    game.moves = 0;
    game.settle();
    const lost = game.phase === 'gameover';
    game.goals = { carrot: 0, apple: 0 };
    game.settle();
    return lost && game.phase === 'victory';
  });
  check('pause_and_tick', 'Only simulation updates during play advance the live tick.', () => {
    const game = new Game();
    game.update(0.02);
    const ready = game.tick === 0;
    game.load(0);
    game.update(0.02);
    game.pause();
    game.update(0.02);
    const paused = game.tick === 1;
    game.resume();
    game.update(0.02);
    return ready && paused && game.tick === 2;
  });
  return tests;
}
