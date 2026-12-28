import { BOARD, RULES, STAGES } from './config.js';

export const isOpen = (game, tile) => tile.status === 'board' &&
  tile.blockers.every(id => game.tiles[id].status !== 'board');

function deal(stage) {
  const tiles = [];
  stage.layers.forEach((rows, layer) => {
    for (const [y, ...columns] of rows) {
      for (const x of columns) {
        tiles.push({
          id: tiles.length, x: BOARD.left + x * BOARD.column, y: BOARD.top + y * BOARD.row,
          layer, char: '', blockers: [], status: 'board',
        });
      }
    }
  });
  const letters = Array.from(stage.words.map(word => word.text).join(''));
  if (letters.length !== tiles.length) throw new Error(`Tile count does not match ${stage.name}`);

  for (const tile of tiles) {
    tile.blockers = tiles.filter(other => other.layer > tile.layer &&
      Math.abs(other.x - tile.x) < BOARD.tileWidth + 1 &&
      Math.abs(other.y - tile.y) < BOARD.tileHeight + 4).map(other => other.id);
  }

  // Follow a seeded peel order so every stage has a reproducible solution.
  let seed = stage.seed;
  const dealt = new Set();
  const route = letters.map(char => {
    const exposed = tiles.filter(tile => !dealt.has(tile.id) && tile.blockers.every(id => dealt.has(id)));
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const tile = exposed[seed % exposed.length];
    tile.char = char;
    dealt.add(tile.id);
    return tile.id;
  });
  return { tiles, route };
}

export function createGame(level = 0, phase = 'ready') {
  const stage = STAGES[level];
  return {
    level, stage, phase, result: null, ...deal(stage), tray: [], completed: [],
    score: 0, combo: 0, bestCombo: 0, moves: 0, sinceMatch: 0, tick: 0, elapsed: 0,
    undos: RULES.undos, hints: RULES.hints, focus: null, hint: null,
  };
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick += 1;
  game.elapsed += dt;
}

function matchingIds(game, word) {
  const letters = Array.from(word.text);
  const matches = [];
  for (const id of game.tray) {
    if (game.tiles[id].char === letters[matches.length]) matches.push(id);
    if (matches.length === letters.length) return matches;
  }
  return null;
}

export function tap(game, id) {
  if (game.phase !== 'playing' || !Number.isInteger(id)) return null;
  const tile = game.tiles[id];
  if (!tile || tile.status !== 'board') return null;
  if (!isOpen(game, tile)) return { type: 'blocked', tile };

  tile.status = 'tray';
  game.moves += 1;
  game.sinceMatch += 1;
  game.focus = null;
  game.hint = null;
  game.tray.push(id);
  const effects = [{ type: 'pick', tile, index: game.tray.length - 1 }];

  for (const word of game.stage.words) {
    if (game.completed.includes(word)) continue;
    const ids = matchingIds(game, word);
    if (!ids) continue;
    const slots = ids.map(match => game.tray.indexOf(match));
    for (const match of ids) game.tiles[match].status = 'cleared';
    game.tray = game.tray.filter(pending => !ids.includes(pending));
    game.completed.push(word);
    game.combo = game.sinceMatch <= 4 ? Math.min(RULES.maxCombo, game.combo + 1) : 1;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.sinceMatch = 0;
    const points = RULES.points + (game.combo - 1) * 50;
    game.score += points;
    effects.push({ type: 'match', word, slots, points, combo: game.combo });
    break;
  }

  if (game.completed.length === game.stage.words.length) {
    game.phase = 'win';
    game.result = 'win';
  } else if (game.tray.length === RULES.capacity) {
    game.phase = 'loss';
    game.result = 'loss';
  }
  return { type: 'turn', effects };
}

export function undo(game) {
  if (game.phase !== 'playing' || !game.undos || !game.tray.length) return null;
  const tile = game.tiles[game.tray.pop()];
  tile.status = 'board';
  game.undos -= 1;
  game.combo = 0;
  game.sinceMatch = 0;
  game.focus = null;
  game.hint = null;
  return { type: 'undo', tile };
}

export function hint(game) {
  if (game.phase !== 'playing' || !game.hints) return null;
  // Continue the earliest unfinished idiom when its next character is reachable.
  for (const word of game.stage.words) {
    if (game.completed.includes(word)) continue;
    const letters = Array.from(word.text);
    let prefix = 0;
    for (const id of game.tray) {
      if (game.tiles[id].char === letters[prefix]) prefix += 1;
    }
    const tile = game.route.map(id => game.tiles[id]).find(tile =>
      tile.char === letters[prefix] && isOpen(game, tile));
    if (!tile) continue;
    game.hints -= 1;
    game.hint = tile.id;
    return { type: 'hint', tile, word };
  }
  return { type: 'noHint' };
}

export function runSelfTests() {
  const check = (fn, detail) => {
    try {
      return fn() ? { pass: true, detail } : { pass: false, detail };
    } catch (error) {
      return { pass: false, detail: `${detail} (${error.message})` };
    }
  };
  const start = () => createGame(0, 'playing');
  return {
    stages: check(() => STAGES.length === 10 && STAGES.every((_, index) => {
      const game = createGame(index, 'playing');
      return game.route.every(id => isOpen(game, game.tiles[id]) && tap(game, id)?.type === 'turn') &&
        game.phase === 'win' && game.result === 'win' && game.tray.length === 0;
    }), 'All ten authored layouts can be cleared using exposed tiles.'),
    layers: check(() => {
      const game = start();
      const tile = game.tiles.find(tile => !isOpen(game, tile));
      return tap(game, tile.id)?.type === 'blocked' && game.moves === 0 && game.tray.length === 0;
    }, 'An overlapping upper tile prevents picking the lower tile.'),
    sequence: check(() => {
      const game = start();
      const ids = game.route.slice(0, 4);
      return [ids[0], ids[2], ids[3], ids[1]].every(id => tap(game, id)?.type === 'turn') &&
        game.tray.length === 4 && game.score === 0;
    }, 'Four correct characters in the wrong order cannot clear an idiom.'),
    combo: check(() => {
      const game = start();
      game.route.slice(0, 8).forEach(id => tap(game, id));
      return game.combo === 2 && game.bestCombo === 2 && game.score === 250;
    }, 'Consecutive idioms award a chain bonus.'),
    tray: check(() => {
      const game = start();
      for (let i = 0; i < RULES.capacity; i++) {
        const tile = game.tiles.findLast(tile => isOpen(game, tile));
        if (!tile) return false;
        tap(game, tile.id);
      }
      return game.phase === 'loss' && game.result === 'loss' && game.score === 0;
    }, 'Filling the tray without an idiom ends the round.'),
    assists: check(() => {
      const game = start();
      const result = hint(game);
      if (result?.type !== 'hint' || !isOpen(game, result.tile)) return false;
      tap(game, result.tile.id);
      return undo(game)?.tile === result.tile && isOpen(game, result.tile) && game.moves === 1 &&
        game.hints === RULES.hints - 1 && game.undos === RULES.undos - 1;
    }, 'Hints select an exposed character and undo restores the last tile.'),
    clock: check(() => {
      const game = createGame();
      advance(game, 0.02);
      game.phase = 'playing';
      advance(game, 0.02);
      game.phase = 'paused';
      advance(game, 0.02);
      return game.tick === 1 && game.elapsed === 0.02;
    }, 'Only playing simulation frames advance the clock.'),
  };
}
