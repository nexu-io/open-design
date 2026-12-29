import { RULES, STAGES, TRACK } from './config.js';

const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const makeCars = () => [0, 1].map((side) => {
  const lane = side;
  const x = TRACK.lanes[side][lane];
  return { lane, x, from: x, shift: RULES.laneShift, tilt: 0 };
});

function buildCourse(stage) {
  return stage.gates.split(' ').flatMap((gate, index) =>
    gate.split('/').flatMap((lanes, side) =>
      [...lanes].filter((mark) => mark !== '-').map((mark) => ({
        side,
        lane: mark.toLowerCase() === 'a' ? 0 : 1,
        kind: mark === mark.toLowerCase() ? 'fuel' : 'barrier',
        time: RULES.firstGate + index * stage.beat,
        resolved: false,
      })),
    ),
  );
}

export class Game {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.select(0);
  }

  get stage() { return STAGES[this.level]; }

  select(level) {
    this.level = Math.max(0, Math.min(STAGES.length - 1, level));
    this.phase = 'title';
    this.reason = '';
    this.elapsed = 0;
    this.score = 0;
    this.fuel = 0;
    this.cars = makeCars();
    this.objects = buildCourse(this.stage);
    this.totalFuel = this.objects.filter((object) => object.kind === 'fuel').length;
    this.finish = this.objects.at(-1).time + RULES.finishDelay;
    this.events.length = 0;
  }

  start() {
    this.select(this.level);
    this.phase = 'playing';
    this.events.push({ type: 'start' });
  }

  action(type, side) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.start();
        return true;
      case 'restart':
        this.start();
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
        if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.select(this.level + 1);
        this.start();
        return true;
      case 'left':
        return this.shift(0);
      case 'right':
        return this.shift(1);
      case 'switch_lane':
        return this.shift(side === 'left' ? 0 : side === 'right' ? 1 : side);
      default:
        return false;
    }
  }

  shift(side) {
    if (this.phase !== 'playing' || (side !== 0 && side !== 1)) return false;
    const car = this.cars[side];
    car.lane = 1 - car.lane;
    car.from = car.x;
    car.shift = 0;
    this.events.push({ type: 'shift', side, x: car.x });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.elapsed += dt;
    this.tick++;
    for (const [side, car] of this.cars.entries()) {
      car.shift = Math.min(RULES.laneShift, car.shift + dt);
      const previous = car.x;
      const fraction = car.shift / RULES.laneShift;
      car.x = car.from + (TRACK.lanes[side][car.lane] - car.from) * (fraction * fraction * (3 - 2 * fraction));
      car.tilt += (Math.max(-0.19, Math.min(0.19, (car.x - previous) / dt / 1600)) - car.tilt) * Math.min(1, dt * 18);
    }

    for (const object of this.objects) {
      if (object.resolved) continue;
      const offset = this.elapsed - object.time;
      if (offset < -RULES.contact) break;
      const x = TRACK.lanes[object.side][object.lane];
      const aligned = Math.abs(this.cars[object.side].x - x) < RULES.hitWidth;
      if (object.kind === 'barrier' && offset <= RULES.contact && aligned) {
        this.fail('barrier', object, x);
        return;
      }
      if (object.kind === 'fuel' && offset >= 0 && offset <= RULES.contact && aligned) {
        object.resolved = true;
        const points = RULES.fuelPoints + Math.min(this.fuel, RULES.comboCap) * RULES.comboPoints;
        this.score += points;
        this.fuel++;
        this.events.push({ type: 'fuel', side: object.side, x, points, combo: this.fuel });
      } else if (offset > RULES.contact) {
        object.resolved = true;
        if (object.kind === 'fuel') {
          this.fail('miss', object, x);
          return;
        }
      }
    }

    if (this.elapsed >= this.finish) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
  }

  fail(reason, object, x) {
    this.phase = 'gameover';
    this.reason = reason;
    this.events.push({ type: reason, side: object.side, x });
  }

  revive() {
    if (this.phase !== 'gameover') return false;
    const safeUntil = this.elapsed + 1.0;
    for (const object of this.objects) {
      if (!object.resolved && object.time <= safeUntil) {
        object.resolved = true;
      }
    }
    this.reason = '';
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  getState() {
    const phase = publicPhase[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.cars[0].x, z: this.elapsed * this.stage.speed } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick,
      fuel: this.fuel, totalFuel: this.totalFuel, combo: this.fuel, time: this.elapsed,
      progress: Math.min(1, this.elapsed / this.finish), speed: this.stage.speed,
      rightX: this.cars[1].x,
    };
  }
}

