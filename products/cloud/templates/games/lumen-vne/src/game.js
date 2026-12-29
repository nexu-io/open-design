import { FIELD, RULES, STAGES, ENEMIES, WEAPONS, UPGRADES, clamp } from './config.js';

const TAU = Math.PI * 2;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const unit = (x, z) => {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, z: z / length };
};

export class LumenGame {
  constructor({ random = Math.random, shards = 0, best = 0 } = {}) {
    Object.assign(this, { random, shards, best, phase: 'title', stageIndex: 0, tick: 0, events: [] });
    this.resetRun();
  }

  get stage() { return STAGES[this.stageIndex]; }

  resetRun() {
    this.player = {
      x: 640, z: 412, heading: -Math.PI / 2, light: RULES.maxLight,
      dash: 0, dashWait: 0, safe: 0, dashDirection: { x: 0, z: -1 },
    };
    this.mods = {
      maxLight: RULES.maxLight, drain: 1, speed: RULES.speed, damage: 1, cooldown: 1,
      range: 1, magnet: 78, armor: 1, dashCooldown: RULES.dashCooldown,
      mote: RULES.moteLight, regen: 0, crit: .05,
    };
    Object.assign(this, {
      clock: 0, level: 1, score: 0, kills: 0, collected: 0, combo: 0, comboWait: 0,
      earned: 0, spawnWait: .7, spawnCount: 0, waveIndex: 0, wardenSpawned: false,
      enemies: [], shots: [], fields: [], motes: [], arsenal: { needle: 0 }, ranks: {},
      nextDraft: RULES.draftEvery, choices: [], draftArchive: [], target: null, axis: { x: 0, z: 0 },
      pauseReason: null,
    });
    this.events.length = 0;
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  selectStage(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
    this.stageIndex = index;
    return true;
  }

  start() {
    this.resetRun();
    this.phase = 'playing';
    this.emit('launch', { stage: this.stage.name });
    return true;
  }

  title() {
    this.resetRun();
    this.phase = 'title';
    return true;
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.stageIndex >= STAGES.length - 1) return false;
    this.stageIndex++;
    return this.start();
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    this.pauseReason = 'manual';
    this.clearInput();
    return true;
  }

  resume() {
    if (this.phase !== 'paused' || this.pauseReason !== 'manual') return false;
    this.phase = 'playing';
    this.pauseReason = null;
    return true;
  }

  clearInput() {
    this.target = null;
    this.axis = { x: 0, z: 0 };
  }

  moveTo(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.target = { x: clamp(x, FIELD.left, FIELD.right), z: clamp(z, FIELD.top, FIELD.bottom) };
    return true;
  }

  setAxis(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.axis = { x: clamp(x, -1, 1), z: clamp(z, -1, 1) };
    if (x || z) this.target = null;
    return true;
  }

  direction() {
    if (this.axis.x || this.axis.z) return unit(this.axis.x, this.axis.z);
    return this.target ? unit(this.target.x - this.player.x, this.target.z - this.player.z) : { x: 0, z: 0 };
  }

  dash() {
    const p = this.player;
    if (this.phase !== 'playing' || p.dashWait > 0 || p.light <= RULES.dashCost) return false;
    const direction = this.direction();
    p.dashDirection = direction.x || direction.z ? direction : { x: Math.cos(p.heading), z: Math.sin(p.heading) };
    p.heading = Math.atan2(p.dashDirection.z, p.dashDirection.x);
    p.dash = RULES.dashTime;
    p.dashWait = this.mods.dashCooldown;
    p.light -= RULES.dashCost;
    this.emit('dash', { x: p.x, z: p.z });
    return true;
  }

  finish(won) {
    if (this.phase !== 'playing') return;
    this.phase = won ? 'victory' : 'gameover';
    this.earned = Math.max(1, Math.floor(this.clock / 7) + Math.floor(this.kills / 4) + (won ? 9 + this.stageIndex : 0));
    this.shards += this.earned;
    this.score += Math.floor(this.clock * 20) + (won ? 750 : 0);
    this.best = Math.max(this.best, this.score);
    this.clearInput();
    this.emit(won ? 'victory' : 'gameover');
  }

