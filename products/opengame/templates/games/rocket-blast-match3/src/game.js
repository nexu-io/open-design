import { LEVELS, SIZE, TIMING, MAX_CASCADE } from './config.js';

const AREA = SIZE * SIZE;
export const indexAt = (x, y) => x >= 0 && x < SIZE && y >= 0 && y < SIZE ? y * SIZE + x : -1;
export const column = i => i % SIZE;
export const row = i => Math.floor(i / SIZE);
const adjacent = (a, b) => Math.abs(column(a) - column(b)) + Math.abs(row(a) - row(b)) === 1;
const tile = (color, kind = 'gem') => ({ color, kind });
const boosted = piece => piece && piece.kind !== 'gem';
const rocket = kind => kind === 'row' || kind === 'column';
const swap = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]]; };

export function matches(board, preferred = []) {
  const groups = [];
  for (const axis of ['row', 'column']) {
    for (let line = 0; line < SIZE; line++) {
      const cells = Array.from({ length: SIZE }, (_, i) => axis === 'row' ? indexAt(i, line) : indexAt(line, i));
      for (let start = 0; start < SIZE;) {
        const piece = board[cells[start]];
        let end = start + 1;
        if (piece && piece.kind !== 'disco') {
          while (end < SIZE && board[cells[end]]?.color === piece.color && board[cells[end]].kind !== 'disco') end++;
          if (end - start >= 3) {
            const run = cells.slice(start, end);
            const connected = groups.filter(group => run.some(i => group.cells.has(i)));
            const group = { cells: new Set(run), runs: [{ axis, run }] };
            for (const other of connected) {
              other.cells.forEach(i => group.cells.add(i));
              group.runs.push(...other.runs);
              groups.splice(groups.indexOf(other), 1);
            }
            groups.push(group);
          }
        }
        start = end;
      }
    }
  }
  const hit = new Set();
  const craft = new Map();
  for (const group of groups) {
    group.cells.forEach(i => hit.add(i));
    const longest = group.runs.reduce((a, b) => a.run.length >= b.run.length ? a : b);
    const kind = longest.run.length >= 5 ? 'disco' : group.runs.length > 1 ? 'bomb' :
      longest.run.length === 4 ? longest.axis : null;
    if (!kind) continue;
    const junction = longest.run.find(i => group.runs.filter(item => item.run.includes(i)).length > 1);
    const center = longest.run[Math.floor(longest.run.length / 2)];
    const place = [...preferred, junction, center, ...group.cells].find(i => group.cells.has(i) && !boosted(board[i]));
    if (place !== undefined) craft.set(place, tile(board[place].color, kind));
  }
  return { hit, craft };
}

function canActivate(a, b) {
  return (boosted(a) && boosted(b)) || a?.kind === 'disco' || b?.kind === 'disco';
}

function legalMove(board) {
  for (let a = 0; a < AREA; a++) {
    for (const b of [indexAt(column(a) + 1, row(a)), indexAt(column(a), row(a) + 1)]) {
      if (b < 0) continue;
      if (canActivate(board[a], board[b])) return [a, b];
      if (board[a].color === board[b].color) continue;
      swap(board, a, b);
      const hit = matches(board).hit;
      swap(board, a, b);
      if (hit.has(a) || hit.has(b)) return [a, b];
    }
  }
  return null;
}

export class MatchGame {
  constructor() {
    this.events = [];
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = Number.isInteger(level) ? Math.min(LEVELS.length - 1, Math.max(0, level)) : 0;
    this.stage = LEVELS[this.level];
    this.phase = phase;
    this.tick = 0;
    this.score = 0;
    this.moves = this.stage.moves;
    this.collected = 0;
    this.cascade = 0;
    this.bestCascade = 0;
    this.boostersMade = 0;
    this.megaCombos = 0;
    this.turn = 0;
    this.selected = -1;
    this.idle = 0;
    this.animation = null;
    this.randomState = this.stage.seed;
    this.events.length = 0;
    this.shields = Array.from({ length: AREA }, (_, i) => Number(this.stage.shields?.[row(i)]?.[column(i)]) || 0);
    this.board = this.makeBoard(this.stage);
    this.hint = legalMove(this.board);
    if (phase === 'playing') this.signal('start');
  }

