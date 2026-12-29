import { BUGS, COMBO_WINDOW, COURSES, FEVER_CHAIN, FEVER_LENGTH, FIELD, MODES, STAGES, WASP_PENALTY } from './config.js';

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 'title';
    this.course = 0;
    this.mode = 0;
    this.selected = 0;
    this.level = 0;
    this.runScore = 0;
    this.seedStage();
  }

  get stage() { return STAGES[this.level]; }
  get lastStage() { return this.level === COURSES[this.course].last; }
  get objective() { return this.stage.quota * this.stage.waves.length; }

  seedStage() {
    this.score = 0;
    this.caught = 0;
    this.bestChain = 0;
    this.chain = 0;
    this.comboLeft = 0;
    this.fever = 0;
    this.time = Math.round(this.stage.time * MODES[this.mode].time);
    this.wave = 0;
    this.deckIndex = 0;
    this.spawnDelay = 0;
    this.nextId = 1;
    this.bugs = [];
    this.events = [];
    if (this.state === 'title') {
      ['ladybug', 'beetle', 'scarab', 'dragonfly'].forEach(type => this.spawn(type));
    } else {
      while (this.bugs.length < this.stage.crowd) this.spawn();
    }
  }

  select(course, level, mode) {
    if (this.state !== 'title' || !COURSES[course] || !MODES[mode] ||
      !Number.isInteger(level) || level < COURSES[course].first || level > COURSES[course].last) return false;
    this.course = course;
    this.selected = level;
    this.mode = mode;
    this.level = level;
    this.seedStage();
    return true;
  }

  action(type, value) {
    switch (type) {
      case 'start':
        if (this.state !== 'title') return false;
        if (value !== undefined && !this.select(this.course, value, this.mode)) return false;
        this.runScore = 0;
        this.state = 'playing';
        this.seedStage();
        return true;
      case 'restart':
        this.state = 'playing';
        this.seedStage();
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.lastStage) return false;
        this.runScore += this.score;
        this.level++;
        this.state = 'playing';
        this.seedStage();
        return true;
      case 'title':
        this.state = 'title';
        this.level = this.selected;
        this.runScore = 0;
        this.seedStage();
        return true;
      case 'catch':
        return this.catchBug(value);
      default:
        return false;
    }
  }

  spawn(type) {
    if (!type) {
      const deck = this.stage.waves[this.wave];
      const hazards = this.bugs.filter(bug => BUGS[bug.type].hazard).length;
      for (let i = 0; i < deck.length; i++) {
        type = deck[this.deckIndex++ % deck.length];
        if (!BUGS[type].hazard || hazards < Math.floor(this.stage.crowd / 3)) break;
        type = undefined;
      }
      type ??= 'ladybug';
    }
    let x = 0;
    let z = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = this.random() * Math.PI * 2;
      const radius = Math.sqrt(this.random()) * 0.94;
      x = Math.cos(angle) * radius * FIELD.x;
      z = Math.sin(angle) * radius * FIELD.z;
      if (this.bugs.every(bug => Math.hypot(bug.x - x, bug.z - z) > 1.02)) break;
    }
    const heading = this.random() * Math.PI * 2;
    const id = this.nextId++;
    this.bugs.push({ id, type, x, z, heading, phase: this.random() * Math.PI * 2, age: 0 });
  }

  tick(dt) {
    if (this.state !== 'playing' && this.state !== 'title') return;
    if (this.state === 'playing') {
      this.time = Math.max(0, this.time - dt);
      if (!this.time) {
        this.state = 'gameover';
        this.events.push({ type: 'gameover' });
        return;
      }
      this.comboLeft = Math.max(0, this.comboLeft - dt);
      this.fever = Math.max(0, this.fever - dt);
      if (!this.comboLeft) this.chain = 0;
      this.spawnDelay -= dt;
      if (this.bugs.length < this.stage.crowd && this.spawnDelay <= 0) {
        this.spawn();
        this.spawnDelay = 0.29;
      }
    }

    for (const bug of this.bugs) {
      const species = BUGS[bug.type];
      const pace = this.state === 'title' ? 0.58 : this.stage.pace * MODES[this.mode].pace;
      bug.age += dt;
      bug.heading += Math.sin(bug.age * (species.airborne ? 4 : 2.6) + bug.phase) * dt * 1.45;
      const dx = Math.sin(bug.heading) * species.speed * pace;
      const dz = Math.cos(bug.heading) * species.speed * pace;
      const x = bug.x + dx * dt;
      const z = bug.z + dz * dt;
      if ((x / FIELD.x) ** 2 + (z / FIELD.z) ** 2 > 1) {
        const nx = bug.x / FIELD.x ** 2;
        const nz = bug.z / FIELD.z ** 2;
        const outward = (dx * nx + dz * nz) / (nx * nx + nz * nz);
        bug.heading = Math.atan2(dx - 2 * outward * nx, dz - 2 * outward * nz);
      } else {
        bug.x = x;
        bug.z = z;
      }
    }
  }

  catchBug(id) {
    if (this.state !== 'playing') return false;
    const index = this.bugs.findIndex(bug => bug.id === id);
    if (index < 0) {
      this.events.push({ type: 'miss' });
      return false;
    }
    const bug = this.bugs[index];
    const species = BUGS[bug.type];
    if (species.hazard) {
      this.time = Math.max(0, this.time - WASP_PENALTY);
      this.chain = this.comboLeft = this.fever = 0;
      this.bugs.splice(index, 1);
      this.events.push({ type: 'wasp', bug });
      if (!this.time) {
        this.state = 'gameover';
        this.events.push({ type: 'gameover' });
      }
      return true;
    }

    this.bugs.splice(index, 1);
    this.caught++;
    this.chain++;
    this.bestChain = Math.max(this.bestChain, this.chain);
    this.comboLeft = COMBO_WINDOW;
    const triggerFever = this.chain % FEVER_CHAIN === 0 && !this.fever;
    if (triggerFever) this.fever = FEVER_LENGTH;
    const points = Math.round(species.points * (1 + Math.min(this.chain - 1, 5) * 0.15)) * (this.fever ? 2 : 1);
    this.score += points;
    this.events.push({ type: 'catch', bug, points, chain: this.chain });
    if (triggerFever) this.events.push({ type: 'fever' });

    if (this.caught >= this.objective && this.score >= this.stage.goal) {
      this.state = 'victory';
      this.events.push({ type: 'victory' });
    } else if (this.caught >= this.stage.quota * (this.wave + 1) && this.wave + 1 < this.stage.waves.length) {
      this.wave++;
      this.deckIndex = 0;
      this.bugs = [];
      this.spawnDelay = 0.27;
      this.events.push({ type: 'wave' });
    }
    return true;
  }

  drainEvents() { return this.events.splice(0); }

  getStats() {
    return {
      score: this.score, totalScore: this.runScore + this.score, level: this.level + 1,
      time: Math.ceil(this.time), target: this.stage.goal, caught: this.caught,
      targetCatches: this.objective, combo: this.chain, bestCombo: this.bestChain, fever: this.fever,
      wave: this.wave + 1, waves: this.stage.waves.length, bugs: this.bugs.length,
      course: this.course + 1, mode: this.mode + 1,
    };
  }
}

