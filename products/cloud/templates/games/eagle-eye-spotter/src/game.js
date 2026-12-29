import { LEVELS, MODES, RULES, SCENE } from './config.js';

const clamp = (value, max) => Math.max(0, Math.min(max, value));

export function createGame() {
  const game = {
    phase: 'ready', levelIndex: 0, mode: 'timed', tick: 0,
    get level() { return LEVELS[this.levelIndex]; }
  };

  function reset(phase) {
    Object.assign(game, {
      phase, found: new Set(), score: 0, combo: 0, bestCombo: 0, misses: 0,
      remaining: game.level.seconds, elapsed: 0, lastFind: -Infinity,
      cursor: { x: SCENE.width / 2, y: SCENE.height / 2 }
    });
  }

  function investigate(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > SCENE.width || y < 0 || y > SCENE.height) return;
    game.cursor = { x, y };
    const target = game.level.clues.findIndex(clue => Math.hypot(x - clue.x, y - clue.y) <= clue.radius);
    if (game.found.has(target)) return;
    if (target === -1) {
      game.combo = 0;
      game.lastFind = -Infinity;
      game.misses++;
      const penalty = RULES.missSeconds * MODES[game.mode].multiplier;
      game.remaining = Math.max(0, game.remaining - penalty);
      if (!game.remaining) game.phase = 'loss';
      return { kind: game.phase === 'loss' ? 'loss' : 'miss', x, y, penalty };
    }

    const clue = game.level.clues[target];
    game.found.add(target);
    game.combo = game.elapsed - game.lastFind <= RULES.comboWindow ? game.combo + 1 : 1;
    game.bestCombo = Math.max(game.combo, game.bestCombo);
    game.lastFind = game.elapsed;
    const points = RULES.basePoints + RULES.comboPoints * (game.combo - 1);
    game.score += points;
    if (game.found.size === game.level.clues.length) game.phase = 'win';
    return { kind: game.phase === 'win' ? 'win' : 'found', x: clue.x, y: clue.y, name: clue.name, points, combo: game.combo };
  }

  game.step = (dt, dx = 0, dy = 0) => {
    if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    game.tick++;
    game.elapsed += dt;
    game.cursor.x = clamp(game.cursor.x + dx * SCENE.cursorSpeed * dt, SCENE.width);
    game.cursor.y = clamp(game.cursor.y + dy * SCENE.cursorSpeed * dt, SCENE.height);
    game.remaining = Math.max(0, game.remaining - dt * MODES[game.mode].multiplier);
    if (!game.remaining) {
      game.phase = 'loss';
      return { kind: 'loss' };
    }
  };

  game.dispatch = action => {
    switch (action?.type) {
      case 'select_level':
        if (game.phase !== 'ready' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return;
        game.levelIndex = action.level - 1;
        reset('ready');
        return { kind: 'select' };
      case 'select_mode':
        if (game.phase !== 'ready' || !Object.hasOwn(MODES, action.mode)) return;
        game.mode = action.mode;
        reset('ready');
        return { kind: 'select' };
      case 'title':
        reset('ready');
        return { kind: 'title' };
      case 'start':
        if (game.phase !== 'ready') return;
        // A bridge caller can also start a specific case or mode directly.
        if (Number.isInteger(action.level) && LEVELS[action.level - 1]) game.levelIndex = action.level - 1;
        if (Object.hasOwn(MODES, action.mode)) game.mode = action.mode;
        reset('playing');
        return { kind: 'start' };
      case 'restart':
        reset('playing');
        return { kind: 'start' };
      case 'next_level':
        if (game.phase !== 'win' || game.levelIndex + 1 >= LEVELS.length) return;
        game.levelIndex++;
        reset('playing');
        return { kind: 'start' };
      case 'pause':
        if (game.phase !== 'playing') return;
        game.phase = 'paused';
        return { kind: 'pause' };
      case 'resume':
        if (game.phase !== 'paused') return;
        game.phase = 'playing';
        return { kind: 'resume' };
      case 'tap':
      case 'investigate':
        if (game.phase === 'playing') return investigate(action.x, action.y ?? action.z);
        return;
    }
  };

  reset('ready');
  return game;
}

export function runSelfTests() {
  const check = (detail, verify) => ({ pass: Boolean(verify()), detail });
  const start = () => {
    const test = createGame();
    test.dispatch({ type: 'start' });
    return test;
  };
  const tap = (test, i) => test.dispatch({ type: 'tap', ...test.level.clues[i] });
  return {
    caseFiles: check('Ten cases increase clue counts and shorten the timer.', () =>
      LEVELS.length === 10 && LEVELS.every((level, i) => level.clues.length >= 4 &&
        (!i || (level.seconds < LEVELS[i - 1].seconds && level.clues.length >= LEVELS[i - 1].clues.length)))),
    scoring: check('Correct clues build a combo, and repeat taps earn no points.', () => {
      const test = start();
      tap(test, 0);
      tap(test, 0);
      tap(test, 1);
      return test.score === 2 * RULES.basePoints + RULES.comboPoints && test.combo === 2 && test.found.size === 2;
    }),
    penalty: check('A miss clears the combo and deducts time in Timed mode.', () => {
      const test = start();
      tap(test, 0);
      test.dispatch({ type: 'tap', x: 0, y: 0 });
      return test.remaining === test.level.seconds - RULES.missSeconds && test.combo === 0 && test.misses === 1;
    }),
    untimed: check('Untimed cases remain playable after timer and miss events.', () => {
      const test = createGame();
      test.dispatch({ type: 'start', mode: 'relaxed' });
      test.step(1000);
      test.dispatch({ type: 'tap', x: 0, y: 0 });
      return test.phase === 'playing' && test.remaining === test.level.seconds && test.misses === 1;
    }),
    pauseAndTick: check('Only live simulation steps advance the clock and tick.', () => {
      const test = start();
      const before = test.remaining;
      test.dispatch({ type: 'pause' });
      test.step(1);
      const frozen = test.remaining === before && test.tick === 0;
      test.dispatch({ type: 'resume' });
      test.step(1);
      return frozen && test.remaining === before - 1 && test.tick === 1;
    }),
    winAndAdvance: check('Clearing a checklist wins the case and unlocks the next scene.', () => {
      const test = start();
      test.level.clues.forEach((_, i) => tap(test, i));
      const won = test.phase === 'win';
      test.dispatch({ type: 'next_level' });
      return won && test.levelIndex === 1 && test.phase === 'playing' && !test.found.size;
    }),
    lossAndRestart: check('The timer can expire and a retry resets the case.', () => {
      const test = start();
      tap(test, 0);
      test.step(test.level.seconds);
      const lost = test.phase === 'loss' && test.remaining === 0;
      test.dispatch({ type: 'restart' });
      return lost && test.phase === 'playing' && test.remaining === test.level.seconds && !test.score && !test.found.size;
    })
  };
}
