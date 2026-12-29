import { DIRECTIONS, GRID, LEVELS, RULES } from './config.js';

const inBounds = (x, y) => Number.isInteger(x) && Number.isInteger(y) &&
  x >= 0 && x < GRID.columns && y >= 0 && y < GRID.rows;

export function createGame(index = 0, phase = 'ready') {
  const level = LEVELS[index];
  const tiles = level.map.join('').split('');
  const start = tiles.indexOf('S');
  const x = start % GRID.columns;
  const y = Math.floor(start / GRID.columns);
  return {
    index, level, tiles, phase, x, y, fromX: x, fromY: y, motion: 0,
    steps: level.steps, wood: 0, stone: 0, score: 0, combo: 0, bestCombo: 0,
    moves: 0, tick: 0, clock: 0, route: [], events: [],
  };
}

export function tileAt(game, x, y) {
  return inBounds(x, y) ? game.tiles[y * GRID.columns + x] : '~';
}

export function findRoute(game, x, y) {
  if (tileAt(game, x, y) === '~') return null;
  const frontier = [{ x: game.x, y: game.y, cost: 0, path: [] }];
  const visited = new Set();
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const current = frontier.shift();
    const id = current.y * GRID.columns + current.x;
    if (visited.has(id)) continue;
    visited.add(id);
    if (current.x === x && current.y === y) return current.path;
    for (const offset of Object.values(DIRECTIONS)) {
      const nx = current.x + offset.x;
      const ny = current.y + offset.y;
      const tile = tileAt(game, nx, ny);
      if (tile === '~' || visited.has(ny * GRID.columns + nx)) continue;
      const cost = current.cost + (tile === '^' ? RULES.thornCost : 1);
      frontier.push({ x: nx, y: ny, cost, path: [...current.path, { x: nx, y: ny }] });
    }
  }
  return null;
}

export function command(game, action) {
  if (game.phase !== 'playing') return false;
  if (action.type === 'move') {
    const offset = Object.hasOwn(DIRECTIONS, action.direction) ? DIRECTIONS[action.direction] : null;
    if (!offset || tileAt(game, game.x + offset.x, game.y + offset.y) === '~') return false;
    game.route = [{ x: game.x + offset.x, y: game.y + offset.y }];
    return true;
  }
  if (action.type === 'tile') {
    const route = findRoute(game, action.x, action.y);
    if (!route) return false;
    game.route = route;
    return true;
  }
  return false;
}

function step(game, { x, y }) {
  const tile = tileAt(game, x, y);
  game.fromX = game.x;
  game.fromY = game.y;
  game.x = x;
  game.y = y;
  game.motion = RULES.moveSeconds;
  game.moves++;
  game.steps = Math.max(0, game.steps - (tile === '^' ? RULES.thornCost : 1));
  const say = (kind, label) => game.events.push({ kind, label, x, y });

  if (tile === 'W' || tile === 'R') {
    game[tile === 'W' ? 'wood' : 'stone']++;
    game.combo++;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const points = 100 * game.combo;
    game.score += points;
    game.tiles[y * GRID.columns + x] = '.';
    say(tile === 'W' ? 'wood' : 'stone', game.combo > 1 ? '+' + points + '  ×' + game.combo : '+' + points);
  } else if (tile === 'B') {
    game.steps += RULES.berrySteps;
    game.tiles[y * GRID.columns + x] = '.';
    say('berry', '+' + RULES.berrySteps + ' daylight');
  } else {
    game.combo = 0;
    if (tile === '^') say('thorn', '−2 daylight');
  }

  if (tile === 'H') {
    if (game.wood >= game.level.wood && game.stone >= game.level.stone) {
      game.phase = 'win';
      game.score += 400 + game.steps * 35;
      say('win', 'Shelter secured');
    } else {
      say('hint', 'Gather more supplies');
    }
  }
  if (game.phase === 'playing' && game.steps === 0) {
    game.phase = 'loss';
    say('loss', 'Nightfall');
  }
  if (game.phase !== 'playing') game.route = [];
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.tick++;
  game.clock += dt;
  game.motion = Math.max(0, game.motion - dt);
  if (game.motion === 0 && game.route.length) step(game, game.route.shift());
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = createGame(0, 'playing');
  const walk = (x, y) => {
    command(game, { type: 'tile', x, y });
    while (game.route.length && game.phase === 'playing') advance(game, RULES.moveSeconds);
  };
  const maps = LEVELS.every(level => {
    const map = level.map.join('');
    return level.map.length === GRID.rows && level.map.every(row => row.length === GRID.columns) &&
      map.split('S').length === 2 && map.split('H').length === 2 &&
      map.split('W').length > level.wood && map.split('R').length > level.stone;
  });
  const waterBlocked = !command(game, { type: 'tile', x: 1, y: 1 });
  walk(2, 2);
  const collection = game.wood === 1 && game.score === 100 && tileAt(game, 2, 2) === '.';
  const beforeBerry = game.steps;
  walk(3, 3);
  const berries = game.steps === beforeBerry - 2 + RULES.berrySteps;
  walk(2, 0);
  walk(6, 1);
  walk(7, 2);
  const stoppedTick = game.tick;
  advance(game, RULES.moveSeconds);
  const lost = createGame(0, 'playing');
  lost.steps = 1;
  command(lost, { type: 'move', direction: 'right' });
  advance(lost, RULES.moveSeconds);
  return {
    stageMaps: check(maps && LEVELS.length === 10, 'Ten stage layouts have valid starts, shelters and supplies.'),
    blockedWater: check(waterBlocked, 'A path cannot end on a river tile.'),
    gatherSupplies: check(collection, 'Gathering scores points and clears the resource tile.'),
    daylightBerries: check(berries, 'Berries restore daylight after the cost of walking.'),
    craftShelter: check(game.phase === 'win' && game.score > 700, 'Meeting the recipe at the shelter wins the stage.'),
    nightfall: check(lost.phase === 'loss', 'Spending the last daylight step away from shelter ends the run.'),
    stoppedTick: check(game.tick === stoppedTick, 'A finished simulation does not tick.'),
  };
}