  draft() {
    this.phase = 'paused';
    this.pauseReason = 'draft';
    this.level++;
    this.clearInput();
    const pick = pool => pool[Math.floor(this.random() * pool.length)];
    const available = Object.keys(WEAPONS).filter(id => !(id in this.arsenal));
    const upgrades = Object.keys(UPGRADES);
    const fresh = pool => pool.filter(id => !this.draftArchive.includes(id));
    const weapon = pick(fresh(available).length ? fresh(available) : available);
    const offers = fresh(upgrades);
    while (offers.length < 3) offers.push(...upgrades.filter(id => !offers.includes(id)));
    const first = pick(offers);
    const second = pick(offers.filter(id => id !== first));
    this.choices = weapon ? [weapon, first, second] : [first, second, pick(offers.filter(id => id !== first && id !== second))];
    this.draftArchive.push(...this.choices);
    this.emit('draft');
  }

  choose(id) {
    if (this.phase !== 'paused' || this.pauseReason !== 'draft') return false;
    const choice = Number.isInteger(id) ? this.choices[id] : id;
    if (!this.choices.includes(choice)) return false;
    if (choice in WEAPONS) {
      this.arsenal[choice] = 0;
    } else {
      const upgrade = UPGRADES[choice];
      if (upgrade.stat) {
        const current = this.mods[upgrade.stat];
        this.mods[upgrade.stat] = current * (upgrade.scale ?? 1) + (upgrade.amount ?? 0);
      }
      this.ranks[choice] = (this.ranks[choice] ?? 0) + 1;
      this.player.light = Math.min(this.mods.maxLight, this.player.light + (upgrade.heal ?? 0));
    }
    this.choices = [];
    this.pauseReason = null;
    this.phase = 'playing';
    this.emit('upgrade', { x: this.player.x, z: this.player.z });
    return true;
  }

  spawn(kind, formation) {
    const n = this.spawnCount++;
    const width = FIELD.right - FIELD.left;
    const height = FIELD.bottom - FIELD.top;
    let x = n % 2 ? FIELD.right + 25 : FIELD.left - 25;
    let z = FIELD.top + height * (.04 + this.random() * .92);
    if (formation === 'corners') z = n % 4 < 2 ? FIELD.top - 22 : FIELD.bottom + 22;
    if ((formation === 'cross' && n % 4 >= 2) || (formation === 'sweep' && n % 3 !== 0)) {
      x = FIELD.left + width * (formation === 'sweep' ? .1 + .8 * ((n % 11) / 10) : this.random());
      z = n % 2 ? FIELD.top - 24 : FIELD.bottom + 24;
    }
    const spec = ENEMIES[kind];
    const hp = spec.hp * (1 + this.stageIndex * .023);
    this.enemies.push({ x, z, kind, hp, maxHp: hp, radius: spec.radius, heading: 0, flash: 0, seed: n * 1.83 });
    if (kind === 'warden') this.emit('warning');
  }

