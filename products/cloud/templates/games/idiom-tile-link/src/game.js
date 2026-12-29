import { RULES, STAGES } from './config.js';

export function makeTiles(stage) {
  let seed = stage.seed;
  const characters = stage.idioms.flatMap(word => Array.from(word));
  for (let index = characters.length - 1; index > 0; index--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const swap = Math.floor(seed / 4294967296 * (index + 1));
    [characters[index], characters[swap]] = [characters[swap], characters[index]];
  }
  return characters.map((char, id) => ({ id, char, cleared: false }));
}

export class Game {
  constructor() {
    this.phase = 'title';
    this.stageIndex = 0;
    this.mode = 'garden';
    this.tick = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.matched = [];
    this.selection = [];
    this.tiles = [];
    this.hints = RULES.hints;
    this.remaining = 0;
    this.reveal = [];
    this.invalid = 0;
    this.mistakes = 0;
    this.events = [];
  }

  get stage() { return STAGES[this.stageIndex]; }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  selectStage(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level - 1]) return false;
    this.stageIndex = level - 1;
    return true;
  }

  setMode(mode) {
    if (this.phase !== 'title' || !['garden', 'timed'].includes(mode)) return false;
    this.mode = mode;
    return true;
  }

  start() {
    this.phase = 'playing';
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.mistakes = 0;
    this.hints = RULES.hints;
    this.remaining = this.mode === 'timed' ? this.stage.seconds : 0;
    this.invalid = 0;
    this.selection = [];
    this.reveal = [];
    this.matched = [];
    this.tiles = makeTiles(this.stage);
    this.events = [];
    this.emit('start');
    return true;
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.stageIndex >= STAGES.length - 1) return false;
    this.stageIndex++;
    return this.start();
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

  title() {
    this.phase = 'title';
    this.events = [];
    return true;
  }

  lose() {
    this.phase = 'gameover';
    this.emit('loss');
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.invalid > 0) {
      this.invalid = Math.max(0, this.invalid - dt);
      if (!this.invalid) this.selection = [];
    }
    if (this.mode === 'timed') {
      this.remaining = Math.max(0, this.remaining - dt);
      if (!this.remaining) this.lose();
    }
  }

  tap(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || this.invalid || !Number.isInteger(id) || !tile || tile.cleared) return false;
    const position = this.selection.indexOf(id);
    if (position !== -1) {
      this.selection.splice(position);
      this.emit('undo');
      return true;
    }
    this.selection.push(id);
    if (this.selection.length < 4) {
      this.emit('tap', { id, index: this.selection.length - 1 });
      return true;
    }
    const ids = this.selection.slice();
    const word = ids.map(tileId => this.tiles[tileId].char).join('');
    if (!this.stage.idioms.includes(word) || this.matched.includes(word)) {
      this.mistakes++;
      this.combo = 0;
      this.invalid = RULES.errorHold;
      this.emit('miss', { ids });
      if (this.mode === 'timed') {
        this.remaining = Math.max(0, this.remaining - RULES.timedMistake);
        if (!this.remaining) this.lose();
      }
      return true;
    }
    for (const tileId of ids) this.tiles[tileId].cleared = true;
    this.matched.push(word);
    this.selection = [];
    this.reveal = [];
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = RULES.points + (this.combo - 1) * RULES.comboBonus;
    this.score += points;
    this.emit('match', { ids, word, points, combo: this.combo });
    if (this.matched.length === this.stage.idioms.length) {
      this.phase = 'victory';
      this.emit('win');
    }
    return true;
  }

  undo() {
    if (this.phase !== 'playing' || this.invalid || !this.selection.length) return false;
    this.selection.pop();
    this.emit('undo');
    return true;
  }

  hint() {
    if (this.phase !== 'playing' || this.invalid || !this.hints || this.reveal.length) return false;
    const word = this.stage.idioms.find(phrase => !this.matched.includes(phrase));
    const available = this.tiles.filter(tile => !tile.cleared);
    this.reveal = Array.from(word, char => {
      const index = available.findIndex(tile => tile.char === char);
      return available.splice(index, 1)[0].id;
    });
    this.selection = [];
    this.hints--;
    this.combo = 0;
    this.score = Math.max(0, this.score - RULES.hintPenalty);
    this.emit('hint', { word });
    return true;
  }
}

