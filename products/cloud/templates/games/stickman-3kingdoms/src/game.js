(() => {
  'use strict';

  const { field, tuning, units, stages } = Kingdoms;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const distance = (a, b) => Math.hypot(a.x - b.x, (a.z - b.z) * 1.5);
  const roster = { S: 'soldier', G: 'shield', L: 'lancer', A: 'archer', O: 'officer' };

  class Game {
    constructor() {
      this.phase = 'title';
      this.level = 0;
      this.tick = 0;
      this.nextId = 0;
      this.score = 0;
      this.events = [];
      this.enemies = [];
      this.allies = [];
      this.arrows = [];
      this.drops = [];
    }

    get stage() { return stages[this.level]; }

    emit(type, actor, extra = {}) {
      this.events.push({ type, x: actor.x, z: actor.z, dir: actor.dir, ...extra });
    }

    actor(kind, x, z, dir) {
      const maxHp = kind === 'hero' ? tuning.heroHp : units[kind].hp;
      return { id: ++this.nextId, kind, x, z, dir, hp: maxHp, maxHp, cooldown: 0, windup: 0, flash: 0, gait: 0, walk: 0, swing: 0 };
    }

    start(level = this.level, carryScore = false) {
      this.level = Number.isInteger(level) ? clamp(level, 0, stages.length - 1) : this.level;
      this.phase = 'playing';
      this.tick = 0;
      this.time = 0;
      this.nextId = 0;
      this.score = carryScore ? this.score : 0;
      this.kills = 0;
      this.combo = 0;
      this.comboTime = 0;
      this.sweep = 0;
      this.rally = 0;
      this.inspired = 0;
      this.wave = -1;
      this.waveDelay = 0;
      this.hero = this.actor('hero', 465, 461, 1);
      this.enemies = [];
      this.allies = [];
      this.arrows = [];
      this.drops = [];
      this.events = [];
      for (let i = 0; i < tuning.initialTroops; i++) this.addGuard(i);
      this.spawnWave();
    }

    addGuard(i) {
      const { x, z, dir } = this.hero;
      const lateral = i % 2 ? 1 : -1;
      this.allies.push(this.actor('ally',
        clamp(x - dir * (68 + i * 15), field.left, field.right),
        clamp(z + lateral * (31 + i * 8), field.far, field.near), dir));
    }

    spawnWave() {
      this.wave++;
      const [side, ...formation] = this.stage.waves[this.wave];
      const dir = side === 'R' ? -1 : 1;
      for (const [i, role] of formation.entries()) {
        const x = dir < 0 ? 1128 + (i % 3) * 23 : 152 - (i % 3) * 23;
        const z = field.far + 26 + ((i * 67 + this.wave * 41) % 196);
        const enemy = this.actor(roster[role], x, z, dir);
        enemy.maxHp = Math.round(enemy.maxHp * (1 + this.level * 0.055));
        enemy.hp = enemy.maxHp;
        enemy.cooldown = 0.3 + (i % 3) * 0.22;
        this.enemies.push(enemy);
      }
      this.waveDelay = 0;
      this.emit('wave', this.hero, { wave: this.wave + 1, total: this.stage.waves.length });
    }

    action(type, level) {
      if (type === 'start' || type === 'restart') {
        this.start(type === 'start' ? level : this.level);
        return true;
      }
      if (type === 'title') {
        this.phase = 'title';
        this.hero = null;
        this.events.length = 0;
        return true;
      }
      if (type === 'pause' && this.phase === 'playing') {
        this.phase = 'paused';
        return true;
      }
      if (type === 'resume' && this.phase === 'paused') {
        this.phase = 'playing';
        return true;
      }
      if (type === 'next_level' && this.phase === 'victory' && this.level < stages.length - 1) {
        this.start(this.level + 1, true);
        return true;
      }
      if (this.phase !== 'playing') return false;
      if (type === 'attack') return this.strike();
      if (type === 'skill' && this.sweep <= 0) {
        this.sweep = tuning.sweepCooldown;
        this.hero.swing = 0.35;
        this.hero.cooldown = Math.max(this.hero.cooldown, 0.22);
        this.emit('sweep', this.hero);
        for (const enemy of this.enemies) {
          if (enemy.hp > 0 && distance(enemy, this.hero) < 194) this.hit(enemy, 62, this.hero, true);
        }
        return true;
      }
      if (type === 'rally' && this.rally <= 0) {
        this.rally = tuning.rallyCooldown;
        this.inspired = tuning.rallyDuration;
        // Remove casualties even when a command arrives between simulation frames.
        this.allies = this.allies.filter(ally => ally.hp > 0);
        for (let i = 0; i < 2 && this.allies.length < tuning.maxTroops; i++) this.addGuard(this.allies.length);
        for (const ally of this.allies) ally.hp = Math.min(ally.maxHp, ally.hp + 20);
        this.emit('rally', this.hero);
        return true;
      }
      return false;
    }

    strike() {
      const hero = this.hero;
      if (hero.cooldown > 0) return false;
      this.combo = this.comboTime > 0 ? this.combo % 3 + 1 : 1;
      this.comboTime = tuning.comboWindow;
      const move = tuning.attack[this.combo - 1];
      hero.cooldown = move.recovery;
      hero.swing = 0.24;
      this.emit('slash', hero, { combo: this.combo });
      for (const enemy of this.enemies) {
        const ahead = (enemy.x - hero.x) * hero.dir;
        if (enemy.hp > 0 && ahead >= -24 && ahead <= move.reach && Math.abs(enemy.z - hero.z) < move.width) {
          this.hit(enemy, move.damage, hero, this.combo === 3);
        }
      }
      return true;
    }

    hit(target, damage, source, heavy = false) {
      if (target.hp <= 0 || (target.kind === 'hero' && target.flash > 0)) return;
      const fromFront = (source.x - target.x) * target.dir > 0;
      const guarded = target.kind === 'shield' && fromFront && !heavy && !target.windup;
      const amount = guarded ? Math.ceil(damage * 0.35) : damage;
      target.hp = Math.max(0, target.hp - amount);
      target.flash = target.kind === 'hero' ? 0.36 : 0.12;
      if (heavy) {
        target.windup = 0;
        target.target = null;
        target.cooldown = Math.max(target.cooldown, 0.48);
        target.x = clamp(target.x + (Math.sign(target.x - source.x) || source.dir) * 22, field.left, field.right);
      }
      this.emit(guarded ? 'block' : 'hit', target, { amount, heavy });
      if (target.hp > 0) return;
      this.emit('defeat', target, { kind: target.kind });
      if (target.kind === 'hero' || target.kind === 'ally') return;
      this.kills++;
      const points = units[target.kind].points + (source === this.hero && this.combo === 3 ? 35 : 0);
      this.score += points;
      this.emit('points', target, { points });
      if (this.kills % 5 === 0 || target.kind === 'officer') this.drops.push({ x: target.x, z: target.z, ttl: 9 });
    }

    advanceActor(actor, dt) {
      actor.cooldown = Math.max(0, actor.cooldown - dt);
      actor.flash = Math.max(0, actor.flash - dt);
      actor.swing = Math.max(0, actor.swing - dt);
      actor.walk = Math.max(0, actor.walk - dt * 6);
    }

    move(actor, x, z, speed, dt) {
      actor.x = clamp(actor.x + x * speed * dt, field.left, field.right);
      actor.z = clamp(actor.z + z * speed * dt, field.far, field.near);
      if (Math.abs(x) > 0.09) actor.dir = Math.sign(x);
      actor.gait += dt * speed * 0.06;
      actor.walk = 1;
    }

    approach(actor, target, speed, dt, sign = 1) {
      const d = distance(actor, target) || 1;
      this.move(actor, sign * (target.x - actor.x) / d, sign * (target.z - actor.z) / d, speed, dt);
    }

    nearest(actor, group) {
      let closest = null;
      let separation = Infinity;
      for (const candidate of group) {
        if (candidate.hp <= 0) continue;
        const d = distance(actor, candidate);
        if (d >= separation) continue;
        closest = candidate;
        separation = d;
      }
      return closest;
    }

    actUnit(actor, target, dt) {
      const unit = units[actor.kind];
      const archer = actor.kind === 'archer';
      const inspired = actor.kind === 'ally' && this.inspired > 0;
      this.advanceActor(actor, dt);
      if (actor.windup > 0) {
        actor.windup = Math.max(0, actor.windup - dt);
        if (actor.windup > 0) return;
        actor.swing = 0.22;
        actor.cooldown = unit.recovery / (inspired ? 1.45 : 1);
        const aim = actor.target;
        actor.target = null;
        if (archer) {
          const d = distance(actor, aim) || 1;
          this.arrows.push({ x: actor.x, z: actor.z, vx: (aim.x - actor.x) / d * 510, vz: (aim.z - actor.z) / d * 510, damage: unit.damage, ttl: 0.9, dir: actor.dir });
          this.emit('arrow', actor);
        } else if (aim.hp > 0 && distance(actor, aim) <= unit.reach + 13) {
          this.hit(aim, unit.damage + (inspired ? 9 : 0), actor);
        }
        return;
      }
      if (!target) {
        const slot = { x: this.hero.x - this.hero.dir * (80 + actor.id % 3 * 24), z: this.hero.z + (actor.id % 5 - 2) * 28 };
        if (distance(actor, slot) > 19) this.approach(actor, slot, unit.speed, dt);
        return;
      }
      const d = distance(actor, target);
      if (archer && d < 108 && actor.cooldown > 0) this.approach(actor, target, unit.speed, dt, -1);
      else if (d > unit.reach * 0.88) this.approach(actor, target, unit.speed * (inspired ? 1.35 : 1), dt);
      else if (actor.cooldown <= 0) {
        actor.dir = Math.sign(target.x - actor.x) || actor.dir;
        actor.windup = unit.windup;
        actor.target = archer ? { x: target.x, z: target.z } : target;
      }
    }

    space(group) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j];
          const dx = b.x - a.x, dz = b.z - a.z;
          if (Math.abs(dx) >= 30 || Math.abs(dz) >= 22) continue;
          const shift = (22 - Math.abs(dz)) * 0.27 * (Math.sign(dz) || 1);
          a.z = clamp(a.z - shift, field.far, field.near);
          b.z = clamp(b.z + shift, field.far, field.near);
        }
      }
    }

    step(dt, input = {}) {
      if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      dt = Math.min(dt, tuning.maxDt);
      this.tick++;
      this.time += dt;
      const hero = this.hero;
      this.advanceActor(hero, dt);
      this.comboTime = Math.max(0, this.comboTime - dt);
      this.sweep = Math.max(0, this.sweep - dt);
      this.rally = Math.max(0, this.rally - dt);
      this.inspired = Math.max(0, this.inspired - dt);
      const x = clamp(input.x || 0, -1, 1), z = clamp(input.z || 0, -1, 1);
      if (x || z) {
        const length = Math.max(1, Math.hypot(x, z));
        this.move(hero, x / length, z / length * 0.69, tuning.heroSpeed * (hero.swing ? 0.79 : 1), dt);
      }
      if (input.attack) this.strike();

      for (const ally of this.allies) {
        if (ally.hp > 0) this.actUnit(ally, this.nearest(ally, this.enemies), dt);
      }
      const defenders = [hero, ...this.allies];
      for (const enemy of this.enemies) {
        if (enemy.hp > 0) this.actUnit(enemy, this.nearest(enemy, defenders), dt);
      }
      this.allies = this.allies.filter(ally => ally.hp > 0);
      this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
      this.space(this.allies);
      this.space(this.enemies);
      for (const arrow of this.arrows) {
        arrow.x += arrow.vx * dt;
        arrow.z += arrow.vz * dt;
        arrow.ttl -= dt;
        for (const defender of defenders) {
          if (arrow.ttl <= 0 || defender.hp <= 0 || distance(arrow, defender) >= 24) continue;
          this.hit(defender, arrow.damage, arrow);
          arrow.ttl = 0;
        }
      }
      this.arrows = this.arrows.filter(arrow => arrow.ttl > 0);
      for (const drop of this.drops) {
        drop.ttl -= dt;
        if (hero.hp > 0 && hero.hp < hero.maxHp && distance(drop, hero) < 39) {
          hero.hp = Math.min(hero.maxHp, hero.hp + 34);
          this.emit('heal', drop);
          drop.ttl = 0;
        }
      }
      this.drops = this.drops.filter(drop => drop.ttl > 0);

      if (hero.hp <= 0) this.finish('gameover');
      else if (this.enemies.length === 0) {
        if (this.wave === this.stage.waves.length - 1) {
          this.score += Math.round(hero.hp) * 4;
          this.finish('victory');
        } else {
          this.waveDelay += dt;
          if (this.waveDelay >= 1.05) {
            hero.hp = Math.min(hero.maxHp, hero.hp + 13);
            this.spawnWave();
          }
        }
      }
    }

    finish(phase) {
      this.phase = phase;
      this.emit(phase, this.hero);
    }
  }

  Kingdoms.Game = Game;
})();
