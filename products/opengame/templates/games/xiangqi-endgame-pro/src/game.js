const FILES = 9;
const RANKS = 10;
const RED = 'r';
const BLACK = 'b';
const opponent = side => side === RED ? BLACK : RED;
const forward = side => side === RED ? -1 : 1;
export const indexAt = (x, y) => y * FILES + x;
export const fileAt = index => index % FILES;
export const rankAt = index => Math.floor(index / FILES);
const valid = (x, y) => x >= 0 && x < FILES && y >= 0 && y < RANKS;
const palace = (x, y, side) => x >= 3 && x <= 5 && (side === RED ? y >= 7 : y <= 2);
const home = (y, side) => side === RED ? y >= 5 : y <= 4;
const orthogonal = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const diagonal = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
const horses = [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2]];

export function makeBoard(pieces) {
  const board = Array(FILES * RANKS).fill(null);
  for (const [piece, x, y] of pieces) board[indexAt(x, y)] = piece;
  return board;
}

function destinations(board, from) {
  const result = [];
  const [side, type] = board[from];
  const x = fileAt(from);
  const y = rankAt(from);

  function add(tx, ty) {
    if (!valid(tx, ty)) return;
    const to = indexAt(tx, ty);
    if (board[to]?.[0] !== side && board[to]?.[1] !== 'g') result.push(to);
  }

  switch (type) {
    case 'g':
      for (const [dx, dy] of orthogonal) {
        if (palace(x + dx, y + dy, side)) add(x + dx, y + dy);
      }
      break;
    case 'a':
      for (const [dx, dy] of diagonal) {
        if (palace(x + dx, y + dy, side)) add(x + dx, y + dy);
      }
      break;
    case 'e':
      for (const [dx, dy] of diagonal) {
        if (home(y + dy * 2, side) && !board[indexAt(x + dx, y + dy)]) {
          add(x + dx * 2, y + dy * 2);
        }
      }
      break;
    case 'h':
      for (const [dx, dy] of horses) {
        const legX = x + (Math.abs(dx) === 2 ? Math.sign(dx) : 0);
        const legY = y + (Math.abs(dy) === 2 ? Math.sign(dy) : 0);
        if (valid(legX, legY) && !board[indexAt(legX, legY)]) add(x + dx, y + dy);
      }
      break;
    case 'r':
    case 'c':
      for (const [dx, dy] of orthogonal) {
        let screen = false;
        for (let tx = x + dx, ty = y + dy; valid(tx, ty); tx += dx, ty += dy) {
          const occupied = board[indexAt(tx, ty)];
          if (type === 'r') {
            add(tx, ty);
            if (occupied) break;
          } else if (screen && occupied) {
            add(tx, ty);
            break;
          } else if (occupied) {
            screen = true;
          } else if (!screen) {
            add(tx, ty);
          }
        }
      }
      break;
    case 's':
      add(x, y + forward(side));
      if (!home(y, side)) {
        add(x - 1, y);
        add(x + 1, y);
      }
      break;
  }
  return result;
}

function attacksGeneral(board, from, to, piece) {
  const side = piece[0];
  const type = piece[1];
  const x = fileAt(from);
  const y = rankAt(from);
  const tx = fileAt(to);
  const ty = rankAt(to);
  const dx = tx - x;
  const dy = ty - y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  switch (type) {
    case 's':
      return (dx === 0 && dy === forward(side)) || (!home(y, side) && dy === 0 && ax === 1);
    case 'h': {
      if (ax * ay !== 2) return false;
      const lx = x + (ax === 2 ? Math.sign(dx) : 0);
      const ly = y + (ay === 2 ? Math.sign(dy) : 0);
      return !board[indexAt(lx, ly)];
    }
    case 'a':
      return ax === 1 && ay === 1 && palace(tx, ty, side);
    case 'e':
      return ax === 2 && ay === 2 && home(ty, side) && !board[indexAt(x + dx / 2, y + dy / 2)];
    case 'g':
      if (ax + ay === 1 && palace(tx, ty, side)) return true;
      if (dx !== 0 || Math.sign(dy) !== forward(side)) return false;
      break;
    default:
      if (dx !== 0 && dy !== 0) return false;
  }
  const step = Math.sign(dx) + Math.sign(dy) * FILES;
  const screen = Number(type === 'c');
  let intervening = 0;
  for (let at = from + step; at !== to; at += step) {
    if (board[at] && ++intervening > screen) return false;
  }
  return intervening === screen;
}

