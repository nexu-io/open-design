import { LEVELS, RULES } from './config.js';

export class YarnGame {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.pattern = LEVELS[level];
    this.phase = phase;
    this.depths = this.pattern.lanes.map(() => 0);
    this.total = this.pattern.lanes.reduce((sum, lane) => sum + lane.length, 0);
    this.tray = [];
    this.nextSpool = 0;
    this.spools = Array.from({ length: RULES.bays }, () => this.takeSpool());
    this.pulled = 0;
    this.wound = 0;
    this.completed = 0;
    this.score = 0;
    this.combo = 0;
    this.seconds = 0;
    this.events = [];
  }

  takeSpool() {
    const color = this.pattern.spools[this.nextSpool];
    if (!color) return null;
    this.nextSpool += 1;
    return { color, turns: 0 };
  }

  exposed(lane) {
    return this.pattern.lanes[lane]?.[this.depths[lane]];
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.seconds += dt;
    this.tick += 1;
  }

  action(type, value) {
    switch (type) {
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(value) || !LEVELS[value]) return false;
        this.load(value, 'title');
        return true;
      case 'start':
        if (this.phase !== 'title') return false;
        this.load(this.level);
        return true;
      case 'restart':
        this.load(this.level);
        return true;
      case 'title':
        this.load(this.level, 'title');
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.load(this.level + 1);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'pull':
        return this.pull(value);
      case 'spool':
        if (this.phase !== 'playing' || !Number.isInteger(value) || !this.spools[value]) return false;
        return this.pull(this.depths.findIndex((_, lane) => this.exposed(lane) === this.spools[value].color));
      default:
        return false;
    }
  }

  pull(lane) {
    if (this.phase !== 'playing' || !Number.isInteger(lane)) return false;
    const color = this.exposed(lane);
    if (!color) return false;
    const strand = { color, lane, depth: this.depths[lane] };
    this.depths[lane] += 1;
    this.pulled += 1;
    this.events.push({ type: 'pull', ...strand });

    const matchingBay = this.spools.findIndex(spool => spool?.color === color);
    if (matchingBay < 0) {
      this.combo = 0;
      this.events.push({ type: 'park', ...strand, slot: this.tray.length });
      this.tray.push(color);
    } else {
      this.combo += 1;
      this.wind(matchingBay, strand);
    }

    if (this.pulled === this.total && this.wound === this.total) {
      this.phase = 'victory';
      this.score += 300;
      this.events.push({ type: 'win' });
    } else if (this.tray.length >= RULES.tray) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
    return true;
  }

  wind(bay, source) {
    let spool = this.spools[bay];
    this.addTurn(bay, spool, source);
    while (spool.turns === RULES.turns) {
      this.completed += 1;
      this.score += 100;
      this.events.push({ type: 'complete', bay, color: spool.color, combo: this.combo });
      spool = this.takeSpool();
      this.spools[bay] = spool;
      if (!spool) return;

      let slot = this.tray.indexOf(spool.color);
      while (slot !== -1 && spool.turns < RULES.turns) {
        this.tray.splice(slot, 1);
        this.addTurn(bay, spool, { slot });
        slot = this.tray.indexOf(spool.color);
      }
    }
  }

  addTurn(bay, spool, source) {
    spool.turns += 1;
    this.wound += 1;
    const points = 25 + 5 * Math.min(8, Math.max(0, this.combo - 1));
    this.score += points;
    this.events.push({ type: 'wind', bay, color: spool.color, points, ...source });
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('stageInventory', 'Each pattern has exactly three strands for every queued spool.', () =>
    LEVELS.every(({ lanes, spools }) => [...new Set(lanes.join('') + spools)].every(color =>
      Array.from(lanes.join('')).filter(thread => thread === color).length ===
      Array.from(spools).filter(spool => spool === color).length * RULES.turns)));
  check('allStagesSolvable', 'Each of the ten editable patterns has a verified winning sequence.', () =>
    LEVELS.every(({ solution }, level) => {
      const game = new YarnGame();
      game.load(level);
      return [...solution].every(lane => game.action('pull', Number(lane))) &&
        game.phase === 'victory' && game.tray.length === 0 && game.wound === game.total;
    }));
  check('trayWindsOnMatch', 'A stored strand winds when its spool enters the rack.', () => {
    const game = new YarnGame();
    game.action('start');
    [0, 0, 1, 2].forEach(lane => game.pull(lane));
    return game.tray.length === 0 && game.spools[0].color === 't' && game.spools[0].turns === 1;
  });
  check('fullTrayEndsRound', 'Four unmatched strands jam the tray. Restart clears it.', () => {
    const game = new YarnGame();
    game.action('start');
    [0, 0, 0, 3, 3, 3].forEach(lane => game.pull(lane));
    const jammed = game.phase === 'gameover' && game.tray.length === RULES.tray;
    game.action('restart');
    return jammed && game.phase === 'playing' && game.tray.length === 0 && game.score === 0;
  });
  check('pauseFreezesSimulation', 'Only playing steps advance time, and paused input leaves the board alone.', () => {
    const game = new YarnGame();
    game.step(0.02);
    game.action('start');
    game.step(0.02);
    game.action('pause');
    game.step(0.02);
    const ignored = !game.pull(0);
    game.action('resume');
    game.step(0.02);
    return ignored && game.pulled === 0 && game.tick === 2 && game.seconds === 0.04;
  });
  check('spoolAndProgression', 'Spool input pulls a matching loose end and a win opens the next stage.', () => {
    const game = new YarnGame();
    game.action('start');
    const picked = game.action('spool', 0) && game.depths[0] === 1;
    [...LEVELS[0].solution.slice(1)].forEach(lane => game.pull(Number(lane)));
    return picked && game.action('next_level') && game.level === 1 && game.pulled === 0;
  });
  return checks;
}
