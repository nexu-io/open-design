import { DIFFICULTIES, FILES, INITIAL_FEN, STAGES, TIMING, VALUES } from './config.js';

const KNIGHTS = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const DIAGONALS = [[-1,-1],[-1,1],[1,-1],[1,1]];
const STRAIGHTS = [[-1,0],[1,0],[0,-1],[0,1]];
const DIRECTIONS = [...DIAGONALS, ...STRAIGHTS];
export const PROMOTIONS = ['q', 'r', 'b', 'n'];
export const opposite = color => color === 'w' ? 'b' : 'w';
export const colorOf = piece => piece === piece.toUpperCase() ? 'w' : 'b';
const colored = (piece, color) => color === 'w' ? piece.toUpperCase() : piece;
const row = square => square >> 3;
const column = square => square & 7;
const at = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1;
export const squareName = square => FILES[column(square)] + (8 - row(square));
export const parseSquare = name => {
  if (Number.isInteger(name)) return name >= 0 && name < 64 ? name : -1;
  return typeof name === 'string' && /^[a-h][1-8]$/.test(name) ? at(8 - Number(name[1]), FILES.indexOf(name[0])) : -1;
};

export function readFen(fen) {
  const [placement, turn, rights, ep, half = 0, full = 1] = fen.split(' ');
  const board = [...placement.replaceAll('/', '').replace(/[1-8]/g, n => '.'.repeat(Number(n)))]
    .map(piece => piece === '.' ? null : piece);
  return { board, turn, rights: rights === '-' ? '' : rights, ep: parseSquare(ep), half: Number(half), full: Number(full) };
}

export function attacked(position, square, by) {
  const { board } = position;
  const r = row(square);
  const c = column(square);
  const matches = (target, piece) => board[target] === colored(piece, by);
  const pawnRow = r + (by === 'w' ? 1 : -1);
  if (matches(at(pawnRow, c - 1), 'p') || matches(at(pawnRow, c + 1), 'p')) return true;
  if (KNIGHTS.some(([dr, dc]) => matches(at(r + dr, c + dc), 'n'))) return true;
  for (const [dr, dc] of DIRECTIONS) {
    for (let step = 1; step < 8; step++) {
      const target = at(r + dr * step, c + dc * step);
      if (target < 0) break;
      if (!board[target]) continue;
      if (matches(target, 'q') || matches(target, dr && dc ? 'b' : 'r') || (step === 1 && matches(target, 'k'))) return true;
      break;
    }
  }
  return false;
}

export const inCheck = (position, side = position.turn) =>
  attacked(position, position.board.indexOf(colored('k', side)), opposite(side));

function pseudoMoves(position) {
  const { board, turn, rights, ep } = position;
  const moves = [];
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (!piece || colorOf(piece) !== turn) continue;
    const type = piece.toLowerCase();
    const r = row(from);
    const c = column(from);
    const add = (to, extra = {}) => {
      if (to < 0 || board[to]?.toLowerCase() === 'k') return;
      const captured = board[extra.epCapture ?? to];
      const move = { from, to, piece, captured, ...extra };
      if (type === 'p' && (row(to) === 0 || row(to) === 7)) {
        for (const promotion of PROMOTIONS) moves.push({ ...move, promotion });
      } else moves.push(move);
    };
    if (type === 'p') {
      const direction = turn === 'w' ? -1 : 1;
      const one = at(r + direction, c);
      const two = at(r + direction * 2, c);
      if (one >= 0 && !board[one]) {
        add(one);
        if (r === (turn === 'w' ? 6 : 1) && !board[two]) add(two);
      }
      for (const dc of [-1, 1]) {
        const to = at(r + direction, c + dc);
        if (to < 0) continue;
        if (board[to] && colorOf(board[to]) !== turn) add(to);
        if (to === ep && !board[to] && board[at(r, c + dc)] === colored('p', opposite(turn))) {
          add(to, { epCapture: at(r, c + dc) });
        }
      }
      continue;
    }
    const directions = { n: KNIGHTS, b: DIAGONALS, r: STRAIGHTS, q: DIRECTIONS, k: DIRECTIONS }[type];
    const maximum = type === 'k' || type === 'n' ? 1 : 7;
    for (const [dr, dc] of directions) {
      for (let step = 1; step <= maximum; step++) {
        const to = at(r + dr * step, c + dc * step);
        if (to < 0) break;
        if (!board[to] || colorOf(board[to]) !== turn) add(to);
        if (board[to]) break;
      }
    }
    if (type !== 'k' || from !== (turn === 'w' ? 60 : 4) || !rights || inCheck(position)) continue;
    for (const direction of [1, -1]) {
      const symbol = colored(direction === 1 ? 'k' : 'q', turn);
      const rookFrom = from + (direction === 1 ? 3 : -4);
      if (!rights.includes(symbol) || board[rookFrom] !== colored('r', turn)) continue;
      if (board[from + direction] || board[from + 2 * direction] || (direction === -1 && board[from - 3])) continue;
      if (attacked(position, from + direction, opposite(turn))) continue;
      add(from + 2 * direction, { rookFrom, rookTo: from + direction });
    }
  }
  return moves;
}

