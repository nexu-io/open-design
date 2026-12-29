import { clamp, FIELD, PHYSICS, STAGES } from './config.js';

const height = FIELD.halfCube;
const diameter = 2 * height;

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    this.index = clamp(index, 0, STAGES.length - 1);
    this.stage = STAGES[this.index];
    this.phase = phase;
    this.score = this.shots = this.chain = this.bestChain = this.merges = 0;
    this.aim = 0;
    this.serial = 0;
    this.shotAge = this.calm = 0;
    this.busy = false;
    this.events = [];
    this.cubes = this.stage.layout.map(([x, z, value]) => this.cube(x, z, value));
    this.highest = Math.max(...this.cubes.map(cube => cube.value));
  }

  cube(x, z, value, motion = {}) {
    return { id: ++this.serial, x, z, y: height, value, vx: 0, vz: 0, vy: 0, age: 0, ...motion };
  }

  valueAt(index) {
    const queue = this.stage.shots;
    return queue[index % queue.length];
  }

  setAim(x) {
    if (this.phase === 'playing' && Number.isFinite(x)) this.aim = clamp(x, -FIELD.aimLimit, FIELD.aimLimit);
  }

  fire(x = this.aim) {
    if (this.phase !== 'playing' || this.busy || this.shots >= this.stage.budget) return false;
    this.setAim(x);
    const cube = this.cube(this.aim, FIELD.launch, this.valueAt(this.shots), { vy: 2.6, vz: -PHYSICS.shotSpeed });
    this.cubes.push(cube);
    this.shots++;
    this.chain = this.shotAge = this.calm = 0;
    this.busy = true;
    this.events.push({ type: 'shot', x: cube.x, z: cube.z, value: cube.value });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.busy) return;

    this.shotAge += dt;
    for (const cube of this.cubes) this.move(cube, dt);
    this.collide();

    const active = this.cubes.some(cube => Math.hypot(cube.vx, cube.vz) > PHYSICS.settleSpeed || cube.y > height + 0.1);
    this.calm = active ? 0 : this.calm + dt;
    if (this.calm >= PHYSICS.settleTime || this.shotAge >= PHYSICS.shotTimeout) this.finishShot();
  }

  move(cube, dt) {
    cube.age += dt;
    const drag = Math.exp(-PHYSICS.drag * dt);
    cube.vx *= drag;
    cube.vz *= drag;
    cube.x += cube.vx * dt;
    cube.z += cube.vz * dt;
    if (cube.y > height || cube.vy > 0) {
      cube.vy -= PHYSICS.gravity * dt;
      cube.y += cube.vy * dt;
      if (cube.y < height) {
        cube.y = height;
        cube.vy = cube.vy < -1.65 ? -cube.vy * 0.39 : 0;
      }
    }
    const edge = FIELD.halfWidth - height;
    if (Math.abs(cube.x) > edge) {
      cube.x = clamp(cube.x, -edge, edge);
      cube.vx = -cube.vx * PHYSICS.rebound;
    }
    if (cube.z < FIELD.back + height || cube.z > FIELD.front - height) {
      cube.z = clamp(cube.z, FIELD.back + height, FIELD.front - height);
      cube.vz = -cube.vz * PHYSICS.rebound;
      if (Math.abs(cube.vz) > 2) cube.vy = 2.2;
    }
  }

  collide() {
    for (let i = 0; i < this.cubes.length; i++) {
      const a = this.cubes[i];
      for (let j = i + 1; j < this.cubes.length; j++) {
        const b = this.cubes[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distance = Math.hypot(dx, dz);
        if (distance > diameter) continue;
        if (a.value === b.value) {
          this.merge(i, j, a, b);
          i--;
          break;
        }

        const nx = distance > 0.0001 ? dx / distance : 1;
        const nz = distance > 0.0001 ? dz / distance : 0;
        const overlap = (diameter - distance) * 0.5;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;
        const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (closing <= 0) continue;
        const impulse = closing * 0.76;
        a.vx -= impulse * nx;
        a.vz -= impulse * nz;
        b.vx += impulse * nx;
        b.vz += impulse * nz;
        if (closing > 2.5) {
          a.vy = Math.max(a.vy, 2);
          b.vy = Math.max(b.vy, 2.7);
        }
        if (closing > 3.5) this.events.push({ type: 'hit', x: b.x, z: b.z, speed: closing });
      }
    }
  }

  merge(i, j, a, b) {
    const value = a.value * 2;
    const forward = a.vz + b.vz;
    const merged = this.cube((a.x + b.x) * 0.5, (a.z + b.z) * 0.5, value, {
      y: Math.max(a.y, b.y), vx: (a.vx + b.vx) * 0.54,
      vz: forward < -1 ? Math.min(-8.5, forward * 0.75) : forward * 0.66,
      vy: 4.15,
    });
    this.cubes.splice(j, 1);
    this.cubes.splice(i, 1, merged);
    this.chain++;
    this.merges++;
    this.highest = Math.max(value, this.highest);
    this.bestChain = Math.max(this.chain, this.bestChain);
    const points = value * this.chain;
    this.score += points;
    this.events.push({ type: 'merge', x: merged.x, y: merged.y, z: merged.z, value, points, chain: this.chain });
  }

  finishShot() {
    this.busy = false;
    for (const cube of this.cubes) {
      cube.vx = cube.vy = cube.vz = 0;
      cube.y = height;
    }
    if (this.highest >= this.stage.goal) this.phase = 'win';
    else if (this.shots >= this.stage.budget || this.cubes.some(cube => cube.z > FIELD.limit)) this.phase = 'loss';
    if (this.phase !== 'playing') this.events.push({ type: this.phase });
  }
}

export function selfTests() {
  const settle = game => {
    for (let i = 0; i < 480 && game.busy; i++) game.step(PHYSICS.step);
  };
  const cases = {
    'Every handcrafted stage is solvable': game => {
      const solutions = [[0], [-2], [2], [0], [-2], [0], [0, 2], [0, -2], [2, 0], [0, -1, 2]];
      return STAGES.length === solutions.length && solutions.every((aims, index) => {
        game.load(index);
        for (const aim of aims) {
          if (!game.fire(aim)) return false;
          settle(game);
        }
        return game.phase === 'win' && game.highest === STAGES[index].goal;
      });
    },
    'Aim respects lane bounds': game => (game.setAim(99), game.aim === FIELD.aimLimit),
    'Launch consumes one shot': game => game.fire() && !game.fire() && game.shots === 1,
    'Matching cubes create a chain': game => {
      game.fire(0);
      settle(game);
      return game.bestChain === 2 && game.score === 20 && game.phase === 'win';
    },
    'Mismatches bounce without merging': game => {
      game.cubes = [game.cube(0, 1, 16)];
      game.fire(0);
      for (let i = 0; i < 45; i++) game.step(PHYSICS.step);
      return game.cubes.length === 2 && game.cubes[0].vz < 0 && game.merges === 0;
    },
    'Paused ticks stay frozen': game => {
      game.step(PHYSICS.step);
      game.phase = 'paused';
      game.step(PHYSICS.step);
      return game.tick === 1 && !game.fire();
    },
    'Shot budget ends the round': game => {
      game.shots = game.stage.budget;
      game.finishShot();
      return game.phase === 'loss';
    },
  };

  return Object.fromEntries(Object.entries(cases).map(([name, check]) => {
    const game = new Game();
    game.load(0);
    try {
      const pass = Boolean(check(game));
      return [name, { pass, detail: pass ? 'Verified on an isolated round.' : 'Simulation expectation failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
