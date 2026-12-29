import { CASES, ICON_NAMES, RULES, SCENE, VIEW, trayPoint } from './config.js';

export const INSTRUCTIONS = 'Tap suspicious objects. Move tray props onto the character.';
const within = (point, x, y, rx, ry = rx) =>
  Math.abs(point.x - x) <= rx && Math.abs(point.y - y) <= ry;

export class Game {
  constructor() {
    this.index = 0;
    this.mode = 'story';
    this.phase = 'ready';
    this.tick = 0;
    this.resetCase();
  }

  get level() { return CASES[this.index]; }
  get result() { return this.phase === 'win' || this.phase === 'loss' ? this.phase : null; }
  get props() { return this.level.clues.filter(clue => clue.type === 'drop'); }

  resetCase() {
    this.found = new Set();
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.misses = 0;
    this.hints = 0;
    this.elapsed = 0;
    this.remaining = this.level.time;
    this.lastReveal = -Infinity;
    this.point = { x: 0, y: 0 };
    this.held = null;
    this.hint = null;
    this.message = INSTRUCTIONS;
    this.events = [];
  }

  choose(index, mode = this.mode) {
    if (this.phase !== 'ready' || !Number.isInteger(index) || !CASES[index]) return false;
    this.index = index;
    this.mode = mode === 'sprint' ? 'sprint' : 'story';
    this.resetCase();
    return true;
  }

  start() {
    this.resetCase();
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  unlocked(clue) { return clue.after == null || this.found.has(clue.after); }

  cluePoint(clue) {
    if (clue.type === 'tap') {
      const [x, y] = SCENE.spots[clue.slot];
      return { x, y };
    }
    return trayPoint(this.props.indexOf(clue), this.props.length);
  }

  move(point) {
    if (this.phase !== 'playing' || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
    this.point = { x: Math.max(0, Math.min(VIEW.width, point.x)), y: Math.max(0, Math.min(VIEW.height, point.y)) };
    return true;
  }

  miss(message) {
    this.held = null;
    this.combo = 0;
    this.lastReveal = -Infinity;
    this.message = message;
    this.misses += 1;
    this.events.push({ type: 'miss', ...this.point });
    this.spendTime(RULES.sprintPenalty);
    return false;
  }

  spendTime(amount) {
    if (this.mode !== 'sprint' || this.phase !== 'playing') return;
    this.remaining = Math.max(0, this.remaining - amount);
    if (this.remaining === 0) {
      this.phase = 'loss';
      this.held = null;
      this.events.push({ type: 'loss' });
    }
  }

  reveal(clue, point) {
    if (this.found.has(clue.id)) return false;
    if (!this.unlocked(clue)) return this.miss('Something else in the scene unlocks this clue.');
    this.held = null;
    this.found.add(clue.id);
    if (this.hint?.id === clue.id) this.hint = null;
    this.combo = this.elapsed - this.lastReveal <= RULES.comboSeconds ? this.combo + 1 : 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lastReveal = this.elapsed;
    const points = RULES.revealPoints + RULES.comboPoints * (this.combo - 1);
    this.score += points;
    this.message = clue.message;
    this.events.push({ type: 'reveal', ...point, points, combo: this.combo, icon: clue.reveal });
    if (this.found.size === this.level.clues.length) {
      this.phase = 'win';
      this.events.push({ type: 'win' });
    }
    return true;
  }

  pick(point) {
    if (!this.move(point)) return false;
    const clue = this.props.find(prop => {
      const { x, y } = this.cluePoint(prop);
      return within(point, x, y, 38, 34);
    });
    if (!clue) return false;
    if (this.found.has(clue.id)) return false;
    if (!this.unlocked(clue)) {
      this.message = 'Reveal another clue to unlock this prop.';
      return false;
    }
    this.held = clue.id;
    this.message = `Move the ${ICON_NAMES[clue.icon].toLowerCase()} onto the character.`;
    this.events.push({ type: 'pick' });
    return true;
  }

  drop(point) {
    if (!this.move(point) || this.held == null) return false;
    const clue = this.level.clues[this.held];
    const target = SCENE.targets[clue.target];
    const home = this.cluePoint(clue);
    if (within(point, home.x, home.y, 38, 34)) return this.cancel();
    if (!within(point, target.x, target.y, target.w / 2, target.h / 2)) {
      return this.miss('Try the face or the apron.');
    }
    return this.reveal(clue, target);
  }

  tap(point) {
    if (!this.move(point)) return false;
    const clue = this.level.clues.find(candidate => {
      if (candidate.type !== 'tap') return false;
      const { x, y } = this.cluePoint(candidate);
      return within(point, x, y, 33);
    });
    if (clue && this.found.has(clue.id)) {
      this.message = clue.message;
      return false;
    }
    if (clue) return this.reveal(clue, this.cluePoint(clue));
    if (point.y < 126 || point.y > 570) return false;
    return this.miss('No clue here. Check the objects around the character.');
  }

  cancel() {
    this.held = null;
    this.message = INSTRUCTIONS;
    return true;
  }

  showHint() {
    const clue = this.level.clues.find(candidate => !this.found.has(candidate.id) && this.unlocked(candidate));
    if (!clue) return false;
    this.hint = { id: clue.id, until: this.elapsed + RULES.hintSeconds };
    this.hints += 1;
    const item = ICON_NAMES[clue.icon].toLowerCase();
    this.message = clue.type === 'tap'
      ? `Take a closer look at the ${item}.`
      : `Try the ${item} on the ${clue.target}.`;
    this.events.push({ type: 'hint' });
    this.spendTime(RULES.hintPenalty);
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(RULES.maxStep, dt);
    this.tick += 1;
    this.elapsed += step;
    this.spendTime(step);
    if (this.hint && this.elapsed >= this.hint.until) this.hint = null;
  }

  action(input) {
    const { type, x, y } = typeof input === 'string' ? { type: input } : input ?? {};
    if (type === 'start') return this.phase === 'ready' && this.start();
    if (type === 'restart') return this.start();
    if (type === 'menu') {
      this.phase = 'ready';
      this.resetCase();
      return true;
    }
    if (type === 'next_level' && this.phase === 'win' && this.index < CASES.length - 1) {
      this.index += 1;
      return this.start();
    }
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;
    switch (type) {
      case 'pause':
        this.phase = 'paused';
        if (this.held != null) this.cancel();
        return true;
      case 'tap': return this.tap({ x, y });
      case 'pick': return this.pick({ x, y });
      case 'move': return this.move({ x, y });
      case 'drop': return this.drop({ x, y });
      case 'cancel': return this.cancel();
      case 'hint': return this.showHint();
      default: return false;
    }
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.point.x, z: this.point.y } },
      phase: this.phase,
      result: this.result,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.index + 1, chapter: this.level.chapterIndex + 1,
      found: this.found.size, total: this.level.clues.length, combo: this.combo,
      bestCombo: this.bestCombo, misses: this.misses, hints: this.hints,
      remaining: this.mode === 'sprint' ? Math.ceil(this.remaining) : 0, tick: this.tick,
    };
  }
}

