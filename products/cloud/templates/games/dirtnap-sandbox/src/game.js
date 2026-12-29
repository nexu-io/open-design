import {
  WIDTH, DEPTH, STEP, MIN_HEIGHT, MAX_HEIGHT, MAX_CREATURES, MAX_WATER, FLOW_INTERVAL,
  TOOLS, LEVELS, FREE_PLAY, DEMO,
} from './config.js';

export const cellIndex = (x, z) => z * WIDTH + x;
export const inBounds = (x, z) => Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < WIDTH && z >= 0 && z < DEPTH;
export const within = (x, z, [left, near, right, far]) => x >= left && x <= right && z >= near && z <= far;
export const hash = (seed) => {
  const wave = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return wave - Math.floor(wave);
};

const cells = Array.from({ length: WIDTH * DEPTH }, (_, i) => ({ x: i % WIDTH, z: Math.floor(i / WIDTH) }));
const edges = cells.flatMap(({ x, z }, i) => {
  const pairs = [];
  if (x + 1 < WIDTH) pairs.push([i, i + 1]);
  if (z + 1 < DEPTH) pairs.push([i, i + WIDTH]);
  return pairs;
});

export class Sandbox {
  constructor(level = 0, phase = 'ready') {
    this.reset(level, phase);
  }

  reset(level = this.level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    this.layout = phase === 'ready' ? DEMO : LEVELS[level] ?? FREE_PLAY;
    this.tool = this.layout.goals[0]?.tool ?? 'dig';
    this.cursor = { x: 5, z: 4 };
    this.score = 0;
    this.tick = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.elapsed = 0;
    this.flowTime = 0;
    this.goalTime = 0;
    this.edits = 0;
    this.terrainVersion = 0;
    this.terrain = new Int8Array(cells.length);
    this.water = new Float32Array(cells.length);
    this.creatures = [];
    this.events = [];
    for (const { x, z } of cells) {
      const i = cellIndex(x, z);
      for (const area of this.layout.earth) if (within(x, z, area)) this.terrain[i] = area[4];
      for (const area of this.layout.pools ?? []) if (within(x, z, area)) this.water[i] = area[4];
    }
    if (phase === 'ready') {
      this.addCreature(3, 6);
      this.addCreature(5, 7);
      this.addCreature(8, 7);
    }
  }

  addCreature(x, z) {
    const id = this.creatures.length;
    this.creatures.push({
      x, z, homeX: x, homeZ: z, angle: hash(id + 19) * Math.PI * 2,
      gait: hash(id + 7), wander: 0, id,
    });
  }

  use(tool, x, z) {
    if (this.phase !== 'playing' || !inBounds(x, z) || !Object.hasOwn(TOOLS, tool)) return false;
    this.cursor = { x, z };
    const i = cellIndex(x, z);
    switch (tool) {
      case 'dig':
        if (this.terrain[i] === MIN_HEIGHT) return false;
        this.terrain[i]--;
        this.terrainVersion++;
        break;
      case 'build':
        if (this.terrain[i] === MAX_HEIGHT) return false;
        this.terrain[i]++;
        this.terrainVersion++;
        break;
      case 'water':
        if (this.water[i] > MAX_WATER - 0.15) return false;
        this.water[i] = Math.min(MAX_WATER, this.water[i] + 1.4);
        break;
      case 'spawn':
        if (this.creatures.length >= MAX_CREATURES || this.water[i] > 0.34) return false;
        this.addCreature(x, z);
        break;
    }
    this.edits++;
    this.combo = this.comboTime > 0 ? Math.min(5, this.combo + 1) : 1;
    this.comboTime = 1.15;
    const points = TOOLS[tool].points * this.combo;
    this.score += points;
    this.events.push({ tool, x, z, points, combo: this.combo, height: this.terrain[i] * STEP });
    return true;
  }

  flow() {
    for (const [a, b] of edges) {
      const difference = this.terrain[a] + this.water[a] - this.terrain[b] - this.water[b];
      if (Math.abs(difference) < 0.012) continue;
      const [from, to] = difference > 0 ? [a, b] : [b, a];
      const amount = Math.min(this.water[from], MAX_WATER - this.water[to], Math.abs(difference) * 0.19);
      if (amount <= 0) continue;
      this.water[from] -= amount;
      this.water[to] += amount;
    }
  }