export function applyMove(position, move) {
  const { from, to, piece, captured, promotion, epCapture, rookFrom, rookTo } = move;
  const board = position.board.slice();
  const pawn = piece.toLowerCase() === 'p';
  board[from] = null;
  board[to] = promotion ? colored(promotion, position.turn) : piece;
  if (epCapture !== undefined) board[epCapture] = null;
  if (rookFrom !== undefined) {
    board[rookTo] = board[rookFrom];
    board[rookFrom] = null;
  }
  let rights = position.rights;
  if (piece === 'K') rights = rights.replace(/[KQ]/g, '');
  if (piece === 'k') rights = rights.replace(/[kq]/g, '');
  for (const [home, symbol] of [[0, 'q'], [7, 'k'], [56, 'Q'], [63, 'K']]) {
    if (from === home || to === home) rights = rights.replace(symbol, '');
  }
  return {
    board, rights, turn: opposite(position.turn), ep: pawn && Math.abs(to - from) === 16 ? (to + from) / 2 : -1,
    half: pawn || captured ? 0 : position.half + 1, full: position.full + Number(position.turn === 'b')
  };
}

export const legalMoves = position => pseudoMoves(position).filter(move => !inCheck(applyMove(position, move), position.turn));
const signature = (position, moves) =>
  position.board.map(piece => piece ?? '.').join('') + position.turn + position.rights +
  (moves.some(move => move.epCapture !== undefined) ? position.ep : '-');

function deadMaterial(board) {
  const pieces = board.flatMap((piece, square) =>
    piece && piece.toLowerCase() !== 'k' ? [{ type: piece.toLowerCase(), shade: (row(square) + column(square)) % 2 }] : []);
  return !pieces.length || (pieces.length === 1 && 'bn'.includes(pieces[0].type)) ||
    pieces.every(piece => piece.type === 'b' && piece.shade === pieces[0].shade);
}

function notation(move, legal, check, mate) {
  const suffix = mate ? '#' : check ? '+' : '';
  if (move.rookFrom !== undefined) return (move.to > move.from ? 'O-O' : 'O-O-O') + suffix;
  const type = move.piece.toLowerCase();
  let prefix = type === 'p' ? (move.captured ? FILES[column(move.from)] : '') : type.toUpperCase();
  const rivals = legal.filter(other => other.to === move.to && other.piece === move.piece && other.from !== move.from);
  if (type !== 'p' && rivals.length) {
    if (rivals.every(other => column(other.from) !== column(move.from))) prefix += FILES[column(move.from)];
    else if (rivals.every(other => row(other.from) !== row(move.from))) prefix += 8 - row(move.from);
    else prefix += squareName(move.from);
  }
  return prefix + (move.captured ? 'x' : '') + squareName(move.to) +
    (move.promotion ? '=' + move.promotion.toUpperCase() : '') + suffix;
}

function evaluation(position) {
  let white = 0;
  position.board.forEach((piece, square) => {
    if (!piece) return;
    const side = colorOf(piece);
    const type = piece.toLowerCase();
    const center = 7 - Math.abs(3.5 - row(square)) - Math.abs(3.5 - column(square));
    const advance = side === 'w' ? 6 - row(square) : row(square) - 1;
    const bonus = type === 'k' ? -center * 4 : center * (type === 'n' ? 8 : 3);
    white += (side === 'w' ? 1 : -1) * (VALUES[type] + bonus + (type === 'p' ? advance * 9 : 0));
  });
  return position.turn === 'w' ? white : -white;
}

