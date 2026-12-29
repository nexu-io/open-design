import { FACES, LEVELS, RULES } from './config.js';

export function buildBoard(level) {
  const tiles = [];
  level.layers.forEach(([dx, dy, ...rows], z) => {
    rows.forEach((row, y) => [...row].forEach((mark, x) => {
      if (mark === 'X') tiles.push({ id: tiles.length, x: x + dx, y: y + dy, z, face: 0, active: true });
    }));
  });
  for (const tile of tiles) {
    const overlapsRow = (other) => Math.abs(tile.y - other.y) < 1;
    const neighbors = tiles.filter((other) => other.z === tile.z && overlapsRow(other));
    tile.left = neighbors.filter((other) => other.x === tile.x - 1);
    tile.right = neighbors.filter((other) => other.x === tile.x + 1);
    tile.above = tiles.filter((other) => other.z > tile.z && overlapsRow(other) && Math.abs(tile.x - other.x) < 1);
  }
  return tiles;
}

const occupied = (group) => group.some((tile) => tile.active);
export const isFree = (tile) => tile.active && !occupied(tile.above) && !(occupied(tile.left) && occupied(tile.right));

function shuffled(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function deal(tiles, random = Math.random, facePool) {
  const active = tiles.filter((tile) => tile.active);
  if (active.length % 2) return null;
  // Assign faces in a legal removal order. Failed attempts leave the original deal intact.
  for (let attempt = 0; attempt < 64; attempt++) {
    const order = [];
    while (order.length * 2 < active.length) {
      const [a, b] = shuffled(active.filter(isFree), random);
      if (!b) break;
      a.active = b.active = false;
      order.push([a, b]);
    }
    active.forEach((tile) => { tile.active = true; });
    if (order.length * 2 !== active.length) continue;
    const deck = shuffled(FACES.map((_, face) => face), random);
    const faces = facePool && shuffled(facePool, random);
    order.forEach(([a, b], index) => { a.face = b.face = faces?.[index] ?? deck[index % deck.length]; });
    return order;
  }
  return null;
}

export function findPair(tiles) {
  const seen = new Map();
  for (const tile of tiles) {
    if (!isFree(tile)) continue;
    if (seen.has(tile.face)) return [seen.get(tile.face), tile];
    seen.set(tile.face, tile);
  }
  return null;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.phase = 'ready';
    this.tick = 0;
    this.load(0);
  }

  load(index, reuseDeal = false) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    const tiles = buildBoard(LEVELS[index]);
    if (reuseDeal && index === this.level) {
      tiles.forEach((tile) => { tile.face = this.initialFaces[tile.id]; });
    } else {
      if (!deal(tiles, this.random)) return false;
      this.initialFaces = tiles.map((tile) => tile.face);
    }
    this.tiles = tiles;
    this.level = index;
    this.remaining = tiles.length;
    this.score = this.combo = this.elapsed = this.assists = 0;
    this.lastMatch = -Infinity;
    this.shuffles = RULES.shuffleLimit;
    this.selected = null;
    this.hintTiles = [];
    this.hintUntil = 0;
    this.history = [];
    this.events = [{ type: 'deal' }];
    return true;
  }

  selectLevel(index) {
    return this.phase === 'ready' && this.load(index);
  }

  start(index = this.level) {
    if (!this.load(index, true)) return false;
    this.phase = 'playing';
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed >= this.hintUntil) this.hintTiles = [];
    if (this.elapsed - this.lastMatch > RULES.comboWindow) this.combo = 0;
  }

  pick(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || !tile?.active) return false;
    if (!isFree(tile)) {
      this.events.push({ type: 'blocked', tile });
      return false;
    }
    if (tile === this.selected) {
      this.selected = null;
      this.events.push({ type: 'select', tile });
      return true;
    }
    const previous = this.selected;
    if (!previous || previous.face !== tile.face) {
      this.selected = tile;
      this.events.push({ type: previous ? 'mismatch' : 'select', tile, previous });
      return true;
    }
    this.history.push({ tiles: [previous, tile], score: this.score });
    previous.active = tile.active = false;
    this.remaining -= 2;
    this.selected = null;
    this.hintTiles = [];
    this.combo = this.elapsed - this.lastMatch <= RULES.comboWindow ? this.combo + 1 : 1;
    this.lastMatch = this.elapsed;
    const points = RULES.pairPoints + (this.combo - 1) * RULES.comboPoints;
    this.score += points;
    this.events.push({ type: 'match', tiles: [previous, tile], points, combo: this.combo });
    if (!this.remaining) this.phase = 'win';
    else if (!findPair(this.tiles)) this.phase = 'loss';
    return true;
  }

  hint() {
    if (this.phase !== 'playing') return false;
    const pair = findPair(this.tiles);
    if (!pair) return false;
    this.assists++;
    this.hintTiles = pair.map((tile) => tile.id);
    this.hintUntil = this.elapsed + RULES.hintDuration;
    this.events.push({ type: 'hint' });
    return true;
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.history.length) return false;
    const last = this.history.pop();
    last.tiles.forEach((tile) => { tile.active = true; });
    this.remaining += 2;
    this.score = last.score;
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.selected = null;
    this.hintTiles = [];
    this.phase = 'playing';
    this.events.push({ type: 'undo' });
    return true;
  }

  shuffle() {
    if (!['playing', 'loss'].includes(this.phase) || !this.shuffles) return false;
    const counts = new Map();
    for (const tile of this.tiles.filter((item) => item.active)) {
      counts.set(tile.face, (counts.get(tile.face) ?? 0) + 1);
    }
    const faces = [...counts].flatMap(([face, count]) => Array(count / 2).fill(face));
    if (!deal(this.tiles, this.random, faces)) return false;
    this.shuffles--;
    this.assists++;
    this.history = [];
    this.selected = null;
    this.hintTiles = [];
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.phase = 'playing';
    this.events.push({ type: 'shuffle' });
    return true;
  }

  action(type, value) {
    switch (type) {
      case 'start': return this.phase === 'ready' && this.start(value);
      case 'restart': return this.start();
      case 'pause': return this.transition('playing', 'paused');
      case 'resume': return this.transition('paused', 'playing');
      case 'next_level': return this.phase === 'win' && this.start(this.level + 1);
      case 'select_level': return this.selectLevel(value);
      case 'title':
        this.phase = 'ready';
        return this.load(this.level, true);
      case 'select_tile': return Number.isInteger(value) && this.pick(value);
      case 'hint': return this.hint();
      case 'undo': return this.undo();
      case 'shuffle': return this.shuffle();
      default: return false;
    }
  }

  transition(from, to) {
    if (this.phase !== from) return false;
    this.phase = to;
    this.events.push({ type: to });
    return true;
  }
}
