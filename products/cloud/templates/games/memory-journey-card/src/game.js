import { RULES, SCENES, STAGES } from './config.js';

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.title(0, 'relaxed');
  }

  title(stage, mode) {
    this.reset(stage, mode, 0, 'ready');
  }

  start(stage = this.stage, mode = this.mode, baseScore = 0) {
    if (!Number.isInteger(stage) || !STAGES[stage] || !['relaxed', 'timed'].includes(mode)) return false;
    this.reset(stage, mode, baseScore, 'playing');
    return true;
  }

  reset(stage, mode, baseScore, phase) {
    this.stage = stage;
    this.level = STAGES[stage];
    this.mode = mode;
    this.baseScore = this.score = baseScore;
    this.phase = phase;
    this.tick = this.turns = this.pairs = this.combo = this.elapsed = 0;
    this.remaining = this.level.seconds;
    this.open = [];
    this.pending = null;
    this.cards = [];
    this.events = [];
    if (phase === 'ready') return;

    const deck = [...this.level.scenes, ...this.level.scenes];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    this.cards = deck.map(scene => ({ scene, matched: false, shown: false }));
  }

  restart() {
    return this.start(this.stage, this.mode, this.baseScore);
  }

  next() {
    return this.phase === 'win' && this.start(this.stage + 1, this.mode, this.score);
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

  flip(index) {
    const card = this.cards[index];
    if (this.phase !== 'playing' || !Number.isInteger(index) || !card || card.shown || card.matched || this.pending) return false;
    card.shown = true;
    this.open.push(index);
    this.events.push({ type: 'flip', index, scene: card.scene });
    if (this.open.length === 2) {
      const match = this.cards[this.open[0]].scene === card.scene;
      this.turns++;
      this.pending = { match, time: match ? RULES.revealDelay : this.level.hold };
    }
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    const step = this.mode === 'timed' ? Math.min(dt, this.remaining) : dt;
    this.elapsed += step;
    if (this.mode === 'timed') this.remaining = Math.max(0, this.remaining - step);
    if (this.pending) {
      this.pending.time -= step;
      if (this.pending.time <= 0) this.resolve();
    }
    if (this.phase === 'playing' && this.mode === 'timed' && this.remaining === 0) {
      this.phase = 'loss';
      this.events.push({ type: 'loss' });
    }
  }

  resolve() {
    const indices = this.open;
    if (this.pending.match) {
      this.pairs++;
      this.combo++;
      const points = RULES.scorePerPair + Math.min(this.combo - 1, RULES.maxComboBonus) * RULES.comboBonus;
      this.score += points;
      for (const index of indices) this.cards[index].matched = true;
      this.events.push({ type: 'match', points, combo: this.combo, indices });
      if (this.pairs === this.level.scenes.length) {
        this.phase = 'win';
        this.events.push({ type: 'win' });
      }
    } else {
      this.combo = 0;
      for (const index of indices) this.cards[index].shown = false;
      this.events.push({ type: 'miss', indices });
    }
    this.open = [];
    this.pending = null;
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test(new Game(() => .5))), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  function match(game, scene) {
    game.cards.forEach((card, index) => { if (card.scene === scene) game.flip(index); });
    game.update(1);
  }

  check('stageDecks', 'Ten playable layouts contain two cards per destination.', game =>
    STAGES.length === 10 && STAGES.every((level, stage) => game.start(stage) &&
      game.cards.length % level.cols === 0 && new Set(level.scenes).size === level.scenes.length &&
      level.scenes.every(scene => SCENES[scene] && game.cards.filter(card => card.scene === scene).length === 2)));
  check('flipGuard', 'Repeated, invalid and third selections are rejected.', game => {
    game.start();
    return game.flip(0) && !game.flip(0) && !game.flip(-1) &&
      game.flip(1) && !game.flip(2) && game.turns === 1;
  });
  check('mismatch', 'A mismatch stays visible, then closes and resets the combo.', game => {
    game.start(1);
    match(game, game.cards[0].scene);
    const a = game.cards.findIndex(card => !card.matched);
    const b = game.cards.findIndex(card => !card.matched && card.scene !== game.cards[a].scene);
    game.flip(a);
    game.flip(b);
    game.update(.1);
    if (!game.cards[a].shown) return false;
    game.update(1);
    return !game.cards[a].shown && !game.cards[b].shown && game.combo === 0 && game.pairs === 1;
  });
  check('comboAndVictory', 'Consecutive matches award a bonus and clearing the deck wins.', game => {
    game.start();
    game.level.scenes.forEach(scene => match(game, scene));
    return game.phase === 'win' && game.score === 3 * RULES.scorePerPair + 3 * RULES.comboBonus &&
      game.cards.every(card => card.matched);
  });
  check('pauseAndTick', 'Pause freezes both the timer and simulation tick.', game => {
    game.start(0, 'timed');
    game.update(.5);
    game.pause();
    game.update(1);
    return game.tick === 1 && game.remaining === game.level.seconds - .5 && !game.flip(0) &&
      game.resume() && game.phase === 'playing';
  });
  check('timeoutAndRetry', 'Timed stages can expire and restarting clears the round.', game => {
    game.start(0, 'timed');
    game.update(game.level.seconds);
    return game.phase === 'loss' && game.restart() && game.phase === 'playing' &&
      game.remaining === game.level.seconds && game.tick === 0;
  });
  check('progression', 'Only a cleared stage advances and carries its score forward.', game => {
    game.start();
    if (game.next()) return false;
    game.level.scenes.forEach(scene => match(game, scene));
    const score = game.score;
    return game.next() && game.stage === 1 && game.score === score && game.pairs === 0;
  });
  return checks;
}
