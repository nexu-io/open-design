import { LEVELS, RUN } from './config.js';

export function createGame(level = 0) {
  return {
    level, phase: 'title', time: 0, x: RUN.start, z: 0, vz: 0, grounded: true,
    coyote: 0, jumpBuffer: 0, slide: 0, score: 0, coins: 0, combo: 0, chainTime: 0,
    nextObstacle: 0, nextCoin: 0, collected: new Set(), events: []
  };
}

export function action(game, type) {
  if (type === 'pause' && game.phase === 'playing') game.phase = 'paused';
  else if (type === 'resume' && game.phase === 'paused') game.phase = 'playing';
  else if (game.phase === 'playing' && type === 'jump') game.jumpBuffer = RUN.buffer;
  else if (game.phase === 'playing' && type === 'slide' && game.grounded && game.slide === 0) {
    game.slide = RUN.slideTime;
    game.events.push({ type: 'slide', x: game.x, z: 0 });
  } else return false;
  return true;
}

function emit(game, type, extra = {}) {
  game.events.push({ type, x: game.x, z: game.z, ...extra });
}

function award(game, type, amount, point) {
  game.combo++;
  game.chainTime = 2.25;
  const multiplier = Math.min(5, 1 + Math.floor((game.combo - 1) / 3));
  game.score += amount * multiplier;
  emit(game, type, { ...point, multiplier, points: amount * multiplier });
}

export function step(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  const level = LEVELS[game.level];
  game.time += dt;
  game.slide = Math.max(0, game.slide - dt);
  game.chainTime = Math.max(0, game.chainTime - dt);
  if (!game.chainTime) game.combo = 0;

  if (game.jumpBuffer > 0 && (game.grounded || game.coyote > 0)) {
    game.vz = RUN.impulse;
    game.grounded = false;
    game.coyote = game.jumpBuffer = game.slide = 0;
    emit(game, 'jump');
  }
  game.jumpBuffer = Math.max(0, game.jumpBuffer - dt);
  game.x = Math.min(level.finish, game.x + level.speed * dt);
  const obstacle = level.obstacles[game.nextObstacle];
  const overGap = obstacle?.type === 'gap' && game.x > obstacle.start && game.x < obstacle.end;

  if (game.grounded && overGap) {
    game.grounded = false;
    game.coyote = RUN.coyote;
  } else game.coyote = Math.max(0, game.coyote - dt);

  if (!game.grounded) {
    const previousZ = game.z;
    game.vz -= RUN.gravity * dt;
    game.z += game.vz * dt;
    if (!overGap && game.z <= 0 && previousZ >= 0 && game.vz < 0) {
      game.z = game.vz = 0;
      game.grounded = true;
      emit(game, 'land');
    }
  }

  const height = game.slide > 0 ? RUN.crouched : RUN.standing;
  const hitsBeam = obstacle?.type === 'beam' && game.x + RUN.radius > obstacle.start &&
    game.x - RUN.radius < obstacle.end && game.z + height > RUN.beamClearance && game.z < RUN.beamClearance + 29;
  if (hitsBeam || game.z < -125) {
    game.phase = 'gameover';
    emit(game, 'crash', { reason: hitsBeam ? 'Swipe down to clear the beam.' : 'Jump just before the roof ends.' });
    return;
  }

  for (let i = game.nextCoin; i < level.coins.length; i++) {
    const coin = level.coins[i];
    if (coin.x > game.x + 27) break;
    if (coin.x < game.x - 27) {
      game.nextCoin = i + 1;
    } else if (!game.collected.has(i) && Math.abs(coin.z - (game.z + height * .52)) < height * .55 + 13) {
      game.coins++;
      game.collected.add(i);
      award(game, 'coin', 25, coin);
    }
  }
  if (obstacle && game.x - RUN.radius > obstacle.end && game.z >= 0) {
    game.nextObstacle++;
    award(game, 'clear', 100, { z: Math.max(game.z, 65) });
  }
  if (game.x >= level.finish) {
    game.score += 500;
    game.phase = 'victory';
    emit(game, 'finish', { points: 500 });
  }
}

export function selfTests() {
  const running = (level = 0) => ({ ...createGame(level), phase: 'playing' });
  const advance = (game, count) => {
    for (let i = 0; i < count; i++) step(game, RUN.step);
  };
  const tests = {
    'Ten complete, escalating routes': () => LEVELS.length === 10 && LEVELS.every((route, index) => {
      if (index > 0 && route.speed <= LEVELS[index - 1].speed) return false;
      const game = running(index);
      let lastAction = -1;
      const maxSteps = Math.ceil(route.finish / route.speed / RUN.step) + 1;
      for (let i = 0; i < maxSteps && game.phase === 'playing'; i++) {
        const obstacle = route.obstacles[game.nextObstacle];
        if (obstacle && lastAction !== game.nextObstacle) {
          const gap = obstacle.type === 'gap';
          if (obstacle.start - game.x < (gap ? route.speed * .19 : 65)) {
            if (action(game, gap ? 'jump' : 'slide')) lastAction = game.nextObstacle;
          }
        }
        step(game, RUN.step);
      }
      return game.phase === 'victory' && game.coins === route.coins.length;
    }),
    'Run and pause': () => {
      const game = running();
      advance(game, 2);
      const x = game.x;
      action(game, 'pause');
      advance(game, 2);
      if (game.x !== x || !action(game, 'resume')) return false;
      advance(game, 2);
      return game.x > x;
    },
    'Jump and land': () => {
      const game = running();
      action(game, 'jump');
      advance(game, 40);
      const risen = game.z > 100;
      advance(game, 65);
      return risen && game.grounded && game.z === 0;
    },
    'Jump the gap and collect coins': () => {
      const game = running();
      game.x = LEVELS[0].obstacles[0].start - 52;
      action(game, 'jump');
      advance(game, 95);
      return game.grounded && game.nextObstacle === 1 && game.coins > 0 && game.score > 100;
    },
    'Slide below the overhead beam': () => {
      const game = running();
      game.nextObstacle = 1;
      game.x = LEVELS[0].obstacles[1].start - 34;
      action(game, 'slide');
      advance(game, 70);
      return game.phase === 'playing' && game.nextObstacle === 2 && game.slide > 0;
    },
    'Missed gap ends the run': () => {
      const game = running();
      game.x = LEVELS[0].obstacles[0].start - 20;
      advance(game, 100);
      return game.phase === 'gameover' && game.events.at(-1).type === 'crash';
    },
    'Crossing the finish awards victory': () => {
      const game = running();
      game.nextObstacle = LEVELS[0].obstacles.length;
      game.x = LEVELS[0].finish - 3;
      advance(game, 3);
      return game.phase === 'victory' && game.score >= 500 && game.events.at(-1).type === 'finish';
    }
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    const pass = test();
    return [name, { pass, detail: pass ? 'Verified on an isolated run.' : 'Simulation did not reach the expected state.' }];
  }));
}
