import { CANNON, FIELD, LEVELS, clamp } from './config.js';

const RADII = { fort: 27, crate: 17, barrel: 15 };
const SPREAD = [0, -0.031, 0.031];

export function aimFromDrag(dx, dy) {
  return {
    angle: clamp(Math.atan2(-dx, Math.max(42, dy)), -CANNON.angleLimit, CANNON.angleLimit),
    power: clamp(0.24 + Math.hypot(dx, dy) / 185, 0.24, 1)
  };
}

export function flight(angle, power, time) {
  const progress = clamp(time / (0.52 + power * 0.44), 0, 1);
  const distance = 45 + (185 + 320 * power) * progress * (1.14 - 0.14 * progress);
  return {
    x: CANNON.x + Math.sin(angle) * distance,
    y: CANNON.y - Math.cos(angle) * distance,
    progress
  };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    this.stage = clamp(index, 0, LEVELS.length - 1);
    this.level = LEVELS[this.stage];
    this.phase = phase;
    this.targets = this.level.targets.map(target => ({ ...target, radius: RADII[target.kind], maxHp: target.hp, flash: 0, fall: 0 }));
    this.gates = this.level.gates.map((gate, id) => ({ ...gate, id, flash: 0 }));
    this.angle = 0;
    this.power = CANNON.defaultPower;
    this.waves = this.level.waves;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.time = 0;
    this.cooldown = 0;
    this.finish = 0;
    this.shots = [];
    this.queue = [];
    this.events = [];
  }

  aim(angle, power) {
    if (this.phase !== 'playing' || this.finish || !Number.isFinite(angle) || !Number.isFinite(power)) return false;
    this.angle = clamp(angle, -CANNON.angleLimit, CANNON.angleLimit);
    this.power = clamp(power, 0.24, 1);
    return true;
  }

  fire() {
    if (this.phase !== 'playing' || this.cooldown > 0 || !this.waves || this.finish) return false;
    this.waves--;
    this.combo = 0;
    this.cooldown = 0.99;
    this.queue = SPREAD.map((offset, index) => ({
      delay: index * 0.075, angle: this.angle + offset, power: this.power,
      announce: index === 0
    }));
    return true;
  }

  emit(type, x, y, extra = {}) {
    this.events.push({ type, x, y, ...extra });
  }

  damage(target, amount, multiplier) {
    if (target.hp <= 0) return;
    target.hp = Math.max(0, target.hp - amount);
    target.flash = 1;
    if (target.hp) {
      this.emit('hit', target.x, target.y);
      return;
    }
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = (target.kind === 'fort' ? 300 : 100) * multiplier + 50 * (this.combo - 1);
    this.score += points;
    this.emit(target.kind === 'barrel' ? 'blast' : 'break', target.x, target.y, { points, combo: this.combo, kind: target.kind });
    if (target.kind === 'barrel') {
      for (const nearby of this.targets) {
        if (Math.hypot(nearby.x - target.x, nearby.y - target.y) <= 67) this.damage(nearby, 3, multiplier);
      }
    }
  }

  advanceShot(shot, dt) {
    const previousY = shot.y;
    const previousX = shot.x;
    shot.age += dt;
    const { x, y, progress } = flight(shot.angle, shot.power, shot.age);
    shot.x = x + shot.offset * clamp((shot.age - shot.splitTime) * 8, 0, 1);
    shot.y = y;
    for (const gate of this.gates) {
      if (previousY < gate.y || y > gate.y || previousY === y || shot.passed.has(gate.id)) continue;
      const crossX = previousX + (shot.x - previousX) * ((previousY - gate.y) / (previousY - y));
      if (Math.abs(crossX - gate.x) > 35) continue;
      shot.passed.add(gate.id);
      shot.multiplier = Math.max(shot.multiplier, gate.factor);
      gate.flash = 1;
      if (this.time - (gate.lastSound ?? -1) > 0.15) {
        gate.lastSound = this.time;
        this.emit('gate', crossX, gate.y, { factor: gate.factor });
      }
      if (!shot.copy) {
        const offsets = gate.factor === 3 ? [-16, 16] : [crossX < gate.x ? 14 : -14];
        for (const offset of offsets) {
          this.shots.push({ ...shot, copy: true, offset, splitTime: shot.age, passed: new Set(shot.passed) });
        }
      }
    }
    for (const target of this.targets) {
      if (target.hp <= 0 || Math.hypot((shot.x - target.x) * 0.96, shot.y - target.y) > target.radius + 4) continue;
      this.damage(target, shot.multiplier, shot.multiplier);
      this.emit('tumble', shot.x, shot.y, { angle: shot.angle, multiplier: shot.multiplier });
      return false;
    }
    if (progress >= 1 || shot.x < -25 || shot.x > FIELD.width + 25) {
      this.emit('land', shot.x, shot.y);
      return false;
    }
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const target of this.targets) {
      target.flash = Math.max(0, target.flash - dt * 5);
      if (!target.hp) target.fall += dt;
    }
    for (const gate of this.gates) gate.flash = Math.max(0, gate.flash - dt * 3);
    for (const entry of this.queue) {
      entry.delay -= dt;
      if (entry.delay > 0) continue;
      const start = flight(entry.angle, entry.power, 0);
      this.shots.push({
        ...start, angle: entry.angle, power: entry.power, age: 0,
        offset: 0, splitTime: 0, multiplier: 1, passed: new Set(), copy: false
      });
      if (entry.announce) this.emit('fire', start.x, start.y, { angle: entry.angle, power: entry.power });
    }
    this.queue = this.queue.filter(entry => entry.delay > 0);
    const activeShots = this.shots;
    this.shots = [];
    for (const shot of activeShots) {
      if (this.advanceShot(shot, dt)) this.shots.push(shot);
    }
    const cleared = this.remaining === 0;
    const exhausted = this.waves === 0 && this.queue.length === 0 && this.shots.length === 0;
    if (cleared || exhausted) {
      this.finish += dt;
      if (this.finish > 0.50) {
        this.phase = cleared ? 'win' : 'loss';
        this.emit(this.phase, CANNON.x, CANNON.y);
      }
    }
  }

  get remaining() {
    return this.targets.filter(target => target.kind !== 'barrel' && target.hp > 0).length;
  }

  getState() {
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x: CANNON.x, z: CANNON.y } },
      phase: this.phase, result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null
    };
  }

  getStats() {
    return {
      score: this.score, level: this.stage + 1, tick: this.tick, waves: this.waves,
      remaining: this.remaining, combo: this.combo, bestCombo: this.bestCombo
    };
  }

  action(action) {
    const type = typeof action === 'string' ? action : action?.type;
    switch (type) {
      case 'select_level':
        if (this.phase !== 'ready' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
        this.load(action.level - 1, 'ready');
        return true;
      case 'start':
      case 'restart':
        this.load(this.stage);
        return true;
      case 'next_level':
        if (this.stage === LEVELS.length - 1) return false;
        this.load(this.stage + 1);
        return true;
      case 'menu':
        this.load(this.stage, 'ready');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'aim':
        return this.aim(action.angle, action.power);
      case 'fire':
      case 'shoot':
        return this.fire();
      default:
        return false;
    }
  }
}
