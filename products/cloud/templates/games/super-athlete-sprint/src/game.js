import { ATHLETICS, STAGES, clamp } from './config.js';

function createRound(index, phase) {
  const stage = STAGES[index];
  return {
    index, stage, phase, result: null, tick: 0, elapsed: 0, countdown: ATHLETICS.countdown,
    distance: 0, speed: 0, combo: 0, bestCombo: 0, score: 0, lastTap: -1, strides: 0,
    jump: 0, jumpQuality: 0, stridePhase: 0, nextHurdle: 0, clears: 0, hits: 0, lastHit: -1,
    rivals: (stage.opponents || []).map((top, lane) => ({ top, lane, distance: 0, speed: 0 })),
    rank: 1, flight: null, mark: 0, foul: false, events: []
  };
}

export function timingFor(round) {
  const { stage } = round;
  const throwing = stage.mode === 'throw';
  const destination = throwing ? stage.length : stage.hurdles?.[round.nextHurdle];
  const lead = throwing ? ATHLETICS.throwLead : ATHLETICS.hurdleLead;
  const available = destination !== undefined && round.countdown <= 0 && !round.flight;
  const seconds = available ? (destination - round.distance) / Math.max(round.speed, 2.2) : Infinity;
  return {
    seconds, lead, width: stage.window || 0,
    active: available && seconds <= ATHLETICS.approach,
    hot: available && Math.abs(seconds - lead) <= stage.window
  };
}

export function createGame() {
  let round = createRound(0, 'title');
  const emit = (name, detail = {}) => round.events.push({ name, ...detail });

  function select(index) {
    if (Number.isInteger(index) && STAGES[index]) round = createRound(index, 'title');
  }

  function start(index = round.index) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    round = createRound(index, 'playing');
    return true;
  }

  function finish(won) {
    round.phase = won ? 'victory' : 'gameover';
    round.result = won ? 'win' : 'loss';
    round.score += won ? 500 + round.bestCombo * 10 : 0;
    emit(won ? 'win' : 'loss');
  }

  function stride() {
    const gap = round.elapsed - round.lastTap;
    if (gap < ATHLETICS.minimumTap) return false;
    const inRhythm = Math.abs(gap - ATHLETICS.cadence) <= ATHLETICS.cadenceTolerance;
    round.combo = inRhythm ? round.combo + 1 : 1;
    round.bestCombo = Math.max(round.combo, round.bestCombo);
    round.lastTap = round.elapsed;
    round.strides += 1;
    round.speed = Math.min(12.8, round.speed + (inRhythm ? 1.65 : 1.02));
    round.score += inRhythm ? 15 + Math.min(20, round.combo) : 5;
    emit(inRhythm && round.combo % 4 === 0 ? 'combo' : 'stride', { combo: round.combo, inRhythm });
    return true;
  }

  function skill() {
    const timing = timingFor(round);
    if (round.stage.mode === 'hurdles') {
      if (round.jump > 0) return false;
      round.jump = .68;
      round.jumpQuality = timing.hot ? 2 : 1;
      emit('jump', { hot: timing.hot });
      return true;
    }
    if (round.stage.mode !== 'throw' || !timing.active) return false;
    const error = Math.abs(timing.seconds - timing.lead);
    const precision = clamp(1 - error / (timing.width * 2.8));
    round.mark = Math.round((13 + round.speed * 2.23 + precision * 22 + Math.min(round.combo, 12) * .8) * 10) / 10;
    round.flight = { elapsed: 0, duration: 1.65 + round.mark / 100 };
    round.score += Math.round(round.mark * 7);
    emit('release', { hot: timing.hot });
    return true;
  }

  function action(name) {
    if (name === 'start') return round.phase === 'title' && start();
    if (name === 'restart') return start();
    if (name === 'title') { select(round.index); return true; }
    if (name === 'next_level') {
      return round.phase === 'victory' && round.index + 1 < STAGES.length && start(round.index + 1);
    }
    if (name === 'pause' && round.phase === 'playing') { round.phase = 'paused'; return true; }
    if (name === 'resume' && round.phase === 'paused') { round.phase = 'playing'; return true; }
    if (round.phase !== 'playing' || round.countdown > 0 || round.flight) return false;
    if (name === 'tap' || name === 'stride' || name === 'accelerate') return stride();
    if (name === 'jump' || name === 'throw' || name === 'release' || name === 'action') return skill();
    return false;
  }

  function step(dt) {
    if (round.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    round.tick += 1;
    if (round.countdown > 0) {
      const before = Math.ceil(round.countdown);
      round.countdown = Math.max(0, round.countdown - dt);
      if (Math.ceil(round.countdown) !== before) emit(round.countdown ? 'count' : 'go');
      return;
    }

    const { stage, flight } = round;
    if (flight) {
      flight.elapsed += dt;
      if (flight.elapsed >= flight.duration) {
        flight.elapsed = flight.duration;
        emit('landing', { mark: round.mark });
        finish(round.mark >= stage.target);
      }
      return;
    }

    const previousDistance = round.distance;
    const previousTime = round.elapsed;
    round.elapsed += dt;
    if (round.elapsed - round.lastTap > ATHLETICS.cadence * 1.8) round.combo = 0;
    const cruise = round.strides ? 3.1 : 1.9;
    round.speed += (cruise - round.speed) * Math.min(1, dt * .59);
    round.distance = Math.min(stage.length, round.distance + round.speed * dt);
    const distanceStep = round.speed * dt;
    round.stridePhase += distanceStep * 2.15;
    round.jump = Math.max(0, round.jump - dt);

    const upcoming = stage.hurdles?.[round.nextHurdle];
    if (upcoming !== undefined && round.distance >= upcoming) {
      if (round.jump > .12 && round.jump < .60) {
        round.clears += 1;
        round.score += round.jumpQuality === 2 ? 125 : 85;
        emit('clear', { hot: round.jumpQuality === 2 });
      } else {
        round.hits += 1;
        round.lastHit = upcoming;
        round.speed *= .48;
        round.combo = 0;
        emit('hit');
      }
      round.nextHurdle += 1;
    }

    if (stage.mode === 'throw') {
      if (round.distance >= stage.length) {
        round.foul = true;
        finish(false);
      }
      return;
    }

    for (const rival of round.rivals) {
      if (rival.finishedAt !== undefined) continue;
      rival.speed = rival.top * (1 - Math.exp(-round.elapsed * 1.5));
      const hurdleAhead = stage.hurdles?.some(meter => Math.abs(meter - rival.distance) < 1.5);
      const strideDistance = rival.speed * dt * (hurdleAhead ? .92 : 1);
      const remaining = stage.length - rival.distance;
      rival.distance = Math.min(stage.length, rival.distance + strideDistance);
      if (rival.distance >= stage.length) rival.finishedAt = previousTime + dt * remaining / strideDistance;
    }

    if (round.distance >= stage.length) {
      round.elapsed = previousTime + dt * (stage.length - previousDistance) / distanceStep;
      round.rank = 1 + round.rivals.filter(rival => rival.finishedAt < round.elapsed).length;
      finish(round.rank === 1);
    } else {
      round.rank = 1 + round.rivals.filter(rival => rival.distance > round.distance + .08).length;
    }
  }

  return {
    get round() { return round; },
    select, action, step,
    drain() { return round.events.splice(0); }
  };
}

