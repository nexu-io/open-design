import { CAPACITY, LEVELS, PALETTE, POINTS, POUR } from './config.js';

const oneHue = tube => tube.every(hue => hue === tube[0]);
export const pure = tube => tube.length === CAPACITY && oneHue(tube);
const pureCount = board => board.filter(pure).length;

export function amountToPour(board, from, to) {
  const source = board[from], target = board[to];
  if (!source?.length || !target || from === to || pure(source)) return 0;
  const hue = source.at(-1);
  if (target.length >= CAPACITY || (target.length && target.at(-1) !== hue)) return 0;
  let count = 0;
  for (let i = source.length - 1; i >= 0 && source[i] === hue; i--) count++;
  return Math.min(count, CAPACITY - target.length);
}

function hasMoves(board) {
  return board.some((source, from) => board.some((target, to) =>
    (target.length || !oneHue(source)) && amountToPour(board, from, to) > 0));
}

export class Game {
  constructor() {
    this.tick = 0;
    this.level = 0;
    this.events = [];
    this.load('title');
  }

  load(phase) {
    this.phase = phase;
    this.board = LEVELS[this.level].tubes.map(tube => [...tube].map(Number));
    this.selected = -1;
    this.pour = null;
    this.score = 0;
    this.moves = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.extra = 1;
    this.seconds = 0;
    this.history = [];
    this.events.length = 0;
  }

  setLevel(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.load('title');
    return true;
  }

  tap(index) {
    if (this.phase !== 'playing' || this.pour || !this.board[index]) return false;
    const tube = this.board[index];
    if (index === this.selected) {
      this.selected = -1;
      return true;
    }
    if (this.selected !== -1) return this.beginPour(this.selected, index);
    if (!tube.length || pure(tube)) {
      this.events.push({ type: 'reject', index, reason: tube.length ? 'That vial is already pure.' : 'Pick a vial with liquid first.' });
      return false;
    }
    this.selected = index;
    this.events.push({ type: 'select', hue: tube.at(-1) });
    return true;
  }

  beginPour(from, to) {
    if (this.phase !== 'playing' || this.pour || !Number.isInteger(from) || !Number.isInteger(to)) return false;
    const count = amountToPour(this.board, from, to);
    if (!count) {
      this.events.push({
        type: 'reject', index: to,
        reason: this.board[to]?.length === CAPACITY ? 'That vial is full.' : 'Choose an empty vial or a matching top color.',
      });
      return false;
    }
    this.pour = {
      from, to, count, hue: this.board[from].at(-1),
      transfer: POUR.transfer + (count - 1) * POUR.perLayer, time: 0, sounded: false,
    };
    this.selected = -1;
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.seconds += dt;
    if (!this.pour) return;
    const pour = this.pour;
    pour.time += dt;
    if (!pour.sounded && pour.time >= POUR.approach) {
      pour.sounded = true;
      this.events.push({ type: 'pour', hue: pour.hue, duration: pour.transfer });
    }
    if (pour.time >= POUR.approach + pour.transfer + POUR.settle) this.finishPour();
  }

  finishPour() {
    const { from, to, count, hue } = this.pour;
    const { score, combo, bestCombo } = this;
    const source = this.board[from], target = this.board[to];
    this.history.push({ from, to, source: source.slice(), target: target.slice(), score, combo, bestCombo });
    const before = Number(pure(source)) + Number(pure(target));
    target.push(...source.splice(-count));
    const completed = Number(pure(source)) + Number(pure(target)) - before;
    this.combo = completed ? this.combo + 1 : 0;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = count * POINTS.layer + completed * POINTS.pure + Math.max(0, this.combo - 1) * POINTS.combo;
    this.moves++;
    this.score += points;
    this.events.push({ type: 'land', index: to, hue, points, completed, combo: this.combo });
    this.pour = null;
    if (this.board.every(tube => !tube.length || pure(tube))) {
      this.phase = 'victory';
      this.score += POINTS.stage;
      this.events.push({ type: 'win' });
    } else if (!this.extra && !hasMoves(this.board)) {
      this.phase = 'gameover';
    }
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || this.pour || !this.history.length) return false;
    const { from, to, source, target, score, combo, bestCombo } = this.history.pop();
    this.board[from] = source;
    this.board[to] = target;
    Object.assign(this, { score, combo, bestCombo, phase: 'playing', selected: -1 });
    this.moves--;
    this.events.push({ type: 'undo' });
    return true;
  }

  get blocked() { return !hasMoves(this.board); }

  stats() {
    return {
      score: this.score, level: this.level + 1, moves: this.moves, tick: this.tick,
      time: Math.floor(this.seconds), combo: this.combo, bestCombo: this.bestCombo,
      pure: pureCount(this.board), colors: LEVELS[this.level].tubes.filter(Boolean).length,
      extra: this.extra,
    };
  }

  dispatch(action) {
    const { type, index, from, to, level } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        if (level !== undefined && !this.setLevel(level - 1)) return false;
        this.load('playing');
        return true;
      case 'restart': this.load('playing'); return true;
      case 'title': this.load('title'); return true;
      case 'select_stage': return this.setLevel(level - 1);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || !LEVELS[this.level + 1]) return false;
        this.level++;
        this.load('playing');
        return true;
      case 'tap':
      case 'select': return Number.isInteger(index) && this.tap(index);
      case 'pour': return this.beginPour(from, to);
      case 'undo': return this.undo();
      case 'extra_tube':
        if (this.phase !== 'playing' || this.pour || !this.extra) return false;
        this.extra--;
        this.selected = -1;
        this.board.push([]);
        this.events.push({ type: 'extra' });
        return true;
      default: return false;
    }
  }
}

