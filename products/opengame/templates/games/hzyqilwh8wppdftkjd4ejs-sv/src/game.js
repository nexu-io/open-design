import { FIELD, POWERS, STAGES, VARIANTS } from './config.js';

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const powerNames = Object.keys(POWERS);

export class Flight {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.reset();
  }

  reset(mode = 'circuit', index = 0, goalIndex = 0) {
    this.mode = mode;
    this.index = index;
    this.course = mode === 'circuit' ? STAGES[index] : VARIANTS[index];
    this.goalIndex = goalIndex;
    this.target = this.course.goals?.[goalIndex] ?? Infinity;
    this.phase = 'title';
    this.player = { x: FIELD.playerX, y: FIELD.playerY, vy: 0 };
    this.gates = [];
    this.events = [];
    this.effects = {};
    this.elapsed = 0;
    this.distance = 0;
    this.serial = 0;
    this.score = 0;
    this.passed = 0;
    this.stars = 0;
    this.combo = 0;
    this.clean = true;
    this.shield = false;
    this.grace = 0;
  }

  start() {
    this.phase = 'playing';
    this.addGate(FIELD.firstPipe);
    this.flap();
  }

  emit(type, payload = {}) {
    this.events.push({ type, ...payload });
  }

  flap() {
    if (this.phase !== 'playing') return;
    const glide = this.effects.float || this.course.glide;
    this.player.vy = FIELD.flap * (glide ? .81 : 1);
    this.emit('flap', { x: this.player.x, y: this.player.y });
  }

  addGate(x) {
    const i = this.serial++;
    const { course } = this;
    const opening = course.gap - Math.min(22, this.passed * (course.ramp ? .6 : 0));
    const bend = course.path
      ? course.path[i % course.path.length]
      : (this.random() - .5) * 1.12;
    const center = 308 + bend * 140;
    const interval = course.loot ?? 3;
    const loot = (i + 2) % interval === 0
      ? powerNames[(Math.floor((i + 2) / interval) - 1 + this.index + this.goalIndex * 2) % powerNames.length]
      : 'star';
    this.gates.push({
      x, i, center, base: center, opening, loot,
      sway: course.sway ? Math.max(0, course.sway - (i === 0 && this.mode === 'circuit' ? 10 : 0)) : 0,
      scored: false, struck: false,
    });
  }

  get radius() {
    return FIELD.radius * (this.effects.shrink ? .58 : 1);
  }

  get multiplier() {
    return this.effects.five ? 5 : this.effects.double ? 2 : 1;
  }

  get immune() {
    return this.effects.ghost || this.effects.invincible || this.grace > 0;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    for (const id of Object.keys(this.effects)) {
      this.effects[id] -= dt;
      if (this.effects[id] <= 0) delete this.effects[id];
    }
    this.grace = Math.max(0, this.grace - dt);
    const { player, course } = this;
    const gravity = this.effects.float || course.glide ? FIELD.gravity * .59 : FIELD.gravity;
    player.vy = Math.min(FIELD.maxFall, player.vy + gravity * dt);
    player.y += player.vy * dt;
    if (player.y - this.radius <= FIELD.ceiling || player.y + this.radius >= FIELD.floor) {
      player.y = clamp(player.y, FIELD.ceiling + this.radius, FIELD.floor - this.radius);
      player.vy = 0;
      if (!this.immune && !this.absorb()) return this.finish(false);
    }

    const scale = this.effects.freeze ? 0 : this.effects.slow ? .58 : 1;
    const travel = (course.speed + Math.min(58, this.passed * (course.ramp ?? 0))) * dt * scale;
    this.distance += travel;
    for (const gate of this.gates) {
      gate.x -= travel;
      gate.center = gate.base + Math.sin(this.distance / 79 + gate.i * 1.65) * gate.sway;
      this.checkLoot(gate);
      const overlaps = player.x + this.radius > gate.x - 3 && player.x - this.radius < gate.x + FIELD.pipeWidth + 3;
      const outside = Math.abs(player.y - gate.center) + this.radius > gate.opening / 2;
      if (overlaps && outside && !this.immune && !gate.struck) {
        if (!this.absorb()) return this.finish(false);
        gate.struck = true;
      }
      if (!gate.scored && gate.x + FIELD.pipeWidth + 3 < player.x - this.radius) {
        gate.scored = true;
        this.score += this.multiplier;
        this.passed++;
        this.combo++;
        this.emit('score', { x: player.x, y: player.y, value: this.multiplier, combo: this.combo });
        if (this.passed >= this.target) {
          this.award(this.clean ? 3 : 2);
          return this.finish(true);
        }
      }
    }

    while (this.gates[0]?.x < -FIELD.pipeWidth - 12) this.gates.shift();
    const last = this.gates.at(-1);
    if (last && last.x <= FIELD.width) this.addGate(last.x + course.spacing);
  }

  checkLoot(gate) {
    if (!gate.loot) return;
    const x = gate.x + FIELD.pipeWidth / 2;
    if (Math.hypot(this.player.x - x, this.player.y - gate.center) > this.radius + 14) return;
    const id = gate.loot;
    gate.loot = null;
    if (id === 'star') this.award(1);
    else if (id === 'shield') this.shield = true;
    else this.effects[id] = POWERS[id].duration;
    this.emit('loot', { x, y: gate.center, id });
  }

  award(count) {
    this.stars += count;
    this.emit('stars', { count });
  }

  absorb() {
    if (!this.shield) return false;
    this.shield = false;
    this.grace = .9;
    this.combo = 0;
    this.clean = false;
    this.emit('shield', { x: this.player.x, y: this.player.y });
    return true;
  }

  finish(won) {
    this.phase = won ? 'victory' : 'gameover';
    this.emit(won ? 'win' : 'loss', { x: this.player.x, y: this.player.y });
  }
}

