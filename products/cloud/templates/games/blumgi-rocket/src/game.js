import { LEVELS, PHYSICS as P, clamp, mix } from './config.js';

export function surfaceAt(run, x) {
  if (x < run[0][0] || x > run.at(-1)[0]) return null;
  for (let i = 1; i < run.length; i++) {
    const [bx, by] = run[i];
    if (x > bx) continue;
    const [ax, ay] = run[i - 1];
    const slope = (by - ay) / (bx - ax);
    return { y: ay + (x - ax) * slope, slope };
  }
  return null;
}

export function createGame() {
  const s = { phase: 'title', tick: 0 };
  const events = [];
  const emit = (type, fields = {}) => events.push({ type, x: s.car.x, y: s.car.y, ...fields });

  function reset(index, phase) {
    const level = LEVELS[index];
    Object.assign(s, {
      index, level, phase, score: 0, elapsed: 0, combo: 0, bestCombo: 0,
      charge: 0, charging: false, rings: level.rings.map(() => false),
      finishAward: 0, jumps: 0, picked: 0,
      car: { x: 104, y: surfaceAt(level.runs[0], 104).y, vx: P.startSpeed, vy: 0, pitch: 0, ground: 0, airBurst: true },
    });
    events.length = 0;
  }

  function launch(steer = 0) {
    if (s.phase !== 'playing') return;
    const car = s.car;
    const charge = s.charge;
    s.charging = false;
    s.charge = 0;
    if (car.ground < 0) {
      if (!car.airBurst) return;
      car.airBurst = false;
      car.vx = clamp(car.vx + 235, 310, P.maxSpeed);
      car.vy = Math.min(car.vy - 156 - steer * 90, 215);
      emit('burst');
      return;
    }
    const surface = surfaceAt(s.level.runs[car.ground], car.x);
    car.vy = -P.minLift - charge * P.liftGain - steer * 145 + Math.min(surface.slope, 0) * 105;
    car.vx = clamp(car.vx + 112 + charge * 295 - steer * 100, 290, P.maxSpeed);
    car.y -= 1;
    car.ground = -1;
    s.jumps++;
    emit('launch', { charge });
  }

  function action(input) {
    const type = typeof input === 'string' ? input : input?.type ?? input?.action;
    switch (type) {
      case 'select':
        if (s.phase === 'title' && Number.isInteger(input.level) && LEVELS[input.level]) reset(input.level, 'title');
        break;
      case 'menu': reset(s.index, 'title'); break;
      case 'start': reset(s.index, 'playing'); emit('start'); break;
      case 'restart': reset(s.index, 'playing'); emit('start'); break;
      case 'next_level': reset((s.index + 1) % LEVELS.length, 'playing'); emit('start'); break;
      case 'pause':
        if (s.phase === 'playing') {
          s.charging = false;
          s.charge = 0;
          s.phase = 'paused';
        }
        break;
      case 'resume': if (s.phase === 'paused') s.phase = 'playing'; break;
      case 'charge_start': if (s.phase === 'playing') s.charging = true; break;
      case 'charge_cancel': s.charging = false; s.charge = 0; break;
      case 'charge_end':
      case 'jump':
      case 'boost':
      case 'tap':
      case 'swipe':
        launch(Number.isFinite(input?.steer) ? clamp(input.steer, -1, 1) : 0);
        break;
    }
  }

  function land(car, roof, index) {
    const impact = car.vy;
    car.ground = index;
    car.y = roof.y;
    car.vy = 0;
    car.airBurst = true;
    if (s.combo > 1) emit('combo', { text: `RING CHAIN ×${s.combo}` });
    s.combo = 0;
    emit('land', { impact });
  }

  function step(dt) {
    if (s.phase !== 'playing') return;
    s.tick++;
    s.elapsed += dt;
    if (s.charging) s.charge = Math.min(1, s.charge + dt / P.chargeTime);
    const car = s.car;
    const fromX = car.x;
    const fromY = car.y;
    const { runs } = s.level;

    if (car.ground >= 0) {
      const start = surfaceAt(runs[car.ground], car.x);
      const target = P.cruiseSpeed + clamp(start.slope * 76, -32, 38) - s.charge * 45;
      car.vx = mix(car.vx, target, Math.min(1, dt * 2.75));
      car.x += car.vx * dt;
      const roof = surfaceAt(runs[car.ground], car.x);
      if (roof) car.y = roof.y;
      else {
        car.ground = -1;
        car.vy = car.vx * start.slope;
      }
    } else {
      car.vy += P.gravity * dt;
      car.x += car.vx * dt;
      car.y += car.vy * dt;
      for (let i = 0; i < runs.length; i++) {
        const run = runs[i];
        const roof = surfaceAt(run, car.x);
        if (!roof) continue;
        if (fromX < run[0][0] && fromY > roof.y + P.landingTolerance) {
          s.phase = 'gameover';
          emit('crash', { reason: 'You hit the ledge. Launch earlier or aim higher.' });
          return;
        }
        const previousRoof = surfaceAt(run, fromX) ?? roof;
        if (car.vy >= 0 && fromY <= previousRoof.y + P.landingTolerance && car.y >= roof.y) {
          land(car, roof, i);
          break;
        }
      }
    }

    const tilt = car.ground >= 0
      ? Math.atan(surfaceAt(runs[car.ground], car.x).slope)
      : clamp(Math.atan2(car.vy, car.vx) * 0.75, -0.65, 0.78);
    car.pitch = mix(car.pitch, tilt, Math.min(1, dt * 11));

    s.level.rings.forEach(([x, y], index) => {
      if (s.rings[index] || Math.hypot(car.x - x, car.y - 26 - y) > P.ringRadius) return;
      s.rings[index] = true;
      s.picked++;
      s.combo++;
      s.bestCombo = Math.max(s.bestCombo, s.combo);
      const points = 100 * s.combo;
      s.score += points;
      emit('ring', { x, y, text: `+${points}` });
    });

    if (car.x >= s.level.finish && car.ground === runs.length - 1) {
      s.finishAward = 400 + Math.max(0, 600 - Math.round(s.elapsed * 22));
      s.score += s.finishAward;
      s.phase = 'victory';
      emit('finish', { text: `+${s.finishAward}` });
    } else if (car.y > P.fallLimit) {
      s.phase = 'gameover';
      emit('crash', { reason: 'You missed the runway. Hold longer for more lift.' });
    }
  }

  reset(0, 'title');
  return { s, action, step, drainEvents: () => events.splice(0) };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }

  check('courseGeometry', 'Ten ordered courses have valid launch and finish runways.', () =>
    LEVELS.length === 10 && LEVELS.every(level => surfaceAt(level.runs[0], 104) &&
      surfaceAt(level.runs.at(-1), level.finish) && level.runs.every((run, i) =>
        run.length >= 2 && (!i || level.runs[i - 1].at(-1)[0] < run[0][0]) &&
        run.every(([x, y], j) => Number.isFinite(y) && (!j || x > run[j - 1][0])))));
  check('liveTick', 'Ready and paused steps freeze the simulation clock.', () => {
    const g = createGame();
    g.step(P.step);
    g.action('start');
    g.step(P.step);
    g.action('pause');
    g.step(P.step);
    g.action('resume');
    g.step(P.step);
    return g.s.tick === 2 && g.s.elapsed === 2 * P.step && g.s.phase === 'playing';
  });
  check('chargedLaunch', 'A charged launch is stronger than a tap.', () => {
    const tapped = createGame();
    const held = createGame();
    for (const game of [tapped, held]) game.action('start');
    held.action('charge_start');
    for (let i = 0; i < 70; i++) {
      tapped.step(P.step);
      held.step(P.step);
    }
    tapped.action('tap');
    held.action('charge_end');
    return held.s.car.ground === -1 && held.s.car.vx > tapped.s.car.vx && held.s.car.vy < tapped.s.car.vy;
  });
  check('airBurst', 'Each flight allows exactly one extra rocket burst.', () => {
    const g = createGame();
    g.action('start');
    g.action('tap');
    g.action('boost');
    const speed = g.s.car.vx;
    g.action('boost');
    return !g.s.car.airBurst && speed === g.s.car.vx && g.drainEvents().filter(e => e.type === 'burst').length === 1;
  });
  check('ringPickup', 'A ring awards points once and begins a combo.', () => {
    const g = createGame();
    g.action('start');
    const [x, y] = g.s.level.rings[0];
    Object.assign(g.s.car, { x, y: y + 26, ground: -1 });
    g.step(P.step);
    g.step(P.step);
    return g.s.score === 100 && g.s.combo === 1 && g.s.rings[0];
  });
  check('finishAndAdvance', 'Crossing the runway beacon wins and Next Stage resets the race.', () => {
    const g = createGame();
    g.action('start');
    const finalRun = g.s.level.runs.at(-1);
    Object.assign(g.s.car, {
      x: g.s.level.finish - 1, y: surfaceAt(finalRun, g.s.level.finish - 1).y, ground: g.s.level.runs.length - 1,
    });
    g.step(P.step);
    const won = g.s.phase === 'victory' && g.s.score > 0;
    g.action('next_level');
    return won && g.s.phase === 'playing' && g.s.index === 1 && g.s.score === 0;
  });
  check('crashAndRestart', 'Falling ends the run and restart restores the launch position.', () => {
    const g = createGame();
    g.action('start');
    Object.assign(g.s.car, { ground: -1, y: P.fallLimit + 1 });
    g.step(P.step);
    const lost = g.s.phase === 'gameover';
    g.action('restart');
    return lost && g.s.phase === 'playing' && g.s.car.x === 104 && g.s.elapsed === 0;
  });
  return checks;
}