export function runSelfTests() {
  const cases = {
    'Ready state and stage selection'() {
      const game = createGame();
      game.select(8);
      return game.round.phase === 'title' && game.round.tick === 0 && game.round.stage.mode === 'throw';
    },
    'Ticks advance only during play'() {
      const game = createGame();
      game.step(.03);
      game.action('start');
      game.step(.03);
      game.action('pause');
      game.step(.03);
      const frozen = game.round.tick === 1;
      game.action('resume');
      game.step(.03);
      return frozen && game.round.tick === 2;
    },
    'Cadence rewards timed strides'() {
      const game = createGame();
      game.action('start');
      pump(game, 2.5);
      game.action('stride');
      const noSpam = game.action('stride') === false;
      pump(game, ATHLETICS.cadence);
      game.action('stride');
      return noSpam && game.round.combo === 2 && game.round.speed > 2.5;
    },
    'Jump timing clears a hurdle'() {
      const game = createGame();
      game.select(1);
      game.action('start');
      drive(game, 'jump');
      return game.round.clears === game.round.stage.hurdles.length && game.round.hits === 0;
    },
    'Timed discus release lands a gold mark'() {
      const game = createGame();
      game.select(8);
      game.action('start');
      drive(game, 'release');
      return game.round.result === 'win' && game.round.mark >= game.round.stage.target;
    },
    'Win advances and restart clears the round'() {
      const game = createGame();
      game.action('start');
      drive(game);
      const won = game.round.result === 'win' && game.round.rank === 1;
      const advanced = game.action('next_level') && game.round.index === 1;
      game.step(.025);
      game.action('restart');
      return won && advanced && game.round.tick === 0 && game.round.score === 0;
    },
    'Idle runner loses the race'() {
      const game = createGame();
      game.action('start');
      pump(game, 50);
      return game.round.result === 'loss' && game.round.rank === 3;
    }
  };

  function pump(game, duration) {
    while (duration > 1e-6) {
      const frame = Math.min(duration, .02);
      game.step(frame);
      duration -= frame;
    }
  }

  function drive(game, move) {
    let nextTap = 0;
    for (let frame = 0; frame < 1800 && game.round.phase === 'playing'; frame += 1) {
      const round = game.round;
      if (!round.countdown && round.elapsed + .006 >= nextTap) {
        game.action('stride');
        nextTap += ATHLETICS.cadence;
      }
      if (move && timingFor(round).seconds <= timingFor(round).lead) game.action(move);
      game.step(.01);
      game.drain();
    }
  }

  return Object.fromEntries(Object.entries(cases).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Passed in an isolated round.' : 'The expected simulation result was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