export function runSelfTests() {
  const stepTo = (game, time) => {
    while (game.elapsed < time && game.phase === 'playing') game.step(1 / 120);
  };
  const withGame = (test) => {
    const game = new Game();
    game.start();
    return test(game);
  };
  const complete = (game) => {
    for (const time of new Set(game.objects.map((object) => object.time))) {
      stepTo(game, time - 0.38);
      if (game.phase !== 'playing') break;
      for (const side of [0, 1]) {
        const obstacles = game.objects.filter((object) => object.time === time && object.side === side);
        const fuel = obstacles.find((object) => object.kind === 'fuel');
        const barrier = obstacles.find((object) => object.kind === 'barrier');
        const lane = fuel?.lane ?? (barrier ? 1 - barrier.lane : game.cars[side].lane);
        if (game.cars[side].lane !== lane) game.action('switch_lane', side);
      }
    }
    stepTo(game, game.finish);
    return game.phase === 'victory' && game.fuel === game.totalFuel;
  };

  const checks = {
    independentSteering: ['Each input moves its own car.', () => withGame((game) => {
      game.action('left');
      stepTo(game, 0.22);
      const left = game.cars[0].x === TRACK.lanes[0][1] && game.cars[1].x === TRACK.lanes[1][1];
      game.action('right');
      stepTo(game, 0.44);
      return left && game.cars[0].x === TRACK.lanes[0][1] && game.cars[1].x === TRACK.lanes[1][0];
    })],
    fuelScoring: ['Two pickups award base points and a combo bonus.', () => withGame((game) => {
      stepTo(game, RULES.firstGate + 0.06);
      return game.fuel === 2 && game.score === 2 * RULES.fuelPoints + RULES.comboPoints;
    })],
    missedFuel: ['An uncollected ring ends the run.', () => withGame((game) => {
      game.action('left');
      stepTo(game, RULES.firstGate + 0.2);
      return game.getState().result === 'loss' && game.reason === 'miss';
    })],
    barrierImpact: ['A barrier in the occupied lane ends the run.', () => withGame((game) => {
      stepTo(game, RULES.firstGate + game.stage.beat);
      return game.getState().result === 'loss' && game.reason === 'barrier';
    })],
    pauseAndTick: ['Only playing steps advance the tick, and resume keeps the run.', () => withGame((game) => {
      game.step(0.01);
      const { tick, time } = game.getStats();
      game.action('pause');
      game.step(0.02);
      const paused = game.getStats().tick === tick && game.elapsed === time && game.getState().phase === 'paused';
      game.action('resume');
      game.step(0.01);
      return paused && game.getStats().tick === tick + 1 && game.getStats().tick === tick + 1;
    })],
    everyCourse: ['Every authored stage has a complete route that collects all fuel.', () =>
      STAGES.every((_, index) => {
        const game = new Game();
        game.select(index);
        game.start();
        return complete(game);
      })],
    progressionAndReset: ['Win unlocks the next run, and restart clears score, fuel, and position.', () => withGame((game) => {
      if (!complete(game) || !game.action('next_level') || game.level !== 1) return false;
      stepTo(game, RULES.firstGate + 0.01);
      game.action('restart');
      return game.getState().phase === 'playing' && game.elapsed === 0 && game.score === 0 && game.fuel === 0
        && game.cars[0].x === TRACK.lanes[0][0];
    })],
  };

  return Object.fromEntries(Object.entries(checks).map(([name, [detail, test]]) => {
    try {
      return [name, { pass: test(), detail }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
