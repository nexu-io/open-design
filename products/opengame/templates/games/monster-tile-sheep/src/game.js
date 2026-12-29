import { ANIMALS, LAYERS, PITCH, STAGES, STREAK_LIMIT, TILE, TRAY_SIZE } from './config.js';

export function buildBoard(stage) {
  let seed = stage.seed;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const tiles = [];
  stage.masks.forEach((mask, layer) => {
    const [dx, dy] = LAYERS[layer];
    mask.split('/').forEach((row, y) => {
      [...row].forEach((cell, x) => {
        if (cell === '#') {
          tiles.push({ id: tiles.length, x: (x + dx) * PITCH, y: (y + dy) * PITCH,
            layer, kind: -1, removed: false, blocked: false, covers: [], above: 0 });
        }
      });
    });
  });
  for (const top of tiles) {
    for (const bottom of tiles) {
      if (top.layer <= bottom.layer) continue;
      if (Math.abs(top.x - bottom.x) >= TILE || Math.abs(top.y - bottom.y) >= TILE) continue;
      top.covers.push(bottom.id);
      bottom.above++;
      bottom.blocked = true;
    }
  }

  // Deal in legal pickup order so every authored board has a route with a clear tray.
  const pending = new Set(tiles);
  const above = tiles.map(tile => tile.above);
  const route = [];
  const firstKind = Math.floor(random() * stage.kinds);
  while (pending.size) {
    const kind = (firstKind + Math.floor(route.length / 3)) % stage.kinds;
    const open = [...pending].filter(tile => above[tile.id] === 0);
    const tile = open[Math.floor(random() * open.length)];
    tile.kind = kind;
    pending.delete(tile);
    route.push(tile.id);
    for (const id of tile.covers) above[id]--;
  }
  return { tiles, route };
}

export class Battle {
  constructor() {
    this.tick = 0;
    this.load(0);
    this.phase = 'ready';
  }

  load(index) {
    this.level = Number.isInteger(index) ? Math.max(0, Math.min(STAGES.length - 1, index)) : 0;
    this.stage = STAGES[this.level];
    this.tiles = buildBoard(this.stage).tiles;
    this.remaining = this.tiles.length;
    this.maxHp = Math.ceil(this.remaining / 3) * 12;
    this.hp = this.maxHp;
    this.tray = [];
    this.combo = 0;
    this.lastKind = -1;
    this.picksSinceMatch = 0;
    this.score = 0;
    this.matches = 0;
    this.phase = 'playing';
  }

  select(index) {
    if (this.phase !== 'ready' || !Number.isInteger(index) || !STAGES[index]) return false;
    this.load(index);
    this.phase = 'ready';
    return true;
  }

  step(dt) {
    if (this.phase === 'playing' && dt > 0) this.tick++;
  }

  pick(id) {
    const tile = this.tiles[id];
    if (this.phase !== 'playing' || !tile || tile.removed || tile.blocked) return null;
    tile.removed = true;
    for (const covered of tile.covers) {
      const lower = this.tiles[covered];
      lower.above--;
      lower.blocked = lower.above > 0;
    }
    this.tray.push(tile);
    this.remaining--;
    this.picksSinceMatch++;
    const matching = this.tray.filter(entry => entry.kind === tile.kind);
    const event = { tile, slots: [], damage: 0, points: 0, combo: 0 };

    if (matching.length === 3) {
      event.slots = this.tray.flatMap((entry, slot) => entry.kind === tile.kind ? [slot] : []);
      this.tray = this.tray.filter(entry => entry.kind !== tile.kind);
      const cleanMatch = this.picksSinceMatch <= 3 && this.lastKind !== tile.kind;
      this.combo = cleanMatch ? Math.min(STREAK_LIMIT, this.combo + 1) : 1;
      this.lastKind = tile.kind;
      this.picksSinceMatch = 0;
      this.matches++;
      event.combo = this.combo;
      event.damage = Math.min(this.hp, 12 + (this.combo - 1) * 2);
      event.points = 100 + (this.combo - 1) * 50;
      this.score += event.points;
      this.hp -= event.damage;
      if (this.hp === 0) this.phase = 'win';
    }

    if (this.tray.length === TRAY_SIZE) this.phase = 'loss';
    return event;
  }

