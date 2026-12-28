import { ENDLESS, HEROES, OBSTACLES, STAGES, WORLD } from './config.js';

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const finishBuffer = 255;

function newRun() {
  return {
    tick: 0, distance: 0, height: 0, velocity: 0, jumps: 0, slide: 0,
    cleared: 0, bonus: 0, combo: 0, speed: 0, finish: Infinity,
    obstacles: [], lastSpawn: 0, pattern: 0
  };
}

export class RunnerGame {
  constructor(records = {}) {
    this.records = { ...records };
    this.phase = 'title';
    this.stageIndex = 0;
    this.heroIndex = 0;
    this.events = [];
    this.run = newRun();
  }

  get stage() { return STAGES[this.stageIndex] ?? ENDLESS; }
  get endless() { return this.stageIndex === STAGES.length; }
  get best() { return Math.max(this.records[this.stageIndex] ?? 0, this.score); }
  get score() { return this.meters + this.run.bonus; }
  get meters() { return Math.floor(this.run.distance / WORLD.unitsPerMeter); }

  selectStage(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || index < 0 || index > STAGES.length) return false;
    this.stageIndex = index;
    return true;
  }

  selectHero(index) {
    if (this.phase !== 'title' || !HEROES[index]) return false;
    this.heroIndex = index;
    return true;
  }

  addObstacle(gap, type) {
    this.run.lastSpawn += gap;
    this.run.obstacles.push({ ...OBSTACLES[type], type, at: this.run.lastSpawn, passed: false });
  }

  extendEndless() {
    const run = this.run;
    const patterns = ['log','gate','log','stack','gate','gate','log','stack','log','gate','stack'];
    while (run.lastSpawn < run.distance + 720) {
      const beat = run.pattern++;
      const previous = patterns[(beat - 1) % patterns.length];
      const spacing = previous === 'stack' ? .98 : .79;
      const gap = beat === 0 ? 435 : Math.max(run.speed * spacing, 270 - beat * 2) + (beat * 19 % 47);
      this.addObstacle(gap, patterns[beat % patterns.length]);
    }
  }

  start() {
    this.run = newRun();
    this.run.speed = this.stage.speed;
    this.events.length = 0;
    if (this.endless) this.extendEndless();
    else {
      for (const [gap, type] of this.stage.beats) this.addObstacle(gap, type);
      this.run.finish = this.run.lastSpawn + finishBuffer;
    }
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  act(action) {
    const run = this.run;
    switch (action) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'title':
        this.phase = 'title';
        this.run = newRun();
        this.events.length = 0;
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory') return false;
        this.stageIndex = Math.min(this.stageIndex + 1, STAGES.length);
        return this.start();
      case 'jump':
        if (this.phase !== 'playing' || run.jumps >= 2) return false;
        run.slide = 0;
        run.velocity = run.jumps++ === 0 ? WORLD.jump : WORLD.airJump;
        this.events.push({ type: 'jump', air: run.jumps === 2 });
        return true;
      case 'slide':
        if (this.phase !== 'playing') return false;
        if (run.height > 0) {
          run.velocity = Math.min(run.velocity, -520);
        }
        run.slide = WORLD.slideTime;
        this.events.push({ type: 'slide' });
        return true;
      default: return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.run.tick++;
    // Small steps keep narrow contact windows consistent at low frame rates.
    const slices = Math.ceil(dt / (1 / 120));
    for (let i = 0; i < slices && this.phase === 'playing'; i++) this.advance(dt / slices);
  }

  advance(dt) {
    const run = this.run;
    if (this.endless) run.speed = Math.min(350, this.stage.speed + run.distance / 90);
    run.distance += run.speed * dt;
    run.slide = Math.max(0, run.slide - dt);
    if (run.jumps > 0) {
      run.height += run.velocity * dt;
      run.velocity -= WORLD.gravity * dt;
      if (run.height <= 0) {
        run.height = run.velocity = run.jumps = 0;
        this.events.push({ type: 'land' });
      }
    }
    const bodyTop = run.height + (run.slide > 0 ? 23 : 55);
    for (const obstacle of run.obstacles) {
      if (obstacle.passed) continue;
      const relative = obstacle.at - run.distance;
      if (relative > 13) break;
      if (relative + obstacle.width > -12 && run.height < obstacle.top - 2 && bodyTop > obstacle.bottom + 2) {
        this.finish('gameover');
        return;
      }
      if (relative + obstacle.width <= -12) {
        obstacle.passed = true;
        run.cleared++;
        run.combo++;
        const points = 20 + Math.min(5, run.combo - 1) * 5;
        run.bonus += points;
        this.events.push({ type: 'clear', points, combo: run.combo });
      }
    }
    while (run.obstacles[0]?.at + 120 < run.distance) run.obstacles.shift();
    if (run.distance >= run.finish) this.finish('victory');
    else if (this.endless) this.extendEndless();
  }

  finish(phase) {
    this.phase = phase;
    this.records[this.stageIndex] = this.best;
    this.events.push({ type: phase });
  }

  getState() {
    const phase = phaseNames[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.run.distance, z: this.run.height } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    };
  }

  getStats() {
    return {
      score: this.score, level: this.stageIndex + 1, tick: this.run.tick,
      distance: this.meters, best: this.best, obstacles: this.run.cleared,
      combo: this.run.combo, height: this.run.height, sliding: Number(this.run.slide > 0),
      hero: this.heroIndex + 1, speed: this.run.speed,
      progress: this.endless ? 0 : Math.min(1, this.run.distance / this.run.finish)
    };
  }
}

