import { LEVELS, RULES, SPECIES } from './config.js';

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeBoard(level) {
  const random = randomFrom(level.seed);
  const size = Math.max(...level.groups.map(wave => wave.length)) * RULES.matchSize;
  const piles = Array.from({ length: size }, () => []);
  const pieces = [];

  level.groups.forEach((wave, depth) => {
    const shuffled = Array.from({ length: size }, (_, index) => index);
    for (let index = size - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
    }
    wave.forEach((kind, group) => {
      for (let copy = 0; copy < RULES.matchSize; copy++) {
        const cell = shuffled[group * RULES.matchSize + copy];
        const piece = {
          id: pieces.length + 1, kind, cell, depth, taken: false,
          lean: (random() - .5) * 1.1,
          turn: (random() - .5) * 1.6,
        };
        piles[cell].push(piece);
        pieces.push(piece);
      }
    });
  });
  return { pieces, piles };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level, phase = 'playing') {
    this.level = level;
    const stage = LEVELS[level];
    Object.assign(this, makeBoard(stage));
    this.phase = phase;
    this.time = stage.seconds;
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.matched = 0;
    this.total = this.pieces.length / RULES.matchSize;
    this.lastMatch = -Infinity;
    this.tray = [];
    this.events = [];
  }

  top(pile) {
    return pile.find(piece => !piece.taken);
  }

  collect(id) {
    if (this.phase !== 'playing') return false;
    const piece = this.pieces[id - 1];
    if (!piece || piece.taken || this.top(this.piles[piece.cell]) !== piece) return false;
    piece.taken = true;
    this.tray.push(piece);
    this.events.push({ type: 'collect', piece, slot: this.tray.length - 1 });
    if (this.tray.filter(item => item.kind === piece.kind).length === RULES.matchSize) {
      const slots = this.tray.flatMap((item, index) => item.kind === piece.kind ? [index] : []);
      this.tray = this.tray.filter(item => item.kind !== piece.kind);
      this.combo = this.elapsed - this.lastMatch <= RULES.comboWindow
        ? Math.min(RULES.maxCombo, this.combo + 1) : 1;
      this.lastMatch = this.elapsed;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = RULES.matchPoints + (this.combo - 1) * RULES.comboPoints;
      this.score += points;
      this.matched++;
      this.events.push({ type: 'match', kind: piece.kind, slots, points, combo: this.combo });
    }
    if (this.matched === this.total) {
      this.score += Math.ceil(this.time) * 10;
      this.finish('victory');
    } else if (this.tray.length >= RULES.traySize) {
      this.finish('gameover', 'tray');
    }
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    if (this.elapsed - this.lastMatch > RULES.comboWindow) this.combo = 0;
    if (!this.time) this.finish('gameover', 'time');
  }

  finish(phase, reason) {
    this.phase = phase;
    this.events.push({ type: phase, reason });
  }

  stars() {
    if (this.phase !== 'victory') return 0;
    return 1 + Number(this.bestCombo >= 2) + Number(this.bestCombo >= 3);
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, time: this.time,
      remaining: this.total - this.matched, matches: this.matched, combo: this.combo,
      bestCombo: this.bestCombo, stars: this.stars(), tray: this.tray.length,
    };
  }

  action(action, value) {
    switch (action) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset(Number.isInteger(value) && LEVELS[value] ? value : this.level);
        return true;
      case 'restart':
        this.reset(this.level);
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
        if (this.phase !== 'victory' || !LEVELS[this.level + 1]) return false;
        this.reset(this.level + 1);
        return true;
      case 'select_level':
        if (this.phase !== 'title' || !Number.isInteger(value) || !LEVELS[value]) return false;
        this.reset(value, 'title');
        return true;
      case 'title':
        this.reset(this.level, 'title');
        return true;
      case 'collect':
        return Number.isInteger(value) && this.collect(value);
      default:
        return false;
    }
  }
}

export function selfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }
  const solveGroup = (game, depth, kind) => {
    game.pieces.filter(piece => piece.depth === depth && piece.kind === kind && !piece.taken)
      .slice(0, RULES.matchSize).forEach(piece => game.collect(piece.id));
  };
  check('allStagesSolvable', 'Each of the ten boards clears in its authored depth order.', () =>
    LEVELS.every((level, index) => {
      const game = new Game();
      game.reset(index);
      level.groups.forEach((wave, depth) => wave.forEach(kind => solveGroup(game, depth, kind)));
      return game.phase === 'victory' && game.tray.length === 0 && game.matched === game.total;
    }));
  check('stackProtection', 'Covered creatures and repeat picks leave the tray untouched.', () => {
    const game = new Game();
    game.action('start');
    const pile = game.piles.find(items => items.length > 1);
    return !game.collect(pile[1].id) && game.collect(pile[0].id)
      && !game.collect(pile[0].id) && game.tray.length === 1 && game.top(pile) === pile[1];
  });
  check('comboScoring', 'Fast triples chain; the chain expires after its time window.', () => {
    const game = new Game();
    game.action('start');
    solveGroup(game, 0, 'clown');
    game.step(1);
    solveGroup(game, 0, 'tang');
    const chained = game.combo === 2 && game.score === 250 && game.tray.length === 0;
    game.step(RULES.comboWindow + 1);
    return chained && game.combo === 0 && game.bestCombo === 2;
  });
  check('fullTray', 'Seven unpaired picks end the round.', () => {
    const game = new Game();
    game.action('start');
    for (const kind of ['clown', 'tang', 'puffer']) {
      game.pieces.filter(piece => piece.depth === 0 && piece.kind === kind).slice(0, 2)
        .forEach(piece => game.collect(piece.id));
    }
    const pick = game.piles.map(pile => game.top(pile)).find(piece => piece?.kind === 'octo');
    return game.collect(pick.id) && game.phase === 'gameover' && game.events.at(-1).reason === 'tray';
  });
  check('clockAndPause', 'Only live steps advance the clock and tick; timeout loses the round.', () => {
    const game = new Game();
    game.action('start');
    game.step(1);
    game.action('pause');
    const before = game.stats();
    game.step(3);
    const after = game.stats();
    game.action('resume');
    game.step(game.time);
    return before.tick === after.tick && before.time === after.time && game.tick === 2
      && game.phase === 'gameover' && game.events.at(-1).reason === 'time';
  });
  check('stageActions', 'Victory advances a level and restart resets its score and pieces.', () => {
    const game = new Game();
    game.action('start');
    LEVELS[0].groups.forEach((wave, depth) => wave.forEach(kind => solveGroup(game, depth, kind)));
    return game.stars() === 3 && game.action('next_level') && game.level === 1
      && game.action('restart') && game.phase === 'playing' && game.score === 0
      && game.pieces.every(piece => SPECIES[piece.kind] && !piece.taken);
  });
  return results;
}
