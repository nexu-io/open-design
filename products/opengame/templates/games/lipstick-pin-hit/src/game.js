import {
  AIM, MUZZLE, PIN_BASE, PIN_CLEARANCE, PIN_TIP, ROUND_BREAK, SHOT_SPEED, TAU, stages,
} from './config.js';

const wrap = (angle) => ((angle % TAU) + TAU) % TAU;

function hitsPin(needle, angle) {
  const projection = needle * Math.cos(angle);
  const nearest = Math.max(PIN_TIP, Math.min(PIN_BASE, projection));
  return Math.hypot(needle * Math.sin(angle), projection - nearest) < PIN_CLEARANCE;
}

export function createGame(onEvent = () => {}) {
  const state = {
    phase: 'title', stage: 0, round: 0, score: 0, combo: 0, tick: 0,
    angle: 0, elapsed: 0, pins: [], remaining: 0, shot: null, countdown: 0,
  };

  function prepareRound() {
    const spec = stages[state.stage].rounds[state.round];
    Object.assign(state, {
      angle: 0, elapsed: 0, remaining: spec.shots, countdown: 0, shot: null,
      pins: spec.pins.map((angle) => ({ angle, obstacle: true })),
    });
  }

  function selectStage(index) {
    if (state.phase !== 'title' || !Number.isInteger(index) || !stages[index]) return false;
    state.stage = index;
    prepareRound();
    return true;
  }

  function advance() {
    if (state.phase !== 'playing' || state.countdown <= 0) return false;
    state.round += 1;
    prepareRound();
    onEvent('round');
    return true;
  }

  function act(type) {
    switch (type) {
      case 'start':
        if (state.phase !== 'title') return false;
        // A new run and a retry share the same initial conditions.
      case 'restart':
        Object.assign(state, { phase: 'playing', round: 0, score: 0, combo: 0, tick: 0 });
        prepareRound();
        onEvent('round');
        return true;
      case 'title':
        Object.assign(state, { phase: 'title', round: 0, score: 0, combo: 0, tick: 0 });
        prepareRound();
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        return advance();
      case 'shoot':
        if (state.phase !== 'playing' || state.shot || state.countdown || !state.remaining) return false;
        state.shot = { tip: MUZZLE };
        onEvent('shoot');
        return true;
      default:
        return false;
    }
  }

  function resolveHit() {
    state.shot = null;
    state.pins.push({ angle: wrap(AIM - state.angle), obstacle: false });
    state.remaining -= 1;
    state.combo += 1;
    const points = 100 + Math.min(state.combo - 1, 10) * 25;
    state.score += points;
    onEvent('stick', { points, combo: state.combo });
    if (state.remaining) return;

    state.score += (state.round + 1) * 250;
    if (state.round === stages[state.stage].rounds.length - 1) {
      state.phase = 'victory';
      onEvent('victory');
    } else {
      state.countdown = ROUND_BREAK;
      onEvent('clear', { bonus: (state.round + 1) * 250 });
    }
  }

  function step(dt) {
    const spec = stages[state.stage].rounds[state.round];
    state.elapsed += dt;
    const speed = spec.speed + spec.wave * Math.sin(state.elapsed * spec.rhythm);
    state.angle = wrap(state.angle + speed * spec.direction * dt);

    if (state.countdown) {
      if (state.countdown <= dt) advance();
      else state.countdown -= dt;
      return;
    }
    if (!state.shot) return;
    const tip = Math.max(PIN_TIP, state.shot.tip - SHOT_SPEED * dt);
    state.shot.tip = tip;
    if (state.pins.some((pin) => hitsPin(tip, state.angle + pin.angle - AIM))) {
      state.phase = 'gameover';
      onEvent('clash', { tip });
      state.shot = null;
    } else if (tip === PIN_TIP) {
      resolveHit();
    }
  }

  function update(dt) {
    if (!(dt > 0)) return;
    if (state.phase === 'title') {
      state.angle = wrap(state.angle + dt * 0.42);
      return;
    }
    if (state.phase !== 'playing') return;
    state.tick += 1;
    // Short steps keep thin-tube collisions stable across refresh rates.
    const steps = Math.ceil(dt * 240);
    for (let i = 0; i < steps && state.phase === 'playing'; i += 1) step(dt / steps);
  }

  prepareRound();
  return { state, act, selectStage, update };
}

export function runSelfTests() {
  const tests = [
    ['Stage catalogue', () => stages.length === 10 && stages.every((stage) =>
      stage.rounds.length === 3 && stage.rounds.every((round) => round.shots + round.pins.length <= 14))],
    ['Ready and start', ({ state, act, update }) => {
      update(1 / 60);
      return state.phase === 'title' && state.tick === 0 && act('start') &&
        state.phase === 'playing' && state.remaining === 4 && !act('start');
    }],
    ['Clean shot and scoring', ({ state, act, update }) => {
      act('start');
      state.pins = [];
      if (!act('shoot') || act('shoot')) return false;
      update(0.12);
      return state.score === 100 && state.pins.length === 1 && state.remaining === 3 && state.combo === 1;
    }],
    ['Rotating obstacle collision', ({ state, act, update }) => {
      act('start');
      state.pins = [{ angle: AIM - 0.06, obstacle: true }];
      act('shoot');
      update(0.12);
      return state.phase === 'gameover' && state.score === 0 && state.remaining === 4;
    }],
    ['Pause and resume', ({ state, act, update }) => {
      act('start');
      act('shoot');
      update(1 / 60);
      const { tick, angle, shot: { tip } } = state;
      act('pause');
      update(0.05);
      if (state.tick !== tick || state.angle !== angle || state.shot.tip !== tip || !act('resume')) return false;
      update(1 / 60);
      return state.tick === tick + 1 && state.shot.tip < tip;
    }],
    ['Three-round prize', ({ state, act, update }) => {
      act('start');
      if (act('next_level')) return false;
      for (let round = 0; round < 3; round += 1) {
        const shots = state.remaining;
        for (let i = 0; i < shots; i += 1) {
          state.pins = [];
          if (!act('shoot')) return false;
          update(0.12);
        }
        if (round === 0 && !act('next_level')) return false;
        if (round === 1) update(ROUND_BREAK + 0.01);
      }
      return state.phase === 'victory' && state.round === 2 && state.combo === 15 && state.score > 3000;
    }],
    ['Restart resets the selected stage', ({ state, act, selectStage, update }) => {
      selectStage(9);
      act('start');
      act('shoot');
      update(1 / 60);
      act('restart');
      return state.stage === 9 && state.round === 0 && state.tick === 0 &&
        state.remaining === 7 && state.shot === null && state.score === 0;
    }],
  ];
  return Object.fromEntries(tests.map(([name, check]) => {
    try {
      const pass = check(createGame()) === true;
      return [name, { pass, detail: pass ? 'Passed in an isolated simulation.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
