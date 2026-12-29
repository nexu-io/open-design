import { RULES, STAGES, THREATS, PALETTE, clamp } from './config.js';

export class Game {
  constructor() {
    this.tick = 0;
    this.level = 0;
    this.reset('title');
  }

  get stage() { return STAGES[this.level]; }

  reset(phase) {
    this.phase = phase;
    this.reason = '';
    this.player = { x: 0, z: RULES.contact, target: 0 };
    this.clock = this.score = this.rescued = this.kills = this.combo = this.wave = 0;
    this.comboUntil = this.boostUntil = this.safeUntil = this.nextShot = this.shake = 0;
    this.armor = RULES.armor;
    this.squad = 1;
    this.serial = 0;
    this.entities = [];
    this.shots = [];
    this.effects = [];
    this.sounds = [];
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level)) return false;
    this.level = clamp(level, 0, STAGES.length - 1);
    return true;
  }

  action(type, data = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        if (Number.isInteger(data.level)) this.select(data.level - 1);
        this.reset('playing');
        return true;
      case 'restart':
        this.reset('playing');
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
        if (this.phase !== 'victory' || this.level >= STAGES.length - 1) return false;
        this.level++;
        this.reset('playing');
        return true;
      case 'menu':
        this.reset('title');
        return true;
      case 'select_level':
        return Number.isInteger(data.level) && this.select(data.level - 1);
      case 'steer':
      case 'move':
        if (this.phase !== 'playing' || !Number.isFinite(data.x)) return false;
        this.player.target = clamp(data.x, -RULES.edge, RULES.edge);
        return true;
      case 'shoot':
      case 'fire':
        if (this.phase !== 'playing') return false;
        this.fire();
        return true;
      default: return false;
    }
  }

  spawn(kind, x, z = 0) {
    this.entities.push({ id: this.serial++, kind, x, origin: x, z, hp: THREATS[kind].hp, flash: 0 });
  }

  emit(x, z, color, label = '', count = 12) {
    this.effects.push({ x, z, color, label, count, time: this.clock, seed: this.serial++ });
  }

  fire() {
    if (this.clock < this.nextShot) return;
    const boosted = this.clock < this.boostUntil;
    this.nextShot = this.clock + (boosted ? RULES.shotDelay * 0.48 : RULES.shotDelay);
    for (let index = 0; index < this.squad; index++) {
      this.shots.push({
        x: this.player.x + (index - (this.squad - 1) / 2) * 0.067,
        z: RULES.contact - 0.032, damage: boosted ? 2 : 1,
      });
    }
    this.emit(this.player.x, RULES.contact - 0.035, PALETTE.gold, '', 4);
    this.sounds.push(boosted ? 'boostShot' : 'shot');
  }

  contacts(entity) {
    if (entity.kind === 'ammo') {
      this.boostUntil = this.clock + RULES.boostTime;
      this.score += 100;
      this.emit(entity.x, entity.z, PALETTE.gold, 'RAPID FIRE');
      this.sounds.push('ammo');
    } else if (entity.kind === 'survivor') {
      this.rescued++;
      this.squad = Math.min(RULES.maxSquad, this.squad + 1);
      this.armor = Math.min(RULES.armor, this.armor + 1);
      this.score += 300;
      this.emit(entity.x, entity.z, PALETTE.blue, 'RESCUED +300');
      this.sounds.push('rescue');
    } else if (this.clock >= this.safeUntil) {
      this.armor--;
      this.combo = 0;
      this.safeUntil = this.clock + RULES.invulnerableTime;
      this.shake = 0.3;
      this.emit(entity.x, entity.z, PALETTE.red, 'ARMOR LOST', 20);
      this.sounds.push('hurt');
      if (!this.armor) this.finish(false, 'The squad was overrun.');
    }
    entity.removed = true;
  }

  hit(shot, previousZ) {
    let target;
    for (const entity of this.entities) {
      if (entity.removed || (!entity.hp && entity.kind !== 'barrier')) continue;
      if (Math.abs(shot.x - entity.x) > THREATS[entity.kind].radius) continue;
      if (shot.z > entity.z + 0.026 || previousZ < entity.z - 0.026) continue;
      if (!target || entity.z > target.z) target = entity;
    }
    if (!target) return false;
    target.flash = this.clock + 0.075;
    if (target.kind === 'barrier') {
      this.emit(target.x, target.z, PALETTE.gold, '', 3);
      return true;
    }
    target.hp -= shot.damage;
    const killed = target.hp <= 0;
    if (killed) {
      target.removed = true;
      this.kills++;
      this.combo++;
      this.comboUntil = this.clock + RULES.comboTime;
      const multiplier = Math.min(5, 1 + Math.floor((this.combo - 1) / 3));
      const points = THREATS[target.kind].score * multiplier;
      this.score += points;
      this.emit(target.x, target.z, PALETTE.green, multiplier > 1 ? '+' + points + '  ×' + multiplier : '+' + points);
      this.shake = Math.max(this.shake, 0.09);
      this.sounds.push('kill');
    } else {
      this.emit(target.x, target.z, PALETTE.gold, '', 5);
      this.sounds.push('hit');
    }
    return true;
  }

  finish(won, reason) {
    this.phase = won ? 'victory' : 'gameover';
    this.reason = reason;
    if (won) this.score += 750;
    this.sounds.push(won ? 'win' : 'loss');
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.clock += dt;
    const { player, stage } = this;
    const delta = player.target - player.x;
    player.x += clamp(delta, -RULES.steerSpeed * dt, RULES.steerSpeed * dt);
    this.shake = Math.max(0, this.shake - dt);
    if (this.clock >= this.comboUntil) this.combo = 0;
    while (stage.waves[this.wave]?.time <= this.clock) {
      for (const { kind, x } of stage.waves[this.wave++].spawns) this.spawn(kind, x);
    }
    for (const entity of this.entities) {
      entity.z += stage.speed * THREATS[entity.kind].speed * dt;
      if (entity.kind === 'runner') {
        entity.x = entity.origin + Math.sin(this.clock * 4 + entity.id) * 0.077;
      }
    }
    this.fire();
    this.shots = this.shots.filter(shot => {
      const previousZ = shot.z;
      shot.z -= RULES.shotSpeed * dt;
      return !this.hit(shot, previousZ) && shot.z > 0;
    });
    for (const entity of this.entities) {
      if (entity.removed || Math.abs(entity.z - RULES.contact) > 0.054) continue;
      const formation = 0.025 * (this.squad - 1);
      if (Math.abs(entity.x - player.x) <= THREATS[entity.kind].radius + formation) this.contacts(entity);
      if (this.phase !== 'playing') break;
    }
    this.entities = this.entities.filter(entity => !entity.removed && entity.z < 1.12);
    this.effects = this.effects.filter(effect => this.clock - effect.time < 0.83);
    if (this.phase !== 'playing' || this.clock < stage.end) return;
    const extractionX = stage.extractionLane * RULES.laneWidth;
    if (Math.abs(player.x - extractionX) < 0.18) {
      this.finish(true, 'The squad made it aboard.');
    } else if (this.clock >= stage.end + RULES.extractionWindow) {
      this.finish(false, 'The chopper lifted before the squad reached the beacon.');
    }
  }
}
