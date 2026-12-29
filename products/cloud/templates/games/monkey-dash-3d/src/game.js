import { RULES, STAGES, gapWidth, laneX, logX } from './config.js';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function makeCourse(stage) {
  const entities = [];
  for (const [z, pattern] of stage.rows) {
    Array.from(pattern).forEach((kind, index) => {
      if (kind === '.') return;
      const lane = index - 1;
      const distances = kind === 'b' ? [-2.1, 0, 2.1] : kind === 'a' ? [-1.1, 1.1] : [0];
      for (const offset of distances) {
        entities.push({ kind, lane, z: z + offset, y: kind === 'a' ? 2.05 : 0.96, done: false });
      }
    });
  }
  return entities.sort((a, b) => a.z - b.z);
}

export class Runner {
  constructor(level = 0) {
    this.tick = 0;
    this.events = [];
    this.load(level, 'title');
  }

  load(level, phase = 'playing') {
    this.level = clamp(Number.isInteger(level) ? level : this.level ?? 0, 0, STAGES.length - 1);
    this.stage = STAGES[this.level];
    this.entities = makeCourse(this.stage);
    this.gaps = this.entities.filter(({ kind }) => kind === 'g');
    this.phase = phase;
    this.player = { x: 0, y: 0, z: 0, lane: 0, vy: 0 };
    this.score = this.bananas = this.combo = this.rings = this.time = this.boost = this.chain = 0;
    this.jumpBuffer = this.coyote = this.cursor = this.bonus = 0;
    this.reason = '';
    this.events.length = 0;
  }

  action(name, value) {
    if (name === 'start' && this.phase === 'title') this.load(value);
    else if (name === 'restart') this.load(this.level);
    else if (name === 'select_level' && this.phase === 'title') this.load(value, 'title');
    else if (name === 'next_level' && this.phase === 'victory' && this.level < STAGES.length - 1) this.load(this.level + 1);
    else if (name === 'title') this.load(this.level, 'title');
    else if (name === 'pause' && this.phase === 'playing') this.phase = 'paused';
    else if (name === 'resume' && this.phase === 'paused') this.phase = 'playing';
    else if (this.phase === 'playing' && (name === 'left' || name === 'right')) {
      this.player.lane = clamp(this.player.lane + (name === 'left' ? -1 : 1), -1, 1);
    } else if (this.phase === 'playing' && name === 'jump') this.jumpBuffer = 0.13;
    else return false;
    return true;
  }

  emit(type, detail = {}) {
    this.events.push({ type, ...detail });
  }

  finish(won, reason = '') {
    this.reason = reason;
    this.phase = won ? 'victory' : 'gameover';
    this.emit(won ? 'win' : 'hit', { reason });
  }

  openBelow(x, z) {
    return this.gaps.some(gap => Math.abs(gap.z - z) < gapWidth(this.stage) / 2 &&
      Math.abs(laneX(gap.lane) - x) < RULES.laneWidth / 2 + 0.001);
  }

  step(delta) {
    if (this.phase !== 'playing' || !Number.isFinite(delta) || delta <= 0) return;
    const dt = Math.min(delta, RULES.maxStep);
    const player = this.player;
    const lastZ = player.z;
    const lastY = player.y;
    this.tick++;
    this.time += dt;
    this.chain = Math.max(0, this.chain - dt);
    if (!this.chain) this.combo = 0;

    const difference = laneX(player.lane) - player.x;
    player.x += clamp(difference, -RULES.laneSpeed * dt, RULES.laneSpeed * dt);
    const grounded = player.y === 0 && !this.openBelow(player.x, lastZ);
    this.coyote = grounded ? 0.08 : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0) {
      player.vy = RULES.jumpSpeed;
      this.jumpBuffer = this.coyote = 0;
      this.emit('jump');
    }
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    player.z = Math.min(this.stage.length, lastZ + (this.stage.speed + (this.boost > 0 ? RULES.boostSpeed : 0)) * dt);
    this.boost = Math.max(0, this.boost - dt);
    player.vy -= RULES.gravity * dt;
    player.y += player.vy * dt;
    if (player.y <= 0 && lastY >= -0.28 && !this.openBelow(player.x, player.z)) {
      player.y = player.vy = 0;
      if (lastY > 0.13) this.emit('land');
    }
    this.score = Math.floor(player.z * 2) + this.bonus;
    if (player.y < -1.05) {
      this.finish(false, 'Missed the bridge');
      return;
    }

