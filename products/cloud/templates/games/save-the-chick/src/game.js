import { COOP_Y, LANES, RELEASE_Y, ROWS, RULES, STAGES } from './config.js';

export const isSlider = tile => tile?.type === 'gate' || tile?.type === 'bridge';
export const nearestSlot = (tile, x) => tile.slots.reduce((best, lane) =>
  Math.abs(LANES[lane] - x) < Math.abs(LANES[best] - x) ? lane : best);

export function createGame() {
  const game = { tick: 0, events: [] };
  loadStage(game, 0, 'ready');
  return game;
}

export function loadStage(game, index, phase = 'playing') {
  if (!Number.isInteger(index) || !STAGES[index]) return false;
  const stage = STAGES[index];
  Object.assign(game, {
    stage, index, phase, result: null, elapsed: 0, score: 0, moves: 0,
    rescued: 0, combo: 0, lastRescue: -Infinity, stars: 0, reason: '',
    tiles: stage.fixtures.map(tile => ({ ...tile, slot: tile.slots?.[0] })),
    chicks: stage.chicks.map((lane, id) => ({
      id: 'rope-' + (id + 1), lane, x: LANES[lane], y: RELEASE_Y, vy: 0,
      row: 0, mode: 'waiting', rail: null,
    })),
  });
  game.events.length = 0;
  return true;
}

export function changePhase(game, type, stage = game.index) {
  switch (type) {
    case 'start': return loadStage(game, stage);
    case 'select_stage': return loadStage(game, stage, 'ready');
    case 'restart': return loadStage(game, game.index);
    case 'title': return loadStage(game, game.index, 'ready');
    case 'next_level': return game.phase === 'win' && loadStage(game, game.index + 1);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    default: return false;
  }
}

export function interact(game, id, slot) {
  if (game.phase !== 'playing') return false;
  const chick = game.chicks.find(candidate => candidate.id === id);
  if (chick?.mode === 'waiting') {
    chick.mode = 'falling';
    chick.vy = 35;
    game.events.push({ type: 'release', x: chick.x, y: RELEASE_Y - 27 });
    return true;
  }
  const tile = game.tiles.find(candidate => candidate.id && candidate.id === id);
  if (!tile || (slot !== undefined && !tile.slots.includes(slot))) return false;
  const next = slot ?? tile.slots[(tile.slots.indexOf(tile.slot) + 1) % tile.slots.length];
  if (next === tile.slot) return false;
  tile.slot = next;
  game.moves++;
  game.events.push({ type: tile.type, x: LANES[isSlider(tile) ? next : tile.lane], y: ROWS[tile.row] });
  return true;
}

export function controlsAt(game, x, y) {
  let closest = null;
  let bestDistance = Infinity;
  for (const control of [...game.chicks.filter(chick => chick.mode === 'waiting'), ...game.tiles.filter(tile => tile.id)]) {
    const cx = control.x ?? LANES[isSlider(control) ? control.slot : control.lane];
    const cy = control.x === undefined ? ROWS[control.row] : RELEASE_Y - 14;
    const distance = Math.hypot(x - cx, y - cy);
    if (distance <= 44 && distance < bestDistance) {
      closest = control;
      bestDistance = distance;
    }
  }
  return closest;
}

function lose(game, chick, reason) {
  chick.mode = 'lost';
  game.phase = game.result = 'loss';
  game.reason = reason;
  game.events.push({ type: 'loss', x: chick.x, y: chick.y });
}

function land(game, chick) {
  if (chick.lane !== game.stage.coop) {
    lose(game, chick, 'A chick missed the coop.');
    return;
  }
  chick.mode = 'safe';
  game.rescued++;
  game.combo = game.elapsed - game.lastRescue <= RULES.comboSeconds ? game.combo + 1 : 1;
  game.lastRescue = game.elapsed;
  const points = RULES.rescuePoints + (game.combo - 1) * RULES.comboPoints;
  game.score += points;
  game.events.push({ type: 'rescue', x: chick.x, y: chick.y, points, combo: game.combo });
  if (game.rescued !== game.chicks.length) return;
  const par = game.stage.par ?? game.stage.plan.reduce((sum, move) => sum + Object.keys(move.set ?? {}).length, 0);
  game.stars = game.moves <= par ? 3 : game.moves <= par + 2 ? 2 : 1;
  game.phase = game.result = 'win';
  game.events.push({ type: 'win', x: chick.x, y: chick.y });
}

