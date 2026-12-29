import { RULES, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const directions = { left: -1, right: 1, both: 0 };
const hits = { juggle: 'CLEAN TOUCH', dribble: 'TACKLE BEATEN', strike: 'TOP BIN' };

export function createGame(level = 0, phase = 'ready') {
  const stage = STAGES[level];
  return {
    level, stage, phase, result: null, tick: 0, elapsed: 0, cueTime: -RULES.leadIn,
    index: 0, lives: RULES.lives, score: 0, combo: 0, bestCombo: 0,
    x: 0, goalX: 0, z: 0, hop: 0, pending: null, shot: null, recovery: 0, events: [],
  };
}

export function getCue(game) {
  const { stage, index, cueTime } = game;
  const direction = stage.pattern[index];
  const target = directions[direction] ?? 0;
  const aim = Math.sin(cueTime * RULES.strikeSweep * (stage.sweep ?? 1) - .83 + index * .83);
  return {
    direction, target, aim,
    position: clamp(cueTime / stage.beat, 0, 1.35),
    targetAim: target * .84,
    inWindow: stage.mode === 'strike'
      ? cueTime >= 0 && Math.abs(aim - target * .84) <= stage.window
      : Math.abs(cueTime - stage.beat) <= stage.window,
  };
}

function finish(game, result) {
  game.phase = result;
  game.result = result;
  game.pending = null;
  game.events.push({ type: result });
}

function resolve(game, successful, direction, message) {
  if (successful) {
    game.combo++;
    game.bestCombo = Math.max(game.combo, game.bestCombo);
    const points = 100 + (game.combo - 1) * 25;
    game.score += points;
    game.index++;
    if (game.stage.mode === 'dribble') game.z += RULES.metres;
    game.events.push({ type: 'hit', direction, message: hits[game.stage.mode], points });
    if (game.index === game.stage.pattern.length) finish(game, 'win');
  } else {
    game.combo = 0;
    game.lives--;
    game.events.push({ type: 'miss', direction, message });
    if (!game.lives) finish(game, 'loss');
  }
  game.recovery = game.stage.mode === 'strike' ? .56 : .4;
  game.cueTime = -RULES.leadIn;
  game.pending = null;
}

export function play(game, direction, time = game.cueTime) {
  if (game.phase !== 'playing' || !Object.hasOwn(directions, direction) || game.recovery > 0 || game.shot) return false;
  const cue = getCue({ ...game, cueTime: time });
  const correct = direction === cue.direction;
  if (game.stage.mode === 'dribble') {
    game.goalX = directions[direction] * .86;
    game.hop = direction === 'both' ? 1 : .35;
  }
  if (game.stage.mode === 'strike') {
    game.shot = {
      time: 0, direction, successful: correct && cue.inWindow,
      target: clamp(cue.aim + (directions[direction] - cue.target) * .42, -1.3, 1.3),
      high: direction === 'both',
      message: correct ? 'KEEPER SAVES' : 'WRONG POCKET',
    };
    game.events.push({ type: 'kick' });
  } else {
    resolve(game, correct && cue.inWindow, direction,
      !correct ? (game.stage.mode === 'dribble' ? 'LANE CLOSED' : 'WRONG FOOT')
        : time < game.stage.beat ? 'TOO EARLY' : 'TOO LATE');
  }
  return true;
}

export function tap(game, direction) {
  if (!Object.hasOwn(directions, direction) || game.phase !== 'playing' ||
      game.recovery > 0 || game.shot || game.cueTime < -.2) return false;
  const pending = game.pending;
  if (direction === 'both' || (pending && pending.direction !== direction)) {
    game.pending = null;
    return play(game, 'both', pending?.time ?? game.cueTime);
  }
  if (!pending) {
    game.pending = { direction, time: game.cueTime, remaining: RULES.chordSeconds };
    return true;
  }
  return false;
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick++;
  game.elapsed += dt;
  game.x += (game.goalX - game.x) * Math.min(1, dt * 13);
  game.hop = Math.max(0, game.hop - dt * 2.8);

  if (game.shot) {
    const shot = game.shot;
    shot.time += dt;
    if (shot.time >= RULES.shotFlight) {
      game.shot = null;
      resolve(game, shot.successful, shot.direction, shot.message);
    }
    return;
  }
  if (game.recovery > 0) {
    game.recovery = Math.max(0, game.recovery - dt);
    game.goalX *= Math.max(0, 1 - dt * 10);
    return;
  }

  game.cueTime += dt;
  if (game.pending) {
    game.pending.remaining -= dt;
    if (game.pending.remaining <= 0) {
      const { direction, time } = game.pending;
      game.pending = null;
      play(game, direction, time);
    }
    return;
  }
  const limit = game.stage.mode === 'strike' ? 5.2 : game.stage.beat + game.stage.window;
  if (game.cueTime > limit) {
    resolve(game, false, getCue(game).direction, game.stage.mode === 'strike' ? 'SHOT CLOCK' : 'TOO LATE');
  }
}

export function runSelfTests() {
  const check = (name, detail, test) => {
    try { return { name, pass: Boolean(test()), detail }; }
    catch (error) { return { name, pass: false, detail: `${detail} (${error.message})` }; }
  };
  return [
    check('phase-clock', 'Ready and paused frames leave the tick and clock unchanged', () => {
      const game = createGame();
      advance(game, .02);
      game.phase = 'playing';
      advance(game, .02);
      game.phase = 'paused';
      advance(game, .02);
      return game.tick === 1 && game.elapsed === .02;
    }),
    check('double-touch', 'Buffered left and right taps form a single double touch', () => {
      const game = createGame(1, 'playing');
      game.index = 2;
      game.cueTime = game.stage.beat;
      tap(game, 'left');
      advance(game, .04);
      tap(game, 'right');
      return game.index === 3 && game.score === 100 && game.pending === null;
    }),
    check('tap-timing', 'A single tap uses the original press time at the edge of the window', () => {
      const game = createGame(0, 'playing');
      game.cueTime = game.stage.beat + game.stage.window - .01;
      tap(game, 'left');
      for (let frame = 0; frame < 5; frame++) advance(game, .03);
      return game.index === 1 && game.lives === 3;
    }),
    check('dribble-cut', 'A clean cut changes lane and advances up the pitch', () => {
      const game = createGame(3, 'playing');
      game.cueTime = game.stage.beat;
      play(game, 'left');
      advance(game, .05);
      return game.x < 0 && game.z === RULES.metres && game.index === 1;
    }),
    check('shot-flight', 'A high center shot resolves after flight and a wrong pocket costs a ball', () => {
      const game = createGame(7, 'playing');
      game.cueTime = .83 / RULES.strikeSweep;
      play(game, 'both');
      if (!game.shot?.high || game.score !== 0) return false;
      for (let frame = 0; frame < 13; frame++) advance(game, .05);
      if (game.index !== 1) return false;
      game.recovery = 0;
      game.cueTime = 1;
      play(game, 'left');
      for (let frame = 0; frame < 13; frame++) advance(game, .05);
      return game.index === 1 && game.lives === 2;
    }),
    check('round-loss', 'Three expired attempts end the round in a loss', () => {
      const game = createGame(0, 'playing');
      for (let attempt = 0; attempt < RULES.lives; attempt++) {
        game.cueTime = game.stage.beat + game.stage.window;
        game.recovery = 0;
        advance(game, .01);
      }
      return game.phase === 'loss' && game.result === 'loss' && game.lives === 0;
    }),
    check('stage-clears', 'Every stage can be cleared with its authored cues', () => STAGES.every((stage, level) => {
      const game = createGame(level, 'playing');
      for (const direction of stage.pattern) {
        let frames = 0;
        while (game.phase === 'playing' && (game.recovery || !getCue(game).inWindow) && frames++ < 750) {
          advance(game, .01);
        }
        if (!play(game, direction)) return false;
        while (game.shot) advance(game, .02);
      }
      const count = stage.pattern.length;
      return game.result === 'win' && game.score === 100 * count + 25 * count * (count - 1) / 2;
    })),
  ];
}
