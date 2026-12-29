import { RULES, STAGES } from './config.js';

export class WordGame {
  constructor() {
    this.tick = 0;
    this.select(0);
  }

  select(level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.stage = STAGES[level];
    this.phase = 'ready';
    this.score = 0;
    this.time = this.stage.seconds;
    this.combo = 0;
    this.comboLeft = 0;
    this.found = new Set();
    this.path = [];
    this.feedback = null;
    this.events = [];
    return true;
  }

  start(level = this.level) {
    if (!this.select(level)) return false;
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.clear();
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    return this.phase === 'win' && this.start(this.level + 1);
  }

  get word() {
    return this.path.map(index => this.stage.letters[index]).join('');
  }

  get hasGoal() {
    return this.found.size >= this.stage.goal;
  }

  add(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !this.stage.letters[index]) return false;
    if (this.path.length > 1 && this.path.at(-2) === index) {
      this.path.pop();
      return true;
    }
    if (this.path.includes(index) || this.path.length >= RULES.maxLength) return false;
    this.path.push(index);
    this.events.push({ type: 'letter', index, length: this.path.length });
    return true;
  }

  clear() {
    this.path.length = 0;
  }

  submit() {
    if (this.phase !== 'playing' || !this.path.length) return false;
    const word = this.word;
    const index = this.path.at(-1);
    this.clear();

    if (word.length < RULES.minLength) return this.reject('Use at least 3 letters', word);
    if (this.found.has(word)) return this.reject('Already found', word);
    if (!this.stage.words.has(word)) return this.reject('Not in this stage', word);

    this.found.add(word);
    this.combo = Math.min(RULES.maxCombo, this.combo + 1);
    this.comboLeft = RULES.comboTime;
    const points = Math.round(RULES.points[word.length] * (1 + (this.combo - 1) * 0.25));
    this.score += points;
    const goal = this.found.size === this.stage.goal;
    this.feedback = { word, text: goal ? 'Goal reached!' : 'Word found', good: true };
    this.events.push({ type: 'word', index, word, points, combo: this.combo, goal });
    if (this.found.size === this.stage.words.size) this.finish();
    return true;
  }

  reject(text, word) {
    this.feedback = { word, text, good: false };
    this.events.push({ type: 'reject' });
    return false;
  }

  submitWord(value) {
    if (this.phase !== 'playing' || typeof value !== 'string') return false;
    const word = value.trim().toUpperCase();
    if (!/^[A-Z]{3,6}$/.test(word)) return false;
    const indices = [];
    for (const letter of word) {
      const index = this.stage.letters.findIndex((tile, i) => letter === tile && !indices.includes(i));
      if (index === -1) return false;
      indices.push(index);
    }
    this.path = indices;
    return this.submit();
  }

  finish() {
    if (this.phase !== 'playing') return false;
    this.clear();
    this.phase = this.hasGoal ? 'win' : 'loss';
    this.events.push({ type: this.phase });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.time = Math.max(0, this.time - dt);
    const previousSecond = Math.ceil(dt + this.time);
    const second = Math.ceil(this.time);
    if (second > 0 && second <= 5 && second < previousSecond) this.events.push({ type: 'countdown' });
    this.comboLeft = Math.max(0, this.comboLeft - dt);
    if (!this.comboLeft) this.combo = 0;
    if (!this.time) this.finish();
  }
}

export function runSelfTests() {
  function check(detail, test) {
    try {
      return { pass: Boolean(test(new WordGame())), detail };
    } catch (error) {
      return { pass: false, detail: detail + ' — ' + error.message };
    }
  }

  return {
    stageData: check('Ten escalating stages with spellable dictionaries and attainable goals', () =>
      STAGES.length === 10 && STAGES.every((stage, index) =>
        stage.goal <= stage.words.size && (!index || stage.seconds < STAGES[index - 1].seconds && stage.goal > STAGES[index - 1].goal) &&
        [...stage.words].every(word => {
          const tiles = [...stage.letters];
          return /^[A-Z]{3,6}$/.test(word) && [...word].every(letter => {
            const position = tiles.indexOf(letter);
            if (position < 0) return false;
            tiles.splice(position, 1);
            return true;
          });
        }))),
    pathEditing: check('Swipes backtrack and cannot reuse a tile', game => {
      game.start();
      game.add(0); game.add(1); game.add(2);
      const reused = game.add(0);
      game.add(1);
      return !reused && game.word === 'TA' && game.add(3) && game.word === 'TAE';
    }),
    scoring: check('Valid words score and duplicates and invalid words are rejected', game => {
      game.start();
      return game.submitWord('tea') && !game.submitWord('tea') && !game.submitWord('aes') && game.score === 100;
    }),
    combo: check('Fast words earn a multiplier that expires on the simulation clock', game => {
      game.start();
      game.submitWord('TEA'); game.submitWord('EAT');
      const chained = game.score === 225 && game.combo === 2;
      game.step(RULES.comboTime + 0.01);
      return chained && game.combo === 0 && game.submitWord('ATE') && game.score === 325;
    }),
    pauseAndTick: check('Only active simulation advances time and tick', game => {
      game.start();
      game.step(0.25);
      const time = game.time;
      game.pause();
      game.step(1);
      return game.time === time && game.tick === 1 && game.resume() &&
        (game.step(0.25), game.time < time && game.tick === 2);
    }),
    outcomes: check('The clock decides win or loss and a win opens the next stage', game => {
      game.start();
      game.step(game.time);
      const lost = game.phase === 'loss';
      game.start();
      for (const word of ['TEA', 'EAT', 'ATE', 'SEA']) game.submitWord(word);
      game.step(game.time);
      return lost && game.phase === 'win' && game.next() && game.level === 1 && game.score === 0;
    }),
    doubleLetters: check('Repeated letters need distinct matching tiles', game =>
      game.start(6) && game.submitWord('PEEL') && !game.submitWord('PEEEL') && game.found.size === 1),
  };
}