const movePriority = move => (move.captured ? 10 * VALUES[move.captured.toLowerCase()] - VALUES[move.piece.toLowerCase()] : 0) +
  (move.promotion ? VALUES[move.promotion] : 0) + (move.rookFrom !== undefined ? 60 : 0);
const ordered = moves => moves.sort((a, b) => movePriority(b) - movePriority(a));
const MATE = 100000;
const SEARCH_LIMIT = Symbol('Search limit');

function search(position, depth, alpha, beta, ply, budget) {
  if (--budget.nodes < 0 || (budget.nodes % 48 === 0 && performance.now() > budget.until)) throw SEARCH_LIMIT;
  if (!depth && !inCheck(position)) return evaluation(position);
  const moves = ordered(legalMoves(position));
  if (!moves.length) return inCheck(position) ? -MATE + ply : 0;
  if (position.half >= 100 || deadMaterial(position.board)) return 0;
  if (!depth) return evaluation(position);
  let best = -Infinity;
  for (const move of moves) {
    const score = -search(applyMove(position, move), depth - 1, -beta, -alpha, ply + 1, budget);
    best = Math.max(best, score);
    alpha = Math.max(alpha, score);
    if (alpha >= beta) break;
  }
  return best;
}

export function chooseMove(position, legal, difficulty) {
  const { depth, variety } = difficulty;
  let candidates = ordered(legal.slice());
  let best = candidates[0];
  const budget = { nodes: 19000, until: performance.now() + 72 };
  const noise = new Map(candidates.map(move => [move, Math.random() * variety]));
  for (let horizon = 1; horizon <= depth; horizon++) {
    try {
      const scores = [];
      let alpha = -Infinity;
      for (const move of candidates) {
        const bias = noise.get(move);
        const score = -search(applyMove(position, move), horizon - 1, -Infinity, -(alpha - bias), 1, budget) + bias;
        scores.push({ move, score });
        alpha = Math.max(alpha, score);
      }
      scores.sort((a, b) => b.score - a.score);
      best = scores[0].move;
      candidates = scores.map(entry => entry.move);
      if (scores[0].score > MATE - 10) break;
    } catch (error) {
      if (error !== SEARCH_LIMIT) throw error;
      break;
    }
  }
  return best;
}

export function forcedMate(position, plies, memo = new Map()) {
  if (!plies && (position.turn !== 'b' || !inCheck(position))) return false;
  const moves = legalMoves(position);
  if (!moves.length) return position.turn === 'b' && inCheck(position);
  if (!plies || position.half >= 100 || deadMaterial(position.board)) return false;
  const id = signature(position, moves) + '/' + plies;
  if (memo.has(id)) return memo.get(id);
  const wins = move => forcedMate(applyMove(position, move), plies - 1, memo);
  const result = position.turn === 'w' ? ordered(moves).some(wins) : moves.every(wins);
  memo.set(id, result);
  return result;
}

export class ChessGame {
  constructor() {
    this.mode = 'stage';
    this.level = 0;
    this.difficulty = 1;
    this.tick = 0;
    this.setup('ready');
  }

  setup(phase = 'playing') {
    this.phase = phase;
    this.result = null;
    this.reason = '';
    this.position = readFen(this.mode === 'stage' ? STAGES[this.level].fen : INITIAL_FEN);
    this.legal = legalMoves(this.position);
    this.selected = -1;
    this.promotion = null;
    this.last = null;
    this.history = [];
    this.captured = [];
    this.score = 0;
    this.combo = 0;
    this.whiteMoves = 0;
    this.elapsed = 0;
    this.aiTime = TIMING.aiDelay;
    this.thinking = false;
    this.check = inCheck(this.position);
    this.repetitions = new Map([[signature(this.position, this.legal), 1]]);
    this.events = [{ type: 'reset' }];
  }

  get botTurn() {
    return this.mode !== 'local' && this.position.turn === 'b';
  }

  get available() {
    return this.legal.filter(move => move.from === this.selected);
  }

