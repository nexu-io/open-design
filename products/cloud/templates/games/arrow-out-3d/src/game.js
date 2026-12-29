import { DIRECTIONS, LEVELS, SETTINGS } from './config.js';

export function findBlocker(block, blocks, direction = block.direction) {
  const vector = DIRECTIONS[direction].vector;
  const axis = vector.findIndex(Boolean);
  let closest = null;
  let minDistance = Infinity;
  for (const other of blocks.values()) {
    const distance = (other.cell[axis] - block.cell[axis]) * vector[axis];
    if (distance <= 0 || distance >= minDistance) continue;
    if (other.cell.some((coord, i) => i !== axis && coord !== block.cell[i])) continue;
    closest = other;
    minDistance = distance;
  }
  return closest;
}

export function buildLevel(definition) {
  let seed = definition.seed >>> 0;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const all = new Map(definition.cells.map(cell => {
    const id = cell.join(',');
    return [id, { id, cell, direction: 0 }];
  }));
  const pending = new Map(all);
  const order = [];

  // Peel along clear rays. Later pieces favor rays opened by earlier removals.
  while (pending.size) {
    let choice;
    let best = -Infinity;
    for (const block of pending.values()) {
      for (let direction = 0; direction < DIRECTIONS.length; direction++) {
        if (findBlocker(block, pending, direction)) continue;
        const dependency = findBlocker(block, all, direction);
        const weight = random() + (dependency ? definition.depth : 0);
        if (weight > best) {
          best = weight;
          choice = { block, direction };
        }
      }
    }
    choice.block.direction = choice.direction;
    order.push(choice.block.id);
    pending.delete(choice.block.id);
  }
  // Hand-tuned openings may replace a generated direction with an already clear one.
  for (const [id, direction] of Object.entries(definition.openers ?? {})) {
    const block = all.get(id);
    if (block && !findBlocker(block, all, direction)) block.direction = direction;
  }
  return { blocks: all, order };
}

export class Game {
  constructor() {
    this.load(0);
    this.phase = 'title';
  }

  load(index) {
    this.index = index;
    this.definition = LEVELS[index];
    const { blocks, order } = buildLevel(this.definition);
    this.blocks = blocks;
    this.order = order;
    this.total = blocks.size;
    this.history = [];
    this.lives = SETTINGS.lives;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.phase = 'playing';
  }

  stats() {
    return {
      level: this.index + 1,
      totalLevels: LEVELS.length,
      score: this.score,
      lives: this.lives,
      remaining: this.blocks.size,
      total: this.total,
      combo: this.combo,
      bestCombo: this.bestCombo,
      removed: this.total - this.blocks.size,
    };
  }

  suggest() {
    // The earliest remaining piece in the peel order has an open lane.
    return this.order.find(id => this.blocks.has(id));
  }

  tap(id) {
    if (this.phase !== 'playing' || !this.blocks.has(id)) return null;
    const block = this.blocks.get(id);
    const blocker = findBlocker(block, this.blocks);
    if (blocker) {
      this.combo = 0;
      this.lives--;
      if (this.lives === 0) this.phase = 'gameover';
      return { type: 'blocked', block, blocker };
    }
    this.history.push({ block, score: this.score });
    this.blocks.delete(id);
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.score += SETTINGS.points + (this.combo - 1) * SETTINGS.comboBonus;
    if (!this.blocks.size) this.phase = 'victory';
    return { type: 'launch', block };
  }

  undo() {
    if (!['playing', 'victory'].includes(this.phase) || !this.history.length) return null;
    const { block, score } = this.history.pop();
    this.blocks.set(block.id, block);
    this.phase = 'playing';
    this.score = score;
    this.combo = 0;
    return { type: 'undo', block };
  }

  revive(extraLives = 3) {
    if (this.phase !== 'gameover' || !(extraLives > 0)) return false;
    this.lives = extraLives;
    this.phase = 'playing';
    return true;
  }

  action(name) {
    if (typeof name !== 'string') return null;
    if (name.startsWith('level:') && this.phase === 'title') {
      const index = LEVELS.findIndex((_, index) => name === `level:${index + 1}`);
      if (index < 0) return null;
      this.load(index);
      this.phase = 'title';
      return { type: 'preview' };
    }
    if (name === 'start' && this.phase === 'title') this.load(this.index);
    else if (name === 'levels') {
      this.load(this.index);
      this.phase = 'title';
    }
    else if (name === 'restart') this.load(this.index);
    else if (name === 'pause' && this.phase === 'playing') this.phase = 'paused';
    else if (name === 'resume' && this.phase === 'paused') this.phase = 'playing';
    else if (name === 'next_level' && this.phase === 'victory') this.load((this.index + 1) % LEVELS.length);
    else if (name === 'undo') return this.undo();
    else if (name === 'tap' || name === 'auto' || name === 'primary' || name === 'launch') return this.tap(this.suggest());
    else if (name.startsWith('tap:')) return this.tap(name.slice(4));
    else if (name === 'hint' && this.phase === 'playing') return { type: 'hint', block: this.blocks.get(this.suggest()) };
    else return null;
    return { type: name };
  }
}