export function runSelfTests() {
  const checks = {};
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const check = (name, detail, test) => {
    try {
      test();
      checks[name] = { pass: true, detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const play = (level = 1, mode = 'garden') => {
    const game = new Game();
    game.selectStage(level);
    game.setMode(mode);
    game.start();
    return game;
  };
  const solve = (game, word) => {
    for (const char of word) {
      const tile = game.tiles.find(candidate => candidate.char === char &&
        !candidate.cleared && !game.selection.includes(candidate.id));
      assert(tile && game.tap(tile.id), `Missing playable character in ${word}`);
    }
  };
  check('stage_content', 'All 10 handcrafted stages contain unique four-character idioms and can be solved.', () => {
    STAGES.forEach(({ idioms }, index) => {
      assert(new Set(idioms).size === idioms.length, 'Duplicate idiom');
      assert(idioms.every(word => Array.from(word).length === 4), 'Wrong idiom length');
      const game = play(index + 1);
      idioms.slice().reverse().forEach(word => solve(game, word));
      assert(game.phase === 'victory' && game.tiles.every(tile => tile.cleared), 'Board did not clear');
    });
  });
  check('selection', 'Undo, repeat taps, and invalid tile IDs preserve tile order.', () => {
    const game = play();
    assert(game.tap(0) && game.tap(1) && game.tap(0) && !game.selection.length, 'Repeat tap did not rewind');
    assert(!game.tap(-1) && !game.tap('0') && game.tap(2) && game.undo() && !game.selection.length, 'Invalid pick or undo');
  });
  check('invalid_idiom', 'An incorrect phrase clears no tiles and releases the tray after feedback.', () => {
    const game = play(1, 'timed');
    solve(game, Array.from(game.stage.idioms[0]).reverse().join(''));
    assert(game.mistakes === 1 && game.score === 0 && game.tiles.every(tile => !tile.cleared), 'Incorrect phrase accepted');
    assert(game.remaining === game.stage.seconds - RULES.timedMistake, 'Missing time penalty');
    game.step(RULES.errorHold);
    assert(!game.selection.length && !game.invalid, 'Tray failed to reset');
  });
  check('score_chain', 'Successive idioms score a combo and unlock the next stage.', () => {
    const game = play();
    game.stage.idioms.forEach(word => solve(game, word));
    assert(game.score === RULES.points * 2 + RULES.comboBonus && game.bestCombo === 2, 'Incorrect combo score');
    assert(game.nextLevel() && game.stageIndex === 1 && !game.score, 'Next stage failed');
  });
  check('hint', 'Hints identify a complete phrase, consume one use, and clear after a match.', () => {
    const game = play(3);
    assert(game.hint() && game.reveal.length === 4 && game.hints === RULES.hints - 1 && !game.hint(), 'Hint charged incorrectly');
    assert(game.reveal.map(id => game.tiles[id].char).join('') === game.stage.idioms[0], 'Hint has wrong order');
    game.reveal.slice().forEach(id => game.tap(id));
    assert(game.matched.length === 1 && !game.reveal.length, 'Hint did not clear');
  });
  check('phase_clock', 'Only playing frames advance the tick, and the timed round expires.', () => {
    const game = play(1, 'timed');
    game.step(0.5);
    const remaining = game.remaining;
    game.pause();
    game.step(1);
    assert(game.tick === 1 && game.remaining === remaining, 'Paused clock advanced');
    game.resume();
    game.step(remaining);
    assert(game.phase === 'gameover' && game.tick === 2, 'Timed round did not end');
  });
  return checks;
}
