import { LEVELS, SOCKETS } from './config.js';

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(index = this.index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.occupied = this.level.initial;
    this.active = this.level.masks.map(() => true);
    this.selected = null;
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.time = 0;
    this.lastDrop = -Infinity;
    this.history = [];
    this.onEvent({ type: 'reset' });
  }

  get left() { return this.level.limit - this.moves; }
  get remaining() { return this.active.filter(Boolean).length; }
  hasBolt(socket) { return Boolean(this.occupied & (1 << socket)); }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time += dt;
  }

  tap(socket) {
    if (this.phase !== 'playing' || !this.level.sockets.includes(socket)) return false;
    if (this.hasBolt(socket)) {
      this.selected = this.selected === socket ? null : socket;
      this.onEvent({ type: this.selected === null ? 'cancel' : 'select', socket });
      return true;
    }
    if (this.selected === null) {
      this.onEvent({ type: 'empty', socket });
      return false;
    }
    return this.relocate(this.selected, socket);
  }

  relocate(from, to) {
    if (this.phase !== 'playing' || !this.level.sockets.includes(from) ||
        !this.level.sockets.includes(to) || !this.hasBolt(from) || this.hasBolt(to)) return false;

    const { occupied, moves, score, combo, lastDrop } = this;
    this.history.push({ occupied, moves, score, combo, lastDrop, active: [...this.active] });
    this.occupied ^= (1 << from) | (1 << to);
    this.selected = null;
    this.moves++;
    this.onEvent({ type: 'move', from, to });

    const dropped = [];
    this.level.masks.forEach((mask, index) => {
      if (this.active[index] && !(mask & this.occupied)) {
        this.active[index] = false;
        dropped.push(index);
      }
    });
    if (dropped.length) {
      this.combo = dropped.length + (this.time - this.lastDrop < 2.3 ? this.combo : 0);
      this.lastDrop = this.time;
      const points = dropped.length * 100 + (this.combo - 1) * 25;
      this.score += points;
      this.onEvent({ type: 'drop', dropped, points, combo: this.combo, from });
    }
    if (this.remaining === 0) {
      this.score += this.left * 30;
      this.finish('victory');
    } else if (this.left === 0) {
      this.finish('gameover');
    }
    return true;
  }

  finish(phase) {
    this.phase = phase;
    this.onEvent({ type: phase });
  }

  undo() {
    if (this.phase !== 'playing' || !this.history.length) return false;
    Object.assign(this, this.history.pop(), { selected: null });
    this.onEvent({ type: 'undo' });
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
    if (this.phase !== 'victory' || this.index + 1 >= LEVELS.length) return false;
    this.reset(this.index + 1);
    return true;
  }

  state() {
    const position = this.selected === null ? null : SOCKETS[this.selected];
    const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: position?.x ?? 0, z: position?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, moves: this.moves, movesLeft: this.left,
      plates: this.remaining, combo: this.combo, tick: this.tick,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try { checks[name] = { pass: Boolean(verify(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  check('campaign', '51 boards across 10 chapters with valid starting sockets.', () =>
    LEVELS.length === 51 && new Set(LEVELS.map(({ stage }) => stage)).size === 10 &&
    LEVELS.every(({ masks, initial, sockets, limit }) =>
      new Set(sockets).size === sockets.length && limit > 0 && masks.every((mask) => mask & initial)));
  check('selection', 'A bolt can be selected, deselected and moved only to an empty socket.', (game) => {
    game.reset(0);
    return game.tap(4) && game.selected === 4 && game.tap(4) && game.selected === null &&
      !game.relocate(4, 5) && !game.relocate(4, 23) && game.tap(4) && game.tap(20) &&
      !game.hasBolt(4) && game.hasBolt(20);
  });
  check('plateRelease', 'An unpinned plate drops and its sockets remain usable.', (game) => {
    game.reset(0);
    return game.relocate(4, 20) && game.remaining === 3 && game.relocate(5, 21) &&
      game.remaining === 2 && game.score > 0 && game.relocate(9, 4) && game.hasBolt(4);
  });
  check('undo', 'Undo restores a plate, its bolt, score and move allowance.', (game) => {
    game.reset(0);
    game.relocate(4, 20);
    game.relocate(5, 21);
    return game.undo() && game.moves === 1 && game.score === 0 && game.remaining === 3 &&
      game.hasBolt(5) && !game.hasBolt(21);
  });
  check('winAndNext', 'Clearing plates wins the board and opens the next puzzle.', (game) => {
    game.reset(0);
    for (const [from, to] of [[4, 20], [5, 21], [9, 4], [10, 5], [14, 9], [15, 10]]) {
      if (!game.relocate(from, to)) return false;
    }
    return game.state().result === 'win' && game.next() && game.index === 1 && game.moves === 0;
  });
  check('lossAndRestart', 'Running out of moves loses the board, and restart restores it.', (game) => {
    game.reset(0);
    while (game.left) {
      if (!(game.hasBolt(4) ? game.relocate(4, 20) : game.relocate(20, 4))) return false;
    }
    const lost = game.state().result === 'loss';
    game.reset();
    return lost && game.state().phase === 'playing' && game.hasBolt(4) && game.moves === 0;
  });
  check('bridgeClock', 'Ready and paused states hold the clock, and reads leave it untouched.', (game) => {
    const ready = game.state();
    game.update(0.02);
    game.reset(0);
    game.update(0.02);
    game.pause();
    game.update(0.02);
    const held = game.stats().tick === 1 && game.stats().tick === 1;
    game.resume();
    game.update(0.02);
    return ready.phase === 'ready' && ready.players['player-1'].connected && held && game.stats().tick === 2;
  });
  return checks;
}