  action(type, detail = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        this.load(detail.level ?? this.level);
        return true;
      case 'restart':
        this.load(this.level);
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
        if (this.phase !== 'win' || this.level === STAGES.length - 1) return false;
        this.load(this.level + 1);
        return true;
      case 'title':
        this.load(this.level);
        this.phase = 'ready';
        return true;
      case 'select':
        return this.select(detail.level);
      case 'pick':
      case 'tap':
        return this.pick(detail.id);
      default:
        return false;
    }
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, hp: this.hp, maxHp: this.maxHp,
      tray: this.tray.length, tiles: this.remaining, matches: this.matches, combo: this.combo, tick: this.tick };
  }
}

export function runSelfTests() {
  const check = (name, test, detail) => {
    try {
      const pass = Boolean(test());
      return [name, { pass, detail: pass ? detail : 'Observed state did not match the expected result.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  };
  const fresh = (level = 0) => {
    const battle = new Battle();
    battle.load(level);
    return battle;
  };

  return Object.fromEntries([
    check('stage composition', () => {
      let previousSize = 0;
      return STAGES.every(stage => {
        const { tiles } = buildBoard(stage);
        const larger = tiles.length > previousSize;
        previousSize = tiles.length;
        return larger && tiles.length % 3 === 0 && stage.kinds <= ANIMALS.length &&
          stage.masks.every(mask => mask.split('/').every(row => /^[.#]{5}$/.test(row))) &&
          ANIMALS.every((_, kind) => tiles.filter(tile => tile.kind === kind).length % 3 === 0);
      });
    }, 'All ten stages grow in size and contain complete animal triples.'),
    check('layer blocking', () => {
      const battle = fresh();
      const lower = battle.tiles.find(tile => tile.blocked);
      if (battle.pick(lower.id) || lower.removed) return false;
      const { route } = buildBoard(battle.stage);
      for (const id of route) {
        if (id === lower.id) break;
        battle.pick(id);
      }
      return !lower.blocked;
    }, 'Covering tiles block pickup until they have been removed.'),
    check('combo damage', () => {
      const battle = fresh();
      const { route } = buildBoard(battle.stage);
      const events = route.slice(0, 6).map(id => battle.pick(id));
      return battle.tray.length === 0 && battle.score === 250 && battle.hp === battle.maxHp - 26 &&
        events[2].damage === 12 && events[5].combo === 2;
    }, 'Two clean triples empty the tray and the second hit gains combo damage.'),
    check('tray overflow', () => {
      const battle = fresh(STAGES.length - 1);
      for (let index = 0; index < TRAY_SIZE; index++) {
        const candidate = battle.tiles.find(tile => !tile.removed && !tile.blocked &&
          battle.tray.filter(entry => entry.kind === tile.kind).length < 2);
        if (!candidate || !battle.pick(candidate.id)) return false;
      }
      return battle.phase === 'loss' && battle.getState().result === 'loss';
    }, 'Filling the tray without a triple loses the battle.'),
    check('campaign routes', () => STAGES.every((stage, index) => {
      const battle = fresh(index);
      for (const id of buildBoard(stage).route) {
        if (!battle.pick(id)) return false;
        if (battle.phase === 'win') return battle.getState().result === 'win';
      }
      return false;
    }), 'Every stage has a legal path to defeat its boss.'),
    check('phase and tick', () => {
      const battle = new Battle();
      if (!battle.select(2) || battle.getState().phase !== 'ready' || battle.getState().result !== null) return false;
      battle.action('start');
      battle.step(.016);
      battle.action('pause');
      battle.step(.016);
      if (battle.getStats().tick !== 1 || battle.getStats().tick !== 1) return false;
      battle.action('resume');
      battle.step(.016);
      battle.action('restart');
      return battle.getStats().tick === 2 && battle.getStats().level === 3 && battle.getStats().score === 0;
    }, 'Pause freezes the simulation and reading stats leaves the frame count unchanged.'),
    check('stage advance', () => {
      const battle = fresh();
      if (battle.action('next_level')) return false;
      for (const id of buildBoard(battle.stage).route) {
        battle.pick(id);
        if (battle.phase === 'win') break;
      }
      return battle.action('next_level') && battle.level === 1 && battle.phase === 'playing' &&
        battle.hp === battle.maxHp && battle.tray.length === 0;
    }, 'A win unlocks the next fight with a fresh board and tray.'),
  ]);
}