  nearest(origin, range, excluded = []) {
    let nearest = null;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || excluded.includes(enemy)) continue;
      const gap = distance(origin, enemy);
      if (gap < range) {
        range = gap;
        nearest = enemy;
      }
    }
    return nearest;
  }

  hit(enemy, damage, weapon) {
    if (enemy.hp <= 0) return;
    const critical = this.random() < this.mods.crit;
    enemy.hp -= damage * this.mods.damage * (critical ? 1.75 : 1);
    enemy.flash = .12;
    this.emit('hit', { x: enemy.x, z: enemy.z, color: WEAPONS[weapon].color, critical });
    if (enemy.hp > 0) return;
    this.kills++;
    this.combo = this.comboWait > 0 ? this.combo + 1 : 1;
    this.comboWait = RULES.comboTime;
    const points = ENEMIES[enemy.kind].score + Math.min(this.combo - 1, 12) * 15;
    this.score += points;
    if (this.motes.length < RULES.maxMotes) {
      this.motes.push({ x: enemy.x, z: enemy.z, life: RULES.moteLife, value: enemy.kind === 'warden' ? 4 : enemy.kind === 'bulwark' ? 2 : 1 });
    }
    this.emit('kill', { x: enemy.x, z: enemy.z, points, combo: this.combo, kind: enemy.kind });
  }

  fire(id) {
    const p = this.player;
    const spec = WEAPONS[id];
    const range = spec.range * this.mods.range;
    const target = this.nearest(p, id === 'orbit' ? range + 28 : range);
    if (!target) return false;
    const angle = Math.atan2(target.z - p.z, target.x - p.x);
    const effect = data => this.emit('weapon', { id, color: spec.color, x: p.x, z: p.z, ...data });
    switch (id) {
      case 'needle':
      case 'scatter': {
        const offsets = id === 'needle' ? [0] : [-.36, -.18, 0, .18, .36];
        for (const offset of offsets) {
          const heading = angle + offset;
          this.shots.push({ id, x: p.x + Math.cos(heading) * 17, z: p.z + Math.sin(heading) * 17, heading, remaining: range });
        }
        effect({ x: p.x + Math.cos(angle) * 17, z: p.z + Math.sin(angle) * 17 });
        break;
      }
      case 'halo':
        effect({ radius: range });
        for (const enemy of this.enemies) {
          if (distance(p, enemy) > range) continue;
          this.hit(enemy, spec.damage, id);
          const away = unit(enemy.x - p.x, enemy.z - p.z);
          enemy.x += away.x * 32;
          enemy.z += away.z * 32;
        }
        break;
      case 'prism': {
        const dx = Math.cos(angle);
        const dz = Math.sin(angle);
        for (const enemy of this.enemies) {
          const x = enemy.x - p.x;
          const z = enemy.z - p.z;
          const forward = x * dx + z * dz;
          if (forward >= 0 && forward <= range && Math.abs(z * dx - x * dz) <= enemy.radius + 10) this.hit(enemy, spec.damage, id);
        }
        effect({ points: [p, { x: p.x + dx * range, z: p.z + dz * range }] });
        break;
      }
      case 'arc': {
        const chain = [target];
        for (let i = 0; i < 3; i++) {
          const next = this.nearest(chain.at(-1), 147 * this.mods.range, chain);
          if (!next) break;
          chain.push(next);
        }
        chain.forEach((enemy, index) => this.hit(enemy, spec.damage * (1 - index * .12), id));
        effect({ points: [p, ...chain] });
        break;
      }
      case 'orbit': {
        const blades = [this.clock * 3.5, this.clock * 3.5 + Math.PI].map(heading => ({
          x: p.x + Math.cos(heading) * range * .79, z: p.z + Math.sin(heading) * range * .79,
        }));
        for (const enemy of this.enemies) {
          if (blades.some(blade => distance(blade, enemy) < enemy.radius + 33)) this.hit(enemy, spec.damage, id);
        }
        effect({ points: blades });
        break;
      }
      case 'flare':
      case 'well':
        this.fields.push({ id, x: target.x, z: target.z, life: id === 'flare' ? .43 : 1.72, pulse: .36, radius: (id === 'flare' ? 100 : 115) * this.mods.range });
        effect({ x: target.x, z: target.z });
        break;
    }
    return true;
  }

  updateShots(dt) {
    for (const shot of this.shots) {
      const step = Math.min(shot.remaining, dt * (shot.id === 'needle' ? 700 : 580));
      const dx = Math.cos(shot.heading);
      const dz = Math.sin(shot.heading);
      let victim = null;
      let first = Infinity;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0) continue;
        const x = enemy.x - shot.x;
        const z = enemy.z - shot.z;
        const radius = enemy.radius + 4;
        const across = x * dz - z * dx;
        if (Math.abs(across) >= radius) continue;
        const along = x * dx + z * dz;
        const edge = Math.sqrt(radius * radius - across * across);
        const entry = Math.max(0, along - edge);
        if (along + edge >= 0 && entry <= step && entry < first) {
          first = entry;
          victim = enemy;
        }
      }
      if (victim) this.hit(victim, WEAPONS[shot.id].damage, shot.id);
      shot.x += dx * step;
      shot.z += dz * step;
      shot.remaining = victim ? 0 : shot.remaining - step;
    }
    this.shots = this.shots.filter(shot => shot.remaining > 0);
  }

  updateFields(dt) {
    for (const field of this.fields) {
      field.life -= dt;
      field.pulse -= dt;
      const blast = field.id === 'flare' && field.life <= 0;
      const pull = field.id === 'well';
      for (const enemy of this.enemies) {
        const gap = distance(enemy, field);
        if (enemy.hp <= 0 || gap >= field.radius + enemy.radius) continue;
        if (pull && gap > 12) {
          const direction = unit(field.x - enemy.x, field.z - enemy.z);
          enemy.x += direction.x * 105 * dt;
          enemy.z += direction.z * 105 * dt;
        }
        if (blast || (pull && field.pulse <= 0)) this.hit(enemy, WEAPONS[field.id].damage, field.id);
      }
      if (field.pulse <= 0) field.pulse += .36;
      if (blast) this.emit('weapon', { ...field, type: 'weapon', color: WEAPONS.flare.color, burst: true });
    }
    this.fields = this.fields.filter(field => field.life > 0);
  }

  updateEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const spec = ENEMIES[enemy.kind];
      const gap = distance(enemy, p);
      const angle = Math.atan2(p.z - enemy.z, p.x - enemy.x);
      const strafe = enemy.kind === 'skitter' ? Math.sin(this.clock * 5 + enemy.seed) * .43 : 0;
      const stride = gap > 13 ? spec.speed * (1 + this.stageIndex * .021) * dt : 0;
      enemy.x += Math.cos(angle + strafe) * stride;
      enemy.z += Math.sin(angle + strafe) * stride;
      enemy.heading = angle;
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (gap < enemy.radius + 13 && p.safe <= 0 && p.dash <= 0) {
        p.light -= spec.damage * this.mods.armor;
        p.safe = RULES.contactDelay;
        this.emit('hurt', { x: p.x, z: p.z });
      }
    }
  }

  updateMotes(dt) {
    const p = this.player;
    for (const mote of this.motes) {
      mote.life -= dt;
      const gap = distance(p, mote);
      if (gap < 20 && mote.life > 0) {
        const gain = Math.min(this.mods.maxLight - p.light, this.mods.mote * mote.value);
        p.light += gain;
        this.collected += mote.value;
        this.score += mote.value * 20;
        this.emit('mote', { x: mote.x, z: mote.z, gain });
        mote.life = 0;
      } else if (gap < this.mods.magnet) {
        const step = Math.min(gap, (105 + (this.mods.magnet - gap) * 4) * dt);
        mote.x += (p.x - mote.x) / gap * step;
        mote.z += (p.z - mote.z) / gap * step;
      }
    }
    this.motes = this.motes.filter(mote => mote.life > 0);
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxStep);
    this.tick++;
    this.clock += dt;
    const p = this.player;
    p.light = clamp(p.light - (this.stage.drain * this.mods.drain - this.mods.regen) * dt, 0, this.mods.maxLight);
    p.safe = Math.max(0, p.safe - dt);
    p.dashWait = Math.max(0, p.dashWait - dt);
    this.comboWait = Math.max(0, this.comboWait - dt);
    if (!this.comboWait) this.combo = 0;

    const dashing = p.dash > 0;
    const direction = dashing ? p.dashDirection : this.direction();
    const requested = (dashing ? RULES.dashSpeed : this.mods.speed) * dt;
    const step = this.target && !dashing ? Math.min(requested, distance(p, this.target)) : requested;
    p.x = clamp(p.x + direction.x * step, FIELD.left, FIELD.right);
    p.z = clamp(p.z + direction.z * step, FIELD.top, FIELD.bottom);
    if (direction.x || direction.z) p.heading = Math.atan2(direction.z, direction.x);
    if (this.target && distance(p, this.target) < 1) this.target = null;

    if (this.stage.waves[this.waveIndex + 1]?.start <= this.clock) {
      this.waveIndex++;
      this.spawnWait = 0;
      this.emit('wave', { wave: this.waveIndex + 1 });
    }
    const wave = this.stage.waves[this.waveIndex];
    this.spawnWait -= dt;
    if (this.spawnWait <= 0 && this.enemies.length < RULES.maxEnemies) {
      this.spawn(wave.roster[this.spawnCount % wave.roster.length], wave.formation);
      this.spawnWait += wave.interval;
    }
    if (!this.wardenSpawned && this.stage.warden <= this.clock) {
      this.wardenSpawned = true;
      this.spawn('warden', 'cross');
    }

    for (const id of Object.keys(this.arsenal)) {
      this.arsenal[id] = Math.max(0, this.arsenal[id] - dt);
      if (!this.arsenal[id] && this.fire(id)) this.arsenal[id] = WEAPONS[id].delay * this.mods.cooldown;
    }
    this.updateShots(dt);
    this.updateFields(dt);
    this.updateEnemies(dt);
    p.dash = Math.max(0, p.dash - dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (p.light <= 0) {
      p.light = 0;
      this.finish(false);
      return;
    }
    this.updateMotes(dt);
    if (this.clock >= this.stage.time) {
      this.clock = this.stage.time;
      this.finish(true);
    } else if (this.clock >= this.nextDraft) {
      this.nextDraft += RULES.draftEvery;
      this.draft();
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const { x, z } = this.player;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.level, stage: this.stageIndex + 1,
      light: this.player.light, maxLight: this.mods.maxLight, time: this.clock,
      kills: this.kills, combo: this.combo, motes: this.collected, shards: this.shards,
      earned: this.earned, best: this.best, weapons: Object.keys(this.arsenal).length,
    };
  }
}

