import { ENDLESS, RULES, STAGES } from './config.js';

const courseFor = level => STAGES[level] ?? ENDLESS;
const lastStep = stage => stage.runs?.reduce((total, run) => total + run, 0) ?? 0;

function buildCourse(runs) {
  const route = new Map([[0, 0]]);
  let x = 0;
  let height = 0;
  let direction = 1;
  for (const length of runs) {
    for (let step = 0; step < length; step++) {
      x += direction;
      route.set(++height, x);
    }
    direction *= -1;
  }
  return route;
}

export function createGame() {
  const game = { phase: 'title', level: 0, events: [] };
  let seed;
  let generatedHeight;
  let generatedX;
  let generatedDirection;
  let runRemaining;

  function fillRoute() {
    if (game.target) return;
    while (generatedHeight < game.height + RULES.lookAhead + 1) {
      if (runRemaining === 0) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        generatedDirection *= -1;
        const limit = 5 - generatedX * generatedDirection;
        const maxRun = Math.min(6, 3 + Math.floor(generatedHeight / 30));
        runRemaining = Math.min(limit, 1 + ((seed >>> 16) % maxRun));
      }
      generatedX += generatedDirection;
      game.route.set(++generatedHeight, generatedX);
      runRemaining--;
    }
    const staleHeight = game.height - RULES.keepBehind - 1;
    game.route.delete(staleHeight);
  }

  function reset(level, phase) {
    const stage = courseFor(level);
    Object.assign(game, {
      phase, level, stage, target: lastStep(stage),
      x: 0, height: 0, direction: 1, score: 0, combo: 0, bestCombo: 0,
      elapsed: 0, lastStepAt: -Infinity, tick: 0, air: stage.air,
      route: buildCourse(stage.runs ?? []), failure: null, events: [],
    });
    seed = RULES.endlessSeed;
    generatedHeight = 0;
    generatedX = 0;
    generatedDirection = 1;
    runRemaining = 4;
    fillRoute();
  }

  function lose(reason, direction) {
    game.phase = 'gameover';
    game.failure = reason;
    game.events.push({ type: 'loss', x: game.x, height: game.height, direction });
  }

  function climb(turn) {
    const direction = turn ? -game.direction : game.direction;
    const nextX = game.route.get(game.height + 1);
    if (game.x + direction !== nextX) {
      lose('miss', direction);
      return;
    }

    game.combo = game.elapsed - game.lastStepAt <= RULES.comboWindow
      ? Math.min(game.combo + 1, RULES.comboLimit)
      : 1;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.lastStepAt = game.elapsed;
    game.height++;
    game.x = nextX;
    game.direction = direction;
    const milestone = game.height % RULES.milestone === 0;
    const points = RULES.stepPoints + (turn ? RULES.turnPoints : 0) + Math.floor(game.combo / 4) * 5;
    game.score += points;
    const endurance = game.target ? 0 : Math.min(0.34, game.height * 0.0015);
    game.air = Math.min(game.stage.air, game.air + game.stage.gain - endurance + (milestone ? 0.4 : 0));
    game.events.push({ type: turn ? 'turn' : 'step', x: game.x, height: game.height, points, combo: game.combo, milestone });
    if (game.target && game.height === game.target) {
      game.phase = 'victory';
      game.events.push({ type: 'win', x: game.x, height: game.height });
    } else {
      fillRoute();
    }
  }

  game.select = level => {
    if (game.phase !== 'title' || !Number.isInteger(level) || level < 0 || level > STAGES.length) return false;
    reset(level, 'title');
    return true;
  };

  game.action = name => {
    switch (name) {
      case 'start':
        if (game.phase !== 'title') return false;
        reset(game.level, 'playing');
        return true;
      case 'restart':
        reset(game.level, 'playing');
        return true;
      case 'title':
        reset(game.level, 'title');
        return true;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        if (game.phase !== 'victory' || game.level >= STAGES.length) return false;
        reset(game.level + 1, 'playing');
        return true;
      case 'step':
      case 'turn':
        if (game.phase !== 'playing') return false;
        climb(name === 'turn');
        return true;
      default:
        return false;
    }
  };

  game.update = dt => {
    if (game.phase !== 'playing' || dt <= 0) return;
    game.tick++;
    game.elapsed += dt;
    game.air = Math.max(0, game.air - dt);
    if (game.elapsed - game.lastStepAt > RULES.comboWindow) game.combo = 0;
    if (game.air === 0) lose('time', game.direction);
  };

  reset(0, 'title');
  return game;
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const advance = game => {
    const next = game.route.get(game.height + 1);
    game.update(0.1);
    game.action(next - game.x === game.direction ? 'step' : 'turn');
  };

  check('stepAndTurn', 'Straight and reversing inputs land on the correct stairs.', () => {
    const game = createGame();
    game.action('start');
    for (let step = 0; step < 4; step++) game.action('step');
    game.action('turn');
    return game.x === 3 && game.height === 5 && game.direction === -1 && game.score > 50;
  });
  check('wrongDirection', 'A wrong input falls immediately and preserves the last landing.', () => {
    const game = createGame();
    game.action('start');
    game.action('turn');
    return game.phase === 'gameover' && game.height === 0 && game.failure === 'miss';
  });
  check('liveTick', 'Only playing updates advance the clock and pausing freezes the meter.', () => {
    const game = createGame();
    game.update(0.1);
    game.action('start');
    game.update(0.1);
    game.action('pause');
    const air = game.air;
    game.update(0.1);
    const frozen = game.tick === 1 && game.air === air && !game.action('step');
    game.action('resume');
    game.update(0.1);
    return frozen && game.tick === 2 && game.air < air;
  });
  check('timeoutAndRestart', 'An empty meter ends play and restart resets per-run progress.', () => {
    const game = createGame();
    game.action('start');
    game.action('step');
    for (let frame = 0; frame < 140; frame++) game.update(0.05);
    const expired = game.phase === 'gameover' && game.failure === 'time';
    game.action('restart');
    return expired && game.phase === 'playing' && game.tick === 0 && game.score === 0 && game.air === game.stage.air;
  });
  check('stageProgression', 'Every authored course can be cleared and advanced into Endless.', () => {
    const game = createGame();
    game.action('start');
    for (let level = 0; level < STAGES.length; level++) {
      if (game.level !== level || game.phase !== 'playing') return false;
      for (let step = 0; step < game.target; step++) advance(game);
      if (game.phase !== 'victory' || game.height !== game.target || !game.action('next_level')) return false;
    }
    return game.level === STAGES.length && game.target === 0;
  });
  check('endlessRoute', 'Endless keeps generating reachable stairs without retaining old terrain.', () => {
    const game = createGame();
    game.select(STAGES.length);
    game.action('start');
    for (let step = 0; step < 400; step++) advance(game);
    return game.height === 400 && game.phase === 'playing' && game.route.size <= RULES.lookAhead + RULES.keepBehind + 2;
  });
  return results;
}
