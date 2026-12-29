import { FIELD, STAGES } from './config.js';

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const gateWidth = 70;
const pearlOffsets = [-1, 0, 1];

function intersectsCircle(px, py, x, y, rx, ry) {
  return ((px - x) / (rx + FIELD.radius)) ** 2 + ((py - y) / (ry + FIELD.radius)) ** 2 < 1;
}

export function gateGeometry(gate, distance, time) {
  const x = gate.worldX - distance;
  const shift = Math.sin(time * 1.75 + gate.index * 1.4);
  const center = gate.center + shift * gate.drift;
  const openTop = center - gate.gap / 2;
  const openBottom = center + gate.gap / 2;
  const proximity = clamp(1 - Math.abs(x - FIELD.playerX - 34) / 126, 0, 1);
  const reach = proximity ** 1.55;
  const jaw = gate.hazard ? {
    x: x - 11 - reach * 29,
    y: gate.hazard === 'ceiling' ? openTop - 15 + reach * 49 : openBottom + 15 - reach * 49,
    reach,
  } : null;
  return { x, center, openTop, openBottom, jaw };
}

export class Game {
  constructor() {
    this.selectLevel(0);
  }

  selectLevel(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    this.levelIndex = index;
    this.level = STAGES[index];
    this.reset('title');
    return true;
  }

  reset(phase = 'playing') {
    this.phase = phase;
    this.player = { x: FIELD.playerX, y: 330, vy: 0, invincible: 0 };
    this.held = false;
    this.lives = FIELD.lives;
    this.score = 0;
    this.pearls = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.tick = 0;
    this.time = 0;
    this.distance = 0;
    this.current = 0;
    this.events = [];
    this.gates = this.level.gates.map((gate, index) => ({
      ...gate, index, worldX: FIELD.entry + index * this.level.spacing,
      pearls: pearlOffsets.map(offset => ({ offset, collected: false })), passed: false,
    }));
    this.finish = this.gates.at(-1).worldX + FIELD.exitOffset;
  }