export function runSelfTests() {
  const test = new Game();
  const results = {};
  function check(name, detail, verify) {
    try { results[name] = { pass: Boolean(verify()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  }
  function transfer(from, to) {
    if (!test.dispatch({ type: 'pour', from, to })) return false;
    while (test.pour) test.step(0.04);
    return true;
  }
  check('stage_inventory', 'All ten layouts contain exactly one full vial per color and two empties.', () =>
    LEVELS.length === 10 && LEVELS.every(({ tubes }) => {
      const counts = new Map();
      for (const hue of tubes.join('')) counts.set(hue, (counts.get(hue) ?? 0) + 1);
      return tubes.filter(tube => !tube).length === 2 &&
        tubes.every(tube => !tube || tube.length === CAPACITY) &&
        [...counts].every(([hue, n]) => PALETTE[Number(hue)] && n === CAPACITY);
    }));
  check('legal_transfer', 'Only the contiguous top run transfers and the destination capacity is respected.', () =>
    amountToPour([[0, 1, 1], [1, 1, 1]], 0, 1) === 1 &&
    amountToPour([[0, 1], [0]], 0, 1) === 0 && amountToPour([[0, 1, 1], []], 0, 1) === 2);
  check('tick_and_pause', 'Tick advances on live steps and a paused pour retains its position.', () => {
    test.dispatch('start');
    test.beginPour(0, 3);
    test.step(0.04);
    test.dispatch('pause');
    test.step(0.04);
    const pass = test.stats().tick === 1 && test.pour.time === 0.04;
    test.dispatch('resume');
    return pass && test.phase === 'playing';
  });
  check('undo_and_spare', 'Undo restores the liquid and score while the one-use spare remains available on the board.', () => {
    test.dispatch('restart');
    const before = JSON.stringify(test.board);
    return transfer(0, 3) && test.score > 0 && test.dispatch('extra_tube') && !test.dispatch('extra_tube') &&
      test.dispatch('undo') && test.score === 0 && test.moves === 0 &&
      JSON.stringify(test.board.slice(0, -1)) === before && !test.board.at(-1).length;
  });
  check('victory_and_advance', 'The first stage can be cleared and advancing starts the next stage cleanly.', () => {
    test.dispatch('restart');
    return transfer(0, 3) && transfer(1, 0) && transfer(1, 3) &&
      test.phase === 'victory' && test.bestCombo === 2 && test.dispatch('next_level') &&
      test.phase === 'playing' && test.stats().level === 2 && test.moves === 0;
  });
  check('dead_end', 'A spare keeps a blocked board recoverable, and undo reopens a dead end.', () => {
    test.board = [[0, 0, 1], [2, 2, 3], [3, 3, 2], [1, 1, 0]];
    const pass = !hasMoves(test.board);
    test.dispatch('restart');
    test.board = [[0, 0, 1, 1], [2, 1], [3, 3, 3, 2], [1, 0, 0, 3]];
    test.extra = 0;
    return pass && transfer(0, 1) && test.phase === 'gameover' &&
      test.dispatch('undo') && test.phase === 'playing';
  });
  return results;
}
