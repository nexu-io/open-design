import { BLITZ_TRIES, LEVELS } from './config.js';

export class Game {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.index = 0;
    this.mode = 'story';
    this.phase = 'ready';
    this.resetCase();
  }

  get level() { return LEVELS[this.index]; }

  resetCase() {
    this.step = 0;
    this.score = 0;
    this.combo = 0;
    this.misses = 0;
    this.hints = 0;
    this.tries = BLITZ_TRIES;
    this.feedback = 'Look closely. Everything is a suspect.';
    this.revision = (this.revision || 0) + 1;
    this.events.length = 0;
  }

  select(index) {
    if (this.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.index = index;
    this.revision++;
    return true;
  }

  hit(x, y) {
    return [...this.level.clues].reverse().find(clue =>
      ((x - clue.x) / (42 * clue.scale)) ** 2 + ((y - clue.y) / (46 * clue.scale)) ** 2 <= 1
    )?.id;
  }

  attempt(from, to) {
    const step = this.level.steps[this.step];
    if (!this.level.clues.some(clue => clue.id === from)) return false;
    if (to && !this.level.clues.some(clue => clue.id === to)) return false;
    const solved = to ? step.from === from && step.to === to : step.tap === from;
    this.revision++;
    if (!solved) {
      this.combo = 0;
      this.misses++;
      this.feedback = to ? 'That combination fizzled.' : 'That clue has more to tell.';
      this.events.push({ type: 'miss', clue: to || from });
      if (this.mode === 'blitz' && --this.tries === 0) this.phase = 'loss';
      return true;
    }
    this.step++;
    this.combo++;
    const points = 100 + (this.combo - 1) * 25;
    this.score += points;
    this.feedback = step.note;
    if (this.step === this.level.steps.length) this.phase = 'win';
    this.events.push({ type: this.phase === 'win' ? 'win' : 'match', clue: step.effect, points, combo: this.combo });
    return true;
  }

  advance() {
    if (this.phase === 'playing') this.tick++;
  }

  send(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    const { type } = action;
    if (type === 'select_level') return this.select(action.index);
    if (type === 'start' || type === 'restart') {
      if (type === 'start' && action.level !== undefined) {
        if (!Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
        this.index = action.level - 1;
      }
      if (action.mode === 'story' || action.mode === 'blitz') this.mode = action.mode;
      this.resetCase();
      this.phase = 'playing';
      this.events.push({ type: 'start' });
      return true;
    }
    if (type === 'next_level') {
      if (this.phase !== 'win' || this.index + 1 >= LEVELS.length) return false;
      this.index++;
      return this.send('restart');
    }
    if (type === 'menu') {
      this.resetCase();
      this.phase = 'ready';
      return true;
    }
    if ((type === 'pause' && this.phase === 'playing') || (type === 'resume' && this.phase === 'paused')) {
      this.phase = type === 'pause' ? 'paused' : 'playing';
      this.revision++;
      return true;
    }
    if (this.phase !== 'playing') return false;
    if (type === 'hint') {
      this.hints++;
      this.feedback = this.level.steps[this.step].hint;
      this.events.push({ type: 'hint' });
      this.revision++;
      return true;
    }
    if (type === 'tap') return this.attempt(action.target ?? this.hit(action.x, action.y));
    if (type === 'drag' || type === 'combine') {
      const from = action.from ?? this.hit(action.x, action.y);
      const to = action.to ?? this.hit(action.endX, action.endY);
      if (!to || from === to) return false;
      return this.attempt(from, to);
    }
    return false;
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, combo: this.combo,
      clues: this.step, totalClues: this.level.steps.length, mistakes: this.misses,
      hints: this.hints, tries: this.tries
    };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: detail + ' ' + error.message }; }
  };
  const solve = game => {
    for (const step of game.level.steps) {
      game.send(step.tap ? { type: 'tap', target: step.tap } : { type: 'combine', from: step.from, to: step.to });
    }
  };
  return {
    bridge: check('A fresh game reports a connected local player and ready phase.', () => {
      const state = new Game().getState();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    }),
    liveTick: check('Stats reads and paused frames leave the tick unchanged.', () => {
      const game = new Game();
      game.advance();
      game.send('start');
      game.advance();
      game.send('pause');
      game.advance();
      const first = game.getStats().tick;
      game.send('resume');
      game.advance();
      return first === 1 && game.getStats().tick === 2;
    }),
    activeClues: check('Canvas coordinates identify the first case’s winning clue.', () => {
      const game = new Game();
      const sock = game.level.clues[1];
      game.send('start');
      return game.send({ type: 'tap', x: sock.x, y: sock.y }) && game.getState().result === 'win';
    }),
    allCases: check('Every case is solvable in sequence and the final case ends the run.', () => {
      const game = new Game();
      game.send('start');
      return LEVELS.every((level, index) => {
        solve(game);
        return game.level === level && game.phase === 'win' && game.score > 0 &&
          game.send('next_level') === (index < LEVELS.length - 1);
      });
    }),
    orderedSteps: check('Using a clue out of order does not skip case progress.', () => {
      const game = new Game();
      game.send({ type: 'start', level: 3 });
      game.send({ type: 'combine', from: 'cloud', to: 'plant' });
      return game.step === 0 && game.misses === 1 && game.phase === 'playing';
    }),
    blitzRetry: check('Three misses in Blitz cause a loss. Restart restores all tries.', () => {
      const game = new Game();
      game.send({ type: 'start', mode: 'blitz' });
      for (let i = 0; i < BLITZ_TRIES; i++) game.send({ type: 'tap', target: 'clock' });
      const lost = game.getState().result === 'loss';
      game.send('restart');
      return lost && game.phase === 'playing' && game.tries === BLITZ_TRIES && game.score === 0;
    }),
    hintAndMenu: check('A hint reveals the next clue, and the menu clears case progress.', () => {
      const game = new Game();
      game.send('start');
      game.send('hint');
      const hinted = game.hints === 1 && game.feedback === game.level.steps[0].hint;
      game.send('menu');
      return hinted && game.phase === 'ready' && game.hints === 0;
    })
  };
}
