import {
  CLEARANCE, FLIGHT_TIME, IMPACT_ANGLE, LEVELS, MODES, SCORE_AFTER_THROWS, TAU, wrap,
} from './config.js';

export function newGame() {
  return {
    phase: 'title', level: 0, mode: 'duel', tick: 0, angle: 0,
    elapsed: 0, round: 0, turn: 0, winner: null, reason: '', flight: null,
    pegs: [], throws: 0, scores: [0, 0], roundScores: [0, 0],
    hits: [0, 0], wins: [0, 0], streak: [0, 0], events: [],
  };
}

function setBoard(game) {
  game.angle = wrap((game.round - 1) * 1.37);
  game.elapsed = 0;
  game.flight = null;
  game.pegs = LEVELS[game.level].guide.map(degrees => ({ angle: degrees * TAU / 360, owner: null }));
  game.throws = 0;
  game.roundScores = [0, 0];
  game.streak = [0, 0];
  game.winner = null;
  game.reason = '';
}

export function selectStage(game, level) {
  if (!Number.isInteger(level) || level < 0 || level >= LEVELS.length) return false;
  game.level = level;
  setBoard(game);
  return true;
}

function start(game) {
  Object.assign(game, {
    phase: 'playing', round: 1, turn: 0, scores: [0, 0], hits: [0, 0], wins: [0, 0], events: [],
  });
  setBoard(game);
}

export function act(game, action) {
  switch (action) {
    case 'start':
      if (game.phase !== 'title') return false;
      start(game);
      return true;
    case 'restart':
      start(game);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'next_round':
      if (game.phase !== 'roundover') return false;
      game.round += 1;
      game.turn = (game.round - 1) % 2;
      setBoard(game);
      game.phase = 'playing';
      return true;
    case 'next_level':
      if (!['title', 'victory', 'gameover'].includes(game.phase) || game.level + 1 >= LEVELS.length) return false;
      selectStage(game, game.level + 1);
      start(game);
      return true;
    case 'title':
      game.phase = 'title';
      game.round = 0;
      game.turn = 0;
      game.events = [];
      setBoard(game);
      return true;
    case 'throw':
    case 'tap':
    case 'swipe':
      if (game.phase !== 'playing' || game.flight) return false;
      game.flight = { owner: game.turn, time: 0 };
      game.events.push({ type: 'throw', owner: game.turn });
      return true;
    default:
      return false;
  }
}

function rotate(game, duration) {
  const { speed, wave } = LEVELS[game.level];
  const frequency = 1.72;
  const start = game.elapsed;
  game.elapsed += duration;
  const swing = (Math.cos(start * frequency) - Math.cos(game.elapsed * frequency)) * wave / frequency;
  game.angle = wrap(game.angle + (game.round ? speed * duration + swing : 0.54 * duration));
}

export function step(game, dt) {
  if (game.phase === 'title') {
    rotate(game, dt);
    return;
  }
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick += 1;
  if (!game.flight) {
    rotate(game, dt);
    return;
  }
  const timeLeft = FLIGHT_TIME - game.flight.time;
  if (dt < timeLeft) {
    rotate(game, dt);
    game.flight.time += dt;
    return;
  }
  rotate(game, timeLeft);
  resolveImpact(game, game.flight.owner);
  if (game.phase === 'playing') rotate(game, dt - timeLeft);
}

function winRound(game, winner, reason) {
  game.winner = winner;
  game.reason = reason;
  game.wins[winner] += 1;
  const matchOver = game.wins[winner] === MODES[game.mode].wins;
  game.phase = matchOver ? (winner === 0 ? 'victory' : 'gameover') : 'roundover';
  game.events.push({ type: 'round', owner: winner, matchOver });
}

