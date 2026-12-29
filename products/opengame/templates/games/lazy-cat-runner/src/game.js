import { ENDLESS, RUN, STAGES } from './config.js';

const laneX = lane => (lane - 1) * RUN.laneWidth;
const kindFor = { f: 'fish', h: 'hurdle', s: 'gate', x: 'crate' };

export function createGame(emit = () => {}) {
  let state;
  let tick = 0;
  let cursor;
  let nextBeat;
  let pattern;
  let speed;
  let comboClock;

  function reset(selection = 0, phase = 'title') {
    const endless = selection === ENDLESS;
    const stage = STAGES[endless ? 0 : selection];
    pattern = stage.beats.split(' ');
    cursor = 0;
    nextBeat = RUN.opening;
    speed = stage.speed;
    comboClock = 0;
    state = {
      selection, endless, phase, score: 0, fish: 0, combo: 0, hearts: RUN.hearts,
      tick, distance: 0, finish: endless ? Infinity : RUN.opening + pattern.length * stage.gap + 11,
      lane: 1, x: 0, y: 0, jump: 0, slide: 0, grace: 0, items: [], cleared: 0,
    };
    fillTrack();
    return state;
  }

  function fillTrack() {
    while (nextBeat < state.distance + 115) {
      if (cursor === pattern.length) {
        if (!state.endless) break;
        state.cleared++;
        const stage = STAGES[state.cleared % STAGES.length];
        pattern = stage.beats.split(' ');
        cursor = 0;
        nextBeat += 18;
      }
      const row = pattern[cursor++];
      for (let lane = 0; lane < row.length; lane++) {
        const kind = kindFor[row[lane]];
        if (kind) state.items.push({ kind, x: laneX(lane), z: nextBeat, spent: false });
      }
      nextBeat += STAGES[state.endless ? state.cleared % STAGES.length : state.selection].gap;
    }
  }

  function action(name) {
    if (name === 'start' && state.phase === 'title' || name === 'restart') {
      reset(state.selection, 'playing');
      emit('start', state);
    } else if (name === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
    } else if (name === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
    } else if (name === 'next_level' && state.phase === 'victory' && state.selection < STAGES.length - 1) {
      reset(state.selection + 1, 'playing');
      emit('start', state);
    } else if (state.phase !== 'playing') {
      return false;
    } else if (name === 'left' || name === 'right') {
      const lane = Math.max(0, Math.min(2, state.lane + (name === 'left' ? -1 : 1)));
      if (lane === state.lane) return false;
      state.lane = lane;
      emit('lane', state);
    } else if (name === 'jump' && state.jump === 0 && state.slide === 0) {
      state.jump = RUN.jumpTime;
      emit('jump', state);
    } else if (name === 'slide' && state.slide === 0) {
      state.jump = 0;
      state.y = 0;
      state.slide = RUN.slideTime;
      emit('slide', state);
    } else {
      return false;
    }
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || dt <= 0) return;
    state.tick = ++tick;
    const previousDistance = state.distance;
    const pace = state.endless ? Math.min(23, speed + state.distance / 105) : speed;
    state.distance += pace * dt;
    state.x += (laneX(state.lane) - state.x) * (1 - Math.exp(-RUN.steering * dt));
    state.jump = Math.max(0, state.jump - dt);
    state.slide = Math.max(0, state.slide - dt);
    state.grace = Math.max(0, state.grace - dt);
    comboClock = Math.max(0, comboClock - dt);
    if (!comboClock) state.combo = 0;
    const jump = state.jump / RUN.jumpTime;
    state.y = RUN.jumpHeight * 4 * jump * (1 - jump);
    state.score += (Math.floor(state.distance) - Math.floor(previousDistance)) * 2;

    for (const item of state.items) {
      if (item.spent || item.z > state.distance + 0.68 || item.z < previousDistance - 0.72) continue;
      if (Math.abs(item.x - state.x) > (item.kind === 'fish' ? 0.85 : 1.02)) continue;
      if (item.kind === 'fish') {
        if (state.y > 1.32) continue;
        item.spent = true;
        comboClock = RUN.comboTime;
        state.fish++;
        state.combo++;
        const points = RUN.fishPoints * Math.min(5, state.combo);
        state.score += points;
        emit('fish', state, points);
      } else {
        // Resolve hazards once at the center of their contact window.
        if (item.z > state.distance || item.z < previousDistance) continue;
        item.spent = true;
        const cleared = item.kind === 'hurdle' && state.y >= 0.72
          || item.kind === 'gate' && state.slide > 0;
        if (cleared) {
          state.score += 25;
          emit('dodge', state, 25);
        } else if (!state.grace) {
          state.hearts--;
          state.combo = 0;
          state.grace = RUN.grace;
          emit('hit', state, item.kind);
          if (!state.hearts) {
            state.phase = 'gameover';
            emit('loss', state);
            return;
          }
        }
      }
    }

    if (state.distance >= state.finish) {
      state.phase = 'victory';
      state.score += 250 * state.hearts;
      emit('win', state);
      return;
    }
    while (state.items[0]?.z < state.distance - 14) state.items.shift();
    fillTrack();
  }

  reset();
  return { get state() { return state; }, reset, action, step };
}

export function runSelfTests() {
  const game = createGame();
  const checks = {};
  function check(name, detail, pass) {
    checks[name] = { pass: Boolean(pass), detail };
  }
  const advance = count => {
    for (let frame = 0; frame < count; frame++) game.step(1 / 60);
  };

  game.action('start');
  advance(3);
  game.action('pause');
  advance(10);
  const pausedTick = game.state.tick;
  game.action('resume');
  advance(1);
  check('live ticks', 'Only active steps advance the counter.', pausedTick === 3 && game.state.tick === 4);

  game.action('left');
  game.action('left');
  advance(25);
  check('lane bounds', 'Steering settles into the outside lane and clamps there.', game.state.lane === 0 && Math.abs(game.state.x + RUN.laneWidth) < 0.05);

  game.reset(0, 'playing');
  game.state.items = [{ kind: 'fish', x: 0, z: 1 }, { kind: 'fish', x: 0, z: 2 }];
  advance(14);
  check('fish combo', 'Two fish build a combo and award increasing points.', game.state.fish === 2 && game.state.combo === 2 && game.state.score >= 150);

  game.reset(0, 'playing');
  game.state.items = [{ kind: 'hurdle', x: 0, z: 3.5 }, { kind: 'gate', x: 0, z: 12 }];
  game.action('jump');
  advance(59);
  game.action('slide');
  advance(20);
  check('jump and slide', 'Each move clears the matching hazard.', game.state.hearts === RUN.hearts && game.state.score >= 74);

  game.reset(0, 'playing');
  game.state.items = [1, 14, 27].map(z => ({ kind: 'crate', x: 0, z }));
  advance(170);
  const lost = game.state.phase === 'gameover';
  game.action('restart');
  check('loss and restart', 'Three spaced hits end the run. Restart clears the run data.', lost && game.state.phase === 'playing' && game.state.hearts === RUN.hearts && game.state.score === 0);

  game.state.distance = game.state.finish - 0.05;
  advance(1);
  const won = game.state.phase === 'victory';
  game.action('next_level');
  check('stage progression', 'Crossing the finish wins and enables the next stage.', won && game.state.selection === 1 && game.state.phase === 'playing');

  game.reset(ENDLESS, 'playing');
  game.state.distance = 220;
  advance(1);
  check('endless track', 'Endless mode extends the track beyond the first route.', game.state.cleared > 0 && game.state.items.some(item => item.z > 290) && game.state.finish === Infinity);
  return checks;
}
