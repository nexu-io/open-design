import { ICONS, LAYOUT, RULES, STAGES, VIEW } from './config.js';

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function shuffled(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function drawOrder(state, random) {
  const remaining = new Set(state.map(tile => tile.id));
  const order = [];
  while (remaining.size) {
    const open = state.filter(tile =>
      remaining.has(tile.id) && tile.covers.every(id => !remaining.has(id)));
    const pick = open[Math.floor(random() * open.length)];
    remaining.delete(pick.id);
    order.push(pick);
  }
  return order;
}

function deal(stage) {
  const tiles = [];
  stage.layers.forEach((rows, layer) => {
    rows.forEach((row, index) => {
      [...row].forEach((cell, column) => {
        if (cell !== 'x') return;
        tiles.push({
          id: tiles.length,
          x: VIEW.width / 2 + (column - 6) * LAYOUT.columnStep,
          y: LAYOUT.boardCenter + (index - (rows.length - 1) / 2) * LAYOUT.rowStep - layer * LAYOUT.layerLift,
          layer,
          zone: 'board',
          kind: 0,
        });
      });
    });
  });
  if (!tiles.length || tiles.length % 3) {
    throw new Error(stage.name + ' must contain a positive multiple of three tiles.');
  }
  for (const tile of tiles) {
    tile.covers = tiles.filter(other =>
      other.layer > tile.layer &&
      Math.abs(other.x - tile.x) < RULES.tileWidth &&
      Math.abs(other.y - tile.y) < RULES.tileHeight).map(other => other.id);
  }

  const random = seededRandom(stage.seed);
  const order = drawOrder(tiles, random);
  const solution = order.map(tile => tile.id);
  const types = shuffled(Array.from({ length: stage.kinds }, (_, kind) => kind), random);
  const waves = {
    1: [0, 0, 0],
    2: [0, 1, 0, 0, 1, 1],
    3: [0, 1, 2, 0, 0, 2, 1, 2, 1],
    4: [0, 1, 2, 3, 0, 0, 2, 3, 2, 1, 3, 1],
    5: [0, 1, 2, 3, 4, 0, 0, 1, 2, 1, 2, 3, 4, 3, 4],
  };
  for (let group = 0; order.length; group += stage.spread) {
    const spread = Math.min(stage.spread, order.length / 3);
    for (const offset of waves[spread]) {
      order.shift().kind = types[(group + offset) % types.length];
    }
  }
  return { tiles, solution };
}

export class TileStack {
  constructor(level = 1) {
    this.load(level, 'title');
  }

  load(level, phase = 'playing', baseScore = 0) {
    const { tiles, solution } = deal(STAGES[level - 1]);
    Object.assign(this, {
      level, phase, baseScore, tiles, solution,
      tray: [], shelf: [], events: [], lastPick: null,
      moves: 0, cleared: 0, score: baseScore, time: 0, shuffleCount: 0, clean: true,
      uses: { undo: RULES.powerUses, pop_out: RULES.powerUses, shuffle: RULES.powerUses },
    });
  }

  step(dt) {
    if (this.phase === 'playing') this.time += dt;
  }

  isOpen(tile) {
    return tile.zone === 'shelf' ||
      (tile.zone === 'board' && tile.covers.every(id => this.tiles[id].zone !== 'board'));
  }

  hit(x, y) {
    for (let i = this.shelf.length - 1; i >= 0; i--) {
      const center = LAYOUT.shelf.first + i * LAYOUT.shelf.step;
      if (Math.abs(x - center) <= 17 && Math.abs(y - LAYOUT.shelf.y) <= 18) return this.shelf[i];
    }
    for (let i = this.tiles.length - 1; i >= 0; i--) {
      const tile = this.tiles[i];
      if (tile.zone === 'board' && Math.abs(x - tile.x) <= RULES.tileWidth / 2 &&
          y >= tile.y - RULES.tileHeight / 2 && y <= tile.y + RULES.tileHeight / 2 + 4) return tile.id;
    }
    return undefined;
  }

  take(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || !tile) return false;
    if (!this.isOpen(tile)) {
      if (tile.zone === 'board') this.events.push({ type: 'blocked', id });
      return false;
    }
    if (this.uses.undo) {
      this.lastPick = {
        tray: [...this.tray], shelf: [...this.shelf], zones: this.tiles.map(item => item.zone),
        score: this.score, cleared: this.cleared, moves: this.moves, id,
      };
    }
    if (tile.zone === 'shelf') this.shelf.splice(this.shelf.indexOf(id), 1);
    const groupEnd = this.tray.findLastIndex(other => this.tiles[other].kind === tile.kind);
    this.tray.splice(groupEnd < 0 ? this.tray.length : groupEnd + 1, 0, id);
    tile.zone = 'tray';
    this.moves++;
    const matching = this.tray.filter(other => this.tiles[other].kind === tile.kind);
    this.events.push({ type: 'pick', id, kind: tile.kind, count: matching.length });
    if (matching.length === 3) {
      this.events.push({ type: 'match', ids: matching, slot: this.tray.indexOf(matching[1]), kind: tile.kind });
      for (const other of matching) this.tiles[other].zone = 'cleared';
      this.tray = this.tray.filter(other => !matching.includes(other));
      this.cleared += 3;
      this.score += RULES.pointsPerTriple;
    }
    if (this.cleared === this.tiles.length) {
      if (this.clean) this.score += RULES.cleanStageBonus;
      this.phase = 'victory';
    } else if (this.tray.length === RULES.traySlots) {
      this.phase = 'gameover';
    }
    return true;
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.uses.undo || !this.lastPick) return false;
    const previous = this.lastPick;
    this.tiles.forEach((tile, i) => { tile.zone = previous.zones[i]; });
    const { tray, shelf, score, cleared, moves, id } = previous;
    Object.assign(this, { phase: 'playing', tray, shelf, score, cleared, moves, clean: false });
    this.uses.undo--;
    this.lastPick = null;
    this.events.push({ type: 'undo', id });
    return true;
  }

  popOut() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.uses.pop_out ||
        this.shelf.length || this.tray.length < RULES.shelfSlots) return false;
    this.shelf = this.tray.splice(-RULES.shelfSlots);
    for (const id of this.shelf) this.tiles[id].zone = 'shelf';
    this.phase = 'playing';
    this.clean = false;
    this.uses.pop_out--;
    this.lastPick = null;
    this.events.push({ type: 'pop_out' });
    return true;
  }

  shuffle() {
    if (this.phase !== 'playing' || !this.uses.shuffle) return false;
    const board = this.tiles.filter(tile => tile.zone === 'board');
    const kinds = board.map(tile => tile.kind);
    if (new Set(kinds).size < 2) return false;
    const random = seededRandom(STAGES[this.level - 1].seed + 1597 * ++this.shuffleCount);
    const order = drawOrder(board, random);
    const pool = shuffled(kinds, random);
    const trayKinds = this.tray.map(id => this.tiles[id].kind);
    const useful = [...new Set(trayKinds)].sort((a, b) =>
      trayKinds.filter(kind => kind === b).length - trayKinds.filter(kind => kind === a).length);
    const front = [];
    for (const kind of useful) {
      const need = 3 - trayKinds.filter(value => value === kind).length;
      if (pool.filter(value => value === kind).length < need) continue;
      for (let i = 0; i < need; i++) front.push(...pool.splice(pool.indexOf(kind), 1));
    }
    const arranged = [...front, ...pool];
    order.forEach((tile, i) => { tile.kind = arranged[i]; });
    if (board.every((tile, i) => tile.kind === kinds[i])) {
      const first = board[0];
      const second = board.find(tile => tile.kind !== first.kind);
      [first.kind, second.kind] = [second.kind, first.kind];
    }
    this.clean = false;
    this.uses.shuffle--;
    this.lastPick = null;
    this.events.push({ type: 'shuffle' });
    return true;
  }

  send(action) {
    const type = typeof action === 'string' ? action : action?.type;
    switch (type) {
      case 'select_level':
        if (this.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
        this.load(action.level, 'title');
        return true;
      case 'title':
        this.load(this.level, 'title');
        return true;
      case 'start':
        if (this.phase !== 'title') return false;
        this.load(this.level);
        return true;
      case 'restart':
        this.load(this.level, 'playing', this.baseScore);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level === STAGES.length) return false;
        this.load(this.level + 1, 'playing', this.score);
        return true;
      case 'tap':
        if (Number.isFinite(action.x) && Number.isFinite(action.y)) {
          return this.take(this.hit(action.x, action.y));
        }
        return this.take(action.id);
      case 'undo': return this.undo();
      case 'pop_out': return this.popOut();
      case 'shuffle': return this.shuffle();
      default: return false;
    }
  }

  stats() {
    return {
      score: this.score, level: this.level, moves: this.moves, remaining: this.tiles.length - this.cleared,
      cleared: this.cleared, total: this.tiles.length, tray: this.tray.length, shelf: this.shelf.length,
      time: Math.floor(this.time), undo: this.uses.undo, popOut: this.uses.pop_out, shuffle: this.uses.shuffle,
    };
  }
}