  pick(square) {
    if (this.phase !== 'playing' || this.botTurn || this.promotion || square < 0) return false;
    if (this.available.some(move => move.to === square)) return this.play(this.selected, square);
    const piece = this.position.board[square];
    this.selected = piece && colorOf(piece) === this.position.turn && square !== this.selected ? square : -1;
    if (this.selected >= 0) this.events.push({ type: 'select' });
    return true;
  }

  play(from, to, promotion) {
    if (this.phase !== 'playing' || this.botTurn || this.promotion) return false;
    const choices = this.legal.filter(move => move.from === from && move.to === to);
    if (!choices.length) return false;
    if (choices[0].promotion && promotion === undefined) {
      this.promotion = choices;
      return true;
    }
    const move = choices.find(option => option.promotion === promotion);
    if (!move) return false;
    this.commit(move);
    return true;
  }

  promote(piece) {
    if (this.phase !== 'playing' || !this.promotion) return false;
    const move = this.promotion.find(option => option.promotion === piece);
    if (!move) return false;
    this.commit(move);
    return true;
  }

  finish(result, reason) {
    this.result = result;
    this.reason = reason;
    this.phase = result ?? 'paused';
    this.events.push({ type: result ?? 'draw' });
  }

  commit(move) {
    const mover = this.position.turn;
    const previous = this.legal;
    this.position = applyMove(this.position, move);
    this.legal = legalMoves(this.position);
    this.check = inCheck(this.position);
    const mate = this.check && !this.legal.length;
    this.history.push(notation(move, previous, this.check, mate));
    this.last = move;
    this.selected = -1;
    this.promotion = null;
    this.aiTime = TIMING.aiDelay;
    if (mover === 'w') this.whiteMoves++;
    if (move.captured) this.captured.push(move.captured);
    let points = 0;
    if (mover === 'w' || this.mode === 'local') {
      if (move.captured) this.combo++;
      else if (!this.check) this.combo = 0;
      points = (move.captured ? VALUES[move.captured.toLowerCase()] / 10 * Math.max(1, this.combo) : 0) +
        (mate ? 150 : this.check ? 25 : 0) + (move.promotion ? 35 : 0);
      this.score += points;
    }
    this.events.push({ type: 'move', move, check: this.check, mate, points, combo: this.combo });
    if (mate) {
      const won = mover === 'w' || this.mode === 'local';
      this.finish(won ? 'win' : 'loss', (mover === 'w' ? 'Ivory' : 'Jade') + ' wins by checkmate.');
    } else if (this.mode === 'stage' && this.whiteMoves >= STAGES[this.level].moves) {
      this.finish('loss', 'The move limit is up.');
    } else {
      const id = signature(this.position, this.legal);
      const count = (this.repetitions.get(id) ?? 0) + 1;
      this.repetitions.set(id, count);
      const draw = !this.legal.length ? 'Stalemate.' : deadMaterial(this.position.board) ? 'Insufficient material.' :
        count >= 3 ? 'Threefold repetition.' : this.position.half >= 100 ? 'Fifty-move rule.' : '';
      if (draw) this.finish(this.mode === 'stage' ? 'loss' : null, draw);
    }
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (!this.botTurn) return;
    this.aiTime -= dt;
    if (this.aiTime > 0) return;
    if (this.thinking) return;
    this.thinking = true;
    this.events.push({ type: 'think', position: this.position, legal: this.legal,
      remaining: this.mode === 'stage' ? STAGES[this.level].moves - this.whiteMoves : null,
      difficulty: this.difficulty });
  }

  acceptReply(move) {
    if (!this.thinking || !this.botTurn || this.phase !== 'playing') return false;
    const legal = this.legal.find(option => option.from === move?.from && option.to === move?.to &&
      option.promotion === move?.promotion);
    if (!legal) return false;
    this.thinking = false;
    this.commit(legal);
    return true;
  }
}

export function opponentMove({ position, legal, remaining, difficulty }) {
  if (remaining === null) return chooseMove(position, legal, DIFFICULTIES[difficulty]);
  const memo = new Map();
  let replies = ordered(legal.slice());
  for (let plies = remaining * 2 - 1; plies >= 1; plies -= 2) {
    const defenses = replies.filter(move => !forcedMate(applyMove(position, move), plies, memo));
    if (!defenses.length) break;
    replies = defenses;
  }
  return chooseMove(position, replies, DIFFICULTIES[1]);
}
