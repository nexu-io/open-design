import { PALETTES, STAGES, TUNING } from './config.js';

const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const SPANS = { x: 'width', z: 'depth' };
const extent = (block, axis) => block[SPANS[axis]];
const colorAt = (stage, floor) => {
  const palette = PALETTES[stage.palette];
  return palette[floor % palette.length];
};

export class TowerGame {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  get top() { return this.tower.at(-1); }
  get floors() { return this.tower.length - 1; }

  reset(level, phase) {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.score = 0;
    this.streak = 0;
    this.perfects = 0;
    this.event = null;
    this.tower = [{ x: 0, y: 0, z: 0, width: this.stage.width, depth: this.stage.width, color: colorAt(this.stage, 0) }];
    this.spawn();
  }

  spawn() {
    const floor = this.floors;
    this.axis = this.stage.axes[floor % this.stage.axes.length];
    this.reach = Math.max(this.stage.reach, extent(this.top, this.axis) + 0.22);
    this.travel = 0;
    this.side = (floor + Math.floor(floor / 2)) % 2 ? -1 : 1;
    this.moving = {
      ...this.top, y: (floor + 1) * TUNING.floorHeight, color: colorAt(this.stage, floor + 1),
      [this.axis]: this.top[this.axis] + this.side * this.reach,
    };
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.travel = (this.travel + dt * (this.stage.speed + this.floors * 0.09) / this.reach) % 4;
    const linear = Math.abs(this.travel - 2) - 1;
    const curved = Math.cos(this.travel * Math.PI / 2);
    const offset = this.side * this.reach * (linear + this.stage.ease * (curved - linear));
    this.moving[this.axis] = this.top[this.axis] + offset;
  }

  drop() {
    const axis = this.axis;
    const span = SPANS[axis];
    const top = this.top;
    const block = this.moving;
    const offset = block[axis] - top[axis];
    const error = Math.abs(offset);
    const overlap = extent(top, axis) - error;
    if (overlap <= TUNING.minimumOverlap) {
      this.phase = 'gameover';
      this.moving = null;
      return this.event = { type: 'miss', block, debris: block, axis, direction: Math.sign(offset) };
    }

    let debris;
    let type = 'slice';
    let points = TUNING.floorPoints;
    if (error <= this.stage.tolerance) {
      block[axis] = top[axis];
      this.perfects++;
      this.streak++;
      points += TUNING.perfectBonus;
      type = 'perfect';
      if (this.streak % TUNING.growthEvery === 0) {
        const cap = this.stage.width + TUNING.growthSize * 2;
        block.width = Math.min(cap, block.width + TUNING.growthSize);
        block.depth = Math.min(cap, block.depth + TUNING.growthSize);
        points += TUNING.growthBonus;
        type = 'growth';
      }
    } else {
      debris = { ...block, [span]: error, [axis]: block[axis] + Math.sign(offset) * overlap / 2 };
      block[axis] = top[axis] + offset / 2;
      block[span] = overlap;
      this.streak = 0;
    }

    this.score += points;
    this.tower.push(block);
    if (this.floors >= this.stage.goal) {
      this.phase = 'victory';
      this.moving = null;
    } else {
      this.spawn();
    }
    return this.event = { type, block, debris, axis, direction: Math.sign(offset), points };
  }

  action(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    switch (type) {
      case 'select':
        if (this.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
        this.reset(action.level - 1, 'title');
        return true;
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset(this.level, 'playing');
        return true;
      case 'restart':
        this.reset(this.level, 'playing');
        return true;
      case 'title':
        this.reset(this.level, 'title');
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
        if (this.phase !== 'victory' || !STAGES[this.level + 1]) return false;
        this.reset(this.level + 1, 'playing');
        return true;
      case 'tap':
      case 'drop':
      case 'place':
        return this.phase === 'playing' && this.drop();
      default:
        return false;
    }
  }

  getState() {
    const block = this.phase === 'title' ? this.top : this.moving ?? this.top;
    const phase = PHASES[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: block.x, z: block.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, floors: this.floors, goal: this.stage.goal,
      streak: this.streak, perfects: this.perfects, tick: this.tick,
    };
  }
}

export function runSelfTests() {
  // Each check uses its own simulation so the live run and its renderer stay intact.
  const check = (test, detail) => ({ pass: Boolean(test), detail });
  const start = () => {
    const game = new TowerGame();
    game.action('start');
    return game;
  };
  const align = (game, offset = 0) => {
    game.moving[game.axis] = game.top[game.axis] + offset;
    return game.action('drop');
  };
  const timing = new TowerGame();
  timing.step(0.05);
  const ready = timing.getState().phase === 'ready' && timing.getStats().tick === 0;
  timing.action('start');
  const initial = timing.moving.x;
  timing.step(0.05);
  const advanced = timing.moving.x !== initial && timing.getStats().tick === 1;
  timing.action('pause');
  const pausedPosition = timing.moving.x;
  timing.step(0.05);
  const frozen = timing.getState().phase === 'paused' && timing.moving.x === pausedPosition && timing.getStats().tick === 1;
  timing.action('resume');
  timing.step(0.05);

  const precise = start();
  const snap = align(precise, precise.stage.tolerance / 2);
  const combo = start();
  for (let floor = 0; floor < TUNING.growthEvery; floor++) align(combo);
  const cut = start();
  const trimmed = align(cut, -0.6);
  const miss = start();
  align(miss, miss.stage.width);
  const lost = miss.getState().result === 'loss' && miss.floors === 0;
  miss.action('restart');
  const cleared = start();
  for (let floor = 0; floor < cleared.stage.goal; floor++) align(cleared);
  const won = cleared.getState().result === 'win' && !cleared.action('tap');
  const advancedStage = cleared.action('next_level') && cleared.getStats().level === 2 && cleared.floors === 0;
  return {
    timing: check(ready && advanced && frozen && timing.getStats().tick === 2, 'Only playing steps move the slab and advance the tick.'),
    perfectSnap: check(snap.type === 'perfect' && precise.top.x === 0 && precise.score === TUNING.floorPoints + TUNING.perfectBonus, 'A close placement snaps and awards the perfect bonus.'),
    comboGrowth: check(combo.event.type === 'growth' && combo.top.width > combo.stage.width && combo.top.depth > combo.stage.width, 'Three perfect placements expand both dimensions.'),
    overhang: check(trimmed.type === 'slice' && Math.abs(cut.top.x + 0.3) < 1e-6 && Math.abs(cut.top.width + 0.6 - cut.stage.width) < 1e-6 && Math.abs(trimmed.debris.width - 0.6) < 1e-6, 'Only the overlap remains and the overhang becomes debris.'),
    missAndRetry: check(lost && miss.phase === 'playing' && miss.score === 0, 'A total miss ends the run and a retry resets the tower.'),
    stageAdvance: check(won && advancedStage, 'Reaching the floor target clears the stage and starts the next run.'),
  };
}
