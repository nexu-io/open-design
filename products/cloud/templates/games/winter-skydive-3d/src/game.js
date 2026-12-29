import { FLIGHT, STAGES } from './config.js';

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
export const courseZ = (stage, altitude) => (altitude - stage.height) * FLIGHT.travel;

export function createGame() {
  const state = {};
  const events = [];

  function reset(index = state.index ?? 0, phase = 'ready') {
    const safeIndex = Number.isInteger(index) ? Math.max(0, Math.min(STAGES.length - 1, index)) : 0;
    const stage = STAGES[safeIndex];
    Object.assign(state, {
      stage, index: safeIndex, phase, result: null, x: 0, z: 0, targetX: 0, targetZ: 0,
      vx: 0, vz: 0, altitude: stage.height, score: 0, tick: 0, elapsed: 0, combo: 0,
      bestCombo: 0, hits: 0, ringIndex: 0, marks: stage.rings.map(() => null),
      canopy: false, accuracy: 0, message: '', heading: '',
    });
    events.length = 0;
  }

  function steer(x, z) {
    if (state.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    state.targetX = clamp(x, FLIGHT.boundary.x);
    state.targetZ = clamp(z, FLIGHT.boundary.z);
    return true;
  }

  function finish(phase, heading, message) {
    Object.assign(state, { phase, result: phase, heading, message });
    events.push({ type: phase });
  }

  function land() {
    const { stage, x, z, hits } = state;
    const distance = Math.hypot(x - stage.pad[0], z - stage.pad[1]);
    const ratio = distance / stage.landingRadius;
    state.accuracy = Math.max(0, Math.round((1 - ratio) * 100));
    if (ratio > 1) {
      finish('loss', 'Missed the pad', 'Follow the landing marker and center yourself before touchdown.');
      return;
    }
    if (hits < stage.quota) {
      finish('loss', 'Rings short', `Touchdown confirmed. Clear at least ${stage.quota} rings to qualify.`);
      return;
    }
    const bullseye = ratio <= FLIGHT.bullseyeRatio;
    state.score += bullseye ? 1000 : Math.round(180 + 620 * (1 - ratio));
    finish('win', bullseye ? 'Bullseye!' : 'Clean landing', 'Flight cleared. Ready for the next route?');
  }

  function sampleRings(before) {
    const { stage } = state;
    while (state.ringIndex < stage.rings.length && state.altitude <= stage.rings[state.ringIndex].altitude) {
      const index = state.ringIndex++;
      const ring = stage.rings[index];
      const blend = (before.altitude - ring.altitude) / (before.altitude - state.altitude);
      const x = before.x + blend * (state.x - before.x);
      const z = before.z + blend * (state.z - before.z);
      if (Math.hypot(x - ring.x, z - ring.z) <= stage.radius) {
        state.hits++;
        state.combo++;
        state.bestCombo = Math.max(state.bestCombo, state.combo);
        const points = 100 + 50 * Math.min(state.combo - 1, 8);
        state.score += points;
        state.marks[index] = 'hit';
        events.push({ type: 'ring', points, combo: state.combo, ring });
      } else {
        state.combo = 0;
        state.marks[index] = 'miss';
        events.push({ type: 'miss' });
      }
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    const before = { altitude: state.altitude, x: state.x, z: state.z };
    const { stage } = state;
    state.tick++;
    state.elapsed += dt;
    const response = 1 - Math.exp(-FLIGHT.dragResponse * dt);
    state.x += (state.targetX - state.x) * response;
    state.z += (state.targetZ - state.z) * response;
    state.vx = (state.x - before.x) / dt;
    state.vz = (state.z - before.z) / dt;
    state.altitude = Math.max(0, before.altitude - dt * (state.canopy ? 10 : stage.speed));

    sampleRings(before);
    const collision = stage.peaks.some(peak => {
      const belowTip = peak.altitude - state.altitude;
      const forward = courseZ(stage, state.altitude) + state.z - courseZ(stage, peak.altitude) - peak.z;
      const radius = 0.55 + peak.width * Math.min(1, Math.max(0, belowTip / 23));
      return belowTip >= -0.5 && belowTip <= 23 && Math.hypot(state.x - peak.x, forward) < radius;
    });
    if (collision) {
      finish('loss', 'Peak strike', 'Give the ice spires more room on your next jump.');
    } else if (state.altitude === 0) {
      land();
    } else if (!state.canopy && state.altitude <= FLIGHT.canopyAltitude) {
      state.canopy = true;
      events.push({ type: 'canopy' });
    }
  }

  function act(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    switch (type) {
      case 'start': if (state.phase === 'ready') { reset(state.index, 'playing'); return true; } break;
      case 'restart': reset(state.index, 'playing'); return true;
      case 'pause': if (state.phase === 'playing') { state.phase = 'paused'; return true; } break;
      case 'resume': if (state.phase === 'paused') { state.phase = 'playing'; return true; } break;
      case 'next_level':
        if (state.index < STAGES.length - 1) { reset(state.index + 1, 'playing'); return true; }
        break;
      case 'select_stage':
        if (state.phase === 'ready' && Number.isInteger(action.index)) { reset(action.index); return true; }
        break;
      case 'menu': reset(); return true;
      case 'steer': return steer(action.x, action.z);
      case 'left': return steer(state.targetX - 3, state.targetZ);
      case 'right': return steer(state.targetX + 3, state.targetZ);
      case 'up': return steer(state.targetX, state.targetZ - 2);
      case 'down': return steer(state.targetX, state.targetZ + 2);
    }
    return false;
  }

  reset();
  return { state, act, steer, step, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try { tests[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  }
  const start = game => game.act('start');
  const fly = (game, pilot) => {
    for (let frame = 0; frame < 1600 && game.state.phase === 'playing'; frame++) {
      pilot(game);
      game.step(1 / 60);
    }
  };
  const rings = ({ state, steer }) => {
    const ring = state.stage.rings[state.ringIndex];
    steer(...(ring ? [ring.x, ring.z] : state.stage.pad));
  };
  check('lifecycle', 'Ready, play, pause, resume and restart follow the bridge phases.', game => {
    if (game.state.phase !== 'ready' || !start(game)) return false;
    game.step(1 / 60);
    game.act('pause');
    game.step(1 / 60);
    return game.state.tick === 1 && game.act('resume') && game.act('restart') && game.state.tick === 0;
  });
  check('steering', 'Steering is clamped and moves the live body.', game => {
    start(game);
    game.act({ type: 'steer', x: 999, z: -999 });
    game.step(1 / 60);
    return game.state.targetX === FLIGHT.boundary.x && game.state.x > 0 && game.state.z < 0;
  });
  check('rings', 'Consecutive rings increase combo and points.', game => {
    start(game);
    for (let i = 0; i < 350 && game.state.hits < 3; i++) { rings(game); game.step(1 / 60); }
    return game.state.hits === 3 && game.state.combo === 3 && game.state.score === 450;
  });
  check('canopy', 'The chute opens automatically and reduces descent speed.', game => {
    start(game);
    while (!game.state.canopy && game.state.phase === 'playing') { rings(game); game.step(1 / 60); }
    const before = game.state.altitude;
    game.step(1 / 60);
    return game.state.canopy && Math.abs(before - game.state.altitude - 10 / 60) < 0.001;
  });
  check('campaign', 'All ten routes allow a full ring clear and bullseye.', game => {
    start(game);
    for (let index = 0; index < STAGES.length; index++) {
      fly(game, rings);
      if (game.state.result !== 'win' || game.state.hits !== game.state.stage.rings.length ||
          game.state.heading !== 'Bullseye!' || game.state.index !== index) return false;
      if (index < STAGES.length - 1) game.act('next_level');
    }
    return !game.act('next_level');
  });
  check('ridgeCollision', 'Flying into a marked ice spire ends the flight.', game => {
    start(game);
    const peak = game.state.stage.peaks[0];
    fly(game, ({ steer }) => steer(peak.x, peak.z));
    return game.state.result === 'loss' && game.state.heading === 'Peak strike';
  });
  check('missedApproach', 'Landing outside the pad gives a loss.', game => {
    start(game);
    fly(game, current => current.state.canopy ? current.steer(15, 9) : rings(current));
    return game.state.result === 'loss' && game.state.heading === 'Missed the pad';
  });
  return tests;
}
