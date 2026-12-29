import { AI, AXES, HUMAN, SIZE, STAGES, THINK_TIME } from './config.js';

const CENTER = (SIZE - 1) / 2;
const WIN = 100000;
const PATTERN_VALUE = [0, 2, 16, 95];
const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;
const index = (x, y) => y * SIZE + x;
const read = (board, x, y) => inside(x, y) ? board[index(x, y)] : -1;
const opponent = (side) => side === HUMAN ? AI : HUMAN;

export function winningLine(board, x, y, side) {
  for (const [dx, dy] of AXES) {
    const line = [{ x, y }];
    for (const sign of [-1, 1]) {
      for (let i = 1; read(board, x + dx * i * sign, y + dy * i * sign) === side; i++) {
        const point = { x: x + dx * i * sign, y: y + dy * i * sign };
        if (sign < 0) line.unshift(point);
        else line.push(point);
      }
    }
    if (line.length >= 5) return line;
  }
  return [];
}

function threat(board, x, y, side) {
  let score = 0;
  let threes = 0;
  let fours = 0;
  for (const [dx, dy] of AXES) {
    const line = [];
    for (let i = -4; i <= 4; i++) line.push(i === 0 ? side : read(board, x + dx * i, y + dy * i));
    let finish = 0;
    let best = 0;
    for (let start = 0; start <= 4; start++) {
      let stones = 0;
      let gaps = 0;
      let empties = 0;
      for (let i = start; i < start + 5; i++) {
        if (line[i] === side) stones++;
        if (line[i] === 0) {
          gaps |= 1 << i;
          empties++;
        }
      }
      if (stones === 5) return WIN;
      if (stones + empties !== 5) continue;
      if (stones === 4) finish |= gaps;
      const open = Number(line[start - 1] === 0) + Number(line[start + 5] === 0);
      best = Math.max(best, (PATTERN_VALUE[stones] ?? 0) * (1 + open * 0.9));
    }
    if (finish) {
      fours++;
      score += (finish & (finish - 1)) ? 18000 : 1800;
    } else {
      if (best >= 180) threes++;
      score += best;
    }
  }
  return score + (fours > 1 ? 17000 : 0) + (threes > 1 ? 1900 : 0) + (fours && threes ? 3800 : 0);
}

function candidates(board, side, defense) {
  const frontier = new Set();
  for (let i = 0; i < board.length; i++) {
    if (!board[i]) continue;
    const x = i % SIZE;
    const y = Math.floor(i / SIZE);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (read(board, x + dx, y + dy) === 0) frontier.add(index(x + dx, y + dy));
      }
    }
  }
  if (!frontier.size && read(board, CENTER, CENTER) === 0) frontier.add(index(CENTER, CENTER));
  return [...frontier].map((cell) => {
    const x = cell % SIZE;
    const y = Math.floor(cell / SIZE);
    const attack = threat(board, x, y, side);
    const block = threat(board, x, y, opponent(side));
    const center = (SIZE - Math.abs(x - CENTER) - Math.abs(y - CENTER)) * 0.75;
    const value = attack === WIN ? WIN * 3 : block === WIN ? WIN * 2 : attack + block * defense + center;
    return { x, y, cell, attack, block, value };
  }).sort((a, b) => b.value - a.value || a.cell - b.cell);
}

export function chooseMove(board, stage) {
  const moves = candidates(board, AI, stage.defense);
  if (!moves.length || moves[0].attack === WIN || !stage.depth) return moves[0];
  const forced = moves.filter((move) => move.block === WIN);
  let best = moves[0];
  let bestValue = -Infinity;
  for (const move of (forced.length ? forced : moves).slice(0, stage.width)) {
    board[move.cell] = AI;
    const replies = candidates(board, HUMAN, 1.05);
    const urgent = replies.filter((reply) => reply.attack === WIN);
    const protect = replies.filter((reply) => reply.block === WIN);
    const likely = urgent.length ? urgent : protect.length ? protect : replies;
    let risk = 0;
    for (const reply of likely.slice(0, stage.depth === 2 ? 3 : 1)) {
      let danger = reply.attack;
      if (reply.attack < WIN && stage.depth === 2) {
        board[reply.cell] = HUMAN;
        const follow = candidates(board, AI, stage.defense)[0];
        board[reply.cell] = 0;
        if (follow?.attack === WIN) danger = -WIN;
        else if (follow) danger -= 0.58 * follow.attack;
      }
      risk = Math.max(risk, danger);
    }
    board[move.cell] = 0;
    const value = move.value - risk * 1.45;
    if (value > bestValue) {
      best = move;
      bestValue = value;
    }
  }
  return best;
}

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.level = 0;
    this.tick = 0;
    this.load('title');
  }

  get stage() { return STAGES[this.level]; }

  load(phase) {
    this.phase = phase;
    this.board = new Uint8Array(SIZE * SIZE);
    for (const [x, y, side] of this.stage.opening) this.board[index(x, y)] = side;
    this.turn = HUMAN;
    this.last = null;
    this.player = null;
    this.line = [];
    this.score = 0;
    this.moves = 0;
    this.combos = 0;
    this.think = 0;
    this.draw = false;
    this.onEvent({ type: 'reset' });
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.load('title');
    return true;
  }

  start() { this.load('playing'); }

  next() {
    if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
    this.level++;
    this.start();
    return true;
  }

  title() { this.load('title'); }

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

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.turn !== AI) return;
    this.think -= dt;
    if (this.think > 0) return;
    const move = chooseMove(this.board, this.stage);
    if (move) this.place(move.x, move.y, AI);
  }

  play(x, y) { return this.place(x, y, HUMAN); }

  place(x, y, side) {
    if (this.phase !== 'playing' || this.turn !== side || !Number.isInteger(x) ||
      !Number.isInteger(y) || read(this.board, x, y) !== 0) return false;
    const combo = side === HUMAN && threat(this.board, x, y, side) >= 1600;
    this.board[index(x, y)] = side;
    this.last = { x, y, side };
    if (side === HUMAN) {
      this.player = { x, y };
      this.moves++;
      this.score += combo ? 150 : 25;
      this.combos += Number(combo);
    }
    this.line = winningLine(this.board, x, y, side);
    this.draw = !this.line.length && !this.board.includes(0);
    if (this.line.length || this.draw) {
      this.phase = this.line.length && side === HUMAN ? 'victory' : 'gameover';
      if (this.phase === 'victory') this.score += 500 + this.level * 100;
    } else {
      this.turn = opponent(side);
      this.think = THINK_TIME;
    }
    this.onEvent({ type: 'move', ...this.last, combo, phase: this.phase, draw: this.draw });
    return true;
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player?.x ?? 0, z: this.player?.y ?? 0 } },
      phase,
      result: phase === 'win' || (phase === 'loss' && !this.draw) ? phase : null,
    };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, moves: this.moves, combos: this.combos, tick: this.tick };
  }
}
