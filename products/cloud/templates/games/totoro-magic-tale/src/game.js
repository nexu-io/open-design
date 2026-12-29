import { SPELL, STAGES } from './config.js';

const THORN = '#';
const EMPTY = '.';
const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function createGame(level = 0) {
  const stage = STAGES[level];
  return {
    phase: 'ready', level, moves: stage.moves, size: stage.map.length,
    cells: stage.map.join('').split('').map((rune, id) => rune === EMPTY ? null : ({
      id, kind: rune.toUpperCase(), acorn: rune !== rune.toUpperCase(),
    })),
    acorns: 0, brambles: 0, score: 0, combo: 0, tick: 0, casts: 0,
    charges: stage.spirit, armed: false, lastIndex: -1,
    acornGoal: stage.map.join('').match(/[a-z]/g)?.length ?? 0,
    brambleGoal: stage.map.join('').match(/#/g)?.length ?? 0,
  };
}

export function neighbors(index, size) {
  const row = Math.floor(index / size);
  const col = index % size;
  return directions.flatMap(([dy, dx]) => {
    const y = row + dy;
    const x = col + dx;
    return y >= 0 && y < size && x >= 0 && x < size ? [y * size + x] : [];
  });
}

export function groupAt(game, index) {
  const kind = game.cells[index]?.kind;
  if (!kind || kind === THORN) return [];
  const group = new Set([index]);
  for (const cell of group) {
    for (const near of neighbors(cell, game.size)) {
      if (game.cells[near]?.kind === kind) group.add(near);
    }
  }
  return [...group];
}

export function spellAt(game, index) {
  if (!Number.isInteger(index) || index < 0 || index >= game.cells.length) return [];
  return game.armed
    ? [index, ...neighbors(index, game.size)].filter(cell => game.cells[cell])
    : groupAt(game, index);
}

function settle(game) {
  const { cells, size } = game;
  const falls = [];
  for (let col = 0; col < size; col++) {
    let dest = (size - 1) * size + col;
    for (let from = dest; from >= col; from -= size) {
      const tile = cells[from];
      if (!tile) continue;
      if (tile.kind === THORN) {
        dest = from - size;
        continue;
      }
      if (dest !== from) {
        cells[dest] = tile;
        cells[from] = null;
        falls.push({ id: tile.id, from, to: dest });
      }
      dest -= size;
    }
  }
  return falls;
}

export function toggleSpirit(game) {
  if (game.phase !== 'playing' || game.charges < 1) return false;
  game.armed = !game.armed;
  return true;
}

export function hasCast(game) {
  const checked = new Set();
  return game.cells.some((tile, index) => {
    if (!tile || tile.kind === THORN || checked.has(index)) return false;
    const group = groupAt(game, index);
    group.forEach(cell => checked.add(cell));
    return group.length >= SPELL.minimumGroup;
  });
}

export function cast(game, index) {
  if (game.phase !== 'playing') return null;
  const spirit = game.armed;
  const runes = spellAt(game, index);
  if (runes.length < (spirit ? 1 : SPELL.minimumGroup)) return null;

  const removed = new Set(runes);
  for (const cell of runes) {
    if (game.cells[cell].kind === THORN) continue;
    for (const near of neighbors(cell, game.size)) {
      if (game.cells[near]?.kind === THORN) removed.add(near);
    }
  }

  const burst = [...removed].map(cell => ({ index: cell, ...game.cells[cell] }));
  let points = 0;
  for (const tile of burst) {
    if (tile.kind === THORN) {
      game.brambles++;
      points += SPELL.bramblePoints;
    } else {
      points += SPELL.runePoints;
    }
    if (tile.acorn) {
      game.acorns++;
      points += SPELL.acornPoints;
    }
    game.cells[tile.index] = null;
  }

  const comboCast = !spirit && runes.length >= SPELL.chargeGroup;
  const charged = comboCast && game.charges < SPELL.maxCharges;
  game.combo = comboCast ? game.combo + 1 : 0;
  points += game.combo * 50;
  game.charges = Math.min(SPELL.maxCharges, game.charges + Number(charged) - Number(spirit));
  game.armed = false;
  game.moves--;
  game.casts++;
  game.lastIndex = index;
  game.score += points;
  const falls = settle(game);

  if (game.acorns === game.acornGoal && game.brambles === game.brambleGoal) {
    game.phase = 'win';
    game.score += game.moves * SPELL.moveBonus;
  } else if (!game.moves || (!game.charges && !hasCast(game))) {
    game.phase = 'loss';
  }
  return { index, burst, falls, points, spirit, charged, combo: game.combo };
}

export function step(game, dt) {
  if (game.phase === 'playing' && dt > 0) game.tick++;
}

export function runSelfTests() {
  function play(level = 0) {
    return { ...createGame(level), phase: 'playing' };
  }
  function check(name, detail, test) {
    try {
      return [name, { pass: Boolean(test()), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }
  return Object.fromEntries([
    check('stage_layouts', 'Every square stage contains valid runes, acorns, and an opening group.', () =>
      STAGES.length >= 8 && STAGES.length <= 12 && STAGES.every(({ map }, level) =>
        map.every(row => row.length === map.length && /^[LDMAldma#.]+$/.test(row)) &&
        play(level).acornGoal > 0 && hasCast(play(level)))),
    check('linked_spell', 'A linked group clears, collects its acorn and costs one move.', () => {
      const game = play();
      const result = cast(game, 0);
      return result?.burst.length === 4 && game.acorns === 1 && game.moves === STAGES[0].moves - 1 && game.score === SPELL.runePoints * 4 + SPELL.acornPoints;
    }),
    check('invalid_spell', 'A lone rune leaves the board, score and move count intact.', () => {
      const game = play(2);
      const before = JSON.stringify(game);
      return cast(game, 9) === null && JSON.stringify(game) === before;
    }),
    check('rooted_bramble', 'A spell at the gate clears all three neighboring brambles.', () => {
      const game = play(2);
      return cast(game, 10)?.burst.filter(tile => tile.kind === THORN).length === 3 && game.brambles === 3;
    }),
    check('spirit_spell', 'A spirit spell reaches an isolated rune and uses one charge.', () => {
      const game = play(2);
      return toggleSpirit(game) && cast(game, 9)?.spirit && game.charges === 0 && !game.armed;
    }),
    check('stage_result', 'Finishing the objective wins on the final move. Missing it loses.', () => {
      const win = play();
      const loss = play();
      win.acornGoal = 1;
      win.moves = loss.moves = 1;
      cast(win, 0);
      cast(loss, 0);
      return win.phase === 'win' && loss.phase === 'loss';
    }),
    check('live_tick', 'The simulation advances its tick only during play.', () => {
      const game = createGame();
      step(game, 0.016);
      game.phase = 'playing';
      step(game, 0.016);
      game.phase = 'paused';
      step(game, 0.016);
      return game.tick === 1;
    }),
  ]);
}
