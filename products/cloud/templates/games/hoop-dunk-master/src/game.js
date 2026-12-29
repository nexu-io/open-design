import { RULES, STAGES } from './config.js';

export function createGame() {
  const events = [];
  let state;

  function reset(level = 0, phase = 'title', score = 0, tick = 0, bestStreak = 0) {
    events.length = 0;
    state = {
      phase, level, score, tick, bestStreak,
      made: 0, used: 0, streak: 0, elapsed: 0,
      charging: false, chargeTime: 0, power: 0, shot: null,
    };
  }

  function stage() { return STAGES[state.level]; }

  function target() {
    const { targets, width } = stage();
    const center = targets[state.used % targets.length];
    return { center, min: center - width / 2, max: center + width / 2 };
  }

  function begin() {
    if (state.phase !== 'playing' || state.shot || state.charging) return false;
    state.charging = true;
    state.chargeTime = 0;
    state.power = 0;
    events.push({ type: 'charge' });
    return true;
  }

  function cancel() {
    if (!state.charging) return false;
    state.charging = false;
    state.power = 0;
    events.push({ type: 'cancel' });
    return true;
  }

  function release() {
    if (!state.charging || state.phase !== 'playing') return false;
    const { center, min, max } = target();
    const power = state.power;
    const miss = Math.max(min - power, power - max);
    const kind = miss <= 0 ? 'swish' : miss <= RULES.rimMargin ? 'rim' : power < center ? 'short' : 'long';
    const { ballX, rimX, rimY } = stage();
    const offset = kind === 'short' ? -53 - miss * 155 : kind === 'long' ? 65 + miss * 140 : 0;
    const startY = 505 - power * 22;
    const travel = RULES.flightTime + (power - .5) * .18;
    const lift = 420 + power * 275;
    const endY = rimY + (kind === 'short' ? 22 : 0);
    const direction = power < center ? -1 : 1;
    state.shot = {
      kind, age: 0, travel, direction, settled: false, x: ballX, y: startY,
      startX: ballX, startY, endX: rimX + offset, endY,
      lift, exitSpeed: (endY - startY + lift) / travel,
    };
    state.charging = false;
    state.used++;
    events.push({ type: 'release' });
    return true;
  }

  function settle(shot) {
    shot.settled = true;
    const scored = shot.kind === 'swish' || shot.kind === 'rim';
    let points = 0;
    if (scored) {
      state.made++;
      state.streak++;
      state.bestStreak = Math.max(state.streak, state.bestStreak);
      points = (shot.kind === 'swish' ? RULES.swishPoints : RULES.rimPoints)
        + Math.min(RULES.streakBonusCap, state.streak - 1);
      state.score += points;
    } else {
      state.streak = 0;
    }
    events.push({ type: shot.kind, x: shot.endX, y: shot.endY, points, streak: state.streak, direction: shot.direction });
  }

  function update(dt) {
    if (state.phase !== 'playing' || !(dt > 0)) return;
    state.tick++;
    state.elapsed += dt;
    if (state.charging) {
      state.chargeTime += dt;
      const cycle = (state.chargeTime * stage().rate) % 2;
      state.power = 1 - Math.abs(1 - cycle);
    }
    const shot = state.shot;
    if (!shot) return;
    shot.age += dt;
    const t = Math.min(1, shot.age / shot.travel);
    if (t < 1) {
      shot.x = shot.startX + (shot.endX - shot.startX) * t;
      shot.y = shot.startY + (shot.endY - shot.startY) * t - shot.lift * t * (1 - t);
      return;
    }
    if (!shot.settled) settle(shot);
    const after = shot.age - shot.travel;
    const scored = shot.kind === 'swish' || shot.kind === 'rim';
    shot.x = shot.endX + after * (scored ? 22 : 170);
    const drop = shot.exitSpeed * after * .64 + 310 * after * after;
    const floor = 565 - (scored ? 0 : 14);
    const depth = shot.endY + drop - floor;
    shot.y = depth > 0 ? floor - Math.min(48, depth * .25) * Math.max(0, 1 - after) : shot.endY + drop;
    if (after < RULES.followThrough) return;
    state.shot = null;
    state.power = 0;
    if (state.made >= stage().goal) state.phase = 'victory';
    else if (state.used >= stage().shots) state.phase = 'gameover';
    if (state.phase !== 'playing') events.push({ type: state.phase });
  }

  function action(name, level = state.level) {
    switch (name) {
      case 'select':
      case 'start':
        if (state.phase !== 'title' || !STAGES[level]) return false;
        reset(level, name === 'select' ? 'title' : 'playing', 0, state.tick);
        if (name === 'start') events.push({ type: 'start' });
        return true;
      case 'restart':
        reset(state.level, 'playing', 0, state.tick);
        events.push({ type: 'start' });
        return true;
      case 'menu':
        reset(state.level, 'title', 0, state.tick);
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        cancel();
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || !STAGES[state.level + 1]) return false;
        reset(state.level + 1, 'playing', state.score, state.tick, state.bestStreak);
        events.push({ type: 'start' });
        return true;
      case 'charge':
      case 'press': return begin();
      case 'release':
      case 'shoot': return release();
      case 'cancel': return cancel();
      default: return false;
    }
  }

  reset();
  return { get state() { return state; }, action, stage, target, update, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const suite = {};
  const check = (name, detail, test) => {
    try { suite[name] = { pass: Boolean(test()), detail }; }
    catch (error) { suite[name] = { pass: false, detail: error.message }; }
  };
  const advance = (game, seconds) => {
    for (let i = 0; i < Math.round(seconds * 120); i++) game.update(1 / 120);
  };
  const shot = (game, power) => {
    game.action('charge');
    advance(game, power / game.stage().rate);
    game.action('release');
    advance(game, 1.4);
  };
  const started = () => {
    const game = createGame();
    game.action('start');
    return game;
  };
  const swish = game => shot(game, game.target().center);

  check('readyAndTick', 'A ready game has zero ticks and changes only on playing updates.', () => {
    const game = createGame();
    game.update(1 / 60);
    if (game.state.phase !== 'title' || game.state.tick !== 0) return false;
    game.action('start');
    game.update(1 / 60);
    return game.state.tick === 1 && game.state.phase === 'playing';
  });
  check('chargeAndCancel', 'The meter reverses at full power and cancel preserves the shot budget.', () => {
    const game = started();
    game.action('charge');
    advance(game, 1.25 / game.stage().rate);
    const reversed = Math.abs(game.state.power - .75) < .01;
    game.action('cancel');
    return reversed && game.state.power === 0 && !game.state.charging && game.state.used === 0;
  });
  check('swishAndCombo', 'Two clean baskets score 3 and 4 points and build a two-shot streak.', () => {
    const game = started();
    swish(game);
    swish(game);
    return game.state.made === 2 && game.state.score === 7 && game.state.streak === 2;
  });
  check('rimAndMiss', 'A rim-in earns 2 points and a missed shot breaks the streak.', () => {
    const game = started();
    shot(game, game.target().max + RULES.rimMargin / 2);
    shot(game, .15);
    return game.state.made === 1 && game.state.score === 2 && game.state.streak === 0;
  });
  check('pauseAndResume', 'A paused flight and its tick stay frozen and continue after resume.', () => {
    const game = started();
    game.action('charge');
    game.action('release');
    game.action('pause');
    const { tick } = game.state;
    advance(game, .5);
    const frozen = game.state.tick === tick && game.state.shot.age === 0;
    game.action('resume');
    advance(game, .2);
    return frozen && game.state.tick > tick && game.state.shot.age > 0;
  });
  check('winAndAdvance', 'Hitting the goal clears the stage and advancement preserves the run score.', () => {
    const game = started();
    for (let i = 0; i < game.stage().goal; i++) swish(game);
    const { score } = game.state;
    return game.state.phase === 'victory' && game.action('next_level')
      && game.state.level === 1 && game.state.score === score && game.state.made === 0;
  });
  check('lossAndRestart', 'Running out of shots ends the stage and restart resets the board.', () => {
    const game = started();
    for (let i = 0; i < game.stage().shots; i++) shot(game, .1);
    return game.state.phase === 'gameover' && game.action('restart')
      && game.state.phase === 'playing' && !game.state.used && !game.state.score;
  });
  return suite;
}
