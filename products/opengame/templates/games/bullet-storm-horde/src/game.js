(() => {
  'use strict';

  const { rules, stages, enemies, upgrades, palette } = window.BulletStorm;
  const { width, height, playerRadius } = rules;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const aim = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
  const move = (body, angle, amount) => {
    body.x += Math.cos(angle) * amount;
    body.y += Math.sin(angle) * amount;
  };

  class Game {
    constructor(random = Math.random) {
      this.random = random;
      this.tick = 0;
      this.reset();
      this.phase = 'title';
    }

    reset(stage = this.stageIndex ?? 0, endless = this.endless ?? false) {
      this.stageIndex = clamp(Math.trunc(stage), 0, stages.length - 1);
      this.endless = endless;
      this.stage = stages[this.stageIndex];
      this.phase = 'playing';
      this.reason = null;
      this.time = 0;
      this.wave = 1;
      this.nextBoss = this.stage.seconds;
      this.bossCount = 0;
      this.spawnClock = .35;
      this.shotClock = .1;
      this.mineClock = 1.5;
      this.score = 0;
      this.kills = 0;
      this.combo = 0;
      this.comboClock = 0;
      this.level = 1;
      this.xp = 0;
      this.need = 6;
      this.charge = 0;
      this.offer = [];
      this.mods = Object.fromEntries(upgrades.map(({ id }) => [id, 0]));
      this.player = { x: width / 2, y: height * .67, angle: -Math.PI / 2, hp: rules.hp, maxHp: rules.hp, invincible: 0, flash: 0, step: 0 };
      this.enemies = [];
      this.rounds = [];
      this.hazards = [];
      this.gems = [];
      this.mines = [];
      this.events = [];
      this.serial = 0;
      this.input = { x: 0, y: 0 };
      this.target = null;
      this.spawn('crawler', width * .22, height * .21);
      this.spawn('runner', width * .81, height * .25);
    }

    clearInput() {
      this.input = { x: 0, y: 0 };
      this.target = null;
    }

    setInput(x, y) {
      this.target = null;
      const length = Math.max(1, Math.hypot(x, y));
      this.input = { x: x / length, y: y / length };
    }

    setTarget(x, y) {
      this.target = { x: clamp(x, 17, width - 17), y: clamp(y, 30, height - 19) };
    }

    pause() {
      if (this.phase !== 'playing') return false;
      this.phase = 'paused';
      this.reason = 'manual';
      this.clearInput();
      return true;
    }

    resume() {
      if (this.phase !== 'paused' || this.reason !== 'manual') return false;
      this.phase = 'playing';
      this.reason = null;
      return true;
    }

    emit(type, x, y, extra = {}) {
      this.events.push({ type, x, y, ...extra });
    }

    takeEvents() {
      return this.events.splice(0);
    }

    spawn(type, x, y) {
      const base = enemies[type];
      const scale = 1 + this.stageIndex * .05 + (this.endless ? this.bossCount * .16 : 0);
      const hp = Math.round(base.hp * scale);
      const enemy = {
        ...base, id: ++this.serial, type, x, y, hp, maxHp: hp,
        angle: 0, cycle: this.random() * 6, fire: type === 'boss' ? 1.7 : 1.15 + this.random(),
        bladeDelay: 0, hit: 0,
      };
      this.enemies.push(enemy);
      return enemy;
    }

    spawnPack() {
      const side = Math.floor(this.random() * 4);
      const count = Math.min(4, 1 + Math.floor((this.wave - 1) / 2) + (this.stageIndex > 4 ? 1 : 0));
      for (let i = 0; i < count && this.enemies.length < rules.maxEnemies; i++) {
        const type = this.stage.packs[(this.serial + this.wave - 1) % this.stage.packs.length];
        let x = side % 2 ? width + 23 : -23;
        let y = 80 + this.random() * (height - 140);
        if (side >= 2) {
          x = 30 + this.random() * (width - 60);
          y = side === 2 ? -26 : height + 26;
        }
        this.spawn(type, x, y);
      }
    }

    nearest(point, limit = Infinity) {
      let closest = null;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0) continue;
        const gap = distance(point, enemy);
        if (gap < limit) {
          closest = enemy;
          limit = gap;
        }
      }
      return closest;
    }

    fire() {
      const p = this.player;
      const target = this.nearest(p);
      if (!target) return;
      p.angle = aim(p, target);
      const count = 1 + this.mods.volley;
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * .145;
        const angle = p.angle + offset;
        this.rounds.push({
          x: p.x + Math.cos(angle) * 20, y: p.y + Math.sin(angle) * 20, angle, life: 1.02,
          damage: 17 + this.mods.power * 6 + (this.mods.power === 5 ? 8 : 0),
          pierce: this.mods.volley === 5 ? 2 : 1, lastHit: null,
        });
      }
      p.flash = .085;
      this.emit('shoot', p.x, p.y, { angle: p.angle, count });
    }

    hurt(enemy, damage) {
      if (enemy.hp <= 0) return;
      enemy.hp -= damage;
      enemy.hit = .12;
      if (enemy.hp > 0) {
        this.emit('spark', enemy.x, enemy.y, { color: enemy.color });
        return;
      }
      this.kills++;
      this.combo = this.comboClock > 0 ? this.combo + 1 : 1;
      this.comboClock = 2.7;
      const points = enemy.score * (1 + Math.min(4, Math.floor(this.combo / 4)));
      this.score += points;
      this.charge = Math.min(100, this.charge + (enemy.type === 'boss' ? 20 : 3.5));
      if (this.gems.length >= rules.maxGems) {
        const gem = this.gems.reduce((near, item) => distance(item, enemy) < distance(near, enemy) ? item : near);
        gem.value += enemy.xp;
      } else {
        this.gems.push({ x: enemy.x, y: enemy.y, value: enemy.xp, phase: this.random() * 6 });
      }
      this.emit('kill', enemy.x, enemy.y, { color: enemy.color, points, combo: this.combo, boss: enemy.type === 'boss' });
      if (enemy.type === 'boss' && !this.endless) this.phase = 'victory';
    }

    takeDamage(amount) {
      const p = this.player;
      if (p.invincible > 0 || this.phase !== 'playing') return;
      p.hp = Math.max(0, p.hp - amount);
      p.invincible = .66;
      this.comboClock = 0;
      this.combo = 0;
      this.emit('damage', p.x, p.y);
      if (!p.hp) this.phase = 'gameover';
    }

    bladePoints() {
      const points = [];
      const count = this.mods.blade;
      const radius = count === 4 ? 79 : 49 + count * 4;
      for (let i = 0; i < count; i++) {
        const angle = this.time * 3.8 + i * Math.PI * 2 / count;
        points.push({ x: this.player.x + Math.cos(angle) * radius, y: this.player.y + Math.sin(angle) * radius, angle });
      }
      return points;
    }

    detonate(x, y, radius, damage, surge = false) {
      this.emit(surge ? 'surge' : 'blast', x, y, { radius });
      for (const enemy of this.enemies) {
        if (distance(enemy, { x, y }) < radius + enemy.radius) this.hurt(enemy, damage);
      }
    }

    surge() {
      if (this.phase !== 'playing' || this.charge < 100) return false;
      this.charge = 0;
      this.player.invincible = 1.15;
      this.hazards = [];
      this.detonate(this.player.x, this.player.y, 230, 86 + this.level * 4, true);
      this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
      return true;
    }

    movePlayer(dt) {
      const p = this.player;
      const input = this.target
        ? { x: (this.target.x - p.x) / (rules.speed * dt), y: (this.target.y - p.y) / (rules.speed * dt) }
        : this.input;
      const magnitude = Math.hypot(input.x, input.y);
      const speed = rules.speed * dt / Math.max(1, magnitude);
      p.x = clamp(p.x + input.x * speed, 17, width - 17);
      p.y = clamp(p.y + input.y * speed, 30, height - 19);
      if (magnitude > .02) p.step += dt * 16;
      p.invincible = Math.max(0, p.invincible - dt);
      p.flash = Math.max(0, p.flash - dt);
    }

    advanceHorde(dt) {
      const p = this.player;
      const blades = this.bladePoints();
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0) continue;
        enemy.angle = aim(enemy, p);
        enemy.cycle += dt * 6;
        enemy.hit = Math.max(0, enemy.hit - dt);
        enemy.bladeDelay -= dt;
        const gap = distance(enemy, p);
        const ranged = enemy.type === 'spitter' || enemy.type === 'boss';
        if (!ranged || gap > (enemy.type === 'boss' ? 125 : 142)) {
          move(enemy, enemy.angle + Math.sin(enemy.cycle * .6) * .19, enemy.speed * dt * (1 + this.stageIndex * .038));
        }
        if (ranged && gap < 350) {
          enemy.fire -= dt;
          if (enemy.fire <= 0) {
            enemy.fire = enemy.type === 'boss' ? 1.7 : 2.5;
            const spread = enemy.type === 'boss' ? [-.48, -.24, 0, .24, .48] : [0];
            for (const offset of spread) {
              this.hazards.push({ x: enemy.x, y: enemy.y, angle: enemy.angle + offset, life: 3, speed: enemy.type === 'boss' ? 154 : 142 });
            }
          }
        }
        for (const other of this.enemies) {
          if (other.id >= enemy.id || other.hp <= 0) continue;
          const minGap = (other.radius + enemy.radius) * .78;
          const dx = enemy.x - other.x;
          const dy = enemy.y - other.y;
          if (dx * dx + dy * dy >= minGap * minGap) continue;
          move(enemy, Math.atan2(dy, dx), 38 * dt);
        }
        if (enemy.bladeDelay <= 0 && blades.some(blade => distance(enemy, blade) < enemy.radius + 12)) {
          enemy.bladeDelay = .33;
          this.hurt(enemy, 15 + this.mods.blade * 5);
        }
        if (enemy.hp > 0 && gap < playerRadius + enemy.radius - 3) this.takeDamage(enemy.damage);
      }
      for (const hazard of this.hazards) {
        move(hazard, hazard.angle, hazard.speed * dt);
        hazard.life -= dt;
        if (distance(hazard, p) < playerRadius + 5) {
          this.takeDamage(11);
          hazard.life = 0;
        }
      }
      this.hazards = this.hazards.filter(hazard => hazard.life > 0);
    }

    advanceWeapons(dt) {
      this.shotClock -= dt;
      if (this.shotClock <= 0) {
        this.shotClock = .38 * (.86 ** this.mods.haste);
        this.fire();
      }
      for (const round of this.rounds) {
        move(round, round.angle, 650 * dt);
        round.life -= dt;
        for (const enemy of this.enemies) {
          if (enemy.hp <= 0 || enemy.id === round.lastHit || distance(round, enemy) >= enemy.radius + 7) continue;
          this.hurt(enemy, round.damage);
          round.lastHit = enemy.id;
          if (--round.pierce <= 0) {
            round.life = 0;
            break;
          }
        }
      }
      this.rounds = this.rounds.filter(round => round.life > 0 && round.x > -24 && round.x < width + 24 && round.y > -24 && round.y < height + 24);
      if (this.mods.bomb) {
        this.mineClock -= dt;
        const target = this.mineClock <= 0 ? this.nearest(this.player, 320) : null;
        if (target) {
          this.mineClock = 3.25 - this.mods.bomb * .33;
          this.mines.push({ x: target.x, y: target.y, life: .53 });
        }
      }
      for (const mine of this.mines) {
        mine.life -= dt;
        if (mine.life <= 0) this.detonate(mine.x, mine.y, 43 + this.mods.bomb * 13, 33 + this.mods.bomb * 13);
      }
      this.mines = this.mines.filter(mine => mine.life > 0);
      this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    }

    gather(dt) {
      for (const gem of this.gems) {
        const gap = distance(gem, this.player);
        if (gap < 20) {
          this.xp += gem.value;
          gem.value = 0;
          this.emit('pickup', gem.x, gem.y);
        } else if (gap < 86 + this.mods.magnet * 40) {
          move(gem, aim(gem, this.player), Math.min(gap, 290 * dt));
        }
      }
      this.gems = this.gems.filter(gem => gem.value > 0);
      if (this.xp >= this.need) this.offerUpgrade();
    }

    offerUpgrade() {
      const available = upgrades.filter(upgrade => this.mods[upgrade.id] < upgrade.max);
      this.xp -= this.need;
      this.level++;
      this.need = 6 + (this.level - 1) * 3;
      const offer = [];
      if (this.mods.blade === 0 && this.mods.bomb === 0) {
        const id = this.level % 2 === 0 ? 'blade' : 'bomb';
        offer.push(...available.splice(available.findIndex(upgrade => upgrade.id === id), 1));
      }
      while (offer.length < 3 && available.length) {
        offer.push(...available.splice(Math.floor(this.random() * available.length), 1));
      }
      if (!offer.length) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 22);
        this.charge = Math.min(100, this.charge + 25);
        return;
      }
      this.offer = offer;
      this.phase = 'paused';
      this.reason = 'upgrade';
      this.clearInput();
      this.emit('level', this.player.x, this.player.y);
    }

    choose(choice) {
      const upgrade = Number.isInteger(choice) ? this.offer[choice] : this.offer.find(item => item.id === choice);
      if (this.phase !== 'paused' || this.reason !== 'upgrade' || !upgrade) return false;
      this.mods[upgrade.id]++;
      if (upgrade.id === 'guard') {
        this.player.maxHp += 19;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 30);
      }
      this.offer = [];
      this.reason = null;
      this.phase = 'playing';
      this.emit('equip', this.player.x, this.player.y);
      return true;
    }

    update(dt) {
      if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      dt = Math.min(rules.maxStep, dt);
      this.tick++;
      this.time += dt;
      this.wave = 1 + Math.floor(this.time / 10);
      this.comboClock = Math.max(0, this.comboClock - dt);
      if (!this.comboClock) this.combo = 0;
      this.charge = Math.min(100, this.charge + 100 * dt / rules.chargeTime);
      this.movePlayer(dt);
      if (this.time >= this.nextBoss && !this.enemies.some(enemy => enemy.type === 'boss')) {
        this.bossCount++;
        this.spawn('boss', width / 2, -45);
        this.nextBoss = this.endless ? this.time + 38 : Infinity;
        this.emit('boss', width / 2, 90);
      }
      this.spawnClock -= dt;
      if (this.spawnClock <= 0) {
        this.spawnClock = Math.max(.26, this.stage.rate - this.time * .004);
        this.spawnPack();
      }
      this.advanceWeapons(dt);
      if (this.phase !== 'playing') return;
      this.advanceHorde(dt);
      if (this.phase === 'playing') this.gather(dt);
    }
  }

  Object.assign(window.BulletStorm, { Game, clamp });
})();