function clearRoute(game) {
  for (let frame = 0; frame < 1700 && game.phase === 'playing'; frame++) {
    const { run } = game;
    const target = run.obstacles.find(obstacle => !obstacle.passed);
    const lead = target ? (target.at - run.distance) / run.speed : Infinity;
    if (target?.type === 'gate' && lead < .19 && run.slide === 0) game.act('slide');
    if (target && target.type !== 'gate' && lead < (target.type === 'stack' ? .29 : .24) && lead > 0 && run.height === 0) game.act('jump');
    if (target?.type === 'stack' && lead < .115 && lead > -.06 && run.jumps === 1) game.act('jump');
    game.step(1 / 60);
  }
  return game.phase === 'victory';
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new RunnerGame();
  const ready = game.getState().phase === 'ready' && game.getStats().tick === 0;
  game.act('start');
  const jump = game.act('jump');
  game.step(.08);
  const firstHeight = game.run.height;
  const airJump = game.act('jump') && !game.act('jump');
  game.step(.08);
  const doubles = jump && airJump && game.run.height > firstHeight;
  game.act('pause');
  const tick = game.run.tick;
  const readsArePure = game.getStats().tick === tick && game.getStats().tick === tick && game.run.tick === tick;
  game.step(.1);
  const frozen = game.run.tick === tick && game.getState().phase === 'paused';
  game.act('resume');
  game.step(1 / 60);
  const resumed = game.getStats().tick === tick + 1;
  game.act('restart');
  for (let i = 0; i < 300 && game.phase === 'playing'; i++) game.step(1 / 60);
  const crashed = game.getState().result === 'loss' && game.best > 0;
  game.act('title');
  const clean = game.selectHero(4) && game.getStats().tick === 0 && game.getState().phase === 'ready';
  const cleared = STAGES.map((_, index) => {
    const trial = new RunnerGame();
    trial.selectStage(index);
    trial.start();
    return clearRoute(trial) && trial.run.cleared === STAGES[index].beats.length;
  });
  game.selectStage(STAGES.length - 1);
  game.start();
  game.run.distance = game.run.finish;
  game.step(1 / 60);
  const next = game.act('next_level') && game.endless;
  const at = game.run.lastSpawn;
  game.run.distance = at;
  game.extendEndless();
  return {
    ready: check(ready, 'Ready at zero simulation ticks.'),
    doubleJump: check(doubles, 'Two impulses per jump, with a third blocked.'),
    pause: check(readsArePure && frozen && resumed, 'Stats reads and paused frames leave the tick unchanged.'),
    collision: check(crashed, 'A collision ends the run and records the score.'),
    reselect: check(clean, 'Returning to the title resets the run and permits character selection.'),
    routes: check(cleared.every(Boolean), `${cleared.filter(Boolean).length} of ${STAGES.length} routes cleared using jump and slide.`),
    endless: check(next && game.run.lastSpawn > at, 'The final stage advances to a replenishing endless route.')
  };
}
