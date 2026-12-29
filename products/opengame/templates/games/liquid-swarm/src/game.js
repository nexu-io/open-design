import { FIELD, LEVELS, RULES } from './config.js';

const { left, right, top, bottom } = FIELD;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const within = (a, b, radius) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 <= radius ** 2;
const inside = ({ x, z }) => x >= left && x <= right && z >= top && z <= bottom;

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = clamp(index, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.phase = phase;
    this.result = null;
    this.reason = null;
    this.player = { ...this.level.start, vx: 0, vz: 0 };
    this.target = null;
    this.direction = null;
    this.drops = this.level.drops.map(drop => ({ ...drop, collected: false }));
    this.hazards = this.level.patrols.map(patrol => ({ ...patrol }));
    this.events = [];
    this.remaining = this.level.seconds;
    this.elapsed = 0;
    this.health = RULES.health;
    this.score = 0;
    this.collected = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTime = 0;
    this.invulnerable = 0;
    this.updatePatrols();
  }

  get gateOpen() {
    return this.collected >= this.level.quota;
  }

  aim(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.target = { x: clamp(x, left, right), z: clamp(z, top, bottom) };
    this.direction = null;
    return true;
  }

  steer(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const length = Math.hypot(x, z);
    this.direction = length ? { x: x / length, z: z / length } : null;
    this.target = null;
    return true;
  }

  updatePatrols() {
    this.level.patrols.forEach((patrol, index) => {
      const offset = Math.sin(this.elapsed * patrol.rate + patrol.phase);
      const hazard = this.hazards[index];
      hazard.x = patrol.x + patrol.swingX * offset;
      hazard.z = patrol.z + patrol.swingZ * offset;
    });
  }

  move(dt) {
    const { player, target, direction } = this;
    const dx = target ? target.x - player.x : direction?.x ?? 0;
    const dz = target ? target.z - player.z : direction?.z ?? 0;
    const length = Math.hypot(dx, dz);
    if (!length) {
      player.vx = player.vz = 0;
      return;
    }
    const step = Math.min(RULES.speed * dt, target ? length : Infinity);
    const nextX = clamp(player.x + dx / length * step, left, right);
    const nextZ = clamp(player.z + dz / length * step, top, bottom);
    player.vx = (nextX - player.x) / dt;
    player.vz = (nextZ - player.z) / dt;
    player.x = nextX;
    player.z = nextZ;
    if (target && step === length) this.target = null;
  }

  finish(result, reason) {
    this.phase = result === 'win' ? 'victory' : 'gameover';
    this.result = result;
    this.reason = reason;
    this.events.push({ type: result, x: this.player.x, z: this.player.z });
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxStep);
    this.tick++;
    this.elapsed += dt;
    this.remaining = Math.max(0, this.remaining - dt);
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;

    this.move(dt);
    this.updatePatrols();
    for (const drop of this.drops) {
      if (drop.collected || !within(this.player, drop, RULES.pickupRadius)) continue;
      drop.collected = true;
      this.collected++;
      this.combo = Math.min(RULES.maxCombo, this.combo + 1);
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.comboTime = RULES.comboWindow;
      const points = RULES.points * this.combo;
      this.score += points;
      this.events.push({ type: 'drop', ...drop, points, combo: this.combo });
      if (this.collected === this.level.quota) this.events.push({ type: 'open', ...this.level.gate });
    }

    if (!this.invulnerable && this.hazards.some(hazard => within(this.player, hazard, hazard.radius + RULES.swarmRadius))) {
      this.health--;
      this.combo = 0;
      this.comboTime = 0;
      this.invulnerable = RULES.invulnerability;
      this.events.push({ type: 'hit', x: this.player.x, z: this.player.z });
      if (!this.health) return this.finish('loss', 'stability');
    }

    if (this.gateOpen && within(this.player, this.level.gate, RULES.gateRadius)) {
      this.score += Math.ceil(this.remaining) * 20 + this.health * 150;
      this.finish('win', 'gate');
    } else if (!this.remaining) {
      this.finish('loss', 'time');
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error instanceof Error ? error.message : String(error) };
    }
  };
  const fresh = (index = 0) => {
    const game = new Game();
    game.load(index);
    return game;
  };
  check('stage layouts', 'The stage count, coordinates, patrols and droplet quotas are valid.', () =>
    LEVELS.length >= 8 && LEVELS.length <= 12 && LEVELS.every(level => {
      const points = [level.start, level.gate, ...level.drops];
      return points.every(inside) && new Set(points.map(({ x, z }) => x + ',' + z)).size === points.length &&
        level.drops.length >= level.quota && level.patrols.every(({ x, z, swingX, swingZ }) =>
          inside({ x: x - swingX, z: z - swingZ }) && inside({ x: x + swingX, z: z + swingZ }));
    }));
  check('movement', 'A tap moves the swarm toward its target and clamps out-of-field input.', () => {
    const game = fresh();
    const x = game.player.x;
    if (!game.aim(10000, game.player.z) || game.target.x !== right) return false;
    game.update(1 / 60);
    return game.player.x > x && game.player.x < right && !game.aim(NaN, 50);
  });
  check('live clock', 'Only playing updates advance the tick. Pausing freezes the clock.', () => {
    const game = fresh();
    game.update(1);
    const remaining = game.remaining;
    game.phase = 'paused';
    game.update(1);
    return game.tick === 1 && game.remaining === remaining && remaining === game.level.seconds - RULES.maxStep;
  });
  check('collection and gate', 'Pickups score a combo, open the gate at quota and award a win on entry.', () => {
    const game = fresh();
    Object.assign(game.player, game.level.gate);
    game.update(1 / 60);
    if (game.result !== null) return false;
    for (const drop of game.drops.slice(0, game.level.quota)) {
      Object.assign(game.player, drop);
      game.update(1 / 60);
    }
    if (!game.gateOpen || game.combo !== game.level.quota || game.score <= RULES.points * game.collected) return false;
    Object.assign(game.player, game.level.gate);
    game.update(1 / 60);
    return game.result === 'win';
  });
  check('hazard contact', 'Patrol contact costs stability once during the invulnerability window.', () => {
    const game = fresh(1);
    Object.assign(game.player, game.hazards[0]);
    game.update(1 / 60);
    game.update(1 / 60);
    return game.health === RULES.health - 1 && game.invulnerable > 0 && game.result === null;
  });
  check('timeout and restart', 'Time expires into a loss. Restart clears the round and preserves the live tick.', () => {
    const game = fresh();
    game.remaining = 0.001;
    game.update(1 / 60);
    if (game.result !== 'loss' || game.reason !== 'time') return false;
    game.load(0);
    return game.result === null && game.collected === 0 && game.remaining === game.level.seconds && game.tick === 1;
  });
  return checks;
}
