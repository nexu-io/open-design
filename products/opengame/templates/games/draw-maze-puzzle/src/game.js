import { LEVELS, RULES } from './config.js';

const distance = (a, b, size) =>
  Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size));

export class Maze {
  constructor() {
    this.phase = 'ready';
    this.tick = 0;
    this.mode = 'calm';
    this.load(0);
  }

  load(index) {
    this.index = index;
    this.level = LEVELS[index];
    this.routes = Array(this.level.pairs.length).fill(null);
    this.endpoint = new Map();
    this.level.pairs.forEach(({ start, goal }, pair) => {
      this.endpoint.set(start, pair);
      this.endpoint.set(goal, pair);
    });
    this.active = null;
    this.position = null;
    this.events = [];
    this.score = 0;
    this.chain = 0;
    this.misses = 0;
    this.elapsed = 0;
    this.remaining = this.level.seconds;
  }

  start(index = this.index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.load(index);
    this.phase = 'playing';
    return true;
  }

  step(seconds) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += seconds;
    if (this.mode !== 'rush') return;
    this.remaining = Math.max(0, this.remaining - seconds);
    if (this.remaining > 0) return;
    this.cancel();
    this.phase = 'loss';
    this.events.push({ type: 'loss' });
  }

  begin(tile) {
    if (this.phase !== 'playing' || this.active) return false;
    const pair = this.level.pairs.findIndex(({ start }) => start === tile);
    if (pair < 0) return false;
    this.active = { pair, path: [tile], blocked: null };
    this.position = tile;
    this.events.push({ type: 'begin', pair, tile });
    return true;
  }

  move(tile) {
    if (this.phase !== 'playing' || !this.active || !Number.isInteger(tile)) return false;
    const { pair, path } = this.active;
    const last = path.at(-1);
    if (tile === last) {
      this.active.blocked = null;
      return true;
    }
    const { size, walls, pairs } = this.level;
    if (tile < 0 || tile >= size * size || distance(last, tile, size) !== 1) return false;

    const prior = path.indexOf(tile);
    if (prior >= 0) {
      path.length = prior + 1;
      this.active.blocked = null;
      this.position = tile;
      this.events.push({ type: 'rewind', pair, tile });
      return true;
    }

    const owner = this.endpoint.get(tile);
    const crosses = this.routes.some((route, i) => i !== pair && route?.includes(tile));
    if (walls.has(tile) || (owner !== undefined && owner !== pair) || crosses) {
      if (this.active.blocked !== tile) {
        this.active.blocked = tile;
        this.misses++;
        this.chain = 0;
        this.events.push({ type: 'bump', pair, tile });
      }
      return false;
    }

    path.push(tile);
    this.position = tile;
    this.active.blocked = null;
    if (tile === pairs[pair].goal) this.link();
    else this.events.push({ type: 'trace', pair, tile });
    return true;
  }

  link() {
    const { pair, path } = this.active;
    const isNew = !this.routes[pair];
    this.routes[pair] = path;
    this.active = null;
    const tile = path.at(-1);
    const points = isNew ? RULES.linkPoints + this.chain++ * RULES.chainPoints : 0;
    this.score += points;
    this.events.push({ type: 'link', pair, tile, points, chain: this.chain });
    if (!this.routes.every(Boolean)) return;

    const bonus = RULES.clearPoints + (this.mode === 'rush' ? Math.ceil(this.remaining) * RULES.rushSecondPoints : 0);
    this.score += bonus;
    this.phase = 'win';
    this.events.push({ type: 'win', pair, tile });
  }

  cancel() {
    if (!this.active) return;
    const { pair, path } = this.active;
    this.position = this.routes[pair]?.at(-1) ?? path[0];
    this.active = null;
  }
}

// Return each grid cell crossed by a pointer segment in traversal order.
export function traceCells(from, to, size) {
  let x = Math.floor(from.x);
  let y = Math.floor(from.y);
  const endX = Math.floor(to.x);
  const endY = Math.floor(to.y);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  const cells = [];
  while (x !== endX || y !== endY) {
    const crossX = x === endX ? Infinity : (x + Number(stepX > 0) - from.x) / dx;
    const crossY = y === endY ? Infinity : (y + Number(stepY > 0) - from.y) / dy;
    if (crossX <= crossY) x += stepX;
    else y += stepY;
    cells.push(y * size + x);
  }
  return cells;
}

export function runSelfTests() {
  const check = (detail, test) => {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} ${error.message}` };
    }
  };
  const fresh = () => {
    const game = new Maze();
    game.start();
    return game;
  };
  const follow = (game, route) => game.begin(route[0]) && route.slice(1).every(tile => game.move(tile));
  return {
    stageClears: check('All ten stages clear by following their authored routes.', () =>
      LEVELS.length === 10 && LEVELS.every((level, index) => {
        const game = new Maze();
        game.start(index);
        return level.solution.every(route => follow(game, route)) && game.phase === 'win' && game.score > 0;
      })),
    wallAndEndpoint: check('Walls and other pairs’ endpoints reject a trace.', () => {
      const game = fresh();
      return game.begin(5) && game.move(6) && game.move(7) && !game.move(12)
        && game.move(6) && game.move(11) && game.move(10) && !game.move(15);
    }),
    occupancy: check('A committed route blocks a different character.', () => {
      const game = fresh();
      return follow(game, LEVELS[0].solution[0]) && game.begin(15) && game.move(10)
        && !game.move(5) && game.move(11) && !game.move(6);
    }),
    editRollback: check('Backtracking trims the draft and cancellation restores the committed link.', () => {
      const game = fresh();
      return follow(game, LEVELS[0].solution[0]) && game.begin(5) && game.move(6)
        && game.move(5) && game.active.path.length === 1 && (game.cancel(), game.routes[0].length === 6);
    }),
    liveClock: check('Ticks advance during play, and the Rush timer can trigger a loss.', () => {
      const game = fresh();
      game.mode = 'rush';
      game.phase = 'paused';
      game.step(35);
      if (game.tick !== 0 || game.remaining !== game.level.seconds) return false;
      game.phase = 'playing';
      game.step(35);
      return game.tick === 1 && game.remaining === 0 && game.phase === 'loss';
    }),
    continuousInput: check('Fast diagonal drags visit each intervening cell orthogonally.', () =>
      traceCells({ x: 0.5, y: 0.5 }, { x: 3.5, y: 3.5 }, 5).join() === '1,6,7,12,13,18'),
  };
}