export function runSelfTests() {
  function check(detail, test) {
    try {
      return { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      return { pass: false, detail: `${detail}: ${error.message}` };
    }
  }

  const spot = (game, clue) => ({ type: 'tap', ...game.cluePoint(clue) });
  const place = (game, clue) => game.action({ type: 'pick', ...game.cluePoint(clue) })
    && game.action({ type: 'drop', ...SCENE.targets[clue.target] });

  return {
    lifecycle: check('Ready, playing, paused, and resumed phases follow the bridge contract.', game =>
      game.getState().phase === 'ready' && game.action('start') && game.getState().phase === 'playing'
      && game.action('pause') && game.getState().phase === 'paused'
      && game.getState().result === null && game.action('resume') && game.getState().phase === 'playing'),
    tick: check('Only an active simulation update advances the tick.', game => {
      game.update(0.01);
      game.action('start');
      game.getStats();
      game.update(0.01);
      game.action('pause');
      game.update(0.01);
      return game.getStats().tick === 1;
    }),
    duplicate: check('A revealed object cannot score twice.', game => {
      game.start();
      const action = spot(game, game.level.clues[0]);
      return game.action(action) && !game.action(action) && game.score === RULES.revealPoints;
    }),
    progression: check('Correct taps and drops clear every authored case, including prerequisites.', game => {
      game.start();
      for (let index = 0; index < CASES.length; index += 1) {
        for (const clue of game.level.clues) {
          if (!(clue.type === 'tap' ? game.action(spot(game, clue)) : place(game, clue))) return false;
        }
        if (game.getState().result !== 'win') return false;
        if (index < CASES.length - 1 && !game.action('next_level')) return false;
      }
      return CASES.length === 30 && !game.action('next_level');
    }),
    prerequisites: check('Locked props reject use until the earlier clue is revealed.', game => {
      game.choose(CASES.findIndex(entry => entry.title === 'One Percent Cloned'));
      game.start();
      const clue = game.level.clues[2];
      return !place(game, clue) && game.action(spot(game, game.level.clues[0])) && place(game, clue);
    }),
    sprint: check('Sprint times out and restart restores the full timer and a clean case.', game => {
      game.choose(0, 'sprint');
      game.start();
      while (game.phase === 'playing') game.update(0.05);
      return game.getState().result === 'loss' && game.action('restart')
        && game.remaining === game.level.time && game.score === 0 && game.found.size === 0;
    }),
    wrongDrop: check('Incorrect drops release the prop, reset the combo, and never score.', game => {
      game.start();
      game.action(spot(game, game.level.clues[0]));
      const prop = game.props[0];
      return game.action({ type: 'pick', ...game.cluePoint(prop) })
        && !game.action({ type: 'drop', ...SCENE.targets.apron })
        && game.held === null && game.combo === 0 && game.score === RULES.revealPoints;
    }),
  };
}