function advanceChick(game, chick, dt) {
  if (chick.mode === 'sliding') {
    const slide = chick.rail;
    slide.progress = Math.min(1, slide.progress + dt / RULES.railTime);
    const blend = slide.progress ** 2 * (3 - 2 * slide.progress);
    chick.x = slide.x + (LANES[slide.lane] - slide.x) * blend;
    chick.y = slide.y + slide.progress * 38;
    if (slide.progress === 1) {
      chick.lane = slide.lane;
      chick.mode = 'falling';
      chick.rail = null;
      chick.vy = RULES.landingSpeed;
    }
    return;
  }
  if (chick.mode !== 'falling') return;
  chick.vy = Math.min(RULES.maxFallSpeed, chick.vy + RULES.gravity * dt);
  chick.y += chick.vy * dt;
  const row = ROWS[chick.row];
  if (row === undefined) {
    if (chick.y >= COOP_Y) land(game, chick);
    return;
  }
  if (chick.y < row - 12) return;
  const tiles = game.tiles.filter(tile => tile.row === chick.row);
  chick.row++;
  const hazard = tiles.find(tile => tile.lane === chick.lane && (tile.type === 'fox' || tile.type === 'spikes'));
  const shield = hazard?.type === 'fox' ? 'gate' : 'bridge';
  if (hazard && !tiles.some(tile => tile.type === shield && tile.slot === chick.lane)) {
    lose(game, chick, hazard.type === 'fox' ? 'A fox got to the path first.' : 'A chick landed in the brambles.');
    return;
  }
  const rail = tiles.find(tile => tile.lane === chick.lane && (tile.type === 'fork' || tile.type === 'rail'));
  if (!rail) return;
  chick.mode = 'sliding';
  chick.rail = { x: chick.x, y: row - 12, lane: rail.slot, progress: 0 };
  game.events.push({ type: 'roll', x: chick.x, y: row });
}

export function stepGame(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  game.tick++;
  game.elapsed += dt;
  for (const chick of game.chicks) {
    if (game.phase !== 'playing') break;
    advanceChick(game, chick, dt);
  }
}

export function runSelfTests() {
  const test = (detail, callback) => {
    try {
      if (!callback()) return { pass: false, detail };
      return { pass: true, detail };
    } catch (error) {
      return { pass: false, detail: detail + ' (' + error.message + ')' };
    }
  };
  const settle = game => {
    for (let i = 0; i < 850 && game.chicks.some(chick => ['falling', 'sliding'].includes(chick.mode)); i++) {
      if (game.phase !== 'playing') break;
      stepGame(game, RULES.step);
    }
  };
  return {
    stageSolutions: test('All ten stage routes rescue every chick.', () => STAGES.every((stage, index) => {
      const game = createGame();
      loadStage(game, index);
      for (const move of stage.plan) {
        for (const [id, slot] of Object.entries(move.set ?? {})) interact(game, id, slot);
        interact(game, game.chicks[move.chick].id);
        settle(game);
      }
      if (game.result !== 'win' || game.stars !== 3) throw new Error(stage.name);
      return game.rescued === stage.chicks.length;
    })),
    hazardLoss: test('Uncovered foxes and brambles both end a rescue.', () => [0, 1].every(index => {
      const game = createGame();
      loadStage(game, index);
      interact(game, 'rope-1');
      settle(game);
      return game.result === 'loss' && game.rescued === 0 &&
        game.reason.includes(index === 0 ? 'brambles' : 'fox');
    })),
    pauseClock: test('Only active simulation advances the clock and chick.', () => {
      const game = createGame();
      stepGame(game, RULES.step);
      changePhase(game, 'start');
      interact(game, 'rope-1');
      stepGame(game, RULES.step);
      const y = game.chicks[0].y;
      changePhase(game, 'pause');
      stepGame(game, RULES.step);
      if (game.tick !== 1 || game.chicks[0].y !== y || interact(game, 'ramp')) return false;
      changePhase(game, 'resume');
      stepGame(game, RULES.step);
      return game.tick === 2 && game.chicks[0].y > y;
    }),
    comboScore: test('Two quick rescues earn a combo bonus on the second landing.', () => {
      const game = createGame();
      loadStage(game, 2);
      interact(game, 'bridge', 1);
      interact(game, 'rope-1');
      interact(game, 'rope-2');
      settle(game);
      return game.combo === 2 && game.score === RULES.rescuePoints * 2 + RULES.comboPoints;
    }),
    restart: test('Restart restores fixtures, ropes, score and result.', () => {
      const game = createGame();
      loadStage(game, 1);
      interact(game, 'gate', 2);
      interact(game, 'rope-1');
      settle(game);
      changePhase(game, 'restart');
      return game.index === 1 && game.result === null && game.score === 0 && game.moves === 0 &&
        game.chicks[0].mode === 'waiting' && game.tiles.find(tile => tile.id === 'gate').slot === 1;
    }),
    invalidInput: test('Invalid stage, target and lane leave the board untouched.', () => {
      const game = createGame();
      loadStage(game, 0);
      return !changePhase(game, 'next_level') && !changePhase(game, 'start', -1) &&
        !interact(game, 'missing') && !interact(game, 'ramp', 9) && game.moves === 0;
    }),
  };
}