export function goalId(stage, goal) {
  return STAGES.slice(0, stage).reduce((total, entry) => total + entry.goals.length, goal);
}

export function saveGoal(goals, stage, goal) {
  const id = goalId(stage, goal);
  if (!goals.includes(id)) goals.push(id);
}

export function runFlightTests() {
  const flight = new Flight(() => .5);
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const results = {};
  flight.start();
  const initial = flight.player.y;
  flight.update(FIELD.step);
  results.flap = check(flight.player.y < initial && flight.tick === 1, 'A flap lifts the bird and the simulation advances once.');
  flight.phase = 'paused';
  const pausedY = flight.player.y;
  flight.update(FIELD.step);
  results.pause = check(flight.player.y === pausedY && flight.tick === 1, 'A paused simulation preserves position and tick.');
  flight.reset();
  flight.start();
  flight.gates[0].x = 40;
  flight.gates[0].loot = null;
  flight.effects.double = 3;
  flight.update(FIELD.step);
  flight.update(FIELD.step);
  results.score = check(flight.passed === 1 && flight.score === 2, 'A gate scores exactly once and applies the multiplier.');
  flight.gates[0].x = flight.player.x - 7;
  flight.gates[0].base = 135;
  flight.player.y = 412;
  flight.shield = true;
  flight.update(FIELD.step);
  const survived = flight.phase === 'playing' && !flight.shield && flight.grace > 0;
  flight.grace = 0;
  flight.gates[0].struck = false;
  flight.update(FIELD.step);
  results.collision = check(survived && flight.phase === 'gameover', 'A shield absorbs one impact and an unprotected impact ends the run.');
  flight.reset('endless', 2);
  flight.start();
  const gate = flight.gates[0];
  gate.x = flight.player.x - FIELD.pipeWidth / 2;
  gate.base = flight.player.y;
  gate.sway = 0;
  gate.loot = 'freeze';
  flight.update(FIELD.step);
  const lockedX = gate.x;
  flight.update(FIELD.step);
  results.boost = check(flight.effects.freeze > 0 && gate.x === lockedX && !gate.loot, 'Collecting freeze stops the gate and consumes the pickup.');
  flight.reset();
  flight.start();
  flight.passed = flight.target - 1;
  flight.gates[0].x = 40;
  flight.update(FIELD.step);
  const goals = [];
  saveGoal(goals, 0, 0);
  saveGoal(goals, 0, 0);
  results.victory = check(flight.phase === 'victory' && flight.stars === 3 && goals.length === 1, 'Completing the target awards stars and saves one unique goal.');
  return results;
}