export function runSelfTests() {
  const checks = {
    stages: ['All ten seeded layouts clear without powers.', () => STAGES.every((stage, i) => {
      const game = new TileStack(i + 1);
      game.send('start');
      return game.tiles.every(t => ICONS[t.kind]) && game.solution.every(id => game.take(id)) &&
        game.phase === 'victory' && game.cleared === game.tiles.length;
    })],
    blockers: ['A lower tile rejects taps until every overlapping tile is removed.', () => {
      const game = new TileStack(2);
      game.send('start');
      const blocked = game.tiles.find(tile => tile.covers.length > 1);
      if (game.take(blocked.id)) return false;
      for (const id of game.solution) {
        if (game.isOpen(blocked)) return game.take(blocked.id);
        game.take(id);
      }
      return false;
    }],
    triples: ['Three matching tiles clear and score before the tray can overflow.', () => {
      const game = new TileStack();
      game.send('start');
      const triple = game.tiles.filter(t => t.kind === game.tiles[0].kind);
      return triple.every(t => game.take(t.id)) && game.tray.length === 0 && game.score === 300;
    }],
    undo: ['Undo restores a resolved match and spends exactly one charge.', () => {
      const game = new TileStack();
      game.send('start');
      const triple = game.tiles.filter(t => t.kind === game.tiles[0].kind);
      triple.forEach(t => game.take(t.id));
      return game.send('undo') && game.score === 0 && game.tray.length === 2 &&
        game.tiles[triple[2].id].zone === 'board' && !game.send('undo');
    }],
    popOut: ['A full tray can be rescued by shelving three tiles, then dealt back.', () => {
      const game = new TileStack();
      game.send('start');
      const firstSeven = game.tiles.filter(t => t.id !== 0 &&
        game.tiles.filter(other => other.kind === t.kind && other.id < t.id).length < 2).slice(0, 7);
      firstSeven.forEach(t => game.take(t.id));
      if (game.phase !== 'gameover' || !game.send('pop_out')) return false;
      const [id] = game.shelf;
      return game.phase === 'playing' && game.tray.length === 4 && game.shelf.length === 3 &&
        game.take(id) && game.shelf.length === 2 && !game.send('pop_out');
    }],
    shuffle: ['Shuffle changes the board while keeping every tile type count intact.', () => {
      const game = new TileStack(2);
      game.send('start');
      const kinds = game.tiles.map(t => t.kind);
      return game.send('shuffle') && game.tiles.some((t, i) => t.kind !== kinds[i]) &&
        game.tiles.map(t => t.kind).sort().join() === [...kinds].sort().join() && !game.send('shuffle');
    }],
    flow: ['Pause freezes time, then victory advances and restart resets the stage.', () => {
      const game = new TileStack();
      game.send('start');
      if (!game.send('pause') || game.take(0)) return false;
      game.step(1);
      if (game.time || !game.send('resume')) return false;
      game.solution.forEach(id => game.take(id));
      const score = game.score;
      return game.send('next_level') && game.level === 2 && game.send('restart') &&
        game.phase === 'playing' && game.score === score && game.moves === 0;
    }],
  };
  return Object.fromEntries(Object.entries(checks).map(([name, [detail, check]]) => {
    try { return [name, { pass: Boolean(check()), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  }));
}