export function inCheck(board, side) {
  const general = board.indexOf(side + 'g');
  const enemy = opponent(side);
  if (general < 0) return true;
  for (let from = 0; from < board.length; from++) {
    const piece = board[from];
    if (piece?.[0] === enemy && attacksGeneral(board, from, general, piece)) return true;
  }
  return false;
}

export function applyMove(board, { from, to }) {
  const next = board.slice();
  next[to] = next[from];
  next[from] = null;
  return next;
}

export function legalMoves(board, side, onlyFrom) {
  const moves = [];
  const first = onlyFrom ?? 0;
  const last = onlyFrom ?? board.length - 1;
  for (let from = first; from <= last; from++) {
    if (board[from]?.[0] !== side) continue;
    for (const to of destinations(board, from)) {
      const move = { from, to };
      if (!inCheck(applyMove(board, move), side)) moves.push(move);
    }
  }
  return moves;
}

const signature = board => board.map(piece => piece ?? '..').join('');

function candidates(board, side, checksOnly = false) {
  return legalMoves(board, side).map(move => {
    const next = applyMove(board, move);
    const check = inCheck(next, opponent(side));
    const priority = 2 * Number(check) + Number(Boolean(board[move.to]));
    return { move, next, priority, check };
  }).filter(option => !checksOnly || option.check).sort((a, b) => b.priority - a.priority);
}

// Red must force actual checkmate against every legal reply within the move limit.
export function createSolver() {
  const cache = new Map();
  function forcesMate(board, side, turns) {
    if (side === RED && turns <= 0) return false;
    const key = signature(board) + side + turns;
    if (cache.has(key)) return cache.get(key);
    let forced;
    if (side === RED) {
      forced = candidates(board, side, turns === 1).some(({ next }) => forcesMate(next, BLACK, turns - 1));
    } else if (turns === 0) {
      forced = inCheck(board, BLACK) && legalMoves(board, BLACK).length === 0;
    } else {
      const options = candidates(board, BLACK);
      forced = options.length ? options.every(({ next }) => forcesMate(next, RED, turns)) : inCheck(board, BLACK);
    }
    cache.set(key, forced);
    return forced;
  }

  function distance(board, side, limit) {
    for (let turns = side === RED ? 1 : 0; turns <= limit; turns++) {
      if (forcesMate(board, side, turns)) return turns;
    }
    return Infinity;
  }

  function bestMove(board, side, turns) {
    if (side === RED) {
      const mate = distance(board, RED, turns);
      if (!Number.isFinite(mate)) return null;
      return candidates(board, RED, mate === 1).find(({ next }) =>
        forcesMate(next, BLACK, mate - 1))?.move ?? null;
    }
    let best = null;
    let longest = -1;
    for (const { move, next } of candidates(board, BLACK)) {
      const remaining = distance(next, RED, turns);
      if (remaining > longest) {
        best = move;
        longest = remaining;
      }
      if (longest === Infinity) break;
    }
    return best;
  }

  return { forcesMate, distance, bestMove };
}

export class Game {
  constructor(levels, settings) {
    this.levels = levels;
    this.settings = settings;
    this.events = [];
    this.tick = 0;
    this.selectStage(0);
  }

  selectStage(index) {
    if (!Number.isInteger(index) || !this.levels[index]) return false;
    this.index = index;
    this.reset('ready');
    return true;
  }

  reset(phase) {
    this.phase = phase;
    this.board = makeBoard(this.level.pieces);
    this.solver = createSolver();
    this.side = RED;
    this.selected = null;
    this.targets = [];
    this.hint = null;
    this.lastMove = null;
    this.focus = null;
    this.moves = 0;
    this.captures = 0;
    this.hints = 0;
    this.score = 0;
    this.combo = 0;
    this.delay = 0;
    this.outcome = null;
    this.events.length = 0;
    if (phase === 'playing') this.emit('start');
  }

