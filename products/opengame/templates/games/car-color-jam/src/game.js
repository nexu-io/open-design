import { DIRECTIONS, RULES, STAGES, bayPosition, dispatchRoute, gridPosition, routePoint } from './config.js';

export function createGame(level = 0, phase = 'ready') {
  const stage = STAGES[level];
  return {
    level, stage, phase, result: null, tick: 0, clock: 0,
    score: 0, combo: 0, bestCombo: 0, moves: 0, boarded: 0, departed: 0,
    vehicles: stage.vehicles.map(v => ({ ...v, ...gridPosition(v, stage), status: 'lot', boarded: 0, bay: -1 })),
    bays: Array(stage.bays).fill(null),
    queueIndex: 0, timer: 0, step: null, transit: null, events: [],
    x: 0, z: 0,
  };
}

export function blockerFor(game, vehicle) {
  const direction = DIRECTIONS[vehicle.direction];
  const distance = other => (other.col - vehicle.col) * direction.x + (other.row - vehicle.row) * direction.z;
  return game.vehicles.reduce((nearest, other) => {
    if (other.status !== 'lot' || (direction.x ? other.row !== vehicle.row : other.col !== vehicle.col)) return nearest;
    const gap = distance(other);
    return gap > 0 && (!nearest || gap < distance(nearest)) ? other : nearest;
  }, null);
}

export function dispatch(game, id) {
  const vehicle = game.vehicles[id];
  if (game.phase !== 'playing' || game.step || !vehicle || vehicle.status !== 'lot') return false;
  const blocker = blockerFor(game, vehicle);
  const bay = game.bays.indexOf(null);
  if (blocker || bay < 0) {
    game.events.push({ type: 'blocked', id, blocker: blocker?.id });
    return false;
  }
  vehicle.status = 'transit';
  vehicle.bay = bay;
  game.bays[bay] = id;
  game.transit = id;
  game.moves++;
  game.combo = 0;
  game.x = vehicle.x;
  game.z = vehicle.z;
  game.motion = { x: vehicle.x, z: vehicle.z, angle: DIRECTIONS[vehicle.direction].angle };
  game.events.push({ type: 'dispatch', id });
  vehicle.route = dispatchRoute(vehicle, game.stage);
  schedule(game, 'arrive', RULES.dispatchSeconds);
  return true;
}

function schedule(game, step, timer) {
  game.step = step;
  game.timer = timer;
}

function boardNext(game) {
  const color = game.stage.queue[game.queueIndex];
  const vehicle = game.bays.map(id => game.vehicles[id]).find(v => v?.status === 'docked' && v.color === color && v.boarded < v.seats);
  if (!vehicle) {
    if (game.departed === game.vehicles.length) finish(game, 'win');
    else if (game.bays.every(id => id !== null)) finish(game, 'loss');
    return;
  }

  vehicle.boarded++;
  game.queueIndex++;
  game.boarded++;
  game.score += RULES.riderPoints;
  game.events.push({ type: 'board', id: vehicle.id });
  if (vehicle.boarded < vehicle.seats) {
    schedule(game, 'board', 0.12);
    return;
  }
  vehicle.status = 'departing';
  game.transit = vehicle.id;
  game.motion = { ...bayPosition(vehicle.bay, game.stage.bays), angle: 0 };
  game.combo++;
  game.bestCombo = Math.max(game.bestCombo, game.combo);
  const points = RULES.departurePoints + (game.combo - 1) * RULES.comboPoints;
  game.score += points;
  game.events.push({ type: 'depart', id: vehicle.id, combo: game.combo, points });
  schedule(game, 'depart', RULES.departureSeconds);
}

function finish(game, result) {
  game.phase = result;
  game.result = result;
  game.events.push({ type: result });
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick++;
  game.clock += dt;
  if (!game.step) return;
  game.timer -= dt;
  if (game.transit !== null) {
    const vehicle = game.vehicles[game.transit];
    const arriving = game.step === 'arrive';
    const duration = arriving ? RULES.dispatchSeconds : RULES.departureSeconds;
    const progress = 1 - Math.max(0, game.timer) / duration;
    const bay = bayPosition(vehicle.bay, game.stage.bays);
    const route = arriving ? vehicle.route : [bay, { x: bay.x, z: bay.z - 2.6 }];
    game.motion = routePoint(route, progress);
    game.x = game.motion.x;
    game.z = game.motion.z;
  }
  if (game.timer > 0) return;
  const step = game.step;
  game.step = null;
  if (step === 'arrive') {
    game.vehicles[game.transit].status = 'docked';
    game.transit = null;
  }
  if (step === 'depart') {
    const vehicle = game.vehicles[game.transit];
    game.bays[vehicle.bay] = null;
    vehicle.status = 'gone';
    game.departed++;
    game.transit = null;
  }
  boardNext(game);
}

