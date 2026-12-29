import { BOOSTERS, LEVELS, MATCH_POINTS, PILE_SLOTS, TRAY_SIZE, TYPES } from './config.js';

const layerOrder = [
  [7, 6, 8, 2, 12, 1, 3, 11, 13, 5, 9, 0, 4, 10, 14],
  [7, 6, 8, 12, 2, 1, 3, 11, 13, 5, 9, 0, 4, 10, 14],
  [7, 6, 8, 2, 12, 1, 3, 11, 13, 5, 9, 0, 4, 10, 14],
];

export const publicPhase = {
  title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss',
};

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.round = (this.round ?? 0) + 1;
    this.phase = phase;
    const level = LEVELS[index];
    this.seed = level.seed;
    this.elapsed = 0;
    this.tick = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.matched = 0;
    this.lastMatch = -Infinity;
    this.selected = null;
    this.tray = [];
    this.events = [];
    this.boosters = { ...BOOSTERS };
    this.previousCatch = null;
    this.pile = [];
    for (const [layer, count] of level.layers.entries()) {
      for (let column = 0; column < count; column++) {
        const id = this.pile.length;
        const slot = layerOrder[layer][column];
        const [x, z] = PILE_SLOTS[slot];
        this.pile.push({
          id, type: level.mix[id], slot, layer,
          x: x + (this.random() - .5) * .22,
          z: z + (this.random() - .5) * .22,
          angle: (this.random() - .5) * .65,
        });
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.tick++;
  }

  exposed() {
    const tops = new Map();
    for (const piece of this.pile) tops.set(piece.slot, piece);
    return [...tops.values()];
  }

  pick(id) {
    const piece = this.exposed().find(item => item.id === id);
    if (!piece) return false;
    this.previousCatch = {
      pile: this.pile.slice(), tray: this.tray.slice(),
      score: this.score, matched: this.matched, combo: this.combo,
      bestCombo: this.bestCombo, lastMatch: this.lastMatch, selected: this.selected,
    };
    this.pile = this.pile.filter(item => item !== piece);
    this.selected = piece;
    this.score += 10;
    this.tray.push(piece);
    this.events.push({ kind: 'pick', piece, slot: this.tray.length - 1 });
    if (this.tray.filter(item => item.type === piece.type).length === 3) {
      this.match(piece.type);
    }
    this.finish();
    return true;
  }

  match(type) {
    const slots = this.tray.flatMap((piece, index) => piece.type === type ? [index] : []);
    this.tray = this.tray.filter(piece => piece.type !== type);
    this.combo = this.elapsed - this.lastMatch <= 5 ? this.combo + 1 : 1;
    this.lastMatch = this.elapsed;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const points = MATCH_POINTS + Math.min(4, this.combo - 1) * 50;
    this.score += points;
    this.matched++;
    this.events.push({ kind: 'match', type, slots, points, combo: this.combo });
  }

  finish() {
    if (!this.pile.length && !this.tray.length) this.phase = 'victory';
    else if (this.tray.length >= TRAY_SIZE) this.phase = 'gameover';
    else return;
    this.events.push({ kind: this.phase });
  }

  canUse(kind) {
    if (this.phase !== 'playing' || !this.boosters[kind]) return false;
    if (kind === 'undo') return Boolean(this.previousCatch);
    if (kind === 'shuffle') return new Set(this.pile.map(piece => piece.type)).size > 1;
    return kind === 'magnet' && this.pile.length > 0;
  }

  use(kind) {
    if (!this.canUse(kind)) return false;
    this.boosters[kind]--;
    if (kind === 'undo') {
      Object.assign(this, this.previousCatch);
    } else if (kind === 'shuffle') {
      const types = this.pile.map(piece => piece.type);
      for (let i = types.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [types[i], types[j]] = [types[j], types[i]];
      }
      if (types.every((type, i) => type === this.pile[i].type)) {
        const other = types.findIndex(type => type !== types[0]);
        [types[0], types[other]] = [types[other], types[0]];
      }
      this.pile = this.pile.map((piece, i) => ({ ...piece, type: types[i] }));
    } else {
      const candidates = this.tray.length ? this.tray : this.exposed();
      const type = candidates.reduce((best, piece) => {
        const count = this.tray.filter(item => item.type === piece.type).length;
        return count > best.count ? { type: piece.type, count } : best;
      }, { type: candidates[0].type, count: -1 }).type;
      const taken = this.pile.filter(piece => piece.type === type).slice(-(
        3 - this.tray.filter(piece => piece.type === type).length
      ));
      const ids = new Set(taken.map(piece => piece.id));
      this.pile = this.pile.filter(piece => !ids.has(piece.id));
      this.tray.push(...taken);
      this.score += taken.length * 10;
      this.match(type);
    }
    this.previousCatch = null;
    this.events.push({ kind });
    if (kind === 'magnet') this.finish();
    return true;
  }

  action(action) {
    if (typeof action === 'string') action = { type: action };
    const type = action?.type;
    if (type === 'start' && this.phase === 'title') this.load(this.index);
    else if (type === 'restart') this.load(this.index);
    else if (type === 'menu') this.load(this.index, 'title');
    else if (type === 'select_level' && this.phase === 'title' &&
      Number.isInteger(action.level) && LEVELS[action.level - 1]) this.load(action.level - 1, 'title');
    else if (type === 'pause' && this.phase === 'playing') this.phase = 'paused';
    else if (type === 'resume' && this.phase === 'paused') this.phase = 'playing';
    else if (type === 'next_level' && this.phase === 'victory' && LEVELS[this.index + 1]) this.load(this.index + 1);
    else if (this.phase === 'playing' && (type === 'pick' || type === 'tap')) {
      return this.pick(action.id ?? this.exposed()[action.index]?.id);
    } else if (this.phase === 'playing' && (type === 'booster' || Object.hasOwn(BOOSTERS, type))) {
      return this.use(type === 'booster' ? action.name : type);
    } else return false;
    return true;
  }

  state() {
    const phase = publicPhase[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.selected?.x ?? 0, z: this.selected?.z ?? 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, matches: this.matched,
      remaining: this.pile.length, tray: this.tray.length, combo: this.combo, bestCombo: this.bestCombo,
      undo: this.boosters.undo, shuffle: this.boosters.shuffle, magnet: this.boosters.magnet,
    };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: detail + ' · ' + error.message }; }
  };
  const testGame = () => {
    const game = new Game();
    game.action('start');
    return game;
  };
  const fixture = (game, types) => {
    game.pile = [...types].map((type, id) => ({ type, id, x: 0, z: 0, slot: id, layer: 0 }));
    return game;
  };
  return {
    stageRecipes: check('All ten recipes fill their layers and contain complete trios.', () => LEVELS.every(level =>
      level.layers.every((count, i) => count <= layerOrder[i].length && (!i || count <= level.layers[i - 1])) &&
      level.layers.reduce((sum, count) => sum + count, 0) === level.mix.length &&
      [...new Set(level.mix)].every(type => Object.hasOwn(TYPES, type) && level.mix.split(type).length % 3 === 1))),
    simulationClock: check('Only a playing simulation step advances the tick.', () => {
      const game = testGame();
      game.step(.016);
      game.stats();
      game.action('pause');
      game.step(.016);
      const paused = game.state().phase === 'paused' && game.stats().tick === 1;
      game.action('resume');
      game.step(.016);
      return paused && game.stats().tick === 2;
    }),
    buriedPieces: check('A buried piece becomes selectable after its cover is caught.', () => {
      const game = testGame();
      const top = game.pile.at(-1);
      const bottom = game.pile.find(piece => piece.slot === top.slot);
      return !game.action({ type: 'pick', id: bottom.id }) && game.action({ type: 'pick', id: top.id }) &&
        game.exposed().some(piece => piece.id === bottom.id);
    }),
    triplesAndAdvance: check('A trio clears the tray, scores points and advances a completed round.', () => {
      const game = fixture(testGame(), 'OOO');
      [0, 1, 2].forEach(id => game.action({ type: 'pick', id }));
      return game.matched === 1 && game.score === 180 && game.state().result === 'win' &&
        game.action('next_level') && game.state().phase === 'playing' && game.stats().level === 2;
    }),
    fullTray: check('Seven unmatched catches end the round and restart clears the tray.', () => {
      const game = fixture(testGame(), 'OLMPYBC');
      for (let id = 0; id < TRAY_SIZE; id++) game.action({ type: 'pick', id });
      return game.state().result === 'loss' && game.action('restart') && game.tray.length === 0;
    }),
    undoAndShuffle: check('Undo restores the catch and shuffle preserves the remaining inventory.', () => {
      const game = fixture(testGame(), 'OOOLLL');
      game.action({ type: 'pick', id: 0 });
      const undone = game.action('undo') && game.tray.length === 0 && game.score === 0 && game.boosters.undo === 1;
      const before = game.pile.map(piece => piece.type).join('');
      return undone && game.action('shuffle') && game.boosters.shuffle === 1 &&
        game.pile.map(piece => piece.type).join('') !== before &&
        game.pile.map(piece => piece.type).sort().join('') === [...before].sort().join('');
    }),
    magnet: check('Magnet completes a partial trio and consumes one charge.', () => {
      const game = fixture(testGame(), 'OLOLOL');
      game.action({ type: 'pick', id: 0 });
      return game.action('magnet') && game.tray.length === 0 && game.pile.length === 3 &&
        game.matched === 1 && game.boosters.magnet === 0 && game.pile.every(piece => piece.type === 'L');
    }),
  };
}