    while (this.cursor < this.entities.length && this.entities[this.cursor].z < lastZ - 1.1) this.cursor++;
    for (let i = this.cursor; i < this.entities.length; i++) {
      const entity = this.entities[i];
      if (entity.z > player.z + 1.1) break;
      if (entity.done || entity.kind === 'g') continue;
      const dx = Math.abs(logX(entity, this.time) - player.x);
      const dz = Math.abs(entity.z - player.z);
      if (entity.kind === 'b' || entity.kind === 'a') {
        if (dx > 0.79 || dz > 0.8 || Math.abs(entity.y - player.y - 0.82) > 0.77) continue;
        entity.done = true;
        this.bananas++;
        this.combo++;
        this.chain = RULES.comboTime;
        const multiplier = Math.min(5, 1 + Math.floor(this.combo / 5));
        this.bonus += 25 * multiplier;
        this.emit('banana', { points: 25 * multiplier, multiplier, entity });
      } else if (entity.kind === 'r') {
        if (dx > 0.9 || dz > 0.55 || player.y > 1.58 || player.y < -0.15) continue;
        entity.done = true;
        this.rings++;
        this.boost = RULES.boostTime;
        this.bonus += 100;
        this.emit('boost', { entity });
      } else {
        const stone = entity.kind === 's';
        if (dx < (stone ? 0.98 : 1.02) && dz < (stone ? 0.72 : 0.88) && player.y < (stone ? 2.5 : 0.67)) {
          this.finish(false, stone ? 'Hit fallen masonry' : 'Clipped a rolling log');
          return;
        }
      }
    }
    this.score = Math.floor(player.z * 2) + this.bonus;
    if (player.z >= this.stage.length) this.finish(true);
  }
}

export function selfTests() {
  const tests = {};
  const check = (name, detail, run) => {
    try { tests[name] = { pass: Boolean(run(new Runner())), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  };
  const frames = (game, count) => { for (let frame = 0; frame < count; frame++) game.step(1 / 60); };
  check('run_and_pause', 'Only active play advances time, position, and ticks.', (game) => {
    frames(game, 5);
    game.action('start');
    frames(game, 10);
    game.action('pause');
    const z = game.player.z;
    frames(game, 10);
    const frozen = game.tick === 10 && game.player.z === z;
    game.action('resume');
    frames(game, 1);
    return frozen && game.tick === 11 && game.player.z > z;
  });
  check('lanes_and_jump', 'Lane changes move the monkey and the jump lands back on the deck.', (game) => {
    game.action('start');
    game.action('left');
    game.action('jump');
    frames(game, 20);
    const airborne = game.player.x === laneX(-1) && game.player.y > 1;
    frames(game, 40);
    return airborne && game.player.y === 0;
  });
  check('banana_scoring', 'Bananas award points and build a multiplier.', (game) => {
    game.action('start');
    frames(game, 83);
    game.action('right');
    frames(game, 90);
    return game.bananas === 6 && game.combo === 6 && game.bonus === 200;
  });
  check('ring_boost', 'Passing through a speed ring adds points and increases speed.', (game) => {
    game.action('start');
    game.player.z = 57.8;
    game.step(1 / 60);
    const z = game.player.z;
    game.step(1 / 60);
    return game.rings === 1 && game.bonus === 100 && game.player.z - z > game.stage.speed / 60;
  });
  check('log_and_restart', 'A ground-level impact loses the run and restart resets it.', (game) => {
    game.action('start');
    game.player.z = 42;
    frames(game, 8);
    const lost = game.phase === 'gameover' && game.reason.includes('log');
    game.action('restart');
    return lost && game.phase === 'playing' && game.player.z === 0 && game.score === 0;
  });
  check('bridge_jump', 'One well-timed jump clears a broken span.', (game) => {
    game.action('start', 1);
    game.player.z = 65.5;
    game.action('jump');
    frames(game, 57);
    return game.phase === 'playing' && game.player.z > 72 && game.player.y === 0;
  });
  check('stage_progression', 'Crossing the finish wins and opens the next authored course.', (game) => {
    game.action('start');
    game.player.z = game.stage.length - 0.05;
    frames(game, 1);
    const won = game.phase === 'victory';
    game.action('next_level');
    return won && game.level === 1 && game.stage === STAGES[1] && game.phase === 'playing';
  });
  return tests;
}
