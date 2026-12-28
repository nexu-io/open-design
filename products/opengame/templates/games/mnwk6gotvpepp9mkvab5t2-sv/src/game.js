import { DEFAULTS, GUIDES, LIMITS, STAGES } from './config.js';

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inkLength = (strokes) => strokes.reduce((total, stroke) => total + stroke.reduce(
  (length, point, i) => length + (i ? distance(point, stroke[i - 1]) : 0), 0), 0);

function samples(strokes, gap) {
  const points = [];
  for (const stroke of strokes) {
    stroke.forEach((point, i) => {
      if (i) {
        const last = stroke[i - 1];
        const steps = Math.ceil(distance(last, point) / gap);
        for (let j = 1; j < steps; j++) {
          points.push(last.map((value, axis) => value + (point[axis] - value) * j / steps));
        }
      }
      points.push(point);
    });
  }
  return points;
}

export function handwriting(glyphs, text) {
  return Array.from(text.toLowerCase()).flatMap((char) => {
    if (char === '\n') return [{ line: true }];
    if (/\s/.test(char)) return [{ space: true }];
    return Object.hasOwn(glyphs, char) ? [{ strokes: glyphs[char] }] : [];
  });
}

export function restoreProfile(raw = {}) {
  const settings = { ...DEFAULTS };
  const glyphs = {};
  const bestStages = {};
  const source = raw?.settings ?? {};
  for (const name of ['ink', 'paper']) {
    if (/^#[0-9a-f]{6}$/i.test(source[name])) settings[name] = source[name];
  }
  for (const name of ['strokeWidth', 'letterSize']) {
    if (Number.isFinite(source[name])) settings[name] = clamp(source[name], ...LIMITS[name]);
  }
  if (typeof source.sound === 'boolean') settings.sound = source.sound;
  for (const letter of Object.keys(GUIDES)) {
    const strokes = raw?.glyphs?.[letter];
    if (!Array.isArray(strokes) || strokes.length > LIMITS.strokes) continue;
    const valid = strokes.every(stroke => Array.isArray(stroke) && stroke.length > 0 &&
      stroke.length <= LIMITS.points && stroke.every(point => Array.isArray(point) &&
        point.length === 2 && point.every(n => Number.isFinite(n) && n >= 0 && n <= 100)));
    if (valid && inkLength(strokes) >= LIMITS.minimumInk) glyphs[letter] = strokes;
  }
  STAGES.forEach((_, i) => {
    const score = raw?.bestStages?.[i];
    if (Number.isFinite(score) && score > 0) bestStages[i] = Math.floor(score);
  });
  return { settings, glyphs, bestStages };
}

export class Game {
  constructor(profile, feedback = () => {}) {
    this.profile = restoreProfile(profile);
    this.feedback = feedback;
    this.reset();
  }

  reset() {
    this.phase = 'ready';
    this.mode = 'train';
    this.stageIndex = 0;
    this.tick = 0;
    this.position = [0, 0];
    this.text = '';
    this.resetLesson();
  }

  resetLesson() {
    this.index = 0;
    this.score = 0;
    this.combo = 0;
    this.saved = 0;
    this.skipped = 0;
    this.outcomes = [];
    this.clear();
  }

  get stage() { return STAGES[this.stageIndex]; }
  get letter() { return this.stage.letters[this.index] ?? ''; }
  get result() { return this.phase === 'win' || this.phase === 'loss' ? this.phase : null; }
  get canDraw() { return this.phase === 'playing' && this.mode === 'train'; }
  get learned() { return Object.keys(this.profile.glyphs).length; }

  start(index = this.stageIndex, mode = 'train') {
    this.selectStage(index);
    this.resetLesson();
    this.mode = mode === 'write' ? 'write' : 'train';
    this.phase = 'playing';
    return true;
  }

  selectStage(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    this.stageIndex = index;
    return true;
  }

  update(dt) {
    if (this.phase === 'playing' && dt > 0) this.tick++;
  }

  point([x, y], first = false) {
    if (!this.canDraw || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const point = [clamp(x, 0, 100), clamp(y, 0, 100)];
    this.position = point;
    if (first) {
      if (this.strokes.length >= LIMITS.strokes) return false;
      this.active = [point];
      this.strokes.push(this.active);
      return true;
    }
    if (!this.active || this.active.length >= LIMITS.points) return false;
    if (distance(this.active.at(-1), point) >= .35) this.active.push(point);
    return true;
  }

  end() { this.active = null; return true; }

  clear() {
    this.strokes = [];
    this.end();
    return true;
  }

  advance(save) {
    if (!this.canDraw) return false;
    if (save && inkLength(this.strokes) < LIMITS.minimumInk) {
      this.feedback({ kind: 'empty' });
      return false;
    }
    if (save) {
      const drawn = samples(this.strokes, 3);
      const guide = samples(GUIDES[this.letter], 4);
      const near = (point, list) => list.some(p => distance(point, p) <= this.stage.tolerance);
      const coverage = guide.filter(p => near(p, drawn)).length / guide.length;
      const precision = drawn.filter(p => near(p, guide)).length / drawn.length;
      this.combo = coverage >= .7 && precision >= .7 ? this.combo + 1 : 0;
      const points = 50 + Math.round(40 * coverage + 10 * precision) + 10 * Math.max(0, this.combo - 1);
      this.profile.glyphs[this.letter] = this.strokes;
      this.saved++;
      this.score += points;
      this.feedback({ kind: 'save', points, combo: this.combo });
    } else {
      this.skipped++;
      this.combo = 0;
      this.feedback({ kind: 'skip' });
    }
    this.outcomes.push(save ? 'saved' : 'skipped');
    this.clear();
    this.index++;
    if (!this.letter) {
      this.phase = this.saved ? 'win' : 'loss';
      if (this.saved) {
        const best = this.profile.bestStages[this.stageIndex] ?? 0;
        this.profile.bestStages[this.stageIndex] = Math.max(best, this.score);
      }
      this.feedback({ kind: this.phase });
    }
    return true;
  }

  dispatch(action) {
    const { type, x, y, level, mode, text } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start': return this.start(level, mode);
      case 'restart': return this.start(this.stageIndex, this.mode);
      case 'next_level':
        return this.stageIndex < STAGES.length - 1 && this.start(this.stageIndex + 1);
      case 'title':
        this.phase = 'ready';
        this.end();
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.end();
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'train':
      case 'write':
        if (this.result || this.phase === 'ready') return this.start(this.stageIndex, type);
        if (this.phase !== 'playing') return false;
        this.end();
        this.mode = type;
        return true;
      case 'set_text':
        if (typeof text !== 'string') return false;
        this.text = text.slice(0, 120);
        return true;
      case 'select_stage': return this.phase === 'ready' && this.selectStage(level);
      case 'stroke_start': return this.point([x, y], true);
      case 'stroke_move': return this.point([x, y]);
      case 'stroke_end': return this.end();
      case 'save': return this.advance(true);
      case 'skip': return this.advance(false);
      case 'clear': return this.canDraw && this.clear();
      default: return false;
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass, detail }; };
  const game = new Game();
  check('stage catalog', STAGES.length === 10 && new Set(STAGES.slice(0, 9).map(s => s.letters).join('')).size === 26,
    'Ten lessons include every lowercase letter and a memory round.');
  game.update(.016);
  game.start();
  game.update(.016);
  game.dispatch('pause');
  game.update(.016);
  check('simulation clock', game.tick === 1 && game.phase === 'paused', 'Only playing advances the clock.');
  game.dispatch('resume');
  game.point([50, 50], true);
  check('empty ink guard', game.advance(true) === false && game.letter === 'a', 'A tap cannot save a blank letter.');
  game.clear();
  for (const stroke of GUIDES.a) {
    stroke.forEach((point, i) => game.point(point, i === 0));
    game.end();
  }
  const saved = game.advance(true);
  check('save and score', saved && game.letter === 'b' && game.learned === 1 && game.score === 100 && game.combo === 1,
    'Tracing a guide registers ink, scores and advances.');
  game.advance(false);
  game.advance(false);
  check('lesson result', game.result === 'win' && game.skipped === 2 && game.profile.bestStages[0] === 100,
    'Skipping advances and a saved letter earns a completed lesson.');
  game.dispatch('next_level');
  game.advance(false);
  game.advance(false);
  game.advance(false);
  check('skip-only lesson', game.result === 'loss' && game.learned === 1,
    'A skip-only lesson ends without deleting saved handwriting.');
  const restored = restoreProfile(JSON.parse(JSON.stringify(game.profile)));
  const written = handwriting(restored.glyphs, 'ZA ?a');
  check('personal alphabet', written.length === 3 && written[0].strokes === restored.glyphs.a &&
    written[1].space && written[2].strokes === restored.glyphs.a,
  'Stored strokes survive a reload and untrained characters are omitted.');
  return checks;
}
