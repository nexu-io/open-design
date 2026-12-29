import { BLOOM_POINTS, FINISH_POINTS, LEVELS, MOVES, STITCH_POINTS, tileAt, yarnCost } from './config.js';

const idAt = (x, z) => `${x},${z}`;

export class YarnGame {
  constructor(index = 0) {
    this.tick = 0;
    this.load(index);
  }

  load(index, phase = 'title') {
    this.index = index;
    this.level = LEVELS[index];
    this.totalBlooms = 0;
    this.spools = new Map();
    this.level.map.forEach((row, z) => [...row].forEach((tile, x) => {
      if (tile === 'S') this.player = { x, z };
      if (tile === 'F') this.totalBlooms++;
      if (tile >= '1' && tile <= '9') this.spools.set(idAt(x, z), Number(tile));
    }));
    this.phase = phase;
    this.yarn = this.level.yarn;
    this.bridges = new Set();
    this.blooms = new Set();
    this.score = 0;
    this.combo = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.previous = null;
    this.canRewind = Boolean(this.level.rewind);
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.tick++;
  }

  costAt(x, z) {
    return this.bridges.has(idAt(x, z)) ? 0 : yarnCost(this.level, tileAt(this.level, x, z));
  }

  spoolAt(x, z) { return this.spools.get(idAt(x, z)) ?? 0; }
  hasBloom(x, z) { return this.blooms.has(idAt(x, z)); }
  hasBridge(x, z) { return this.bridges.has(idAt(x, z)); }

  freeRoute(x, z, allowFinalStitch = false) {
    if (!Number.isInteger(x) || !Number.isInteger(z)) return [];
    const start = { ...this.player, path: [] };
    const queue = [start];
    const seen = new Set([idAt(start.x, start.z)]);
    for (const point of queue) {
      if (point.x === x && point.z === z) return point.path;
      for (const [dx, dz] of Object.values(MOVES)) {
        const nx = point.x + dx;
        const nz = point.z + dz;
        const id = idAt(nx, nz);
        const cost = this.costAt(nx, nz);
        if (seen.has(id) || (cost !== 0 && !(allowFinalStitch && nx === x && nz === z && cost <= this.yarn))) continue;
        seen.add(id);
        queue.push({ x: nx, z: nz, path: [...point.path, { x: nx, z: nz }] });
      }
    }
    return [];
  }

  hasWayForward() {
    const queue = [this.player];
    const seen = new Set([idAt(this.player.x, this.player.z)]);
    for (const { x, z } of queue) {
      const tile = tileAt(this.level, x, z);
      if (this.spoolAt(x, z) || (tile === 'F' && !this.hasBloom(x, z)) ||
          (tile === 'G' && this.blooms.size === this.totalBlooms)) return true;
      for (const [dx, dz] of Object.values(MOVES)) {
        const nx = x + dx;
        const nz = z + dz;
        const cost = this.costAt(nx, nz);
        if (cost > 0 && cost <= this.yarn) return true;
        const id = idAt(nx, nz);
        if (cost !== 0 || seen.has(id)) continue;
        seen.add(id);
        queue.push({ x: nx, z: nz });
      }
    }
    return false;
  }

  move(x, z) {
    if (this.phase !== 'playing' || !Number.isInteger(x) || !Number.isInteger(z) ||
        Math.abs(x - this.player.x) + Math.abs(z - this.player.z) !== 1) return null;
    const cost = this.costAt(x, z);
    const tile = tileAt(this.level, x, z);
    if (!Number.isFinite(cost) || cost > this.yarn) return { type: 'blocked', x, z, tile, cost };
    if (this.canRewind) {
      this.previous = {
        player: this.player, yarn: this.yarn, score: this.score, combo: this.combo, moves: this.moves,
        bridges: new Set(this.bridges), blooms: new Set(this.blooms), spools: new Map(this.spools),
      };
    }
    const id = idAt(x, z);
    this.player = { x, z };
    this.moves++;
    this.yarn -= cost;
    let type = 'step';
    let points = 0;
    let picked = 0;
    if (cost) {
      this.bridges.add(id);
      type = 'stitch';
      points = STITCH_POINTS * cost;
    }
    if (this.spools.has(id)) {
      picked = Math.min(this.spools.get(id), this.level.capacity - this.yarn);
      if (picked) {
        this.spools.set(id, this.spools.get(id) - picked);
        this.yarn += picked;
        type = 'spool';
      }
    }
    if (tile === 'F' && !this.blooms.has(id)) {
      this.blooms.add(id);
      this.combo++;
      type = 'bloom';
      points = BLOOM_POINTS + 40 * (this.combo - 1);
    }
    if (tile === 'G' && this.blooms.size === this.totalBlooms) {
      this.phase = 'victory';
      type = 'win';
      points = FINISH_POINTS + 25 * this.yarn;
    } else if (!this.hasWayForward()) {
      this.phase = 'gameover';
    }
    this.score += points;
    return { type, x, z, tile, cost, points, picked, combo: this.combo };
  }

  rewind() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.canRewind || !this.previous) return null;
    Object.assign(this, this.previous, { previous: null, canRewind: false, phase: 'playing' });
    return { type: 'rewind', ...this.player };
  }
}

export function runSelfTests() {
  const start = (index = 0) => {
    const puzzle = new YarnGame(index);
    puzzle.load(index, 'playing');
    return puzzle;
  };
  const test = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = start();
  game.update(0.016);
  game.phase = 'paused';
  game.update(0.016);
  const tick = game.tick === 1;
  game.phase = 'playing';
  game.move(2, 1);
  const stitched = game.move(3, 1);
  const spool = game.move(4, 1);
  const crossing = stitched?.type === 'stitch' && game.hasBridge(3, 1);
  game.move(5, 1);
  game.move(5, 2);
  game.move(5, 3);
  game.move(5, 4);
  const bloom = game.move(4, 4);
  for (const step of game.freeRoute(5, 1)) game.move(step.x, step.z);
  // The pennant is reached from the spool via the felt tile above it.
  game.move(4, 1);
  game.move(4, 0);
  const finish = game.move(5, 0);
  const stranded = start();
  stranded.move(1, 2);
  stranded.move(1, 3);
  stranded.move(1, 4);
  stranded.move(2, 4);
  const hook = start(4);
  hook.move(2, 1);
  const deep = hook.move(3, 1);
  const mend = start(6);
  mend.move(2, 1);
  mend.move(3, 1);
  const rewound = mend.rewind();
  return {
    simulationClock: test(tick, 'Only a playing update advances the clock.'),
    permanentStitch: test(crossing && game.costAt(3, 1) === 0, 'A stitched gap stays free to cross.'),
    spoolCapacity: test(spool?.picked === 2, 'A spool refills the basket up to its capacity.'),
    bloomAndPennant: test(bloom?.type === 'bloom' && finish?.type === 'win' && game.phase === 'victory', 'A collected bloom unlocks the pennant.'),
    strandedRoute: test(stranded.phase === 'gameover', 'A dead-end stitch strands a player without yarn.'),
    deepStitch: test(deep?.cost === 2 && hook.yarn === 0, 'The hook spends two yarn on a deep gap.'),
    mendingNeedle: test(rewound?.x === 2 && mend.yarn === 2 && !mend.hasBridge(3, 1) && !mend.rewind(), 'Rewind restores the last move and is consumed.'),
  };
}