  progress() {
    return this.layout.goals.map((goal) => {
      if (goal.tool === 'spawn') {
        return this.creatures.filter(({ x, z }) => {
          const cx = Math.round(x);
          const cz = Math.round(z);
          return within(cx, cz, goal.area) && this.water[cellIndex(cx, cz)] <= 0.34;
        }).length;
      }
      let total = 0;
      for (let z = goal.area[1]; z <= goal.area[3]; z++) {
        for (let x = goal.area[0]; x <= goal.area[2]; x++) {
          const i = cellIndex(x, z);
          if (goal.tool === 'dig' && this.terrain[i] <= goal.at) total++;
          if (goal.tool === 'build' && this.terrain[i] >= goal.at) total++;
          if (goal.tool === 'water' && this.water[i] >= 0.24) total++;
        }
      }
      return total;
    });
  }

  step(dt) {
    if (this.phase !== 'playing' && this.phase !== 'ready') return;
    if (this.phase === 'playing') this.tick++;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.flowTime += dt;
    while (this.flowTime >= FLOW_INTERVAL) {
      this.flowTime -= FLOW_INTERVAL;
      this.flow();
    }
    for (const creature of this.creatures) {
      creature.gait += dt * 1.8;
      creature.wander += dt * (0.7 + hash(creature.id + 8) * 0.5);
      const angle = creature.wander + creature.id * 2.4;
      const targetX = creature.homeX + Math.cos(angle) * 0.38;
      const targetZ = creature.homeZ + Math.sin(angle) * 0.38;
      const i = cellIndex(Math.round(creature.x), Math.round(creature.z));
      if (this.water[i] > 0.34) {
        const x = Math.round(creature.x);
        const z = Math.round(creature.z);
        const escape = [[x + 1, z], [x, z + 1], [x - 1, z], [x, z - 1]].find(([nx, nz]) =>
          inBounds(nx, nz) && this.water[cellIndex(nx, nz)] < 0.3
          && Math.abs(this.terrain[cellIndex(nx, nz)] - this.terrain[i]) <= 2);
        if (escape) [creature.homeX, creature.homeZ] = escape;
      }
      const dx = targetX - creature.x;
      const dz = targetZ - creature.z;
      creature.angle = Math.atan2(dx, dz);
      creature.x += dx * Math.min(1, dt * 5);
      creature.z += dz * Math.min(1, dt * 5);
    }

    if (this.phase !== 'playing' || !this.layout.goals.length) return;
    const progress = this.progress();
    const complete = this.layout.goals.every((goal, i) => progress[i] >= goal.count);
    this.goalTime = complete ? this.goalTime + dt : 0;
    if (this.goalTime >= 0.65) {
      this.phase = 'win';
      this.score += 250 * (this.level + 1);
      this.events.push({ tool: 'win', ...this.cursor, height: 0, points: 0, combo: 0 });
    }
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  check('liveClock', 'Only active play advances the simulation tick.', () => {
    const game = new Sandbox();
    game.step(0.016);
    game.phase = 'paused';
    game.step(0.016);
    if (game.tick !== 0) return false;
    game.phase = 'playing';
    game.step(0.016);
    return game.tick === 1;
  });
  check('terrain', 'Tools change real terrain and respect height and board limits.', () => {
    const game = new Sandbox(0, 'playing');
    for (let i = 0; i < 8; i++) game.use('dig', 0, 0);
    return game.terrain[0] === MIN_HEIGHT && !game.use('dig', 0, 0)
      && !game.use('build', -1, 0) && game.use('build', 0, 0) && game.terrain[0] === MIN_HEIGHT + 1;
  });
  check('water', 'Water flows downhill, pooling without creating or losing volume.', () => {
    const game = new Sandbox(0, 'playing');
    game.use('dig', 1, 0);
    game.use('water', 0, 0);
    for (let i = 0; i < 20; i++) game.flow();
    return game.water[1] > game.water[0]
      && Math.abs(game.water.reduce((sum, value) => sum + value, 0) - 1.4) < 0.0001;
  });
  check('creatures', 'Dry hoppers move and deep water rejects new hoppers.', () => {
    const game = new Sandbox(3, 'playing');
    if (game.use('spawn', 1, 4) || !game.use('spawn', 5, 5)) return false;
    game.step(0.1);
    return game.creatures[0].x !== 5 && game.progress()[0] === 1;
  });
  check('stageWin', 'Finishing a stage awards a bonus and freezes its clock.', () => {
    const game = new Sandbox(0, 'playing');
    for (let x = 5; x <= 7; x++) game.use('dig', x, 4);
    for (let i = 0; i < 60; i++) game.step(1 / 60);
    return game.phase === 'win' && game.score === 310 && game.tick < 60;
  });
  check('freePlay', 'Free Play can be edited indefinitely and resets cleanly.', () => {
    const game = new Sandbox(-1, 'playing');
    game.use('build', 5, 5);
    game.step(1);
    if (game.phase !== 'playing' || game.edits !== 1 || game.progress().length) return false;
    game.reset();
    return game.tick === 0 && game.score === 0 && game.edits === 0 && game.events.length === 0;
  });
  return checks;
}
