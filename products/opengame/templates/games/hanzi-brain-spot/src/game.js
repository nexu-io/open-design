import { LEVELS, RULES } from './config.js';

export class Game {
  constructor() {
    this.phase = 'title';
    this.mode = 'classic';
    this.level = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.bank = 0;
    this.resetRound();
  }

  get stage() { return LEVELS[this.level]; }
  get score() { return this.bank + this.points; }

  resetRound() {
    this.lives = RULES.lives;
    this.points = 0;
    this.combo = 0;
    this.mistakes = 0;
    this.found = [];
    this.hinted = null;
  }

  select(level, mode) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.mode = mode === 'relaxed' ? 'relaxed' : 'classic';
    return true;
  }

  start() {
    if (this.phase !== 'title') return false;
    this.bank = 0;
    this.elapsed = 0;
    return this.restart();
  }

  restart() {
    this.resetRound();
    this.phase = 'playing';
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
    if (this.phase !== 'victory' || !LEVELS[this.level + 1]) return false;
    this.bank = this.score;
    this.level++;
    return this.restart();
  }

  title() {
    this.phase = 'title';
    this.bank = 0;
    this.elapsed = 0;
    this.resetRound();
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  hint() {
    if (this.phase !== 'playing') return null;
    const id = this.stage.answer.find((entry) => !this.found.includes(entry));
    if (id === this.hinted) return null;
    this.hinted = id;
    this.points = Math.max(0, this.points - RULES.hintCost);
    this.combo = 0;
    return { kind: 'hint', id, text: this.stage.hints[id] };
  }

  tap(id) {
    if (this.phase !== 'playing' || this.found.includes(id) ||
        !this.stage.items.some((item) => item.id === id)) return null;

    const isAnswer = this.stage.answer.includes(id);
    const inOrder = !this.stage.ordered || this.stage.answer[this.found.length] === id;
    if (!isAnswer || !inOrder) {
      this.combo = 0;
      this.mistakes++;
      if (this.mode === 'classic' && --this.lives === 0) this.phase = 'gameover';
      return { kind: 'miss', id, text: isAnswer ? '线索找对了，再看看题目的顺序。' : '这处线索对不上，换一个试试。' };
    }

    this.found.push(id);
    if (this.hinted === id) this.hinted = null;
    this.combo++;
    const points = RULES.points + (this.combo - 1) * RULES.comboBonus;
    this.points += points;
    if (this.found.length === this.stage.answer.length) this.phase = 'victory';
    return {
      kind: 'hit', id, points, combo: this.combo,
      text: this.phase === 'victory' ? this.stage.reveal : '找对了，再找下一处。',
    };
  }
}

export function runSelfTests() {
  const checks = {
    'Stage data': () => LEVELS.length === 10 && LEVELS.every((stage) =>
      new Set(stage.items.map((item) => item.id)).size === stage.items.length &&
      new Set(stage.answer).size === stage.answer.length && stage.answer.length > 0 &&
      stage.answer.every((id) => stage.items.some((item) => item.id === id) && stage.hints[id])),
    'Start and pause clock': () => {
      const game = new Game();
      game.step(.02);
      game.start();
      game.step(.02);
      game.pause();
      game.step(.02);
      const paused = game.tick === 1 && game.elapsed === .02;
      game.resume();
      game.step(.02);
      return paused && game.tick === 2;
    },
    'Score and stage advance': () => {
      const game = new Game();
      game.start();
      const hit = game.tap('moon');
      const repeat = game.tap('moon');
      game.tap('sun');
      return hit.points === 100 && repeat === null && game.score === 225 &&
        game.phase === 'victory' && game.next() && game.level === 1 && game.score === 225;
    },
    'Classic loss and retry': () => {
      const game = new Game();
      game.start();
      for (let i = 0; i < RULES.lives; i++) game.tap('eye');
      return game.phase === 'gameover' && game.lives === 0 && game.restart() &&
        game.phase === 'playing' && game.lives === RULES.lives && game.mistakes === 0;
    },
    'Relaxed play and ordered clues': () => {
      const game = new Game();
      game.select(2, 'relaxed');
      game.start();
      const outOfOrder = game.tap('wood');
      game.tap('person');
      game.tap('wood');
      return outOfOrder.kind === 'miss' && game.lives === RULES.lives && game.phase === 'victory';
    },
    'Hint cost and consumption': () => {
      const game = new Game();
      game.start();
      game.tap('sun');
      const hint = game.hint();
      const repeat = game.hint();
      const valid = hint.id === 'moon' && repeat === null && game.score === 60 && game.combo === 0;
      game.tap('moon');
      return valid && game.hinted === null && game.score === 160;
    },
    'All puzzles solvable': () => {
      const game = new Game();
      game.start();
      return LEVELS.every((stage, index) => {
        if (game.level !== index) return false;
        for (const id of stage.answer) game.tap(id);
        if (game.phase !== 'victory') return false;
        return index === LEVELS.length - 1 ? !game.next() : game.next();
      });
    },
  };

  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified on an isolated game.' : 'Unexpected game state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
