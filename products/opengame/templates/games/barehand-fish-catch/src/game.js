import { COURSES, LANES, MODES, RING, SPECIES, STAGES, TIMING, VIEW } from './config.js';

export function swimPosition(fish, time) {
  return fish.lane + Math.sin(time * 3.6 + fish.phase) * (fish.type === 'crab' ? 3 : 8);
}

export class RiverGame {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 'title';
    this.selection = { stage: 0, course: 0, mode: 0 };
    this.begin(0, 0, 0);
    this.returnToTitle();
  }

  get stage() { return STAGES[this.stageIndex]; }
  get course() { return COURSES[this.state === 'title' ? this.selection.course : this.courseIndex]; }
  get nextAvailable() { return this.state === 'victory' && this.stageIndex < STAGES.length - 1; }

  returnToTitle() {
    this.state = 'title';
    this.time = 0;
    this.frenzy = 0;
    this.events.length = 0;
    this.fish = [
      { type: 'trout', x: 44, lane: LANES[0], direction: 1, speed: 53, phase: 1 },
      { type: 'koi', x: 234, lane: LANES[2], direction: 1, speed: 39, phase: 2 },
      { type: 'crab', x: 336, lane: LANES[4], direction: -1, speed: 31, phase: 0 },
    ];
  }

  select(key, index) {
    const options = { stage: STAGES, course: COURSES, mode: MODES };
    if (this.state !== 'title' || !Object.hasOwn(options, key) || !Number.isInteger(index)) return false;
    if (index < 0 || index >= options[key].length) return false;
    this.selection[key] = index;
    return true;
  }

  begin(stage, course, mode, score = 0) {
    this.stageIndex = stage;
    this.courseIndex = course;
    this.modeIndex = mode;
    this.state = 'playing';
    this.openingScore = this.score = score;
    this.remaining = this.stage.seconds + MODES[mode].seconds;
    this.haul = this.combo = this.bestCombo = this.misses = 0;
    this.time = this.frenzy = this.cooldown = 0;
    this.spawnClock = .38;
    this.spawnCount = 0;
    this.fish = [];
    this.events = [];
    this.spawn(this.stage.lead[0], true);
  }

  action(action) {
    switch (action) {
      case 'start':
        if (this.state !== 'title') return false;
        this.begin(this.selection.stage, this.selection.course, this.selection.mode);
        return true;
      case 'restart':
        if (this.state === 'title') return this.action('start');
        this.begin(this.stageIndex, this.courseIndex, this.modeIndex, this.openingScore);
        return true;
      case 'replay':
        if (this.state !== 'victory' || this.nextAvailable) return false;
        this.begin(this.selection.stage, this.courseIndex, this.modeIndex);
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
        if (!this.nextAvailable) return false;
        this.begin(this.stageIndex + 1, this.courseIndex, this.modeIndex, this.score);
        return true;
      case 'title':
        this.returnToTitle();
        return true;
      case 'grab':
      case 'tap':
      case 'catch':
        return this.grab();
      default:
        return false;
    }
  }

  stats() {
    return {
      score: this.score, level: this.stageIndex + 1, haul: this.haul, target: this.stage.goal,
      combo: this.combo, bestCombo: this.bestCombo, misses: this.misses,
      timeLeft: Math.ceil(this.remaining), frenzy: this.frenzy,
      course: this.courseIndex + 1, mode: this.modeIndex + 1,
    };
  }

  chooseSpecies() {
    let ticket = this.random() * (100 + this.stage.eel);
    for (const [type, species] of Object.entries(SPECIES)) {
      ticket -= type === 'eel' ? this.stage.eel : species.weight;
      if (ticket < 0) return type;
    }
    return 'trout';
  }

  spawn(type = this.stage.lead[this.spawnCount] ?? this.chooseSpecies(), near = false) {
    const lane = (this.spawnCount * 2 + Math.floor(this.random() * 3)) % LANES.length;
    const direction = (this.spawnCount % 4 < 2 ? 1 : -1) * this.course.direction;
    const speed = this.stage.speed * SPECIES[type].speed * this.course.current * MODES[this.modeIndex].speed;
    const edge = near ? 55 : -58;
    this.fish.push({
      type, x: direction === 1 ? edge : VIEW.width - edge, lane: LANES[lane],
      direction, speed, phase: this.random() * Math.PI * 2,
    });
    this.spawnCount++;
  }

  update(dt) {
    if (this.state === 'title') {
      this.time += dt;
      for (const fish of this.fish) {
        fish.x += fish.speed * fish.direction * dt;
        if (fish.x > VIEW.width + 58) fish.x = -58;
        if (fish.x < -58) fish.x = VIEW.width + 58;
      }
    }
    if (this.state !== 'playing') return;

    this.time += dt;
    this.remaining = Math.max(0, this.remaining - dt);
    this.frenzy = Math.max(0, this.frenzy - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.remaining === 0) {
      this.state = 'gameover';
      this.events.push({ type: 'timeout' });
      return;
    }

    this.spawnClock -= dt;
    while (this.spawnClock <= 0) {
      this.spawn();
      this.spawnClock += this.stage.interval * (.85 + this.random() * .3);
    }
    for (const fish of this.fish) {
      const dart = fish.type === 'salmon' ? 1 + Math.sin(this.time * 6 + fish.phase) * .23 : 1;
      fish.x += fish.direction * fish.speed * dart * dt;
    }
    this.fish = this.fish.filter(fish => fish.x > -70 && fish.x < VIEW.width + 70);
  }

  target() {
    const scale = this.frenzy > 0 ? RING.frenzyScale : 1;
    let best = 1;
    let target = null;
    for (const fish of this.fish) {
      const y = swimPosition(fish, this.time);
      const distance = ((fish.x - RING.x) / (RING.rx * scale)) ** 2 + ((y - RING.y) / (RING.ry * scale)) ** 2;
      if (distance < best) {
        target = fish;
        best = distance;
      }
    }
    return target;
  }

  grab() {
    if (this.state !== 'playing' || this.cooldown > 0) return false;
    this.cooldown = TIMING.grabLock;
    const fish = this.target();
    if (!fish) {
      this.combo = 0;
      this.misses++;
      this.events.push({ type: 'miss', x: RING.x, y: RING.y });
      return true;
    }

    const { type, x } = fish;
    const y = swimPosition(fish, this.time);
    this.fish.splice(this.fish.indexOf(fish), 1);
    if (type === 'eel') {
      this.combo = this.frenzy = 0;
      this.cooldown = TIMING.stun;
      this.remaining = Math.max(0, this.remaining - 3);
      this.events.push({ type: 'shock', x, y });
      if (this.remaining === 0) {
        this.state = 'gameover';
        this.events.push({ type: 'timeout' });
      }
      return true;
    }

    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const multiplier = Math.min(this.combo, TIMING.streakGoal);
    const points = Math.round(SPECIES[type].points * multiplier * (this.frenzy > 0 ? 2 : 1) * MODES[this.modeIndex].points);
    this.score += points;
    if (type === 'treasure') this.remaining += 4;
    else this.haul++;
    this.events.push({ type: 'catch', species: type, x, y, points, combo: this.combo, multiplier });

    if (this.combo % TIMING.streakGoal === 0 && this.frenzy === 0) {
      this.frenzy = TIMING.frenzy;
      this.events.push({ type: 'frenzy', x: RING.x, y: RING.y });
    }
    if (this.haul >= this.stage.goal) {
      this.state = 'victory';
      this.events.push({ type: 'clear' });
    }
    return true;
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  };
  const makeGame = () => {
    const game = new RiverGame(() => .5);
    game.action('start');
    return game;
  };
  const target = (game, type, x = RING.x) => {
    game.cooldown = 0;
    game.fish = [{ type, x, lane: RING.y, direction: 1, speed: 0, phase: 0 }];
    return game.action('grab');
  };

  check('hit_window', 'The ring catches a centered fish and misses an outside fish.', () => {
    const game = makeGame();
    target(game, 'trout');
    target(game, 'trout', RING.x + RING.rx + 1);
    return game.haul === 1 && game.score === 100 && game.combo === 0 && game.misses === 1;
  });
  check('frenzy', 'Five consecutive grabs open a wider ring and double the next catch.', () => {
    const game = makeGame();
    for (let count = 0; count < 5; count++) target(game, 'trout');
    target(game, 'trout', RING.x + RING.rx + 3);
    return game.frenzy === TIMING.frenzy && game.haul === 6 && game.score === 2500;
  });
  check('hazard', 'Electric eels interrupt a streak, cost three seconds and block immediate grabs.', () => {
    const game = makeGame();
    target(game, 'trout');
    target(game, 'eel');
    return game.combo === 0 && game.remaining === game.stage.seconds - 3 && !game.action('grab');
  });
  check('treasure', 'Treasure grants points and four seconds without changing the haul.', () => {
    const game = makeGame();
    target(game, 'treasure');
    return game.haul === 0 && game.remaining === game.stage.seconds + 4 && game.score === 500;
  });
  check('pause_timeout', 'Pausing freezes the clock and running out of time ends the round.', () => {
    const game = makeGame();
    game.action('pause');
    game.update(1);
    const frozen = game.remaining === game.stage.seconds;
    game.action('resume');
    game.update(game.remaining);
    return frozen && game.state === 'gameover' && game.remaining === 0;
  });
  check('progression', 'Clearing, continuing, and retrying preserve points earned on previous stages.', () => {
    const game = makeGame();
    while (game.haul < game.stage.goal && game.state === 'playing') target(game, 'trout');
    if (game.state !== 'victory' || !game.action('next_level')) return false;
    const banked = game.score;
    target(game, 'koi');
    game.action('restart');
    return game.stageIndex === 1 && banked > 0 && game.score === banked && game.haul === 0;
  });
  check('selection_finale', 'Stage, course and mode settings apply, and the tenth stage ends the run.', () => {
    const game = new RiverGame(() => .5);
    game.select('stage', 9);
    game.select('course', 2);
    game.select('mode', 1);
    game.action('start');
    const rulesApplied = game.remaining === STAGES[9].seconds - 4 && game.course === COURSES[2];
    while (game.haul < game.stage.goal && game.state === 'playing') target(game, 'crab');
    return rulesApplied && game.state === 'victory' && !game.action('next_level') &&
      game.action('replay') && game.state === 'playing' && game.score === 0;
  });
  return results;
}
