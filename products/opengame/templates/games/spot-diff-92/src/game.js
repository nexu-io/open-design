import { ART_WIDTH, ART_HEIGHT, LEVELS, PUZZLES, RULES } from './config.js';

export class Game {
  phase = 'title';
  tick = 0;
  mode = 'timed';
  puzzle = PUZZLES[0];
  found = new Set();
  score = 0;
  remaining = this.puzzle.time;
  hints = RULES.maxHints;
  hint = null;
  combo = 0;
  comboLeft = 0;
  events = [];

  select(stage) {
    if (this.phase !== 'title' || !Number.isInteger(stage) || !LEVELS[stage]) return false;
    this.reset(PUZZLES.find(puzzle => puzzle.stage === stage));
    return true;
  }

  reset(puzzle) {
    this.puzzle = puzzle;
    this.found.clear();
    this.score = 0;
    this.remaining = puzzle.time;
    this.hints = RULES.maxHints;
    this.hint = null;
    this.combo = 0;
    this.comboLeft = 0;
    this.events.length = 0;
  }

  start(puzzle = this.puzzle) {
    this.reset(puzzle);
    this.events.push({ type: 'start' });
    this.phase = 'playing';
    return true;
  }

  act(type) {
    switch (type) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.puzzle.number < PUZZLES.length && this.start(PUZZLES[this.puzzle.number]);
      case 'title':
        this.phase = 'title';
        this.select(this.puzzle.stage);
        return true;
      case 'hint': return this.showHint();
      default: return false;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.spend(dt);
    if (this.hint && (this.hint.left -= dt) <= 0) this.hint = null;
    this.comboLeft = Math.max(0, this.comboLeft - dt);
  }

  spend(seconds) {
    if (this.mode === 'relaxed') return;
    this.remaining = Math.max(0, this.remaining - seconds);
    if (!this.remaining) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }

  showHint() {
    if (this.phase !== 'playing' || !this.hints || this.hint) return false;
    const spot = this.puzzle.spots.find(({ id }) => !this.found.has(id));
    if (!spot) return false;
    this.hints--;
    this.hint = { ...spot, left: RULES.hintDuration };
    this.events.push({ type: 'hint' });
    this.spend(RULES.hintCost);
    return true;
  }

  tap(x, y, panel = 0) {
    if (this.phase !== 'playing' || ![0, 1].includes(panel) ||
        !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > ART_WIDTH || y < 0 || y > ART_HEIGHT) return false;
    let nearest;
    let smallest = Infinity;
    for (const spot of this.puzzle.spots) {
      const distance = Math.hypot(x - spot.x, y - spot.y);
      if (distance <= spot.radius && distance < smallest) {
        smallest = distance;
        nearest = spot;
      }
    }
    if (!nearest) {
      this.comboLeft = 0;
      this.events.push({ type: 'miss', x, y, panel, cost: this.mode === 'timed' ? RULES.missCost : 0 });
      this.spend(RULES.missCost);
      return true;
    }
    if (this.found.has(nearest.id)) return false;
    this.found.add(nearest.id);
    if (this.hint?.id === nearest.id) this.hint = null;
    this.combo = this.comboLeft > 0 ? this.combo + 1 : 1;
    this.comboLeft = RULES.comboWindow;
    const points = 100 + (this.combo - 1) * 25;
    this.score += points;
    this.events.push({ ...nearest, type: 'find', points, combo: this.combo, panel });
    if (this.found.size === this.puzzle.spots.length) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
    return true;
  }
}

export function runSelfTests() {
  const check = (label, assertion) => {
    try {
      const pass = Boolean(assertion(new Game()));
      return [label, { pass, detail: pass ? 'OK' : 'Assertion failed' }];
    } catch (error) {
      return [label, { pass: false, detail: String(error) }];
    }
  };
  return Object.fromEntries([
    check('Campaign data', () => LEVELS.length === 10 && PUZZLES.length === 92 &&
      PUZZLES.every((puzzle, index) => puzzle.number === index + 1 && new Set(puzzle.spots.map(spot => spot.id)).size === puzzle.spots.length &&
        puzzle.spots.every(({ x, y, radius }, i) => x > 0 && x < ART_WIDTH && y > 0 && y < ART_HEIGHT &&
          puzzle.spots.every((other, j) => i === j || Math.hypot(x - other.x, y - other.y) > radius + other.radius)))),
    check('Ready, pause and live tick', game => {
      game.update(.1);
      const ready = game.tick === 0 && game.phase === 'title';
      game.act('start'); game.update(.1); game.act('pause'); game.update(.1);
      return ready && game.tick === 1 && game.act('resume');
    }),
    check('Both pictures and duplicate taps', game => {
      game.start();
      const [a, b] = game.puzzle.spots;
      return game.tap(a.x, a.y, 0) && !game.tap(a.x, a.y, 1) &&
        game.tap(b.x, b.y, 1) && game.found.size === 2 && game.score === 225;
    }),
    check('Victory and advance', game => {
      game.start();
      game.puzzle.spots.forEach(({ x, y }) => game.tap(x, y));
      return game.phase === 'victory' && game.act('next_level') && game.puzzle.number === 2 &&
        game.found.size === 0 && game.score === 0;
    }),
    check('Wrong tap and timer loss', game => {
      game.start(); const initial = game.remaining;
      game.tap(0, 0);
      if (game.remaining !== initial - RULES.missCost) return false;
      game.update(initial);
      return game.phase === 'gameover' && game.remaining === 0 && game.act('restart');
    }),
    check('Hint and untimed play', game => {
      game.mode = 'relaxed'; game.start(); const initial = game.remaining;
      if (!game.act('hint') || game.act('hint') || game.hints !== 1) return false;
      game.update(RULES.hintDuration + .1);
      return game.hint === null && game.remaining === initial && game.found.size === 0;
    })
  ]);
}
