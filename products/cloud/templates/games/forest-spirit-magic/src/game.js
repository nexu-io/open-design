import { LEVELS, RULES, SIZE } from './config.js';

const AREA = SIZE * SIZE;
export const column = index => index % SIZE;
export const row = index => Math.floor(index / SIZE);

export function neighbors(index) {
  const x = column(index);
  const y = row(index);
  const result = [];
  if (x > 0) result.push(index - 1);
  if (x < SIZE - 1) result.push(index + 1);
  if (y > 0) result.push(index - SIZE);
  if (y < SIZE - 1) result.push(index + SIZE);
  return result;
}

function surrounding(index) {
  return Array.from({ length: AREA }, (_, cell) => cell).filter(cell =>
    Math.abs(column(cell) - column(index)) <= 1 && Math.abs(row(cell) - row(index)) <= 1);
}

function cluster(board, index) {
  const tile = board[index];
  if (!tile) return [];
  const group = new Set([index]);
  for (const cell of group) {
    for (const next of neighbors(cell)) {
      if (board[next]?.type === tile.type) group.add(next);
    }
  }
  return [...group];
}

export class ForestGame {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    this.score = 0;
    this.combo = 0;
    this.age = RULES.fallTime;
    this.events = [];
    const stage = LEVELS[level];
    this.moves = stage.moves;
    this.goals = { ...stage.goals };
    this.moss = new Set(stage.moss);
    this.seed = 29431 + level * 2591;
    this.board = [...stage.rows.join('')].map(type => ({ type: Number(type), from: 0, bloom: false }));
  }

  randomType() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed % 65521 % LEVELS[this.level].colors;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.age = Math.min(RULES.fallTime, this.age + dt);
  }

  group(index) {
    const tile = this.board[index];
    if (!tile) return [];
    if (tile.bloom) return [index];
    const group = cluster(this.board, index);
    return group.length >= RULES.minimum ? group : [];
  }

  preview(index) {
    const cleared = new Set(this.group(index));
    let blooms = 0;
    for (const cell of cleared) {
      if (!this.board[cell].bloom) continue;
      blooms++;
      for (const next of surrounding(cell)) cleared.add(next);
    }
    return { cleared, blooms };
  }

  cast(index) {
    if (this.phase !== 'playing' || this.age < RULES.fallTime || !Number.isInteger(index)) return false;
    const { cleared, blooms } = this.preview(index);
    if (!cleared.size) {
      if (this.board[index]) this.events.push({ kind: 'miss', index });
      return false;
    }
    const grows = !blooms && cleared.size >= RULES.bloomAt;
    const particles = [];
    let mossCleared = 0;
    for (const cell of cleared) {
      const type = this.board[cell].type;
      particles.push({ cell, type });
      if (this.goals[type] > 0) this.goals[type]--;
      if (this.moss.delete(cell)) mossCleared++;
      this.board[cell] = null;
    }
    if (this.goals.moss) this.goals.moss = Math.max(0, this.goals.moss - mossCleared);
    if (grows) this.board[index] = { type: particles[0].type, from: 0, bloom: true };
    this.moves--;
    this.combo = 1 + blooms + Number(grows);
    const points = cleared.size * RULES.points * this.combo + mossCleared * RULES.mossBonus;
    this.score += points;
    this.events.push({ kind: 'cast', index, particles, points, blooms, grows, combo: this.combo });
    this.drop();
    this.age = 0;
    return true;
  }

  drop() {
    for (let x = 0; x < SIZE; x++) {
      let dest = SIZE - 1;
      for (let y = SIZE - 1; y >= 0; y--) {
        const tile = this.board[y * SIZE + x];
        if (!tile) continue;
        this.board[dest * SIZE + x] = { ...tile, from: dest - y };
        dest--;
      }
      const missing = dest + 1;
      while (dest >= 0) {
        this.board[dest * SIZE + x] = { type: this.randomType(), from: missing, bloom: false };
        dest--;
      }
    }
  }

  settle() {
    if (this.phase !== 'playing' || this.age < RULES.fallTime) return;
    if (Object.values(this.goals).every(value => value === 0)) {
      this.phase = 'victory';
      this.events.push({ kind: 'victory' });
    } else if (this.moves === 0) {
      this.phase = 'gameover';
      this.events.push({ kind: 'gameover' });
    } else if (!this.board.some((_, index) => this.group(index).length)) {
      const start = (this.seed % (SIZE - 1)) * SIZE + (this.seed % (SIZE - 2));
      this.board[start + 1].type = this.board[start].type;
      this.board[start + 2].type = this.board[start].type;
      this.events.push({ kind: 'revive', index: start + 1 });
    }
  }

  action(action) {
    const { type, level, index, col, row: line } = typeof action === 'string' ? { type: action } : action || {};
    switch (type) {
      case 'start':
        this.load(Number.isInteger(level) && LEVELS[level - 1] ? level - 1 : this.level);
        return true;
      case 'restart':
        this.load(this.level);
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
        if (this.phase !== 'victory' || this.level >= LEVELS.length - 1) return false;
        this.load(this.level + 1);
        return true;
      case 'title':
        this.load(this.level, 'title');
        return true;
      case 'select_level':
        if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level - 1]) return false;
        this.load(level - 1, 'title');
        return true;
      case 'cast':
      case 'tap':
      case 'swipe':
        return this.cast(index ?? (Number.isInteger(col) && Number.isInteger(line) &&
          col >= 0 && col < SIZE && line >= 0 && line < SIZE ? line * SIZE + col : undefined));
      default:
        return false;
    }
  }
}

