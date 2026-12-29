import { LEVELS, RULES } from './config.js';

const EPSILON = 1e-7;
const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function area(poly) {
  return Math.abs(poly.reduce((sum, point, i) => {
    const next = poly[(i + 1) % poly.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0)) / 2;
}

export function clip(poly, a, b, side = 1) {
  const clipped = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const d = side * cross(a, b, p);
    const e = side * cross(a, b, q);
    if (d >= -EPSILON) clipped.push(p);
    if ((d > EPSILON && e < -EPSILON) || (d < -EPSILON && e > EPSILON)) {
      clipped.push(mix(p, q, d / (d - e)));
    }
  }
  return clipped;
}

function intersectionArea(piece, target) {
  return area(target.reduce((poly, a, i) => clip(poly, a, target[(i + 1) % target.length]), piece));
}

export function slice(sheet, target, a, b) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < RULES.minStroke) return null;
  const pieces = [clip(sheet, a, b), clip(sheet, a, b, -1)];
  if (pieces.some((poly) => area(poly) < 16)) return null;

  const edge = pieces[0].filter((p) => Math.abs(cross(a, b, p) / length) < EPSILON);
  const along = ({ x, y }) => ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length;
  edge.sort((p, q) => along(p) - along(q));
  if (edge.length < 2 || along(edge[0]) < -RULES.edgeSlack || along(edge.at(-1)) > length + RULES.edgeSlack) return null;

  const targetArea = area(target);
  const matches = pieces.map((poly) => {
    const overlap = intersectionArea(poly, target);
    return Math.round(100 * overlap / (area(poly) + targetArea - overlap));
  });
  const best = matches[1] > matches[0] ? 1 : 0;
  return { keep: pieces[best], scrap: pieces[1 - best], match: matches[best], edge: [edge[0], edge.at(-1)] };
}

export class Game {
  constructor() {
    this.phase = 'title';
    this.tick = 0;
    this.index = 0;
    this.score = 0;
    this.combo = 0;
    this.load(0);
  }

  load(index) {
    this.index = index;
    this.level = LEVELS[index];
    this.target = clip(this.level.sheet, ...this.level.cut);
    this.attempts = RULES.attempts;
    this.match = 0;
    this.award = 0;
    this.elapsed = 0;
    this.cut = null;
    this.drag = null;
    this.feedback = '';
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.load(index);
    return true;
  }

  start(index = this.index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.load(index);
    this.score = 0;
    this.combo = 0;
    this.phase = 'playing';
    return true;
  }

  next() {
    if (this.phase !== 'victory' || this.index + 1 >= LEVELS.length) return false;
    this.load(this.index + 1);
    this.phase = 'playing';
    return true;
  }

  get settling() {
    return this.cut !== null;
  }

  get canCut() {
    return this.phase === 'playing' && !this.settling;
  }

  submit(a, b) {
    if (!this.canCut || ![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) return false;
    this.drag = null;
    const cut = slice(this.level.sheet, this.target, a, b);
    if (!cut) {
      this.feedback = 'Swipe from edge to edge.';
      return false;
    }
    this.cut = cut;
    this.elapsed = 0;
    this.match = cut.match;
    this.attempts--;
    this.award = 0;
    if (this.match >= this.level.goal) {
      this.combo = this.match >= RULES.precision ? this.combo + 1 : 0;
      this.award = this.match * 10 + Math.max(0, this.combo - 1) * 150;
      this.score += this.award;
      this.feedback = this.match >= RULES.precision ? 'Perfect cut!' : 'Clean cut!';
    } else {
      this.combo = 0;
      this.feedback = this.attempts ? 'Close! Try the shape again.' : 'Out of cuts.';
    }
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (!this.settling) return;
    this.elapsed += Math.min(dt, RULES.maxDelta);
    if (this.elapsed < RULES.settleTime) return;
    if (this.match >= this.level.goal) this.phase = 'victory';
    else if (!this.attempts) this.phase = 'gameover';
    if (this.phase === 'playing') this.cut = null;
  }
}

export function runSelfTests() {
  const report = {};
  const test = (name, detail, check) => {
    try { report[name] = { pass: Boolean(check()), detail }; }
    catch (error) { report[name] = { pass: false, detail: error.message }; }
  };

  const solved = new Game();
  const settle = (game) => {
    for (let i = 0; i < 30; i++) game.step(0.05);
  };
  test('authoredStages', 'All ten solutions create a valid target and score 100 in either direction.', () =>
    LEVELS.every((level, index) => {
      const game = new Game();
      game.start(index);
      return area(game.target) > 0 && game.submit(...level.cut) && game.match === 100
        && slice(level.sheet, game.target, ...[...level.cut].reverse())?.match === 100;
    }));
  test('areaConservation', 'The kept piece and the scrap account for the entire sheet.', () => {
    const cut = slice(solved.level.sheet, solved.target, ...solved.level.cut);
    return Math.abs(area(cut.keep) + area(cut.scrap) - area(solved.level.sheet)) < EPSILON;
  });
  test('partialStroke', 'A short or interior swipe preserves the cut budget.', () => {
    solved.start();
    return !solved.submit({ x: 95, y: 90 }, { x: 125, y: 90 }) && solved.attempts === RULES.attempts;
  });
  test('winAndProgress', 'A perfect cut scores, advances and builds a precision combo.', () => {
    solved.submit(...solved.level.cut);
    settle(solved);
    if (solved.phase !== 'victory' || solved.score !== 1000 || !solved.next()) return false;
    solved.submit(...solved.level.cut);
    settle(solved);
    return solved.phase === 'victory' && solved.combo === 2 && solved.score === 2150;
  });
  test('lossAndRetry', 'Three valid misses end the stage and restarting restores attempts.', () => {
    const game = new Game();
    game.start();
    for (let i = 0; i < RULES.attempts; i++) {
      if (!game.submit({ x: 15, y: -15 }, { x: 15, y: 195 })) return false;
      settle(game);
    }
    return game.phase === 'gameover' && game.start() && game.attempts === RULES.attempts;
  });
  test('liveTick', 'Ticks advance only when the simulation steps while playing.', () => {
    const game = new Game();
    game.step(0.02);
    const ready = game.tick === 0;
    game.start();
    game.step(0.02);
    game.phase = 'paused';
    game.step(0.02);
    return ready && game.tick === 1;
  });
  return report;
}
