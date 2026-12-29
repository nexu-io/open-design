import { FIELD, FRUIT, RULES, STAGES } from './config.js';

const lanes = [0.28, 0.68, 0.48, 0.75, 0.34, 0.58, 0.23, 0.62];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function segmentDistanceSquared(ax, ay, bx, by, x, y) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clamp(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0, 1) : 0;
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.reset('title', 0);
  }

  get stage() { return STAGES[this.level]; }
  get remaining() { return Math.max(0, this.stage.seconds - this.elapsed); }

  reset(phase, level) {
    this.phase = phase;
    this.level = level;
    this.score = 0;
    this.strikes = RULES.strikes;
    this.elapsed = 0;
    this.sliced = 0;
    this.missed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lastSlice = -Infinity;
    this.lastPoint = { x: 0, y: 0 };
    this.objects = [];
    this.events = [];
    this.launches = [];
    this.wave = 0;
    this.nextWave = RULES.launchLead;
  }

  action(type, data = {}) {
    switch (type) {
      case 'select':
        if (this.phase !== 'title' || !Number.isInteger(data.level) || !STAGES[data.level]) return false;
        this.level = data.level;
        return true;
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing', this.level);
        return true;
      case 'restart':
        this.reset('playing', this.level);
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
        if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.reset('playing', this.level + 1);
        return true;
      case 'title':
        this.reset('title', this.level);
        return true;
      case 'swipe':
      case 'slice':
        return this.swipe(data.from, data.to);
      default:
        return false;
    }
  }

  scheduleWave() {
    const stage = this.stage;
    const pattern = stage.waves[this.wave % stage.waves.length];
    const center = FIELD.width * lanes[(this.wave + this.level) % lanes.length];
    for (let index = 0; index < pattern.length; index++) {
      const turn = (this.wave * 3 + index * 5 + this.level) % 7 - 3;
      const offset = (index - (pattern.length - 1) / 2) * stage.spread;
      const x = clamp(center + offset, 95 + index * 37, FIELD.width - 95 - (pattern.length - 1 - index) * 37);
      this.launches.push({
        type: pattern[index], at: this.nextWave + index * RULES.launchStagger, x,
        vx: turn * 18 + (FIELD.width / 2 - x) * 0.26,
        vy: -Math.sqrt(2 * FIELD.gravity * (stage.lift + turn * 17)),
        angle: turn * 0.19, spin: turn * 0.58 + 0.35,
      });
    }
    this.wave++;
    this.nextWave += stage.beat;
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;
    this.tick++;
    this.elapsed = Math.min(this.elapsed + dt, this.stage.seconds);
    if (this.nextWave <= this.elapsed && this.nextWave < this.stage.seconds - 1.35) this.scheduleWave();
    while (this.launches[0]?.at <= this.elapsed) {
      const launch = this.launches.shift();
      this.objects.push({ ...launch, y: FIELD.height + 62, radius: FRUIT[launch.type].radius });
    }
    this.objects = this.objects.filter(object => {
      object.x += object.vx * dt;
      object.y += object.vy * dt + FIELD.gravity * dt * dt / 2;
      object.vy += FIELD.gravity * dt;
      object.angle += object.spin * dt;
      if (object.y <= FIELD.height + 76 || object.vy < 0) return true;
      if (object.type !== 'b') this.missed++;
      return false;
    });
    if (this.elapsed - this.lastSlice > RULES.comboWindow) this.combo = 0;
    if (this.remaining === 0) this.finish(this.score >= this.stage.target);
  }

  finish(won) {
    this.phase = won ? 'victory' : 'gameover';
    this.events.push({ kind: this.phase });
  }

  swipe(from, to) {
    if (this.phase !== 'playing' || !from || !to ||
        ![from.x, from.y, to.x, to.y].every(Number.isFinite) ||
        Math.hypot(to.x - from.x, to.y - from.y) < RULES.minSwipe) return false;
    this.lastPoint = { x: to.x, y: to.y };
    const direction = Math.atan2(to.y - from.y, to.x - from.x);
    const hits = this.objects.filter(({ x, y, radius }) =>
      y < FIELD.height + radius && segmentDistanceSquared(from.x, from.y, to.x, to.y, x, y) <= (radius * 0.91) ** 2);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    hits.sort((a, b) => (a.x - b.x) * dx + (a.y - b.y) * dy);
    const cut = new Set();
    for (const object of hits) {
      if (object.type === 'b') {
        this.strikes--;
        this.combo = 0;
        this.lastSlice = -Infinity;
        this.events.push({ kind: 'bomb', object });
      } else {
        this.combo = this.elapsed - this.lastSlice <= RULES.comboWindow ? this.combo + 1 : 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.lastSlice = this.elapsed;
        this.sliced++;
        let points = FRUIT[object.type].points;
        if (this.combo >= RULES.comboMinimum) points += this.combo === RULES.comboMinimum ? RULES.comboBonus : RULES.comboExtra;
        this.score += points;
        this.events.push({ kind: 'cut', object, points, combo: this.combo, direction });
      }
      cut.add(object);
      if (this.strikes === 0) {
        this.finish(false);
        break;
      }
    }
    if (cut.size) this.objects = this.objects.filter(object => !cut.has(object));
    return true;
  }

  drainEvents() { return this.events.splice(0); }
}

