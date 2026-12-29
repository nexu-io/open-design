import { STAGES, TUNING } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createGame() {
  let state;

  function reset(level, phase) {
    state = {
      level, phase, lane: 0, x: 0, distance: 0, speed: 0, score: 0, coins: 0,
      dodges: 0, combo: 0, turbo: 0, tick: 0, row: 0,
      entities: [], events: [],
    };
  }

  function action(name) {
    const { phase, level } = state;
    switch (name) {
      case 'start':
        if (phase === 'title') reset(level, 'playing');
        break;
      case 'restart':
        reset(level, 'playing');
        break;
      case 'pause':
        if (phase === 'playing') state.phase = 'paused';
        break;
      case 'resume':
        if (phase === 'paused') state.phase = 'playing';
        break;
      case 'menu':
        reset(level, 'title');
        break;
      case 'next_level':
      case 'previous_level': {
        const step = name === 'next_level' ? 1 : -1;
        if (phase === 'title') reset((level + step + STAGES.length) % STAGES.length, 'title');
        if (phase === 'victory' && step === 1 && level < STAGES.length - 1) reset(level + 1, 'playing');
        break;
      }
      case 'left':
      case 'right':
        if (phase === 'playing') state.lane = clamp(state.lane + (name === 'left' ? -1 : 1), -1, 1);
        break;
    }
  }

  function update(dt) {
    if (state.phase !== 'playing' || !(dt > 0)) return;
    const stage = STAGES[state.level];
    state.tick += 1;
    state.turbo = Math.max(0, state.turbo - dt);
    const cruise = stage.speed + 4 * (state.distance / stage.length);
    const targetSpeed = cruise + (state.turbo > 0 ? TUNING.boostSpeed : 0);
    state.speed += (targetSpeed - state.speed) * (1 - Math.exp(-4 * dt));
    state.x += (state.lane - state.x) * (1 - Math.exp(-TUNING.laneResponse * dt));
    const travel = Math.min(stage.length - state.distance, state.speed * dt);
    for (const entity of state.entities) entity.z -= travel;
    state.distance += travel;

    let rowDistance = TUNING.firstRow + state.row * stage.gap;
    while (rowDistance <= Math.min(stage.length - 24, state.distance + TUNING.viewDistance)) {
      const row = stage.rows[state.row % stage.rows.length];
      for (const [index, kind] of [...row].entries()) {
        if (kind === '.') continue;
        state.entities.push({ kind, lane: index - 1, z: rowDistance - state.distance });
      }
      state.row += 1;
      rowDistance += stage.gap;
    }

    for (const entity of state.entities) {
      if (entity.spent) continue;
      const truck = entity.kind === 'T';
      const vehicle = truck || entity.kind === 'C';
      const reach = truck ? 9 : vehicle ? 6 : 4;
      if (Math.abs(entity.z) <= reach && Math.abs(entity.lane - state.x) < (vehicle ? .54 : .43)) {
        entity.spent = true;
        if (vehicle) {
          state.phase = 'gameover';
          state.events.push({ type: 'crash', lane: entity.lane });
          break;
        }
        if (entity.kind === 'o') {
          state.coins += 1;
          state.combo += 1;
          const points = TUNING.coinPoints * Math.min(state.combo, 4);
          state.score += points;
          state.events.push({ type: 'coin', lane: entity.lane, points, combo: state.combo });
        } else {
          state.turbo = TUNING.boostSeconds;
          state.events.push({ type: 'boost', lane: entity.lane });
        }
      } else if (entity.z < -reach) {
        entity.spent = true;
        if (vehicle) {
          state.dodges += 1;
          state.score += TUNING.dodgePoints;
        } else if (entity.kind === 'o' && entity.lane === state.lane) {
          state.combo = 0;
        }
      }
    }
    state.entities = state.entities.filter(entity => entity.z > -32 && (!entity.spent || /[CT]/.test(entity.kind)));
    if (state.distance === stage.length && state.phase === 'playing') {
      state.phase = 'victory';
      state.events.push({ type: 'finish', lane: state.lane });
    }
  }

  function drainEvents() {
    return state.events.splice(0);
  }

  function stats() {
    return {
      score: state.score + Math.floor(state.distance),
      distance: Math.floor(state.distance), coins: state.coins,
      speed: Math.round(state.speed * 3.6), level: state.level + 1,
      tick: state.tick, dodges: state.dodges, combo: state.combo,
    };
  }

  reset(0, 'title');
  return { get state() { return state; }, action, update, drainEvents, stats };
}

export function runSelfTests() {
  const checks = {
    'Starts clean and ticks only in play': game => {
      game.update(.02);
      if (game.state.phase !== 'title' || game.stats().tick !== 0) return false;
      game.action('start');
      game.update(.02);
      return game.state.phase === 'playing' && game.stats().tick === 1 && game.stats().tick === 1;
    },
    'Steering eases and stays within lanes': game => {
      game.action('start');
      game.action('left');
      game.action('left');
      game.update(.02);
      return game.state.lane === -1 && game.state.x < 0 && game.state.x > -1;
    },
    'Pause freezes the run': game => {
      game.action('start');
      game.update(.02);
      game.action('pause');
      game.update(.02);
      if (game.stats().tick !== 1) return false;
      game.action('resume');
      game.update(.02);
      return game.stats().tick === 2;
    },
    'Coins score and accelerate with turbo pickup': game => {
      game.action('start');
      game.state.entities.push({ kind: 'o', lane: 0, z: 0 }, { kind: '+', lane: 0, z: 1 });
      game.update(.02);
      return game.stats().coins === 1 && game.stats().score >= TUNING.coinPoints && game.state.turbo > 0;
    },
    'Truck collision ends the run and restart clears it': game => {
      game.action('start');
      game.state.entities.push({ kind: 'T', lane: 0, z: 0 });
      game.update(.02);
      if (game.state.phase !== 'gameover') return false;
      game.action('restart');
      return game.state.phase === 'playing' && game.stats().tick === 0 && game.state.entities.length === 0;
    },
    'Finish advances to the next stage': game => {
      game.action('start');
      game.state.distance = STAGES[0].length - .01;
      game.state.row = Math.ceil((STAGES[0].length - TUNING.firstRow) / STAGES[0].gap);
      game.state.speed = STAGES[0].speed;
      game.update(.02);
      if (game.state.phase !== 'victory') return false;
      game.action('next_level');
      return game.state.phase === 'playing' && game.stats().level === 2;
    },
    'Every stage has a safe lane and increasing pace': () => STAGES.every((stage, index) =>
      stage.rows.every(row => /^[CTo+.]{3}$/.test(row) && /[o+.]/.test(row))
      && (!index || (stage.speed > STAGES[index - 1].speed && stage.length > STAGES[index - 1].length))),
  };

  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check(createGame()));
      return [name, { pass, detail: pass ? 'Verified on an isolated run.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
