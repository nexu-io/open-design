import { RULES, STAGES } from './config.js';

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function buildRun(level) {
  const stage = STAGES[level];
  const rows = stage.rows.map((pattern, index) => ({
    z: RULES.firstRow + stage.spacing * index,
    items: Array.from(pattern, (symbol, lane) => ({
      lane: lane - 1,
      x: (lane - 1) * RULES.laneWidth,
      kind: symbol === '+' ? 'gear' : symbol === 'X' ? 'hazard' : symbol === '.' ? 'open' : 'barrier',
      rating: Number(symbol) || 0,
      hit: false,
    })).filter(item => item.kind !== 'open'),
  }));
  return {
    phase: 'title', level, rows, nextRow: 0, lane: 0, x: 0, z: 0,
    finish: rows.at(-1).z + RULES.finishRunout,
    speed: RULES.baseSpeed + level * RULES.speedStep,
    power: 1, hull: RULES.hull, charge: 0, boostUntil: 0,
    score: 0, combo: 0, bestCombo: 0, smashed: 0, tick: 0,
  };
}

export function createGame() {
  let state = buildRun(0);
  const events = [];

  function action(type, value) {
    const { phase, level } = state;
    if (type === 'select_level' && phase === 'title' && Number.isInteger(value) && STAGES[value]) {
      state = buildRun(value);
    } else if (type === 'menu') {
      state = buildRun(level);
    } else if (type === 'restart' || (type === 'start' && phase === 'title')) {
      state = { ...buildRun(level), phase: 'playing' };
    } else if (type === 'next_level' && phase === 'victory' && STAGES[level + 1]) {
      state = { ...buildRun(level + 1), phase: 'playing' };
    } else if (type === 'pause' && phase === 'playing') {
      state.phase = 'paused';
    } else if (type === 'resume' && phase === 'paused') {
      state.phase = 'playing';
    } else if (phase === 'playing') {
      if (type === 'left' || type === 'right') {
        return action('lane', state.lane + (type === 'left' ? -1 : 1));
      }
      if (type === 'lane' && Number.isInteger(value)) {
        const target = clamp(value, -1, 1);
        if (state.lane === target) return false;
        state.lane = target;
        events.push({ kind: 'shift', lane: target });
        return true;
      }
      if (type === 'boost' && state.charge === RULES.maxCharge && !isBoosting(state)) {
        state.charge = 0;
        state.boostUntil = state.z + RULES.boostDistance;
        events.push({ kind: 'boost', label: 'OVERDRIVE', x: state.x });
        return true;
      }
      return false;
    } else {
      return false;
    }

    if (state.phase !== phase || ['restart', 'select_level'].includes(type)) {
      events.length = 0;
      events.push({ kind: state.phase });
    }
    return true;
  }

  function score(item, kind, base, label) {
    const bonus = kind === 'smash' ? base * Math.min(++state.combo, 5) : base;
    state.score += bonus;
    state.charge = Math.min(RULES.maxCharge, state.charge + 1);
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    events.push({ kind, x: item.x, label, bonus, combo: kind === 'smash' ? state.combo : 0 });
  }

  function collide(item, boosted) {
    item.hit = true;
    if (item.kind === 'gear') {
      const upgraded = state.power < RULES.maxPower;
      state.power = Math.min(RULES.maxPower, state.power + 1);
      score(item, 'gear', 125, upgraded ? 'POWER UP' : 'MAX POWER');
    } else if (item.kind === 'barrier' && (boosted || state.power >= item.rating)) {
      state.smashed += 1;
      score(item, 'smash', 100 * item.rating, 'SMASH');
    } else {
      state.hull -= 1;
      state.combo = 0;
      events.push({ kind: 'hit', x: item.x, label: item.kind === 'hazard' ? 'SPIKES' : 'NEED POWER ' + item.rating });
      if (!state.hull) {
        state.phase = 'gameover';
        events.push({ kind: 'gameover' });
      }
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    state.x += (state.lane * RULES.laneWidth - state.x) * (1 - Math.exp(-RULES.steering * dt));
    state.z += state.speed * dt * (isBoosting(state) ? RULES.boostSpeed : 1);

    while (state.rows[state.nextRow]?.z <= state.z && state.phase === 'playing') {
      const row = state.rows[state.nextRow++];
      const item = row.items.find(entry => Math.abs(entry.x - state.x) < RULES.laneWidth * 0.47);
      if (item) collide(item, row.z < state.boostUntil);
    }

    if (state.z >= state.finish && state.phase === 'playing') {
      state.z = state.finish;
      state.score += state.hull * 300;
      state.phase = 'victory';
      events.push({ kind: 'victory' });
    }
  }

  return { get state() { return state; }, action, step, drain: () => events.splice(0) };
}

export const isBoosting = state => state.z < state.boostUntil;

export function runSelfTests() {
  const through = (game, distance) => {
    while (game.state.phase === 'playing' && game.state.z < distance) game.step(1 / 60);
  };
  const started = (level = 0) => {
    const game = createGame();
    game.action('select_level', level);
    game.action('start');
    return game;
  };
  function cleanRoute(level) {
    // Prefer an affordable barrier, then a gear, then an open lane.
    const run = started(level);
    for (const row of run.state.rows) {
      const options = [-1, 0, 1].map(lane => {
        const item = row.items.find(entry => entry.lane === lane);
        const weight = item?.kind === 'barrier' && item.rating <= run.state.power ? 2 :
          item?.kind === 'gear' ? (run.state.power < RULES.maxPower ? 3 : 1) : item ? -1 : 0;
        return { lane, weight };
      }).sort((a, b) => b.weight - a.weight);
      run.action('lane', options[0].lane);
      through(run, row.z);
    }
    through(run, run.state.finish);
    return run;
  }

  const scoring = started();
  through(scoring, scoring.state.rows[1].z);
  const timing = started();
  timing.step(1 / 60);
  timing.action('right');
  timing.step(1 / 60);
  const before = timing.state.z;
  timing.action('pause');
  timing.step(1 / 60);
  const froze = timing.state.z === before && timing.state.tick === 2 && timing.state.x > 0;
  timing.action('resume');
  timing.step(1 / 60);
  const resumed = timing.state.z > before && timing.state.tick === 3;

  const charged = started();
  through(charged, charged.state.rows[1].z);
  charged.action('left');
  through(charged, charged.state.rows[2].z);
  // Give the next barrier a rating above the wheel's power to exercise the override.
  charged.state.rows[3].items[0].rating = RULES.maxPower;
  const boosted = charged.action('boost') && charged.state.charge === 0;
  through(charged, charged.state.rows[3].z);

  const loss = started(9);
  through(loss, loss.state.finish);
  const crashed = loss.state.phase === 'gameover' && loss.state.hull === 0;
  loss.action('restart');
  const reset = loss.state.level === 9 && loss.state.score === 0 && loss.state.tick === 0 && loss.state.hull === RULES.hull;
  const win = cleanRoute(0);
  const advanced = win.action('next_level') && win.state.level === 1 && win.state.phase === 'playing';
  const result = (pass, detail) => ({ pass, detail });
  return {
    gearAndScore: result(scoring.state.power === 2 && scoring.state.score === 225, 'A gear upgrades power and the first barrier adds smash points.'),
    pauseAndSteering: result(froze && resumed, 'Steering moves the wheel and pause freezes position and simulation ticks.'),
    overdrive: result(boosted && charged.state.smashed === 2 && charged.state.hull === RULES.hull, 'Overdrive spends a full meter and sustains a clean smash.'),
    lossAndRestart: result(crashed && reset, 'Three impacts end the run and restart restores the same stage.'),
    progression: result(advanced, 'A clean finish allows the next stage to begin.'),
    stageRoutes: result(STAGES.every((_, level) => {
      const { phase, hull } = cleanRoute(level).state;
      return phase === 'victory' && hull === RULES.hull;
    }), 'Every authored stage has a route to the finish without damage.'),
  };
}