export function isOpen(game, vehicle) {
  return vehicle.status === 'lot' && !blockerFor(game, vehicle);
}

export function nextStage(game) {
  return game.phase === 'win' && game.level + 1 < STAGES.length ? game.level + 1 : null;
}

export function runSelfTests() {
  const check = (detail, assertion) => {
    try {
      const pass = Boolean(assertion());
      return { pass, detail };
    } catch (error) {
      return { pass: false, detail: `${detail}: ${error.message}` };
    }
  };
  function drive(game, id) {
    if (!dispatch(game, id)) return false;
    while (game.step && game.phase === 'playing') advance(game, .05);
    return true;
  }
  const routes = [
    [0, 2, 4, 1, 5, 6, 3, 7],
    [2, 3, 4, 0, 5, 1, 6],
    [2, 1, 8, 6, 5, 9, 10, 3, 7, 0, 4],
    [1, 2, 5, 0, 9, 3, 4, 8, 7, 6, 10],
    [0, 2, 5, 7, 9, 6, 8, 3, 1, 12, 10, 11, 4],
    [8, 0, 7, 4, 3, 1, 5, 2, 10, 12, 6, 11, 15, 14, 9, 13],
    [1, 2, 0, 10, 4, 9, 5, 3, 14, 8, 6, 11, 15, 13, 7, 12, 17, 16],
    [1, 2, 3, 4, 8, 9, 0, 10, 7, 5, 14, 12, 15, 19, 6, 13, 18, 17, 11, 16],
    [1, 5, 2, 4, 0, 6, 3, 11, 7, 10, 14, 8, 19, 12, 15, 9, 17, 13, 18, 16],
    [2, 1, 6, 14, 9, 15, 3, 4, 8, 0, 5, 24, 11, 13, 22, 10, 20, 18, 7, 12, 19, 23, 17, 16, 21],
  ];
  return {
    obstruction: check('A parked car cannot drive through the vehicle in front.', () => {
      const game = createGame(0, 'playing');
      return blockerFor(game, game.vehicles[4])?.id === 0 && !dispatch(game, 4) && game.moves === 0;
    }),
    fifoScoring: check('Riders board in queue order and empty the bay on departure.', () => {
      const game = createGame(0, 'playing');
      return drive(game, 1) && game.score === 0 && game.bays[0] === 1 &&
        drive(game, 0) && game.boarded === 2 && game.score === 325 && game.bays[1] === null;
    }),
    busCapacity: check('A bus keeps its bay until its third matching rider boards.', () => {
      const game = createGame(1, 'playing');
      return drive(game, 2) && drive(game, 4) && game.vehicles[4].seats === 3 &&
        game.vehicles[4].boarded === 3 && game.vehicles[4].status === 'gone';
    }),
    comboScoring: check('A dispatch that clears two vehicles gives a combo bonus.', () => {
      const game = createGame(0, 'playing');
      return [2, 0].every(id => drive(game, id)) && game.bestCombo === 2 && game.score === 725;
    }),
    jamLoss: check('Three occupied bays and no eligible rider end the round.', () => {
      const game = createGame(0, 'playing');
      return [1, 2, 3].every(id => drive(game, id)) && game.phase === 'loss' && game.result === 'loss';
    }),
    simulationClock: check('Only playing advances the simulation clock.', () => {
      const game = createGame(0);
      advance(game, .05);
      game.phase = 'playing';
      advance(game, .05);
      game.phase = 'paused';
      advance(game, .05);
      return game.tick === 1 && game.clock === .05;
    }),
    stageProgression: check('Every stage has a legal winning route with the correct next-stage result.', () =>
      routes.length === STAGES.length && routes.every((route, level) => {
        const game = createGame(level, 'playing');
        return route.every(id => drive(game, id)) && game.result === 'win' &&
          game.boarded === game.stage.queue.length && game.departed === game.vehicles.length &&
          nextStage(game) === (level + 1 < STAGES.length ? level + 1 : null);
      })),
  };
}