export function runSelfTests() {
  const check = (detail, verify) => {
    try {
      if (verify()) return { pass: true, detail };
      return { pass: false, detail };
    } catch (error) {
      return { pass: false, detail: detail + ' — ' + error.message };
    }
  };
  const create = () => new LumenGame({ random: () => .47 });
  return {
    stageCatalog: check('Ten escalating stages, eight weapons and thirteen upgrades.', () =>
      STAGES.length === 10 && STAGES.every((stage, i) => stage.waves.length === 3 && (!i || stage.drain > STAGES[i - 1].drain && stage.time > STAGES[i - 1].time))
      && Object.keys(WEAPONS).length === 8 && Object.keys(UPGRADES).length === 13),
    liveClock: check('Tick advances in play only. Stats reads leave it unchanged.', () => {
      const game = create();
      game.step(.05);
      if (game.getState().phase !== 'ready' || game.getStats().tick !== 0) return false;
      game.start();
      game.step(.05);
      game.pause();
      game.step(.05);
      return game.getState().phase === 'paused' && game.getStats().tick === 1 && game.getStats().tick === 1
        && game.getStats().light < 100 && game.resume();
    }),
    movement: check('Tap targets stay in bounds and a dash uses light and charges its cooldown.', () => {
      const game = create();
      game.start();
      game.moveTo(4000, 412);
      const initialX = game.player.x;
      const dashed = game.dash();
      game.step(.05);
      return dashed && !game.dash() && game.target.x === FIELD.right && game.player.x > initialX + 30 && game.player.light < 95;
    }),
    draft: check('Level-up stops the clock and a chosen weapon or upgrade changes the build.', () => {
      const game = create();
      game.start();
      game.clock = RULES.draftEvery - .01;
      game.step(.02);
      const offer = game.choices[0];
      const time = game.clock;
      game.step(.05);
      if (!WEAPONS[offer] || game.clock !== time || game.choose('missing') || !game.choose(offer)) return false;
      game.clock = 2 * RULES.draftEvery - .01;
      game.step(.02);
      const upgrade = game.choices[1];
      return game.choose(upgrade) && game.ranks[upgrade] === 1 && game.getStats().weapons === 2 && game.level === 3;
    }),
    combat: check('Auto-fire defeats a shadow and its mote restores light.', () => {
      const game = create();
      game.start();
      game.spawn('shade', 'sides');
      const enemy = game.enemies[0];
      enemy.x = game.player.x + 55;
      enemy.z = game.player.z;
      enemy.hp = 10;
      game.player.light = 60;
      game.step(.05);
      game.step(.05);
      game.moveTo(enemy.x, enemy.z);
      for (let i = 0; i < 5; i++) game.step(.05);
      return game.kills === 1 && game.collected === 1 && game.player.light > 60 && game.score > 0;
    }),
    rewards: check('Both outcomes award Shards once, and a win opens the next stage.', () => {
      const game = create();
      game.start();
      game.player.light = .01;
      game.step(.05);
      const loss = game.getState().result === 'loss' && game.shards === 1;
      game.step(.05);
      if (!loss || game.shards !== 1) return false;
      game.start();
      game.clock = game.stage.time - .01;
      game.step(.05);
      return game.getState().result === 'win' && game.shards > 1 && game.nextLevel()
        && game.getState().phase === 'playing' && game.stageIndex === 1 && game.clock === 0;
    }),
  };
}