  act(action) {
    switch (action) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset();
        return true;
      case 'restart':
        this.reset();
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.held = false;
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || !this.selectLevel(this.levelIndex + 1)) return false;
        this.reset();
        return true;
      case 'menu':
        return this.selectLevel(this.levelIndex);
      case 'dive':
      case 'press':
        if (this.phase !== 'playing') return false;
        if (!this.held) this.player.vy = Math.max(this.player.vy, FIELD.tap);
        this.held = true;
        return true;
      case 'rise':
      case 'release':
        this.held = false;
        return true;
      case 'tap':
        if (this.phase !== 'playing') return false;
        this.player.vy = Math.max(this.player.vy, FIELD.tap);
        return true;
      default:
        return false;
    }
  }

  hit(x, y) {
    if (this.player.invincible > 0) return;
    this.lives -= 1;
    this.combo = 0;
    this.player.invincible = FIELD.safeTime;
    this.events.push({ type: 'hit', x, y });
    if (this.lives === 0) {
      this.phase = 'gameover';
      this.held = false;
      this.events.push({ type: 'loss', x, y });
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, FIELD.maxStep);
    this.tick += 1;
    this.time += dt;
    this.distance += this.level.speed * dt;
    this.current = this.level.current * Math.sin(this.distance / 154);
    const p = this.player;
    p.invincible = Math.max(0, p.invincible - dt);
    const target = (this.held ? FIELD.dive : FIELD.rise) + this.current;
    p.vy += (target - p.vy) * (1 - Math.exp(-FIELD.response * dt));
    const rawY = p.y + p.vy * dt;
    p.y = clamp(rawY, FIELD.top + FIELD.radius, FIELD.bottom - FIELD.radius);
    if (p.y !== rawY) p.vy = 0;

    for (const gate of this.gates) {
      const { x, center, openTop, openBottom, jaw } = gateGeometry(gate, this.distance, this.time);
      if (x > p.x + 155 || x < p.x - 100) continue;
      const overlaps = Math.abs(x - p.x) < gateWidth / 2 + FIELD.radius - 6;
      const hitsReef = overlaps && (p.y - FIELD.radius < openTop || p.y + FIELD.radius > openBottom);
      const hitsJaw = jaw && jaw.reach > .12 && intersectsCircle(p.x, p.y, jaw.x, jaw.y, 26, 14);
      if (hitsReef || hitsJaw) this.hit(p.x, p.y);
      if (this.phase !== 'playing') return;

      for (const pearl of gate.pearls) {
        const px = x + pearl.offset * FIELD.pearlSpacing;
        const py = center + pearl.offset * FIELD.pearlSlope;
        if (pearl.collected || !intersectsCircle(p.x, p.y, px, py, 9, 9)) continue;
        pearl.collected = true;
        this.pearls += 1;
        this.combo += 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const points = 100 + Math.min(this.combo - 1, 8) * 25;
        this.score += points;
        this.events.push({ type: 'pearl', x: px, y: py, points, combo: this.combo });
      }
      if (!gate.passed && x + gateWidth / 2 < p.x - FIELD.radius) {
        gate.passed = true;
        this.score += 50;
        if (gate.pearls.every(pearl => !pearl.collected)) this.combo = 0;
      }
    }
    if (this.distance + p.x >= this.finish) {
      this.phase = 'victory';
      this.held = false;
      this.score += this.lives * 250;
      this.events.push({ type: 'win', x: p.x, y: p.y });
    }
  }

  get progress() {
    return clamp(this.distance / (this.finish - FIELD.playerX), 0, 1);
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const sandbox = new Game();
  const ready = sandbox.phase === 'title' && sandbox.tick === 0 && sandbox.act('start');
  sandbox.act('dive');
  sandbox.update(1 / 60);
  const dove = sandbox.player.y > 330;
  sandbox.act('rise');
  for (let i = 0; i < 33; i++) sandbox.update(1 / 60);
  const movement = dove && sandbox.player.y < 330;

  sandbox.act('pause');
  const pausedTick = sandbox.tick;
  sandbox.update(1 / 60);
  const frozen = sandbox.tick === pausedTick;
  sandbox.act('resume');
  sandbox.update(1 / 60);
  const clock = frozen && sandbox.tick === pausedTick + 1;

  sandbox.act('restart');
  const first = sandbox.gates[0];
  sandbox.distance = first.worldX - FIELD.playerX;
  sandbox.player.y = first.center;
  sandbox.update(1 / 60);
  const collection = sandbox.pearls === 1 && sandbox.score === 100 && sandbox.combo === 1;

  sandbox.player.y = first.center - first.gap / 2 - 18;
  sandbox.update(1 / 60);
  sandbox.update(1 / 60);
  const shielded = sandbox.lives === FIELD.lives - 1 && sandbox.combo === 0;
  sandbox.player.invincible = 0;
  sandbox.update(1 / 60);
  sandbox.player.invincible = 0;
  sandbox.update(1 / 60);
  const collision = shielded && sandbox.lives === 0 && sandbox.phase === 'gameover';

  sandbox.act('restart');
  sandbox.distance = sandbox.finish - FIELD.playerX - 1;
  sandbox.update(1 / 60);
  const finished = sandbox.phase === 'victory' && sandbox.score === FIELD.lives * 250;
  const progression = finished && sandbox.act('next_level') && sandbox.levelIndex === 1
    && sandbox.phase === 'playing' && sandbox.tick === 0 && sandbox.score === 0;

  const stages = STAGES.length >= 8 && STAGES.length <= 12 && STAGES.every((stage, index) =>
    stage.gates.length > 0 && (index === 0 || stage.speed > STAGES[index - 1].speed)
    && stage.gates.every(gate => gate.center - gate.gap / 2 - gate.drift > FIELD.top - 20
      && gate.center + gate.gap / 2 + gate.drift < FIELD.bottom + 12));
  return {
    ready: check(ready, 'The title starts a fresh run at tick zero.'),
    movement: check(movement, 'Press dives and release rises under live swim physics.'),
    clock: check(clock, 'Paused updates freeze time and resumed updates advance it.'),
    collection: check(collection, 'A pearl awards points and starts a combo.'),
    collision: check(collision, 'Reef contact uses temporary protection and the last hit ends the run.'),
    progression: check(progression, 'The exit awards a life bonus and opens the next stage.'),
    stages: check(stages, 'The handcrafted routes increase in speed and leave a usable opening.'),
  };
}