function resolveImpact(game, owner) {
  game.flight = null;
  const slot = wrap(IMPACT_ANGLE - game.angle);
  let clockwise = TAU;
  let counterclockwise = TAU;
  for (const peg of game.pegs) {
    clockwise = Math.min(clockwise, wrap(peg.angle - slot));
    counterclockwise = Math.min(counterclockwise, wrap(slot - peg.angle));
  }
  const gap = Math.min(clockwise, counterclockwise);
  if (gap < CLEARANCE) {
    game.events.push({ type: 'clash', owner });
    winRound(game, 1 - owner, 'clash');
    return;
  }
  const precision = gap >= 0.31 && gap * 2 >= (clockwise + counterclockwise) * 0.73;
  const points = precision ? 140 : 100;
  game.pegs.push({ angle: slot, owner });
  game.hits[owner] += 1;
  game.throws += 1;
  game.scores[owner] += points;
  game.roundScores[owner] += points;
  game.streak[owner] = precision ? game.streak[owner] + 1 : 0;
  game.events.push({ type: 'hit', owner, points, precision, streak: game.streak[owner] });

  // Compare points only after both players have had the same number of throws.
  const [first, second] = game.roundScores;
  if (game.throws >= SCORE_AFTER_THROWS && game.throws % 2 === 0 && first !== second) {
    winRound(game, first > second ? 0 : 1, 'precision');
  } else {
    game.turn = 1 - owner;
  }
}

export function runSelfTests() {
  const active = (mode = 'duel') => {
    const game = newGame();
    game.mode = mode;
    act(game, 'start');
    return game;
  };
  const aim = (game, angle) => {
    game.angle = wrap(IMPACT_ANGLE - angle - LEVELS[0].speed * FLIGHT_TIME);
    const launched = act(game, 'throw');
    step(game, FLIGHT_TIME);
    return launched;
  };
  const checks = {
    stages: ['Ten stages have valid, non-overlapping opening blades.', () =>
      LEVELS.length === 10 && LEVELS.every(({ guide }) =>
        guide.every((value, i) => wrap((guide[(i + 1) % guide.length] - value) * TAU / 360) > CLEARANCE))],
    cleanHit: ['An impact at the center of a gap scores 140 and passes the turn.', () => {
      const game = active();
      return aim(game, 82.5 * TAU / 360) && game.turn === 1 && game.scores[0] === 140 && game.pegs.length === 4;
    }],
    occupiedSlot: ['A blade within the collision margin awards the round to the opponent.', () => {
      const game = active('quick');
      aim(game, 25 * TAU / 360);
      return game.phase === 'gameover' && game.winner === 1 && game.hits[0] === 0;
    }],
    singleFlight: ['An airborne knife rejects extra throws until the impact resolves.', () => {
      const game = active();
      return act(game, 'tap') && !act(game, 'swipe') && game.flight.owner === 0;
    }],
    pauseClock: ['Pause freezes rotation, flight, and tick. Resume continues the same flight.', () => {
      const game = active();
      act(game, 'throw');
      step(game, 0.04);
      const { angle, tick } = game;
      act(game, 'pause');
      step(game, 0.05);
      const frozen = game.angle === angle && game.tick === tick && game.flight.time === 0.04;
      act(game, 'resume');
      step(game, 0.02);
      return frozen && game.tick === tick + 1 && game.flight.time === 0.06;
    }],
    match: ['Round starters alternate and two wins finish the duel.', () => {
      const game = active();
      aim(game, game.pegs[0].angle);
      const roundWon = game.phase === 'roundover' && game.wins[1] === 1;
      act(game, 'next_round');
      const changedStarter = game.turn === 1;
      aim(game, 82.5 * TAU / 360);
      aim(game, game.pegs[0].angle);
      const matchWon = game.phase === 'gameover' && game.wins[1] === 2;
      act(game, 'restart');
      return roundWon && changedStarter && matchWon && game.wins[1] === 0 && game.round === 1;
    }],
    precision: ['A points lead settles a round after equal attempts.', () => {
      const game = active('quick');
      game.throws = 11;
      game.turn = 1;
      game.roundScores = [840, 500];
      aim(game, 82.5 * TAU / 360);
      return game.phase === 'victory' && game.winner === 0 && game.reason === 'precision';
    }],
  };
  return Object.fromEntries(Object.entries(checks).map(([name, [detail, check]]) => {
    try {
      return [name, { pass: Boolean(check()), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