export function runSelfTests() {
  const fresh = () => {
    let seed = 23;
    return new Game(() => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296));
  };
  const play = () => {
    const game = fresh();
    game.action('start');
    return game;
  };
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  function clear(game) {
    for (let i = 0; i < 90 && game.state === 'playing'; i++) {
      const bug = game.bugs.find(bug => !BUGS[bug.type].hazard);
      if (bug) game.action('catch', bug.id);
      game.tick(0.31);
    }
  }

  return {
    selection: check('Course limits, stage selection and Blitz apply at start.', () => {
      const game = fresh();
      return !game.select(2, 0, 0) && game.select(2, 3, 1) && game.action('start') &&
        game.getStats().level === 4 && game.time < STAGES[3].time;
    }),
    controls: check('Pause holds the timer and restart resets the current stage.', () => {
      const game = play();
      const time = game.time;
      game.action('pause');
      game.tick(2);
      if (game.time !== time || !game.action('resume')) return false;
      game.tick(1);
      return game.time === time - 1 && game.action('restart') && game.time === time;
    }),
    catches: check('Moving bugs remain in bounds and a target can only score once.', () => {
      const game = play();
      for (let i = 0; i < 135; i++) game.tick(1 / 60);
      const id = game.bugs[0].id;
      return game.bugs.every(bug => (bug.x / FIELD.x) ** 2 + (bug.z / FIELD.z) ** 2 <= 1) &&
        game.action('catch', id) && !game.action('catch', id) && game.caught === 1 && game.score > 0;
    }),
    fever: check('Five quick catches trigger double points and the timer expires.', () => {
      const game = play();
      game.level = 3;
      game.seedStage();
      for (let i = 0; i < 5; i++) {
        game.spawn('ladybug');
        game.action('catch', game.bugs.at(-1).id);
      }
      const event = game.events.filter(event => event.type === 'catch').at(-1);
      game.fever = 0.1;
      game.tick(0.2);
      return event.points === 320 && game.fever === 0 && game.events.some(event => event.type === 'fever');
    }),
    hazard: check('Wasps subtract time and break streaks without crowding out catchable bugs.', () => {
      const game = play();
      game.action('catch', game.bugs[0].id);
      game.spawn('wasp');
      game.action('catch', game.bugs.at(-1).id);
      if (game.time !== STAGES[0].time - WASP_PENALTY || game.chain !== 0 || game.caught !== 1) return false;
      game.level = 7;
      game.seedStage();
      for (let i = 0; i < 24; i++) {
        game.bugs = game.bugs.filter(bug => BUGS[bug.type].hazard);
        game.spawn();
      }
      return game.bugs.filter(bug => BUGS[bug.type].hazard).length === 2 &&
        game.bugs.some(bug => !BUGS[bug.type].hazard);
    }),
    timeout: check('Running out of time stops gameplay at zero.', () => {
      const game = play();
      game.tick(game.time + 1);
      return game.state === 'gameover' && game.time === 0 && !game.action('catch', game.bugs[0].id);
    }),
    campaign: check('All eight stages can be cleared and score carries between stages.', () => {
      const game = play();
      for (let i = 0; i < STAGES.length; i++) {
        clear(game);
        if (game.state !== 'victory' || game.level !== i || game.wave !== 1) return false;
        if (!game.lastStage && !game.action('next_level')) return false;
      }
      return game.lastStage && !game.action('next_level') && game.getStats().totalScore > game.score;
    }),
  };
}
