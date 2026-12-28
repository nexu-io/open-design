import { COMBO_WINDOW, KINDS, LEVELS, TILE } from './config.js';

function randomFor(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// Each pattern resolves within a seven-slot tray, including the tile that makes a triple.
const WEAVES = [
  [0, 0, 0],
  [0, 1, 0, 1, 1, 0],
  [0, 1, 2, 0, 1, 0, 2, 1, 2],
  [0, 1, 2, 3, 0, 1, 0, 2, 3, 1, 2, 3],
];

export function buildBoard(level) {
  const random = randomFor(level.number * 80429);
  const tiles = [];
  const [fanX, fanY] = level.chapter.fan;
  const xStep = 46, yStep = 49;
  for (const [layer, [dx, dy, rows]] of level.layers.entries()) {
    for (const [row, mask] of rows.entries()) {
      for (const [column, mark] of [...mask].entries()) {
        if (mark !== 'x') continue;
        const x = (column - (mask.length - 1) / 2 + dx / 2) * xStep;
        const y = (row - (rows.length - 1) / 2 + dy / 2) * yStep;
        tiles.push({
          x: x * (level.page % 2 ? -1 : 1) + fanX * layer,
          y: y * (level.page > 1 ? -1 : 1) + (fanY - 2) * layer,
          layer, id: tiles.length, blockers: [], kind: 0, removed: false,
        });
      }
    }
  }

  // Trim the base only, preserving the shape and depth of the visible stacks.
  const trim = tiles.length % 3;
  if (trim) {
    const edge = tiles.filter(tile => tile.layer === 0)
      .sort((a, b) => Math.hypot(b.x, b.y) - Math.hypot(a.x, a.y));
    const deleted = new Set(edge.slice(0, trim));
    for (let i = tiles.length - 1; i >= 0; i--) {
      if (deleted.has(tiles[i])) tiles.splice(i, 1);
    }
  }

  for (const tile of tiles) {
    tile.blockers = tiles.filter(other => other.layer > tile.layer &&
      Math.abs(tile.x - other.x) < TILE - 6 && Math.abs(tile.y - other.y) < TILE - 6);
  }

  // Deal into a legal removal order so every seed has a full solution.
  const dealt = new Set();
  const solution = [];
  const typeCount = Math.min(level.types, tiles.length / 3);
  const palette = shuffle(Array.from({ length: typeCount }, (_, i) => i), random);
  let trio = 0;
  for (let remaining = tiles.length; remaining > 0;) {
    const groups = Math.min(remaining / 3, level.weave, level.capacity - 3, typeCount);
    const kinds = shuffle(Array.from({ length: groups }, (_, i) => palette[(trio + i) % typeCount]), random);
    trio += groups;
    for (const group of WEAVES[groups - 1]) {
      const options = tiles.filter(tile => !dealt.has(tile) && tile.blockers.every(other => dealt.has(other)));
      const tile = options[Math.floor(random() * options.length)];
      tile.kind = kinds[group];
      dealt.add(tile);
      solution.push(tile.id);
      remaining--;
    }
  }
  return { tiles, solution };
}

export const isFree = tile => !tile.removed && tile.blockers.every(other => other.removed);

export class Game {
  constructor() {
    this.tick = 0;
    this.deal(1, 'ready');
  }

  deal(number, phase = 'playing') {
    this.level = LEVELS[number - 1] ?? LEVELS[0];
    Object.assign(this, buildBoard(this.level));
    this.phase = phase;
    this.tray = [];
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.matches = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.lastMatch = -Infinity;
    this.undoTile = null;
    this.undoLeft = 1;
    this.hintsLeft = 3;
    this.remaining = this.tiles.length;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  play(id) {
    if (this.phase !== 'playing') return null;
    const tile = this.tiles.find(item => item.id === id);
    if (!tile || !isFree(tile)) return null;

    tile.removed = true;
    this.remaining--;
    this.moves++;
    this.tray.push(tile);
    const slot = this.tray.length - 1;
    const matched = this.tray.flatMap((item, index) => item.kind === tile.kind ? [index] : []);
    let points = 0;
    this.undoTile = tile;

    if (matched.length === 3) {
      this.tray = this.tray.filter(item => item.kind !== tile.kind);
      this.matches++;
      this.combo = this.elapsed - this.lastMatch <= COMBO_WINDOW ? this.combo + 1 : 1;
      this.lastMatch = this.elapsed;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      points = 100 + 25 * (this.combo - 1);
      this.score += points;
      this.undoTile = null;
    }

    if (this.remaining === 0) this.phase = 'win';
    else if (this.tray.length >= this.level.capacity) this.phase = 'loss';
    return { tile, slot, matched: points ? matched : [], points };
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.undoLeft || !this.undoTile) return false;
    this.tray.pop();
    this.undoTile.removed = false;
    this.undoTile = null;
    this.undoLeft--;
    this.remaining++;
    this.phase = 'playing';
    return true;
  }

  hint() {
    if (this.phase !== 'playing' || !this.hintsLeft) return null;
    const inTray = kind => this.tray.filter(tile => tile.kind === kind).length;
    const lastSlot = this.tray.length === this.level.capacity - 1;
    const options = this.tiles.filter(tile => isFree(tile) && (!lastSlot || inTray(tile.kind) === 2));
    if (!options.length) return null;
    const nextId = this.solution.find(id => !this.tiles.find(tile => tile.id === id).removed);
    options.sort((a, b) => inTray(b.kind) - inTray(a.kind) ||
      Number(b.id === nextId) - Number(a.id === nextId));
    this.hintsLeft--;
    return options[0];
  }

  stats() {
    return {
      score: this.score, level: this.level.number, tick: this.tick, remaining: this.remaining,
      matches: this.matches, moves: this.moves, combo: this.combo, bestCombo: this.bestCombo,
      tray: this.tray.length, capacity: this.level.capacity, elapsed: this.elapsed,
      hints: this.hintsLeft, undos: this.undoLeft,
    };
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const test = new Game();
  test.deal(1);
  const blocked = test.tiles.find(tile => !isFree(tile));
  const reject = !test.play(blocked.id) && test.remaining === test.tiles.length;
  const tile = test.tiles.find(isFree);
  const picked = test.play(tile.id) && test.tray[0] === tile;
  const reversed = test.undo() && isFree(tile) && test.tray.length === 0 && test.undoLeft === 0;
  test.phase = 'paused';
  test.step(0.02);
  test.stats();
  const pausedTick = test.tick;
  test.phase = 'playing';
  test.step(0.02);
  const liveTick = test.stats().tick === 1 && test.stats().tick === 1;
  let solved = 0;
  let tripled = true;
  let varied = true;
  for (const level of LEVELS) {
    test.deal(level.number);
    for (const id of test.solution) {
      if (!test.play(id)) break;
    }
    if (test.phase === 'win' && !test.tray.length) solved++;
    tripled &&= test.matches * 3 === test.tiles.length && test.score >= test.matches * 100;
    varied &&= new Set(test.tiles.map(tile => tile.kind)).size === Math.min(level.types, test.tiles.length / 3);
  }

  test.deal(1);
  const unpaired = Array.from({ length: test.level.capacity }, (_, id) => ({
    id, kind: id % KINDS.length, blockers: [], removed: false,
  }));
  test.tiles = unpaired;
  test.remaining = unpaired.length + 1;
  for (const entry of unpaired) test.play(entry.id);
  const lost = test.phase === 'loss' && !test.play(0) && test.undo() && test.phase === 'playing';

  return {
    campaign: check(solved === 40, `${solved}/40 deals cleared in legal order`),
    coverage: check(reject, 'A covered tile cannot enter the tray'),
    undo: check(picked && reversed, 'Undo returns the tile to its layer and frees a tray slot'),
    triples: check(tripled, 'Triples remove three tiles and award points'),
    tileVariety: check(varied, 'Each deal includes every tile type its size supports'),
    fullTray: check(lost, 'A full unmatched tray ends the stage and Undo can recover it'),
    simulationClock: check(pausedTick === 0 && liveTick, 'Only a playing simulation step advances tick'),
  };
}
