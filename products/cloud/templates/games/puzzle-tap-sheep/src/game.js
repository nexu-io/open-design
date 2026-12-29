import { BOARD, RULES, STAGES, TRAY } from './config.js';

export function trayPosition(index) {
  return { x: TRAY.x + index * TRAY.pitch, y: TRAY.y };
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function buildStage(index) {
  const stage = STAGES[index];
  const random = seededRandom(5279 + index * 1087);
  const tiles = [];
  for (const [layer, [offsetX, offsetY, rows]] of stage.layers.entries()) {
    const columns = Math.max(...rows.map(row => row.length));
    for (const [y, row] of rows.entries()) {
      for (const [x, cell] of Array.from(row).entries()) {
        if (cell !== '#') continue;
        tiles.push({
          id: tiles.length, layer, kind: -1,
          x: BOARD.x + (x * 2 - columns + 1 + offsetX) * BOARD.pitch,
          y: BOARD.y + (y * 2 - rows.length + 1 + offsetY) * BOARD.pitch,
          blockers: [],
        });
      }
    }
  }
  if (tiles.length % RULES.matchSize) throw new Error('Stage requires complete triples.');
  for (const tile of tiles) {
    tile.blockers = tiles.filter(other => other.layer > tile.layer &&
      Math.abs(other.x - tile.x) < BOARD.width && Math.abs(other.y - tile.y) < BOARD.height)
      .map(other => other.id);
  }

  // Give symbols to a legal removal route so the authored layouts always have a solution.
  const pending = new Set(tiles.map(tile => tile.id));
  const route = [];
  while (pending.size) {
    const exposed = tiles.filter(tile => pending.has(tile.id) &&
      tile.blockers.every(id => !pending.has(id)));
    const tile = exposed[Math.floor(random() * exposed.length)];
    route.push(tile.id);
    pending.delete(tile.id);
  }
  const symbols = Array.from({ length: stage.kinds }, (_, kind) => kind);
  for (let index = symbols.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [symbols[index], symbols[swap]] = [symbols[swap], symbols[index]];
  }
  let group = 0;
  let cursor = 0;
  while (cursor < route.length) {
    const width = Math.min(stage.weave, (route.length - cursor) / RULES.matchSize);
    for (let copy = 0; copy < RULES.matchSize; copy++) {
      for (let entry = 0; entry < width; entry++) {
        tiles[route[cursor++]].kind = symbols[(group + entry) % symbols.length];
      }
    }
    group += width;
  }
  return { tiles, route };
}

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.phase = phase;
    this.tiles = buildStage(index).tiles;
    this.active = new Set(this.tiles.map(tile => tile.id));
    this.tray = [];
    this.score = 0;
    this.moves = 0;
    this.matches = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.lastMatch = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.events = [];
  }

  get stats() {
    return {
      score: this.score, tick: this.tick, level: this.index + 1, moves: this.moves,
      matches: this.matches, combo: this.streak, bestCombo: this.bestStreak,
      remaining: this.active.size, tray: this.tray.length, elapsed: this.elapsed,
    };
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.elapsed += Math.min(dt, RULES.maxStep);
    this.tick++;
  }

  available(tile) {
    return Boolean(tile && this.active.has(tile.id) &&
      tile.blockers.every(id => !this.active.has(id)));
  }

  tileAt(x, y) {
    return this.tiles.findLast(tile => this.active.has(tile.id) &&
      Math.abs(tile.x - x) <= BOARD.width / 2 &&
      y >= tile.y - BOARD.height / 2 && y <= tile.y + BOARD.height / 2 + 5);
  }

  pick(id) {
    if (this.phase !== 'playing' || !this.active.has(id)) return false;
    const tile = this.tiles[id];
    if (!this.available(tile)) {
      this.events.push({ type: 'blocked', tile });
      return false;
    }

    this.active.delete(id);
    const slot = this.tray.length;
    this.tray.push(tile);
    this.moves++;
    this.score += RULES.pickPoints;
    this.events.push({ type: 'pick', tile, slot });

    const matching = this.tray.filter(item => item.kind === tile.kind);
    if (matching.length === RULES.matchSize) {
      const entries = matching.map(item => ({ tile: item, slot: this.tray.indexOf(item) }));
      const previous = this.tray;
      this.tray = previous.filter(item => item.kind !== tile.kind);
      this.streak = this.moves - this.lastMatch <= RULES.matchSize ? this.streak + 1 : 1;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      this.lastMatch = this.moves;
      this.matches++;
      const points = RULES.matchPoints + (this.streak - 1) * RULES.streakPoints;
      this.score += points;
      this.events.push({ type: 'match', entries, previous, points, streak: this.streak });
    } else if (this.moves - this.lastMatch >= RULES.matchSize) {
      this.streak = 0;
    }

    if (!this.active.size && !this.tray.length) {
      this.phase = 'victory';
      this.score += RULES.stagePoints;
    } else if (this.tray.length >= RULES.traySize) {
      this.phase = 'gameover';
    }
    if (this.phase !== 'playing') this.events.push({ type: this.phase });
    return true;
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new Game();
  const checks = { initial: check(game.phase === 'title' && !game.tray.length, 'Fresh games open with an empty tray.') };
  game.load(0);
  const buried = game.tiles.find(tile => tile.blockers.length);
  const front = game.tiles.find(tile => game.available(tile));
  checks.overlap = check(!game.pick(buried.id) && game.pick(front.id) &&
    game.active.has(buried.id), 'Overlaps prevent pickup; exposed tiles can move.');
  game.load(0);
  const route = buildStage(0).route;
  for (const id of route.slice(0, 3)) game.pick(id);
  checks.triple = check(!game.tray.length && game.score === 120 && game.matches === 1,
    'Three of a kind clear from the tray and award points.');
  for (const id of route.slice(3, 6)) game.pick(id);
  checks.combo = check(game.streak === 2 && game.score === 270, 'Back-to-back triples increase the match award.');
  game.load(0);
  game.step(0.1);
  game.phase = 'paused';
  game.step(0.1);
  checks.clock = check(game.stats.tick === 1 && game.stats.elapsed === RULES.maxStep,
    'The simulation clamps long frames and stops while paused.');
  game.load(STAGES.length - 1);
  while (game.phase === 'playing') {
    const risky = game.tiles.find(tile => game.available(tile) &&
      game.tray.filter(item => item.kind === tile.kind).length < 2);
    if (!risky) break;
    game.pick(risky.id);
  }
  checks.fullTray = check(game.phase === 'gameover' && game.tray.length === RULES.traySize,
    'Seven occupied slots cause a loss after triple resolution.');
  const solved = STAGES.every((_, index) => {
    game.load(index);
    return buildStage(index).route.every(id => game.pick(id)) && game.phase === 'victory';
  });
  checks.stages = check(solved, 'A legal pickup route clears every stage.');
  return checks;
}