export function selfTests() {
  const checks = {};
  function check(name, detail, run) {
    try { checks[name] = { pass: Boolean(run()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  }
  check('authoredStages', 'Every stage has a legal opener, valid rune types and a matching moss target.', () =>
    LEVELS.every((level, i) => {
      const game = new ForestGame();
      game.load(i);
      return level.rows.length === SIZE && level.rows.every(line => line.length === SIZE) &&
        game.board.every(tile => Number.isInteger(tile.type) && tile.type >= 0 && tile.type < level.colors) &&
        game.board.some((_, cell) => game.group(cell).length) && game.moss.size === (level.goals.moss ?? 0);
    }));
  check('castAndGravity', 'A connected cast spends one move, scores and drops a complete board.', () => {
    const game = new ForestGame();
    game.action('start');
    const before = game.moves;
    return game.action({ type: 'tap', col: 0, row: 0 }) && game.moves === before - 1 &&
      game.score > 0 && game.board.every(Boolean) && game.board.some(tile => tile.from > 0) && !game.cast(2);
  });
  check('bloomChain', 'Six matching runes create a bloom, and overlapping blooms can chain.', () => {
    const game = new ForestGame();
    game.action('start');
    for (const i of [0, 1, 2, 6, 7, 8]) game.board[i].type = 0;
    if (!game.cast(0) || !game.events[0].grows) return false;
    const index = game.board.findIndex(tile => tile.bloom);
    game.board[neighbors(index)[0]].bloom = true;
    game.update(RULES.fallTime);
    return game.cast(index) && game.events.at(-1).blooms === 2;
  });
  check('mossAndVictory', 'Clearing the last moss on the last move wins the stage and opens the next stage.', () => {
    const game = new ForestGame();
    game.load(3);
    game.goals = { moss: 1 };
    game.moss = new Set([0]);
    game.moves = 1;
    game.cast(0);
    game.update(RULES.fallTime);
    game.settle();
    return game.phase === 'victory' && game.action('next_level') && game.level === 4;
  });
  check('lossAndRetry', 'An unmet goal with no moves causes a loss, and replay restores the stage.', () => {
    const game = new ForestGame();
    game.action('start');
    game.moves = 1;
    game.cast(0);
    game.update(RULES.fallTime);
    game.settle();
    return game.phase === 'gameover' && game.action('restart') && game.moves === LEVELS[0].moves && game.score === 0;
  });
  check('liveTick', 'Only simulation updates during play advance the tick.', () => {
    const game = new ForestGame();
    game.update(0.016);
    game.action('start');
    game.update(0.016);
    game.action('pause');
    game.update(0.016);
    const paused = game.tick === 1 && !game.cast(0);
    game.action('resume');
    game.update(0.016);
    return paused && game.tick === 2;
  });
  check('reviveBoard', 'A board without a legal cast recovers without spending a move.', () => {
    const game = new ForestGame();
    game.action('start');
    game.board.forEach((tile, i) => { tile.type = (column(i) + row(i)) % 2; });
    game.settle();
    return game.events[0]?.kind === 'revive' && game.moves === LEVELS[0].moves &&
      game.board.some((_, cell) => game.group(cell).length);
  });
  return checks;
}