  get level() { return this.levels[this.index]; }
  get remaining() { return Math.max(0, this.level.mate - this.moves); }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  drain() { return this.events.splice(0); }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.delay <= 0) return;
    this.delay -= dt;
    if (this.delay > 0) return;
    this.delay = 0;
    if (this.outcome) {
      this.phase = this.outcome;
      if (this.phase === 'win') this.score += this.settings.mateScore;
      this.emit(this.phase, { at: this.board.indexOf('bg') });
      return;
    }
    const reply = this.solver.bestMove(this.board, BLACK, this.remaining);
    if (reply) this.play(reply);
    this.side = RED;
  }

  play(move) {
    const side = this.side;
    const captured = this.board[move.to];
    const piece = this.board[move.from];
    this.board = applyMove(this.board, move);
    this.lastMove = move;
    if (side === RED) this.focus = move.to;
    const check = inCheck(this.board, opponent(side));
    let gain = 0;
    if (side === RED) {
      this.moves++;
      if (captured) this.captures++;
      this.combo = check ? this.combo + 1 : 0;
      gain = (captured ? this.settings.captureScore : 0) + this.combo * this.settings.checkScore;
      this.score += gain;
    }
    this.emit('move', { ...move, side, piece, captured, check, gain, combo: this.combo });
  }

  tryMove(from, to) {
    if (this.phase !== 'playing' || this.side !== RED || this.delay || this.outcome) return false;
    const move = legalMoves(this.board, RED, from).find(candidate => candidate.to === to);
    if (!move) return false;
    this.play(move);
    this.selected = null;
    this.targets = [];
    this.hint = null;
    this.side = BLACK;
    const mate = inCheck(this.board, BLACK) && legalMoves(this.board, BLACK).length === 0;
    if (mate) {
      this.outcome = 'win';
    } else if (!this.solver.forcesMate(this.board, BLACK, this.remaining)) {
      this.outcome = 'loss';
    }
    this.delay = this.outcome ? this.settings.resultDelay : this.settings.replyDelay;
    return true;
  }

  tap(at) {
    if (this.phase !== 'playing' || this.side !== RED || !Number.isInteger(at) ||
        at < 0 || at >= this.board.length) return false;
    this.hint = null;
    if (this.targets.includes(at)) return this.tryMove(this.selected, at);
    this.selected = this.board[at]?.[0] === RED && this.selected !== at ? at : null;
    this.targets = this.selected === null ? [] : legalMoves(this.board, RED, at).map(move => move.to);
    if (this.selected !== null) this.focus = this.selected;
    if (this.selected !== null) this.emit('select');
    return true;
  }

  showHint() {
    if (this.phase !== 'playing' || this.side !== RED || this.delay) return false;
    const hint = this.solver.bestMove(this.board, RED, this.remaining);
    if (!hint) return false;
    this.selected = hint.from;
    this.focus = hint.from;
    this.targets = legalMoves(this.board, RED, hint.from).map(move => move.to);
    this.hint = hint.to;
    this.hints++;
    this.emit('hint');
    return true;
  }

  action(type, payload = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        if (payload.level !== undefined && !this.selectStage(payload.level - 1)) return false;
        this.reset('playing');
        return true;
      case 'restart':
        this.reset('playing');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (!this.selectStage(this.index + 1)) return false;
        this.reset('playing');
        return true;
      case 'menu':
        this.reset('ready');
        return true;
      case 'select_level':
        return this.phase === 'ready' && this.selectStage(payload.level - 1);
      case 'tap': {
        const rank = payload.y ?? payload.z;
        return Number.isInteger(payload.x) && Number.isInteger(rank) &&
          valid(payload.x, rank) && this.tap(indexAt(payload.x, rank));
      }
      case 'move':
        return Number.isInteger(payload.from) && Number.isInteger(payload.to) &&
          this.tryMove(payload.from, payload.to);
      case 'hint':
        return this.showHint();
      default:
        return false;
    }
  }
}
