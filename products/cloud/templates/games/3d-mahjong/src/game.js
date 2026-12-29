import { BOARD, FACES, LEVELS, MODES } from './config.js';

const TOOLS = ['undo', 'shuffle', 'flip', 'clear', 'hint'];

function randomSource(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function shuffle(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function groupsFor(kinds, tray) {
  const counts = new Map();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const priority = [...new Set(tray)];
  const groups = [];
  for (const kind of priority) {
    const size = 3 - tray.filter(value => value === kind).length;
    groups.push(Array(size).fill(kind));
    counts.set(kind, counts.get(kind) - size);
  }
  for (const [kind, count] of counts) {
    for (let index = 0; index < count; index += 3) groups.push(Array(3).fill(kind));
  }
  return groups;
}

function deal(piles, groups, random) {
  const cursors = piles.map(pile => pile.tiles.length - 1);
  for (const group of groups) {
    const used = new Set();
    for (const kind of group) {
      let candidates = cursors.flatMap((top, index) => top >= 0 ? [index] : []);
      const fresh = candidates.filter(index => !used.has(index));
      if (fresh.length) candidates = fresh;
      // Prefer taller piles while leaving enough variation to break visual rows.
      const ranked = candidates.map(index => ({ index, weight: cursors[index] * 0.6 + random() * 3 }));
      ranked.sort((a, b) => b.weight - a.weight);
      const { index } = ranked[0];
      piles[index].tiles[cursors[index]--].kind = kind;
      used.add(index);
    }
  }
}

export class MahjongGame {
  constructor(seed = 107) {
    this.seed = seed;
    this.round = 0;
    this.level = 0;
    this.mode = 'classic';
    this.phase = 'title';
    this.prepare(true);
  }

  prepare(preview = false) {
    const level = LEVELS[this.level];
    const random = randomSource(this.seed + this.level * 829 + this.round * 4127);
    let id = 0;
    this.piles = level.rows.flatMap((row, rowIndex) => [...row].flatMap((height, column) => {
      if (height === '0') return [];
      return [{
        x: (column - (row.length - 1) / 2) * BOARD.columnStep,
        y: ((level.rows.length - 1) / 2 - rowIndex) * BOARD.rowStep,
        tiles: Array.from({ length: Number(height) }, () => ({
          id: id++, kind: 0, hidden: false,
          angle: (random() - 0.5) * 0.39,
          drift: (random() - 0.5) * 0.14,
        })),
      }];
    }));
    const faceOrder = shuffle(FACES.map((_, index) => index), random);
    const kinds = faceOrder.slice(0, id / 3);
    while (kinds.length < id / 3) kinds.push(faceOrder[kinds.length % faceOrder.length]);
    deal(this.piles, kinds.map(kind => [kind, kind, kind]), random);
    if (!preview) {
      const tiles = this.piles.flatMap(pile => pile.tiles);
      for (const tile of shuffle(tiles, random).slice(0, level.hidden)) tile.hidden = true;
    }
    this.total = id;
    this.tray = [];
    this.history = [];
    this.score = 0;
    this.matches = 0;
    this.moves = 0;
    this.tools = Object.fromEntries(TOOLS.map(tool => [tool, MODES[this.mode][tool]]));
    this.hinted = [];
    this.shuffleCount = 0;
    this.event = { type: 'deal' };
  }

  select(level, mode = this.mode) {
    if (this.phase !== 'title' || !LEVELS[level] || !Object.hasOwn(MODES, mode)) return false;
    this.level = level;
    this.mode = mode;
    this.prepare(true);
    return true;
  }

  start() {
    this.round++;
    this.prepare();
    this.phase = 'playing';
    return true;
  }

  tableTiles() { return this.piles.flatMap(pile => pile.tiles); }
  exposed() { return this.piles.flatMap(pile => pile.tiles.length ? [pile.tiles.at(-1)] : []); }

  getStats() {
    return {
      score: this.score, level: this.level + 1, maxLevel: LEVELS.length, moves: this.moves,
      matches: this.matches, remaining: this.tableTiles().length, tray: this.tray.length,
      total: this.total, ...this.tools,
    };
  }

  remember() {
    this.history.push({
      piles: this.piles.map(pile => ({ ...pile, tiles: pile.tiles.map(tile => ({ ...tile })) })),
      tray: this.tray.map(tile => ({ ...tile })), score: this.score,
      matches: this.matches, moves: this.moves,
    });
    this.hinted = [];
  }

  finishMove(event) {
    if (this.tray.length === 0 && this.piles.every(pile => !pile.tiles.length)) {
      this.score += BOARD.completionBonus;
      this.phase = 'victory';
    } else if (this.tray.length === BOARD.traySize) {
      this.phase = 'gameover';
    }
    this.event = event;
    return true;
  }

  awardMatch() {
    this.matches++;
    this.score += BOARD.matchScore;
  }

  pick(id) {
    if (this.phase !== 'playing') return false;
    const pile = this.piles.find(stack => stack.tiles.at(-1)?.id === id);
    if (!pile) return false;
    this.remember();
    this.moves++;
    const tile = pile.tiles.at(-1);
    if (tile.hidden) {
      tile.hidden = false;
      this.event = { type: 'flip', ids: [id] };
      return true;
    }
    pile.tiles.pop();
    this.tray.push(tile);
    const ids = this.tray.filter(candidate => candidate.kind === tile.kind).map(candidate => candidate.id);
    const matched = ids.length === 3;
    const slots = ids.map(tileId => this.tray.findIndex(candidate => candidate.id === tileId));
    if (matched) {
      this.tray = this.tray.filter(candidate => candidate.kind !== tile.kind);
      this.awardMatch();
    }
    return this.finishMove({ type: matched ? 'match' : 'pick', id, ids, slots, slot: slots.at(-1) });
  }

  suggestion() {
    const exposed = this.exposed();
    const available = new Map();
    for (const tile of exposed) {
      if (!available.has(tile.kind)) available.set(tile.kind, []);
      available.get(tile.kind).push(tile);
    }
    const inTray = kind => this.tray.filter(tile => tile.kind === kind).length;
    const choices = [...available.entries()].map(([kind, tiles]) => ({
      tiles, held: inTray(kind), completes: tiles.length + inTray(kind) >= 3,
    }));
    choices.sort((a, b) => Number(b.completes) - Number(a.completes) || b.held - a.held || b.tiles.length - a.tiles.length);
    const best = choices[0];
    return best ? best.tiles.slice(0, 3 - best.held).map(tile => tile.id) : [];
  }

  use(tool) {
    if (!TOOLS.includes(tool) || !this.tools[tool]) return false;
    if (tool === 'undo') {
      if (!['playing', 'gameover'].includes(this.phase) || !this.history.length) return false;
      Object.assign(this, this.history.pop());
      this.phase = 'playing';
      this.hinted = [];
      this.event = { type: 'undo' };
    } else {
      if (this.phase !== 'playing') return false;
      if (tool === 'hint') {
        this.hinted = this.suggestion();
        if (!this.hinted.length) return false;
        this.event = { type: 'hint', ids: this.hinted };
      } else {
        const tiles = this.tableTiles();
        const hidden = tiles.filter(tile => tile.hidden);
        if (tool === 'flip' && !hidden.length) return false;
        this.remember();
        this.moves++;
        if (tool === 'flip') {
          for (const tile of hidden) tile.hidden = false;
          this.event = { type: 'flip', ids: hidden.map(tile => tile.id) };
        }
        if (tool === 'shuffle') {
          const random = randomSource(this.seed + this.round * 3109 + ++this.shuffleCount * 773);
          const groups = groupsFor(tiles.map(tile => tile.kind), this.tray.map(tile => tile.kind));
          const priority = new Set(this.tray.map(tile => tile.kind)).size;
          deal(this.piles, [...groups.slice(0, priority), ...shuffle(groups.slice(priority), random)], random);
          // A shuffle also turns over the new top tiles so a rescue move is immediately visible.
          for (const tile of this.exposed()) tile.hidden = false;
          this.event = { type: 'shuffle' };
        }
        if (tool === 'clear') {
          const kind = (this.tray[0] ?? this.exposed()[0]).kind;
          const removed = [...this.tray, ...tiles].filter(tile => tile.kind === kind).slice(0, 3);
          const ids = removed.map(tile => tile.id);
          const slots = this.tray.flatMap((tile, index) => ids.includes(tile.id) ? [index] : []);
          this.tray = this.tray.filter(tile => !ids.includes(tile.id));
          for (const pile of this.piles) pile.tiles = pile.tiles.filter(tile => !ids.includes(tile.id));
          this.awardMatch();
          this.finishMove({ type: 'clear', ids, slots });
        }
      }
    }
    this.tools[tool]--;
    return true;
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    const type = action.type ?? action.action;
    switch (type) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        break;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        break;
      case 'next_level':
        if (this.phase !== 'victory') return false;
        if (this.level === LEVELS.length - 1) return this.action('title');
        this.level++;
        return this.start();
      case 'title':
        this.phase = 'title';
        this.prepare(true);
        return true;
      case 'select_level': return this.select(Number(action.level) - 1);
      case 'select_mode': return this.select(this.level, action.mode);
      case 'pick':
      case 'tap':
      case 'select_tile':
        return this.pick(action.id == null ? this.suggestion()[0] : Number(action.id));
      default: return this.use(type);
    }
    this.event = { type };
    return true;
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: test() === true, detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const fresh = () => {
    const game = new MahjongGame();
    game.action('start');
    return game;
  };
  const pick = (game, tile) => {
    if (tile.hidden) game.pick(tile.id);
    return game.pick(tile.id);
  };
  check('formations', 'All ten formations have a legal route and award the clear bonus.', () =>
    LEVELS.every((_, level) => {
      const game = new MahjongGame();
      game.select(level);
      game.start();
      for (let move = 0; move < game.total && game.phase === 'playing'; move++) {
        const next = game.suggestion()[0];
        pick(game, game.exposed().find(tile => tile.id === next));
      }
      return game.phase === 'victory' && game.score === game.total / 3 * BOARD.matchScore + BOARD.completionBonus;
    }));
  check('obstruction', 'A covered tile stays put until the tile above it is removed.', () => {
    const game = fresh();
    const pile = game.piles.find(stack => stack.tiles.length === 2);
    const [lower, upper] = pile.tiles;
    return !game.pick(lower.id) && pick(game, upper) && pick(game, lower);
  });
  check('triple', 'Three equal faces clear together and score once.', () => {
    const game = fresh();
    const wanted = game.exposed().find(tile => tile.id === game.suggestion()[0]).kind;
    for (let index = 0; index < 3; index++) pick(game, game.exposed().find(tile => tile.kind === wanted));
    return game.tray.length === 0 && game.matches === 1 && game.score === BOARD.matchScore;
  });
  check('overflowUndo', 'A full unmatched tray ends play and Undo restores the move.', () => {
    const game = fresh();
    game.select(0);
    game.phase = 'title';
    game.select(9);
    game.start();
    while (game.phase === 'playing' && game.tray.length < BOARD.traySize) {
      const tile = game.exposed().find(candidate => game.tray.filter(held => held.kind === candidate.kind).length < 2);
      if (!tile) return false;
      pick(game, tile);
    }
    return game.phase === 'gameover' && game.use('undo') && game.phase === 'playing' && game.tray.length === 6;
  });
  check('shuffleConservation', 'Shuffle preserves the multiset and exposes a route to a held face.', () => {
    const game = fresh();
    pick(game, game.exposed()[0]);
    const before = game.tableTiles().map(tile => tile.kind).sort().join();
    const held = game.tray[0].kind;
    return game.use('shuffle') && game.tableTiles().map(tile => tile.kind).sort().join() === before &&
      game.exposed().some(tile => tile.kind === held) && game.tools.shuffle === MODES.classic.shuffle - 1;
  });
  check('tools', 'Hint marks exposed tiles, Flip reveals backs, and Clear removes exactly one triple.', () => {
    const game = fresh();
    return game.use('hint') && game.hinted.every(id => game.exposed().some(tile => tile.id === id)) &&
      game.use('flip') && game.tableTiles().every(tile => !tile.hidden) && !game.use('flip') &&
      game.use('clear') && game.tableTiles().length === game.total - 3 && game.score === BOARD.matchScore;
  });
  check('phaseFlow', 'Pause blocks picks. Resume, stage advance and restart restore play.', () => {
    const game = new MahjongGame();
    game.action('start');
    game.action('pause');
    if (game.pick(game.exposed()[0].id) || !game.action('resume')) return false;
    while (game.phase === 'playing') pick(game, game.exposed().find(tile => tile.id === game.suggestion()[0]));
    return game.action('next_level') && game.level === 1 && game.action('restart') &&
      game.phase === 'playing' && game.moves === 0;
  });
  return results;
}
