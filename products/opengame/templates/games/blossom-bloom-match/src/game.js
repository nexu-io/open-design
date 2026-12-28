import { FIELD, FLOWERS, SCORING, STAGES } from './config.js';

export class Garden {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.phase = phase;
    this.pots = STAGES[level].pots.map(pot => pot.slice());
    this.seconds = STAGES[level].seconds;
    this.score = this.moves = this.cleared = this.chain = this.bestChain = this.chainTime = 0;
    this.total = this.pots.reduce((sum, pot) => sum + pot.length, 0) / FIELD.capacity;
    this.events.length = 0;
    return true;
  }

  takeEvents() {
    return this.events.splice(0);
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.chainTime = Math.max(0, this.chainTime - dt);
    if (!this.chainTime) this.chain = 0;
    this.seconds = Math.max(0, this.seconds - dt);
    if (!this.seconds) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }

  move(from, slot, to) {
    if (this.phase !== 'playing' || ![from, slot, to].every(Number.isInteger)) return false;
    const source = this.pots[from];
    const target = this.pots[to];
    const flower = source?.[slot];
    if (!flower || !target || from === to || target.length >= FIELD.capacity) return false;

    source.splice(slot, 1);
    target.push(flower);
    this.moves++;
    if (target.length === FIELD.capacity && target.every(kind => kind === flower)) {
      this.pots[to] = [];
      this.chain = this.chainTime ? Math.min(SCORING.chainLimit, this.chain + 1) : 1;
      this.bestChain = Math.max(this.bestChain, this.chain);
      this.chainTime = SCORING.chainWindow;
      const points = SCORING.match * this.chain;
      this.score += points;
      this.events.push({ type: 'match', to, flower, points, chain: this.chain });
      if (++this.cleared === this.total) {
        const bonus = Math.ceil(this.seconds) * SCORING.second;
        this.score += bonus;
        this.phase = 'victory';
        this.events.push({ type: 'win', bonus });
      }
    } else {
      this.events.push({ type: 'plant', to, slot: target.length - 1, flower });
    }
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
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, run) {
    try {
      const pass = Boolean(run(new Garden()));
      results[name] = { pass, detail: pass ? detail : 'Unexpected simulation state' };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('stageLayouts', 'Every authored board has complete sets and a legal path to victory.', game =>
    STAGES.every((stage, level) => {
      game.load(level);
      const flowers = stage.pots.flat();
      if (flowers.some(kind => !FLOWERS[kind]) || stage.pots.some(pot =>
        pot.length > FIELD.capacity || (pot.length === FIELD.capacity && pot.every(kind => kind === pot[0])))) return false;
      if (Object.keys(FLOWERS).some(kind => flowers.filter(flower => flower === kind).length % FIELD.capacity)) return false;
      // Gather sets in an empty pot, taking advantage of the ready-made pairs in the opening stage.
      if (level === 0) return game.move(2, 0, 0) && game.move(2, 0, 1) && game.phase === 'victory';
      for (const flower of new Set(flowers)) {
        while (game.pots.some(pot => pot.includes(flower))) {
          const target = game.pots.findIndex(pot => !pot.length);
          if (target < 0) return false;
          for (let count = 0; count < FIELD.capacity; count++) {
            const source = game.pots.findIndex((pot, index) => index !== target && pot.includes(flower));
            if (source < 0 || !game.move(source, game.pots[source].indexOf(flower), target)) return false;
          }
        }
      }
      return game.phase === 'victory';
    }));
  check('legalTransfer', 'A valid move transfers exactly one flower and counts once.', game => {
    game.load(1);
    return game.move(0, 1, 3) && game.moves === 1 && game.pots[0].join('') === 'RT' && game.pots[3][0] === 'R';
  });
  check('invalidTransfer', 'Full pots, bad slots, and same-pot drops leave the board intact.', game => {
    game.load(1);
    const before = JSON.stringify(game.pots);
    return !game.move(0, 0, 1) && !game.move(0, 7, 3) && !game.move(0, 0, 0) && JSON.stringify(game.pots) === before;
  });
  check('matchAndVictory', 'Matched triplets clear, a quick second match doubles its score, and the last set wins.', game => {
    game.load(0);
    game.move(2, 0, 0);
    const first = game.score === SCORING.match && !game.pots[0].length;
    game.move(2, 0, 1);
    return first && game.phase === 'victory' && game.bestChain === 2 &&
      game.score === 3 * SCORING.match + STAGES[0].seconds * SCORING.second;
  });
  check('timerAndPause', 'Only active updates advance the tick and countdown. Zero time loses.', game => {
    game.update(1);
    game.load(0);
    game.pause();
    game.update(1);
    const frozen = game.tick === 0 && game.seconds === STAGES[0].seconds && !game.move(2, 0, 0);
    game.resume();
    game.update(STAGES[0].seconds);
    game.update(1);
    return frozen && game.tick === 1 && game.phase === 'gameover' && game.seconds === 0;
  });
  check('chainExpiry', 'Waiting past the combo window resets the match multiplier.', game => {
    game.load(0);
    game.move(2, 0, 0);
    game.update(SCORING.chainWindow + 0.1);
    game.move(2, 0, 1);
    return game.bestChain === 1 && game.events.filter(event => event.type === 'match').every(event => event.chain === 1);
  });
  check('restart', 'A fresh round restores its time, board and score without advancing the tick.', game => {
    game.load(0);
    game.move(2, 0, 0);
    game.update(0.1);
    game.load(0);
    return game.score === 0 && game.tick === 1 && game.pots[0].length === 2 &&
      game.phase === 'playing' && game.seconds === STAGES[0].seconds && !game.events.length;
  });
  return results;
}
