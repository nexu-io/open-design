import { BIKE, FIRST_ROW, STAGES } from './config.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function gateOpen(time, offset) {
  return (time + offset) % BIKE.gatePeriod < BIKE.gateOpenTime;
}

export function createGame() {
  const state = { phase: 'title', result: null, level: 0, tick: 0 };
  const events = [];

  function prepare(level, phase) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    const stage = STAGES[level];
    const rows = stage.layout.map((layout, index) => ({
      z: FIRST_ROW + index * stage.gap,
      gates: (index * 0.63 + 0.9) % BIKE.gatePeriod,
      cells: [...layout].map((kind) => ({ kind, taken: false })),
    }));
    Object.assign(state, {
      phase, result: null, level, stage, rows, rowIndex: 0, x: 0, lane: 0,
      z: 0, speed: stage.speed, elapsed: 0, integrity: BIKE.integrity, charge: 0,
      score: 0, combo: 0, bestCombo: 0, collected: 0, jump: 0, height: 0,
      boost: 0, grace: 0, lean: 0,
    });
    events.length = 0;
    if (phase === 'playing') events.push({ type: 'start' });
    return true;
  }

  function end(result) {
    state.phase = result === 'win' ? 'victory' : 'gameover';
    state.result = result;
    if (result === 'win') state.score += 250 + state.integrity * 100;
    events.push({ type: result });
  }

  function cross(row) {
    for (const [index, cell] of row.cells.entries()) {
      const lane = index - 1;
      const distance = Math.abs(state.x - lane);
      const { kind } = cell;
      if (kind === 'C' && distance < 0.44) {
        cell.taken = true;
        state.combo += 1;
        state.bestCombo = Math.max(state.combo, state.bestCombo);
        state.collected += 1;
        state.charge = Math.min(BIKE.chargeNeeded, state.charge + 1);
        const points = 100 + Math.min(5, state.combo - 1) * 35;
        state.score += points;
        events.push({ type: 'charge', lane, points, combo: state.combo });
      }
      const closed = kind === 'G' && !gateOpen(state.elapsed, row.gates);
      const hazard = kind === 'B' || kind === 'S' || closed;
      if (!hazard || distance >= 0.43 || state.grace > 0) continue;
      if (state.boost > 0 || (kind === 'S' && state.height > 0.35)) {
        if (state.boost > 0) cell.taken = true;
        state.score += 75;
        events.push({ type: 'clear', lane, points: 75 });
        continue;
      }
      state.integrity -= 1;
      state.combo = 0;
      state.grace = BIKE.hitGrace;
      events.push({ type: 'hit', lane });
      if (!state.integrity) end('loss');
      break;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !(dt > 0)) return;
    const time = Math.min(dt, 0.05);
    state.tick += 1;
    state.elapsed += time;
    const steer = state.lane - state.x;
    state.x += steer * (1 - Math.exp(-BIKE.steering * time));
    state.lean += (clamp(steer * 1.5, -1, 1) - state.lean) * (1 - Math.exp(-10 * time));
    state.jump = Math.max(0, state.jump - time);
    state.height = Math.sin(Math.PI * state.jump / BIKE.jumpTime) * BIKE.jumpHeight;
    state.grace = Math.max(0, state.grace - time);
    state.boost = Math.max(0, state.boost - time);
    const targetSpeed = state.stage.speed + (state.boost > 0 ? BIKE.boostSpeed : 0);
    state.speed += (targetSpeed - state.speed) * (1 - Math.exp(-5 * time));
    state.z = Math.min(state.stage.length, state.z + state.speed * time);
    while (state.rows[state.rowIndex]?.z <= state.z && state.phase === 'playing') {
      cross(state.rows[state.rowIndex++]);
    }
    if (state.z === state.stage.length && state.phase === 'playing') end('win');
  }

  function act(action) {
    const { type, level, lane } = typeof action === 'string' ? { type: action } : action ?? {};
    if (type === 'select_level') return state.phase === 'title' && prepare(level - 1, 'title');
    if (type === 'title') return prepare(state.level, 'title');
    if (type === 'start') return state.phase === 'title' && prepare(state.level, 'playing');
    if (type === 'restart') return prepare(state.level, 'playing');
    if (type === 'next_level') return state.phase === 'victory' && prepare(state.level + 1, 'playing');
    if (type === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
      return true;
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return true;
    }
    if (state.phase !== 'playing') return false;
    if (type === 'left' || type === 'right' || (type === 'lane' && Number.isInteger(lane))) {
      const target = type === 'lane' ? lane : state.lane + (type === 'left' ? -1 : 1);
      state.lane = clamp(target, -1, 1);
      return true;
    }
    if (type === 'jump' && state.jump === 0) {
      state.jump = BIKE.jumpTime;
      events.push({ type: 'jump' });
      return true;
    }
    if (type === 'boost' && state.charge === BIKE.chargeNeeded && state.boost === 0) {
      state.charge = 0;
      state.boost = BIKE.boostTime;
      events.push({ type: 'boost' });
      return true;
    }
    return false;
  }

  function snapshot() {
    const { x, z, phase, result } = state;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase: phase === 'title' ? 'ready' : result ?? phase,
      result,
    };
  }

  function stats() {
    const { score, level, tick, z, speed, integrity, charge, combo, bestCombo, collected } = state;
    return { score, level: level + 1, tick, distance: z, speed, integrity, charge, combo, bestCombo, collected };
  }

  prepare(0, 'title');
  return { state, step, act, snapshot, stats, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      tests[name] = { pass: Boolean(test(createGame())), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  }
  function advance(game, z) {
    for (let i = 0; i < 3600 && game.state.z < z && game.state.phase === 'playing'; i++) game.step(1 / 60);
  }
  check('authored stages', 'Ten layouts each provide a clear route.', () =>
    STAGES.length === 10 && STAGES.every(({ layout }) => layout.every((row) => /^[.CBSG]{3}$/.test(row) && /[.C]/.test(row))));
  check('bridge and clock', 'Snapshots are live and only playing steps move the clock.', (game) => {
    const initial = game.snapshot();
    game.step(0.05);
    const readyTick = game.stats().tick;
    game.act('start');
    game.step(0.05);
    game.act('pause');
    game.step(0.05);
    const paused = game.snapshot().phase === 'paused' && game.stats().tick === 1;
    game.act('resume');
    game.step(0.05);
    return initial.phase === 'ready' && initial.players['player-1'].connected && readyTick === 0 &&
      paused && game.stats().tick === 2 && game.snapshot().players['player-1'].z > 0;
  });
  check('steer and collect', 'Steering reaches the outside lane and collects a charge cell.', (game) => {
    game.act('start');
    game.act('left');
    advance(game, FIRST_ROW + 1);
    return game.state.x < -0.95 && game.stats().charge === 1 && game.stats().score === 100;
  });
  check('boost', 'Three collected cells power a temporary shield and speed increase.', (game) => {
    game.act('start');
    for (const row of game.state.rows.slice(0, 3)) {
      game.act({ type: 'lane', lane: row.cells.findIndex(({ kind }) => kind === 'C') - 1 });
      advance(game, row.z + 0.05);
    }
    if (!game.act('boost')) return false;
    game.act('right');
    advance(game, game.state.z + 0.2);
    return game.state.boost > 0 && game.stats().charge === 0 && game.state.speed > game.state.stage.speed;
  });
  check('hop and impact', 'A hop clears spikes and a barrier costs one integrity.', (game) => {
    game.act({ type: 'select_level', level: 2 });
    game.act('start');
    advance(game, game.state.rows[1].z + 0.1);
    game.act('left');
    const spike = game.state.rows[2].z;
    advance(game, spike - game.state.speed * 0.4);
    game.act('jump');
    advance(game, spike + 0.1);
    const cleared = game.stats().integrity === BIKE.integrity && game.drain().some(({ type }) => type === 'clear');
    game.act('right');
    advance(game, game.state.rows[3].z + 0.1);
    return cleared && game.stats().integrity === BIKE.integrity - 1;
  });
  check('finish and advance', 'A safe route wins and next level resets the run.', (game) => {
    game.act('start');
    for (const row of game.state.rows) {
      game.act({ type: 'lane', lane: row.cells.findIndex(({ kind }) => /[.C]/.test(kind)) - 1 });
      advance(game, row.z + 0.1);
    }
    advance(game, game.state.stage.length);
    return game.snapshot().phase === 'win' && game.snapshot().result === 'win' && game.act('next_level') &&
      game.stats().level === 2 && game.stats().distance === 0 && game.snapshot().result === null;
  });
  check('loss and restart', 'Three actual collisions end the run. Restart restores integrity.', (game) => {
    game.act('start');
    for (const row of game.state.rows.slice(0, 4)) {
      const hazard = row.cells.findIndex(({ kind }) => kind === 'B');
      if (hazard < 0) continue;
      game.act({ type: 'lane', lane: hazard - 1 });
      advance(game, row.z + 0.1);
    }
    return game.snapshot().phase === 'loss' && game.snapshot().result === 'loss' && game.act('restart') &&
      game.stats().integrity === BIKE.integrity && game.stats().score === 0;
  });
  return tests;
}