  random() {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  randomTile() {
    return tile(Math.floor(this.random() * this.stage.colors));
  }

  makeBoard(stage = {}) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const board = Array(AREA).fill(null);
      if (stage.opening) {
        for (let i = 0; i < AREA; i++) {
          const digit = stage.opening[row(i)]?.[column(i)];
          if (digit !== undefined && digit !== '.') board[i] = tile(Number(digit));
        }
      }
      for (const [x, y, kind, color] of stage.boosters ?? []) board[indexAt(x, y)] = tile(color, kind);
      for (let i = 0; i < AREA; i++) {
        if (board[i]) continue;
        const candidates = [];
        for (let color = 0; color < this.stage.colors; color++) {
          board[i] = tile(color);
          if (!this.makesRun(board, i)) candidates.push(color);
        }
        board[i] = candidates.length ? tile(candidates[Math.floor(this.random() * candidates.length)]) : this.randomTile();
      }
      if (!matches(board).hit.size && legalMove(board)) return board;
    }
    // A stable board with a guaranteed swap if custom opening data conflicts.
    return Array.from({ length: AREA }, (_, i) => tile(
      i === 0 || i === 2 || i === SIZE + 1 ? 0 : i === 1 ? 3 : 1 + (column(i) + 2 * row(i)) % 3,
    ));
  }

  makesRun(board, i) {
    const x = column(i), y = row(i), color = board[i].color;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      let length = 1;
      for (const sign of [-1, 1]) {
        for (let n = 1; n < 3; n++) {
          const piece = board[indexAt(x + n * dx * sign, y + n * dy * sign)];
          if (!piece || piece.kind === 'disco' || piece.color !== color) break;
          length++;
        }
      }
      if (length >= 3) return true;
    }
    return false;
  }

  get shieldCount() { return this.shields.filter(Boolean).length; }
  get won() {
    return this.score >= this.stage.score && !this.shieldCount &&
      (!this.stage.collect || this.collected >= this.stage.collect[1]);
  }

  signal(type, data = {}) { this.events.push({ type, ...data }); }

  animate(kind, time, data = {}) {
    this.animation = { kind, elapsed: 0, time, ...data };
  }

  select(i) {
    if (!this.canInteract(i)) return false;
    if (this.selected === i) {
      this.selected = -1;
    } else if (this.selected >= 0 && adjacent(this.selected, i)) {
      return this.trySwap(this.selected, i);
    } else {
      this.selected = i;
      this.signal('select');
    }
    this.idle = 0;
    return true;
  }

  canInteract(i) {
    return this.phase === 'playing' && !this.animation && Number.isInteger(i) && i >= 0 && i < AREA;
  }

  trySwap(a, b) {
    if (!this.canInteract(a) || !this.canInteract(b) || !adjacent(a, b)) return false;
    this.selected = -1;
    this.idle = 0;
    this.animate('swap', TIMING.swap, { a, b });
    this.signal('swap');
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    const step = this.animation;
    if (!step) {
      this.idle += dt;
      return;
    }
    step.elapsed += dt;
    if (step.elapsed < step.time) return;
    this.animation = null;
    if (step.kind === 'swap') {
      const { a, b } = step;
      swap(this.board, a, b);
      const combo = canActivate(this.board[a], this.board[b]);
      const result = matches(this.board, [b, a]);
      if (!combo && !result.hit.has(a) && !result.hit.has(b)) {
        this.animate('reverse', TIMING.swap, { a, b });
        this.signal('reject');
        return;
      }
      this.moves--;
      this.turn++;
      this.cascade = 0;
      if (combo) this.activateCombo(a, b, result);
      this.beginClear(result, combo ? b : -1);
    } else if (step.kind === 'reverse') {
      swap(this.board, step.a, step.b);
    } else if (step.kind === 'clear') {
      this.drop();
    } else if (step.kind === 'fall') {
      const result = matches(this.board);
      if (result.hit.size && this.cascade < MAX_CASCADE) this.beginClear(result);
      else this.finishTurn();
    } else if (step.kind === 'shuffle') {
      this.hint = legalMove(this.board);
    }
  }

  markArea(hit, origin, radius) {
    for (let i = 0; i < AREA; i++) {
      if (Math.abs(column(i) - column(origin)) <= radius && Math.abs(row(i) - row(origin)) <= radius) hit.add(i);
    }
  }

  markLines(hit, origin, width, kind) {
    for (let i = 0; i < AREA; i++) {
      if ((kind !== 'column' && Math.abs(row(i) - row(origin)) <= width) ||
          (kind !== 'row' && Math.abs(column(i) - column(origin)) <= width)) hit.add(i);
    }
  }

  activateCombo(a, b, result) {
    const pieces = [this.board[a], this.board[b]];
    const { hit } = result;
    hit.add(a);
    hit.add(b);
    result.skip = new Set([a, b]);
    const disco = pieces.findIndex(piece => piece.kind === 'disco');
    const kinds = pieces.map(piece => piece.kind);
    if (pieces.every(boosted)) this.megaCombos++;
    if (disco >= 0) {
      const other = pieces[1 - disco];
      this.board.forEach((piece, i) => {
        if (other.kind !== 'disco' && piece.color !== other.color) return;
        hit.add(i);
        if (i === a || i === b || boosted(piece)) return;
        if (rocket(other.kind)) this.markLines(hit, i, 0, (row(i) + column(i)) % 2 ? 'row' : 'column');
        if (other.kind === 'bomb') this.markArea(hit, i, 1);
      });
    } else if (kinds.every(kind => kind === 'bomb')) {
      this.markArea(hit, b, 3);
    } else {
      this.markLines(hit, b, kinds.includes('bomb') ? 1 : 0);
    }
    // A combination consumes both ingredients and every tile in its initial blast.
    for (const i of hit) result.craft.delete(i);
    this.signal('combo', {
      at: b, kinds, label: kinds.every(kind => kind === 'disco') ? 'FULL WIPE' :
        kinds.includes('disco') ? (pieces.every(boosted) ? 'DISCO STORM' : 'COLOR BURST') :
          kinds.every(kind => kind === 'bomb') ? 'MEGA NOVA' : kinds.includes('bomb') ? 'BLAST CROSS' : 'TWIN CROSS',
    });
  }

  beginClear({ hit, craft, skip = new Set() }, comboAt = -1) {
    this.cascade++;
    this.bestCascade = Math.max(this.bestCascade, this.cascade);
    // Set iteration visits tiles added by chained boosters within the same wave.
    for (const i of hit) {
      const piece = this.board[i];
      if (!boosted(piece) || skip.has(i)) continue;
      this.signal('blast', { at: i, kind: piece.kind, color: piece.color });
      if (rocket(piece.kind)) this.markLines(hit, i, 0, piece.kind);
      if (piece.kind === 'bomb') this.markArea(hit, i, 1);
      if (piece.kind === 'disco') this.board.forEach((other, j) => { if (other.color === piece.color) hit.add(j); });
    }
    let earned = 0;
    const cleared = [];
    for (const i of hit) {
      const piece = this.board[i];
      cleared.push({ at: i, color: piece.color });
      if (this.shields[i]) { this.shields[i]--; earned += 40; }
      if (piece.color === this.stage.collect?.[0]) this.collected++;
      earned += 70;
      this.board[i] = craft.get(i) ?? null;
    }
    this.boostersMade += craft.size;
    earned = earned * Math.min(this.cascade, 5) + craft.size * 110;
    this.score += earned;
    this.signal('clear', { cleared, earned, cascade: this.cascade, comboAt });
    for (const [at, piece] of craft) this.signal('craft', { at, ...piece });
    this.animate('clear', TIMING.clear);
  }

  drop() {
    const offsets = Array(AREA).fill(0);
    for (let x = 0; x < SIZE; x++) {
      let target = SIZE - 1;
      for (let y = SIZE - 1; y >= 0; y--) {
        const piece = this.board[indexAt(x, y)];
        if (!piece) continue;
        const to = indexAt(x, target);
        this.board[to] = piece;
        offsets[to] = y - target;
        target--;
      }
      const gap = target + 1;
      for (; target >= 0; target--) {
        const to = indexAt(x, target);
        this.board[to] = this.randomTile();
        offsets[to] = -gap;
      }
    }
    this.animate('fall', TIMING.fall, { offsets });
  }

  finishTurn() {
    if (this.won || !this.moves) {
      this.phase = this.won ? 'victory' : 'gameover';
      this.signal(this.won ? 'win' : 'loss');
      return;
    }
    this.hint = legalMove(this.board);
    if (this.hint && !matches(this.board).hit.size) return;
    this.reshuffle();
  }

  reshuffle() {
    // Preserve inventory when a dead board can be repaired by permuting the tiles.
    const original = [...this.board];
    for (let attempt = 0; attempt < 160; attempt++) {
      const board = [...original];
      for (let i = AREA - 1; i > 0; i--) swap(board, i, Math.floor(this.random() * (i + 1)));
      if (matches(board).hit.size || !legalMove(board)) continue;
      this.board = board;
      break;
    }
    if (this.board.every((piece, i) => piece === original[i])) this.board = this.makeBoard();
    this.idle = 0;
    this.signal('shuffle');
    this.animate('shuffle', TIMING.shuffle);
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, verify) => {
    try {
      const pass = Boolean(verify());
      results[name] = { pass, detail: pass ? detail : 'Check failed: ' + detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const fixture = level => {
    const game = new MatchGame();
    game.load(level);
    return game;
  };
  const settle = game => {
    for (let i = 0; game.animation && i < 500; i++) game.update(.04);
    return !game.animation;
  };
  check('stageOpenings', 'All ten stages start match-free, with their authored boosters and a playable move.', () =>
    LEVELS.every((stage, level) => {
      const game = fixture(level);
      return game.board.length === AREA && !matches(game.board).hit.size && game.hint &&
        (stage.boosters ?? []).every(([x, y, kind, color]) => {
          const piece = game.board[indexAt(x, y)];
          return piece.kind === kind && piece.color === color;
        });
    }));
  check('validAndInvalidSwaps', 'A legal swap spends a move and scores. A rejected swap restores the board for free.', () => {
    const game = fixture(2);
    const original = [...game.board];
    const rejected = original.findIndex((piece, i) => {
      if (column(i) === SIZE - 1 || canActivate(piece, original[i + 1])) return false;
      const probe = [...original];
      swap(probe, i, i + 1);
      return !matches(probe).hit.size;
    });
    if (rejected < 0 || !game.trySwap(rejected, rejected + 1) || !settle(game) ||
      game.moves !== game.stage.moves || !game.board.every((piece, i) => piece === original[i])) return false;
    return game.trySwap(...game.hint) && settle(game) && game.moves === game.stage.moves - 1 && game.score > 0;
  });
  check('craftRecipes', 'Four, five and intersecting triples craft rockets, disco balls and bombs.', () => {
    const cases = [
      ['row', [7, 8, 9, 10]],
      ['column', [1, 8, 15, 22]],
      ['disco', [7, 8, 9, 10, 11]],
      ['bomb', [8, 9, 10, 2, 16]],
    ];
    return cases.every(([kind, cells]) => {
      const board = Array(AREA).fill(null);
      cells.forEach(i => { board[i] = tile(2); });
      return [...matches(board).craft.values()].some(piece => piece.kind === kind);
    });
  });
  check('megaCombos', 'All six booster pairs trigger a mega combo, including a full clear for double disco.', () => {
    const cases = [
      ['row', 'column', 13], ['row', 'bomb', 30], ['bomb', 'bomb', 40],
      ['disco', 'row', 15], ['disco', 'bomb', 15], ['disco', 'disco', AREA],
    ];
    return cases.every(([first, second, minimum]) => {
      const game = fixture(9);
      const a = indexAt(3, 3), b = a + 1;
      game.board[a] = tile(5, first);
      game.board[b] = tile(2, second);
      if (!game.trySwap(a, b)) return false;
      for (let i = 0; i < 5; i++) game.update(.04);
      const clear = game.events.find(event => event.type === 'clear');
      return game.megaCombos === 1 && clear?.cleared.length >= minimum;
    });
  });
  check('objectivesAndGravity', 'Blasts remove a shield layer and collect colors. Gravity refills the board.', () => {
    const game = fixture(9);
    const a = indexAt(3, 3), b = a + 1;
    const layers = [...game.shields];
    const orange = game.board.filter(piece => piece.color === 5).length;
    if (!game.trySwap(a, b)) return false;
    for (let i = 0; i < 5; i++) game.update(.04);
    return game.shields.every((depth, i) => depth === Math.max(0, layers[i] - 1)) &&
      game.collected === orange && settle(game) && game.board.every(Boolean) && !matches(game.board).hit.size;
  });
  check('phaseAndTick', 'The clock advances during play only. Both results stop the simulation.', () => {
    const game = fixture(0);
    game.update(.016);
    game.phase = 'paused';
    game.update(.016);
    if (game.tick !== 1) return false;
    game.phase = 'playing';
    game.score = game.stage.score;
    game.finishTurn();
    if (game.phase !== 'victory') return false;
    game.update(.016);
    if (game.tick !== 1) return false;
    game.load(0);
    game.moves = 0;
    game.finishTurn();
    game.update(.016);
    return game.phase === 'gameover' && game.tick === 0;
  });
  check('reshuffleRecovery', 'Reshuffling preserves shields and returns a stable board with a hint.', () => {
    const game = fixture(7);
    const shields = [...game.shields];
    const moves = game.moves;
    game.reshuffle();
    return settle(game) && game.hint && !matches(game.board).hit.size &&
      game.moves === moves && game.shields.every((depth, i) => depth === shields[i]);
  });
  return results;
}
