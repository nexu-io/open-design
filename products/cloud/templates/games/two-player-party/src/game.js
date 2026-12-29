import { LANES, STAGES, TUNING } from './config.js';

const TAU = Math.PI * 2;
const MAX_STEP = .05;
const range = (random, [min, max]) => min + random() * (max - min);
export const angleDistance = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
export const jumpHeight = (remaining) => Math.sin(Math.PI * remaining / TUNING.jump);

function player(index) {
  return { x: LANES[index], z: 0, score: 0, streak: 0, heat: 0, lock: 0, jump: 0, angle: -1.6 + index * .65, target: -.45 + index * .8 };
}

export function createGame({ random = Math.random, onEvent = () => {} } = {}) {
  const state = { phase: 'title', stageIndex: 0, mode: 'bot', tick: 0, record: 0 };
  const stage = () => STAGES[state.stageIndex];
  const emit = (type, side = -1, label = '') => onEvent({ type, side, label });

  function reset(phase) {
    Object.assign(state, {
      phase, countdown: TUNING.countdown, time: stage().seconds, elapsed: 0, overtime: false,
      players: [player(0), player(1)], signal: 'wait', signalTime: range(random, stage().wait || [1, 1]),
      feint: random() < stage().feint, blocked: [false, false], botTime: .28, botInZone: false,
      obstacles: [], spawn: .36, winner: null,
    });
  }

  function point(side) {
    const lane = state.players[side];
    lane.score += 1;
    lane.streak += 1;
    if (side === 0) state.record = Math.max(state.record, lane.score);
    emit('point', side, lane.streak > 1 && lane.streak % 3 === 0 ? `${lane.streak} STREAK` : '+1');
  }

  function miss(side, label) {
    state.players[side].streak = 0;
    emit('miss', side, label);
  }

  function tap(side, bot = false) {
    if (state.phase !== 'playing' || state.countdown > 0 || (side === 1 && state.mode === 'bot' && !bot)) return false;
    const lane = state.players[side];
    if (lane.lock > 0) return false;
    const settings = stage();
    switch (settings.game) {
      case 'reflex':
        if (state.signal === 'hit' || state.blocked[side]) return false;
        if (state.signal !== 'go') {
          state.blocked[side] = true;
          miss(side, 'TOO EARLY');
        } else {
          point(side);
          state.signal = 'hit';
          state.signalTime = .62;
        }
        break;
      case 'burst':
        lane.heat = Math.min(1, lane.heat + settings.heat);
        if (lane.heat >= 1) {
          lane.lock = TUNING.burstLock;
          miss(side, 'OVERHEAT');
        } else {
          point(side);
        }
        break;
      case 'orbit':
        if (angleDistance(lane.angle, lane.target) <= settings.window) {
          point(side);
          lane.lock = settings.shift ? .24 : .52;
          if (settings.shift) lane.target += side === 0 ? -1.45 : 1.45;
        } else {
          lane.lock = TUNING.orbitMiss;
          miss(side, 'MISSED');
        }
        break;
      case 'rebound':
        if (lane.jump > 0) return false;
        lane.jump = TUNING.jump;
        emit('jump', side);
        break;
    }
    return true;
  }

  function reflex(dt, settings) {
    state.signalTime -= dt;
    if (state.signalTime <= 0) {
      switch (state.signal) {
        case 'wait':
          state.signal = state.feint ? 'false' : 'go';
          state.signalTime = state.feint ? .39 : 1.35;
          state.botTime = state.feint ? (random() < .22 ? .26 : Infinity) : settings.reaction + random() * .28;
          emit(state.signal === 'go' ? 'go' : 'feint');
          break;
        case 'false':
          state.signal = 'wait';
          state.feint = false;
          state.signalTime = .35 + random() * .38;
          break;
        default:
          state.signal = 'wait';
          state.signalTime = range(random, settings.wait);
          state.feint = random() < settings.feint;
          state.blocked.fill(false);
      }
    }
    if (state.mode === 'bot' && (state.signal === 'go' || state.signal === 'false')) {
      const previous = state.botTime;
      state.botTime -= dt;
      if (previous > 0 && state.botTime <= 0) tap(1, true);
    }
  }

  function burst(dt, settings) {
    for (const lane of state.players) lane.heat = Math.max(0, lane.heat - dt * settings.cool * (lane.lock > 0 ? 1.65 : 1));
    if (state.mode !== 'bot') return;
    state.botTime -= dt;
    const lane = state.players[1];
    if (state.botTime <= 0 && !lane.lock && lane.heat + settings.heat < .98) {
      tap(1, true);
      const behind = state.players[0].score > lane.score + 3;
      state.botTime = settings.botPace * (behind ? .84 : 1) + random() * .12;
    }
  }

  function orbit(dt, settings) {
    state.players.forEach((lane, side) => {
      lane.angle = (lane.angle + dt * settings.speed * (side === 0 ? 1 : -1)) % TAU;
      lane.x = LANES[side] + Math.cos(lane.angle) * 45;
      lane.z = Math.sin(lane.angle) * 45;
    });
    const lane = state.players[1];
    const inZone = angleDistance(lane.angle, lane.target) <= settings.window * .68;
    if (state.mode === 'bot' && inZone && !state.botInZone && random() < settings.accuracy) tap(1, true);
    state.botInZone = inZone;
  }

  function rebound(dt, settings) {
    state.spawn -= dt;
    if (state.spawn <= 0) {
      state.obstacles.push({ remaining: settings.travel, leap: random() < settings.accuracy });
      state.spawn += range(random, settings.gap);
    }
    for (const lane of state.players) {
      lane.jump = Math.max(0, lane.jump - dt);
      lane.z = jumpHeight(lane.jump) * 76;
    }
    for (const obstacle of state.obstacles) {
      const previous = obstacle.remaining;
      obstacle.remaining -= dt;
      if (state.mode === 'bot' && obstacle.leap && previous > .31 && obstacle.remaining <= .31) tap(1, true);
      if (previous > 0 && obstacle.remaining <= 0) {
        state.players.forEach((lane, side) => {
          if (jumpHeight(lane.jump) >= TUNING.hurdleClearance) point(side);
          else miss(side, 'CLIPPED');
        });
      }
    }
    while (state.obstacles[0]?.remaining < -.26) state.obstacles.shift();
  }

  const updates = { reflex, burst, orbit, rebound };

  function update(seconds) {
    if (state.phase !== 'playing' || !Number.isFinite(seconds) || seconds <= 0) return;
    const dt = Math.min(seconds, MAX_STEP);
    state.tick += 1;
    if (state.countdown > 0) {
      const before = Math.ceil(state.countdown);
      state.countdown = Math.max(0, state.countdown - dt);
      if (Math.ceil(state.countdown) < before) emit(state.countdown > 0 ? 'count' : 'go');
      return;
    }
    const step = state.overtime ? dt : Math.min(dt, state.time);
    state.time = Math.max(0, state.time - step);
    state.elapsed += step;
    for (const lane of state.players) lane.lock = Math.max(0, lane.lock - step);
    updates[stage().game](step, stage());
    if (state.time > 0) return;
    const [first, second] = state.players;
    if (first.score === second.score) {
      if (!state.overtime) emit('overtime');
      state.overtime = true;
      return;
    }
    state.winner = first.score > second.score ? 0 : 1;
    state.phase = state.winner === 0 ? 'victory' : 'gameover';
    emit(state.phase, state.winner);
  }

  function dispatch(action) {
    const { type, side, index, mode } = typeof action === 'string' ? { type: action } : (action || {});
    switch (type) {
      case 'start':
      case 'restart':
        reset('playing');
        emit('count');
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'title':
        reset('title');
        return true;
      case 'next_level':
        if (!['title', 'victory', 'gameover'].includes(state.phase) || state.stageIndex + 1 >= STAGES.length) return false;
        state.stageIndex += 1;
        return dispatch('start');
      case 'select_stage':
        if (state.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
        state.stageIndex = index;
        reset('title');
        return true;
      case 'set_mode':
        if (state.phase !== 'title' || (mode !== 'local' && mode !== 'bot')) return false;
        state.mode = mode;
        return true;
      case 'tap':
        return tap(side === 1 || side === 'right' ? 1 : 0);
      case 'tap_left':
        return tap(0);
      case 'tap_right':
        return tap(1);
      default:
        return false;
    }
  }

  reset('title');
  return { state, stage, dispatch, update };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try { tests[name] = { pass: Boolean(test()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: String(error) }; }
  }
  function match(index, mode = 'local') {
    const game = createGame({ random: () => .5 });
    game.dispatch({ type: 'select_stage', index });
    game.dispatch({ type: 'set_mode', mode });
    game.dispatch('start');
    for (let frame = 0; frame < 61; frame++) game.update(.05);
    return game;
  }
  check('lifecycle', 'Pause freezes ticks and time. Resume and restart work.', () => {
    const game = match(0);
    const { time, tick } = game.state;
    game.dispatch('pause');
    game.update(.05);
    if (game.state.time !== time || game.state.tick !== tick) return false;
    game.dispatch('resume');
    game.update(.05);
    const advanced = game.state.tick === tick + 1 && game.state.time < time;
    game.dispatch('restart');
    return advanced && game.state.countdown === TUNING.countdown && game.state.tick === tick + 1;
  });
  check('reflex', 'An early tap locks its lane; the other lane scores on green.', () => {
    const game = match(0);
    game.dispatch('tap_left');
    for (let frame = 0; frame < 33; frame++) game.update(.05);
    return game.state.signal === 'go' && !game.dispatch('tap_left') && game.dispatch('tap_right') && game.state.players[1].score === 1;
  });
  check('burst', 'Rapid taps overheat the pad, which unlocks after cooling.', () => {
    const game = match(1);
    for (let tap = 0; tap < 6; tap++) game.dispatch('tap_left');
    const lane = game.state.players[0];
    if (!lane.lock || lane.score !== 4) return false;
    for (let frame = 0; frame < 18; frame++) game.update(.05);
    return lane.lock === 0 && lane.heat < .4 && game.dispatch('tap_left');
  });
  check('orbit', 'A hit inside the arc scores and sets the per-lane cooldown.', () => {
    const game = match(2);
    const lane = game.state.players[0];
    while (angleDistance(lane.angle, lane.target) > .25 && game.state.elapsed < 2) game.update(.025);
    return game.dispatch('tap_left') && lane.score === 1 && lane.lock > 0 && !game.dispatch('tap_left');
  });
  check('rebound', 'A timed jump clears a block for one point.', () => {
    const game = match(3);
    for (let frame = 0; frame < 90; frame++) {
      const block = game.state.obstacles[0];
      if (block?.remaining > .29 && block.remaining <= .34) game.dispatch('tap_left');
      game.update(.05);
    }
    return game.state.players[0].score > 0 && game.state.players[1].score === 0;
  });
  check('rival', 'The bot scores autonomously and rejects right-lane input.', () => {
    const game = match(1, 'bot');
    if (game.dispatch('tap_right')) return false;
    for (let frame = 0; frame < 60; frame++) game.update(.05);
    return game.state.players[0].score === 0 && game.state.players[1].score > 0;
  });
  check('progression', 'A tie enters overtime, the next point wins, and the stage advances.', () => {
    const game = match(1);
    for (let frame = 0; frame < 310; frame++) game.update(.05);
    if (!game.state.overtime) return false;
    game.dispatch('tap_left');
    game.update(.05);
    return game.state.phase === 'victory' && game.dispatch('next_level') && game.state.stageIndex === 2;
  });
  return tests;
}
