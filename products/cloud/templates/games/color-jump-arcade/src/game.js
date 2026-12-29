import { FIELD_WIDTH, LEVELS, PHYSICS, TAU } from './config.js';

const X = FIELD_WIDTH / 2;
const { ballRadius, railWidth, gravity, hopSpeed, hopCooldown } = PHYSICS;
const mod = (number, divisor) => ((number % divisor) + divisor) % divisor;

function buildWheels(definitions) {
  let start = 0;
  return definitions.map(([radius, rise, speed, offset, color, pattern]) => {
    const width = Math.PI / pattern.length;
    const z = start + rise;
    const wheel = {
      radius, z, speed, color, width, pad: start,
      finish: z + radius + 36,
      angle: Math.PI / 2 - width / 2 - speed * .39 + offset,
      colors: [...pattern, ...pattern].map(Number),
      star: false,
    };
    start = wheel.finish;
    return wheel;
  });
}

export function wheelAngle(wheel, time) {
  return wheel.angle + time * wheel.speed;
}

export function railMatches(wheel, z, color, time) {
  const distance = Math.abs(z - wheel.z);
  if (Math.abs(distance - wheel.radius) > ballRadius + railWidth / 2) return true;
  const direction = z < wheel.z ? Math.PI / 2 : -Math.PI / 2;
  const edge = Math.asin(ballRadius / (wheel.radius - railWidth / 2));
  const base = wheelAngle(wheel, time);
  return [-edge, edge].every(offset => {
    const segment = Math.floor(mod(direction + offset - base, TAU) / wheel.width);
    return wheel.colors[segment] === color;
  });
}

export class ColorJump {
  constructor(level = 0) {
    this.load(level);
  }

  load(level, phase = 'title') {
    this.level = mod(level, LEVELS.length);
    this.wheels = buildWheels(LEVELS[this.level].wheels);
    this.active = 0;
    this.phase = phase;
    this.time = 0;
    this.tick = 0;
    this.score = 0;
    this.stars = 0;
    this.combo = 0;
    this.hops = 0;
    this.camera = 0;
    this.events = [];
    this.player = { x: X, z: 0, velocity: 0, color: this.wheels[0].color, grounded: true, lastHop: -Infinity };
  }

  get wheel() {
    return this.wheels[this.active];
  }

  hop() {
    const player = this.player;
    if (this.phase !== 'playing' || this.time - player.lastHop < hopCooldown) return false;
    player.lastHop = this.time;
    player.velocity = hopSpeed;
    player.grounded = false;
    this.hops += 1;
    this.emit('hop');
    return true;
  }

  emit(type, z = this.player.z, value = 0) {
    this.events.push({ type, z, value, color: this.player.color, combo: this.combo });
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.time += dt;
    const player = this.player;
    const wheel = this.wheel;
    if (player.grounded) return;

    player.velocity -= gravity * dt;
    player.z += player.velocity * dt;
    this.camera += (Math.max(0, player.z - 48, this.camera) - this.camera) * Math.min(1, dt * 8);

    const bouncedIntoPad = player.velocity < 0 && player.z <= wheel.pad && this.camera < wheel.pad + 47;
    if (bouncedIntoPad) {
      player.z = wheel.pad;
      player.velocity = 0;
      player.grounded = true;
      this.combo = 0;
      this.emit('land');
      return;
    }
    if (player.z < Math.max(wheel.pad - 28, this.camera - PHYSICS.fallDistance) || !railMatches(wheel, player.z, player.color, this.time)) {
      this.phase = 'gameover';
      player.velocity = 0;
      this.emit('shatter');
      return;
    }

    if (!wheel.star && Math.abs(player.z - wheel.z) < 13) {
      wheel.star = true;
      this.stars += 1;
      this.combo += 1;
      const points = 100 + 25 * (this.combo - 1);
      this.score += points;
      this.emit('star', wheel.z, points);
    }

    if (player.z >= wheel.finish) {
      player.z = wheel.finish;
      player.velocity = 0;
      player.grounded = true;
      this.active += 1;
      this.score += 50;
      this.emit('clear', player.z, 50);
      if (this.active === this.wheels.length) {
        this.phase = 'victory';
        this.emit('win');
      } else {
        player.color = this.wheel.color;
        this.emit('switch');
      }
    }
  }

  action(action) {
    switch (action) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.load(this.level, 'playing');
        return true;
      case 'restart':
        this.load(this.level, 'playing');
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
        this.load(this.level + 1, this.phase === 'title' ? 'title' : 'playing');
        return true;
      case 'hop':
      case 'jump':
      case 'tap':
        return this.hop();
      default:
        return false;
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player.x, z: this.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, stars: this.stars,
      gates: this.active, combo: this.combo, hops: this.hops,
    };
  }
}

export function runSelfTests() {
  const dt = PHYSICS.step;
  const test = (detail, check) => {
    try {
      return { pass: Boolean(check()), detail };
    } catch (error) {
      return { pass: false, detail: String(error) };
    }
  };
  return {
    ready: test('Ready exposes a connected player and no result.', () => {
      const state = new ColorJump().getState();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    }),
    hop: test('A hop raises the ball and immediate repeats are rate-limited.', () => {
      const game = new ColorJump();
      game.action('start');
      const accepted = game.action('hop') && !game.action('hop');
      game.step(dt);
      return accepted && game.player.z > 0 && game.getStats().tick === 1;
    }),
    pause: test('Paused steps and repeated stats reads leave the tick unchanged.', () => {
      const game = new ColorJump();
      game.action('start');
      game.step(dt);
      game.action('pause');
      game.step(dt);
      const paused = game.getStats().tick === 1 && game.getStats().tick === 1;
      game.action('resume');
      game.step(dt);
      return paused && game.getStats().tick === 2;
    }),
    match: test('Both ends of a matching wheel sector admit the ball.', () => {
      const game = new ColorJump();
      const wheel = game.wheel;
      const time = .39;
      return railMatches(wheel, wheel.z - wheel.radius, wheel.color, time)
        && railMatches(wheel, wheel.z + wheel.radius, wheel.color, time);
    }),
    shatter: test('A mismatched rail collision registers a loss.', () => {
      const game = new ColorJump();
      game.action('start');
      game.time = .39 - dt;
      game.player.grounded = false;
      game.player.color = 3;
      game.player.z = game.wheel.z - game.wheel.radius;
      game.step(dt);
      return game.getState().result === 'loss';
    }),
    clear: test('A clean crossing collects its star, clears and changes hue.', () => {
      const game = new ColorJump();
      game.action('start');
      game.player.grounded = false;
      game.player.z = game.wheel.z;
      game.step(dt);
      game.player.z = game.wheel.finish + 1;
      game.step(dt);
      return game.stars === 1 && game.score === 150 && game.active === 1 && game.player.color === game.wheel.color;
    }),
    advance: test('The final pad wins and advancing resets the run.', () => {
      const game = new ColorJump();
      game.action('start');
      game.active = game.wheels.length - 1;
      game.player.grounded = false;
      game.player.z = game.wheel.finish + 1;
      game.step(dt);
      const won = game.getState().result === 'win';
      game.action('next_level');
      return won && game.level === 1 && game.score === 0 && game.tick === 0 && game.getState().result === null;
    }),
  };
}