export function runSelfTests() {
  const checks = [
    ['Stage tuning', 'Ten stages with rising goals and valid fruit patterns.', () =>
      STAGES.length === 10 && STAGES.every((stage, index) =>
        stage.waves.every(wave => /^[wpolb]+$/.test(wave)) && (!index || stage.target > STAGES[index - 1].target))],
    ['Launch and tick', 'A live step launches fruit and advances the frame counter.', () => {
      const game = new Game();
      game.action('start');
      for (let frame = 0; frame < 40; frame++) game.step(1 / 60);
      return game.tick === 40 && game.objects.some(object => object.y < FIELD.height);
    }],
    ['Swipe geometry', 'A segment crosses its targets and rejects distant fruit.', () =>
      segmentDistanceSquared(0, 0, 100, 0, 50, 3) === 9 && segmentDistanceSquared(0, 0, 100, 0, 120, 0) === 400],
    ['One-swipe combo', 'Three cuts score together and the same fruit cannot score twice.', () => {
      const game = new Game();
      game.action('start');
      game.objects = [100, 200, 300].map(x => ({ x, y: 300, radius: 40, type: 'o' }));
      game.swipe({ x: 50, y: 300 }, { x: 350, y: 300 });
      game.swipe({ x: 50, y: 300 }, { x: 350, y: 300 });
      return game.sliced === 3 && game.score === 36 + RULES.comboBonus && game.bestCombo === 3;
    }],
    ['Bomb damage', 'Three bomb strikes end the round without awarding points.', () => {
      const game = new Game();
      game.action('start');
      for (let strike = 0; strike < 3; strike++) {
        game.objects.push({ x: 100, y: 300, radius: 35, type: 'b' });
        game.swipe({ x: 50, y: 300 }, { x: 150, y: 300 });
      }
      return game.phase === 'gameover' && game.strikes === 0 && game.score === 0;
    }],
    ['Pause and resume', 'Paused frames freeze simulation and its counter.', () => {
      const game = new Game();
      game.action('start');
      game.step(0.1);
      game.action('pause');
      game.step(0.1);
      const frozen = game.tick === 1 && game.elapsed === 0.1;
      return frozen && game.action('resume') && game.phase === 'playing';
    }],
    ['Round progression', 'The clock resolves the goal and the next stage resets score.', () => {
      const game = new Game();
      game.action('start');
      game.elapsed = game.stage.seconds - 0.01;
      game.score = game.stage.target;
      game.step(0.02);
      return game.phase === 'victory' && game.action('next_level') && game.level === 1 && game.score === 0;
    }],
  ];
  return Object.fromEntries(checks.map(([name, detail, check]) => [name, { pass: check(), detail }]));
}
