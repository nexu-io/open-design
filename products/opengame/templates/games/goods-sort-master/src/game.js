import { GOODS, RULES, STAGES } from './config.js';

const copyBoard = wave => wave.map(shelf => [...shelf]);
const countGoods = board => board.flat().filter(Boolean).length;
const validStage = index => Number.isInteger(index) && index >= 0 && index < STAGES.length;
const formatPhase = phase => ({ title: 'ready', victory: 'win', gameover: 'loss' })[phase] ?? phase;

export class ShelfGame {
  events = [];

  constructor(index = 0) {
    this.setup(validStage(index) ? index : 0, 'title');
  }

  setup(index, phase) {
    const stage = STAGES[index];
    Object.assign(this, {
      index, stage, phase, wave: 0, board: copyBoard(stage.waves[0]),
      time: stage.seconds, score: 0, combo: 0, bestCombo: 0, moves: 0,
      cleared: 0, tick: 0, lastMatch: -Infinity, elapsed: 0, restock: 0,
      total: stage.waves.reduce((sum, wave) => sum + countGoods(wave), 0) / RULES.slots,
    });
    this.events.length = 0;
  }

  select(index) {
    if (this.phase !== 'title' || !validStage(index)) return false;
    this.setup(index, 'title');
    return true;
  }

  start(index = this.index) {
    if (!validStage(index)) return false;
    this.setup(index, 'playing');
    this.events.push({ type: 'start' });
    return true;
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

  next() {
    return this.phase === 'victory' && this.start(this.index + 1);
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (this.restock > 0) {
      this.restock -= dt;
      if (this.restock <= 0) {
        this.restock = 0;
        this.board = copyBoard(this.stage.waves[++this.wave]);
        this.events.push({ type: 'restock' });
      }
      return;
    }
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    if (this.elapsed - this.lastMatch > RULES.comboSeconds) this.combo = 0;
    if (this.time === 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }

  move(from, to) {
    if (this.phase !== 'playing' || this.restock || !this.hasCell(from) || !this.hasCell(to)) return false;
    const source = this.board[from.shelf];
    const target = this.board[to.shelf];
    const item = source[from.slot];
    if (!item || target[to.slot] !== null) return false;

    source[from.slot] = null;
    target[to.slot] = item;
    this.moves++;
    this.events.push({ type: 'move', from, to, item });
    if (target.every(value => value === item)) this.match(to.shelf, item);
    return true;
  }

  hasCell(cell) {
    return !!cell && Number.isInteger(cell.shelf) && Number.isInteger(cell.slot)
      && cell.shelf >= 0 && cell.shelf < this.board.length
      && cell.slot >= 0 && cell.slot < RULES.slots;
  }

  match(shelf, item) {
    this.board[shelf].fill(null);
    this.combo = Math.min(RULES.maxCombo, this.combo + 1);
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lastMatch = this.elapsed;
    this.cleared++;
    const points = RULES.matchPoints * this.combo;
    this.score += points;
    this.events.push({ type: 'match', shelf, item, points, combo: this.combo });
    if (this.cleared === this.total) {
      this.score += Math.ceil(this.time) * RULES.timeBonus;
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    } else if (this.board.every(row => row.every(value => value === null))) {
      this.restock = RULES.restockSeconds;
      this.events.push({ type: 'delivery' });
    }
  }

  hint() {
    if (this.phase !== 'playing' || this.restock) return null;
    let best = null;
    let bestRank = -Infinity;
    for (const [shelf, row] of this.board.entries()) {
      const kinds = new Set(row.filter(Boolean));
      for (const item of kinds) {
        const matches = row.filter(value => value === item).length;
        const mismatches = row.filter(value => value && value !== item).length;
        const rank = matches * 4 - mismatches;
        if (rank > bestRank) {
          best = { shelf, item };
          bestRank = rank;
        }
      }
    }
    if (!best) return null;
    // Clear the best shelf, then fill it with its most common item.
    const row = this.board[best.shelf];
    const mismatch = row.findIndex(value => value && value !== best.item);
    if (mismatch >= 0) {
      const shelf = this.board.findIndex((other, i) => i !== best.shelf && other.includes(null));
      if (shelf < 0) return null;
      return { from: { shelf: best.shelf, slot: mismatch }, to: { shelf, slot: this.board[shelf].indexOf(null) } };
    }
    const shelf = this.board.findIndex((other, i) => i !== best.shelf && other.includes(best.item));
    if (shelf < 0) return null;
    return { from: { shelf, slot: this.board[shelf].indexOf(best.item) }, to: { shelf: best.shelf, slot: row.indexOf(null) } };
  }

  drainEvents() {
    return this.events.splice(0);
  }

  getState() {
    const phase = formatPhase(this.phase);
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, time: this.time,
      moves: this.moves, combo: this.combo, bestCombo: this.bestCombo,
      cleared: this.cleared, total: this.total, wave: this.wave + 1,
    };
  }
}

export function runSelfTests() {
  const check = (test, detail) => ({ pass: Boolean(test), detail });
  const game = new ShelfGame();
  const ready = game.getState();
  game.start();
  const first = game.move({ shelf: 1, slot: 1 }, { shelf: 0, slot: 2 });
  const second = game.move({ shelf: 1, slot: 1 }, { shelf: 0, slot: 2 });
  const moved = game.move({ shelf: 1, slot: 2 }, { shelf: 0, slot: 2 });
  const cleared = game.board[0].every(value => value === null) && game.score === 100;
  game.update(0.1);
  game.pause();
  const pausedTick = game.tick;
  const pausedTime = game.time;
  game.update(5);
  const paused = game.tick === pausedTick && game.time === pausedTime;
  game.resume();
  game.update(100);
  const lost = game.getState().result === 'loss';
  game.start();
  for (let turn = 0; turn < 10 && game.phase === 'playing'; turn++) {
    const move = game.hint();
    if (move) game.move(move.from, move.to);
  }
  const won = game.getState().result === 'win' && game.bestCombo === 3 && game.next();

  return {
    contract: check(ready.phase === 'ready' && ready.players[ready.selfId].connected, 'Title and single-player state are published.'),
    threeOfAKind: check(moved && cleared, 'A matching shelf clears and awards 100 points.'),
    invalidMove: check(!first && !second && !game.move({ shelf: -1, slot: 0 }, null), 'Invalid or empty source slots cannot move.'),
    pauseAndClock: check(paused && pausedTick === 1 && lost, 'Only play advances the clock and a timeout records a loss.'),
    winAndProgression: check(won && game.index === 1 && game.tick === 0, 'The last trio wins, including a combo and a clean next stage.'),
    stageInventory: check(STAGES.every(stage => stage.waves.every(wave => {
      const items = wave.flat();
      return wave.every(row => row.length === RULES.slots)
        && items.filter(item => !item).length >= RULES.slots
        && items.every(item => !item || (item in GOODS && items.filter(other => other === item).length % RULES.slots === 0));
    })), 'Every delivery has complete trios and at least three free slots.'),
    hintAndRestock: check(STAGES.every((stage, i) => {
      const play = new ShelfGame(i);
      play.start();
      for (let turn = 0; turn < 200 && play.phase === 'playing'; turn++) {
        if (play.restock) {
          play.update(RULES.restockSeconds);
          continue;
        }
        const hint = play.hint();
        if (!hint || !play.move(hint.from, hint.to)) return false;
      }
      return play.phase === 'victory' && play.wave === stage.waves.length - 1;
    }), 'Legal suggested moves clear every authored stage, including all deliveries.'),
  };
}
