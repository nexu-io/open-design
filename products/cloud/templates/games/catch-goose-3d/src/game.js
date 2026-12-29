import { FLIGHT_TIME, MATCH_TIME, STAGES, TRAY_SIZE, makePile, randomFrom, shuffled } from './config.js';

export class Game {
  constructor() {
    this.events = [];
    this.state = 'title';
    this.selected = 1;
    this.reset(1);
  }

  reset(level) {
    this.level = level;
    this.score = 0;
    this.matches = 0;
    this.combo = 0;
    this.lastMatch = -Infinity;
    this.time = 0;
    this.pile = makePile(level);
    this.total = this.pile.length;
    this.tray = [];
    this.pending = null;
    this.power = { undo: 2, shuffle: 2, magnet: 1 };
    this.random = randomFrom(STAGES[level - 1].seed + 252);
    this.events.push({ type: 'board' });
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  setState(state) {
    this.state = state;
    this.emit('state');
  }

  start(level = this.selected) {
    if (!Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
    this.selected = level;
    this.reset(level);
    this.setState('playing');
    return true;
  }

  select(direction) {
    if (this.state !== 'title') return false;
    this.selected = (this.selected - 1 + direction + STAGES.length) % STAGES.length + 1;
    this.reset(this.selected);
    this.emit('select');
    return true;
  }

  pick(id) {
    if (this.state !== 'playing' || this.pending) return false;
    const item = this.pile.find(candidate => candidate.id === id);
    if (!item) return false;
    return this.collect([item]);
  }

  collect(items, fallbackSlot = 0) {
    const incoming = new Set(items.map(item => item.id));
    this.pile = this.pile.filter(item => !incoming.has(item.id));
    this.pending = { items, remaining: FLIGHT_TIME };
    this.emit('collect', {
      items: items.map((item, index) => {
        const slot = this.tray.length + index;
        return { id: item.id, slot: slot < TRAY_SIZE ? slot : fallbackSlot };
      }),
    });
    return true;
  }

  undo() {
    if (!this.power.undo || !this.tray.length) return false;
    const item = this.tray.pop();
    // Return the item above whatever now occupies its original column.
    item.level = Math.max(-1, ...this.pile.filter(other => other.cell === item.cell).map(other => other.level)) + 1;
    this.pile.push(item);
    this.power.undo--;
    this.pending = { remaining: FLIGHT_TIME };
    this.emit('undo', { item });
    return true;
  }

  shuffle() {
    if (!this.power.shuffle || this.pile.length < 2) return false;
    const reordered = shuffled(this.pile, this.random);
    const positions = this.pile.map(({ cell, x, z, level, angle, tilt }) => ({ cell, x, z, level, angle, tilt }));
    if (reordered.every((item, index) => this.pile[index] === item)) reordered.push(reordered.shift());
    reordered.forEach((item, index) => Object.assign(item, positions[index]));
    this.power.shuffle--;
    this.pending = { remaining: FLIGHT_TIME };
    this.emit('shuffle');
    return true;
  }

  magnet() {
    if (!this.power.magnet || !this.pile.length) return false;
    const top = [...this.pile].sort((a, b) => b.level - a.level);
    const options = [...new Set([...this.tray, ...top].map(item => item.type))];
    const counts = new Map(options.map(type => [type, this.tray.filter(item => item.type === type).length]));
    const type = options.sort((a, b) => counts.get(b) - counts.get(a))
      .find(candidate => top.filter(item => item.type === candidate).length >= 3 - counts.get(candidate));
    if (!type) return false;
    this.power.magnet--;
    this.emit('magnet');
    const fallbackSlot = Math.max(0, this.tray.findIndex(item => item.type === type));
    return this.collect(top.filter(item => item.type === type).slice(0, 3 - counts.get(type)), fallbackSlot);
  }

  tick(dt) {
    if (this.state !== 'playing') return;
    this.time += dt;
    if (!this.pending) return;
    this.pending.remaining -= dt;
    if (this.pending.remaining > 0) return;
    const { items } = this.pending;
    this.pending = null;
    if (items) {
      this.tray.push(...items);
      const matching = this.tray.filter(item => item.type === items[0].type);
      if (matching.length === 3) {
        const slots = matching.map(item => Math.min(TRAY_SIZE - 1, this.tray.indexOf(item)));
        this.tray = this.tray.filter(item => item.type !== items[0].type);
        this.combo = this.time - this.lastMatch < 3.2 ? this.combo + 1 : 1;
        this.lastMatch = this.time;
        const points = 120 + 30 * Math.min(this.combo - 1, 4);
        this.score += points;
        this.matches++;
        this.pending = { remaining: MATCH_TIME };
        this.emit('match', { ids: matching.map(item => item.id), slots, points, combo: this.combo });
        return;
      }
      this.emit('land');
    }
    if (!this.pile.length && !this.tray.length) this.setState('victory');
    else if (this.tray.length >= TRAY_SIZE) this.setState('gameover');
    else this.emit('ready');
  }

  action(action, ...args) {
    switch (action) {
      case 'start': return this.start(args[0]);
      case 'restart': return this.start(this.level);
      case 'pause':
        if (this.state !== 'playing') return false;
        this.setState('paused');
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.setState('playing');
        return true;
      case 'next_level':
        return this.state === 'victory' && this.level < STAGES.length && this.start(this.level + 1);
      case 'title':
        this.reset(this.selected);
        this.setState('title');
        return true;
      case 'previous_stage': return this.select(-1);
      case 'select_next_stage': return this.select(1);
      case 'pick':
      case 'tap': return this.pick(Number(args[0]));
      case 'undo':
      case 'shuffle':
      case 'magnet': return this.state === 'playing' && !this.pending && this[action]();
      default: return false;
    }
  }

  stats() {
    return {
      level: this.level, score: this.score, matches: this.matches, combo: this.combo,
      remaining: this.pile.length, total: this.total, tray: Math.min(this.tray.length, TRAY_SIZE),
      undo: this.power.undo, shuffle: this.power.shuffle, magnet: this.power.magnet,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  const fresh = (level = 1) => {
    const game = new Game();
    game.start(level);
    return game;
  };
  const settle = game => { game.tick(FLIGHT_TIME + .01); game.tick(MATCH_TIME + .01); };
  check('stage_decks', 'Eight escalating decks with complete triples, unique IDs and a clearable layer order.', () => {
    let previous = 0;
    return STAGES.length === 8 && STAGES.every((_, index) => {
      const game = fresh(index + 1);
      const deck = [...game.pile].sort((a, b) => b.level - a.level);
      if (deck.length <= previous || new Set(deck.map(item => item.id)).size !== deck.length) return false;
      previous = deck.length;
      for (const layer of new Set(deck.map(item => item.level))) {
        for (const type of new Set(deck.filter(item => item.level === layer).map(item => item.type))) {
          const triple = deck.filter(item => item.level === layer && item.type === type);
          if (triple.length % 3) return false;
          for (const item of triple) {
            if (!game.pick(item.id)) return false;
            settle(game);
          }
        }
      }
      return game.state === 'victory';
    });
  });
  check('triple_score', 'Three matching picks clear the tray and earn points once.', () => {
    const game = fresh();
    const apples = game.pile.filter(item => item.type === 'apple');
    for (const item of apples) { game.pick(item.id); settle(game); }
    return game.score === 120 && game.tray.length === 0 && game.matches === 1;
  });
  check('tray_limit', 'Seven unmatched objects fill the tray and end the stage.', () => {
    const game = fresh(8);
    const unique = new Map(game.pile.map(item => [item.type, item.id]));
    for (const id of [...unique.values()].slice(0, 7)) { game.pick(id); settle(game); }
    return game.state === 'gameover' && game.tray.length === 7;
  });
  check('undo_shuffle', 'Undo restores the last object and shuffle preserves every remaining ID.', () => {
    const game = fresh();
    const pick = game.pile[0].id;
    game.pick(pick);
    settle(game);
    if (!game.action('undo') || game.tray.length || !game.pile.some(item => item.id === pick)) return false;
    settle(game);
    const positions = new Map(game.pile.map(item => [item.id, item.cell]));
    return game.action('shuffle') && game.pile.every(item => positions.has(item.id))
      && game.pile.some(item => positions.get(item.id) !== item.cell) && game.power.undo === 1 && game.power.shuffle === 1;
  });
  check('magnet_save', 'Magnet completes an existing match with one free slot and uses one charge.', () => {
    const game = fresh();
    for (const type of STAGES[0].layers[0]) {
      game.pick(game.pile.find(item => item.type === type).id);
      settle(game);
    }
    if (!game.action('magnet')) return false;
    settle(game);
    return game.matches === 1 && game.power.magnet === 0 && game.tray.length === 5 && game.state === 'playing';
  });
  check('lifecycle', 'Pause freezes a pick, resume lands it, and restart resets play.', () => {
    const game = fresh();
    game.pick(game.pile[0].id);
    game.action('pause');
    settle(game);
    if (game.tray.length || !game.pending) return false;
    game.action('resume');
    settle(game);
    return game.tray.length === 1 && game.action('restart') && game.state === 'playing' && game.tray.length === 0;
  });
  return checks;
}
