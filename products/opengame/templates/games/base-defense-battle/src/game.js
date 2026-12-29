import { CORE_HP, ENEMIES, FIELD, LEVELS, PADS, SUPPORT, TURRETS, UPGRADE_COST, laneX } from './config.js';

export function padCost(pad) {
  return pad.rank === 0 ? TURRETS[pad.type].cost : UPGRADE_COST[pad.rank] ?? 0;
}

export class Battle {
  constructor() {
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = level;
    this.mission = LEVELS[level];
    this.phase = phase;
    this.tick = 0;
    this.time = 0;
    this.hp = CORE_HP;
    this.credits = this.mission.credits;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.wave = 0;
    this.countdown = 8;
    this.queue = [];
    this.enemies = [];
    this.events = [];
    this.pads = PADS.map(pad => ({ ...pad, rank: 0, wait: 0, angle: -Math.PI / 2 }));
    this.support = Object.fromEntries(Object.entries(SUPPORT).map(([name, data]) =>
      [name, { charges: data.charges, wait: 0 }]));
    this.emp = 0;
    this.strike = null;
  }

  emit(kind, data = {}) {
    this.events.push({ kind, ...data });
  }

  drain() {
    return this.events.splice(0);
  }

  build(index) {
    const pad = Number.isInteger(index) ? this.pads[index] : null;
    if (this.phase !== 'playing' || !pad) return false;
    const cost = padCost(pad);
    if (!cost || cost > this.credits) {
      this.emit('notice', { x: pad.x, y: pad.y - 24, text: cost ? 'NEED SUPPLY' : 'MAX LEVEL' });
      return false;
    }
    this.credits -= cost;
    pad.rank++;
    this.emit('build', { x: pad.x, y: pad.y, text: pad.rank === 1 ? 'DEPLOYED' : 'UPGRADED' });
    return true;
  }

  launch() {
    if (this.phase !== 'playing' || this.countdown <= 0) return false;
    this.countdown = 0;
    this.wave++;
    const groups = this.mission.waves[this.wave - 1];
    let at = this.time + .15;
    for (const [type, count, gap, lanes] of groups) {
      for (let i = 0; i < count; i++) {
        this.queue.push({ type, lane: Number(lanes[i % lanes.length]), at });
        at += gap;
      }
    }
    this.emit('wave', { wave: this.wave, boss: groups.some(([type]) => type === 'boss') });
    return true;
  }

  spawn({ type, lane }) {
    const data = ENEMIES[type];
    const maxHp = Math.round(data.hp * this.mission.threat);
    const y = FIELD.approach - 38;
    this.enemies.push({ ...data, type, lane, y, x: laneX(lane, y), hp: maxHp, maxHp, flash: 0 });
  }

  useSupport(name) {
    if (this.phase !== 'playing' || !Object.hasOwn(SUPPORT, name)) return false;
    const reserve = this.support[name];
    const data = SUPPORT[name];
    const threats = this.enemies.filter(enemy => enemy.y >= FIELD.approach);
    if (!reserve.charges || reserve.wait > 0 || !threats.length) return false;
    reserve.charges--;
    reserve.wait = data.cooldown;
    if (name === 'emp') {
      this.emp = data.duration;
      this.emit('emp', { x: FIELD.coreX, y: FIELD.coreY });
    } else {
      const target = threats.reduce((best, enemy) =>
        enemy.y + (enemy.type === 'boss' ? 220 : 0) > best.y + (best.type === 'boss' ? 220 : 0) ? enemy : best);
      this.strike = { x: target.x, y: Math.min(FIELD.gate, target.y + 27), wait: .43 };
      this.emit('incoming', this.strike);
    }
    return true;
  }

  damage(enemy, power) {
    if (enemy.hp <= 0) return;
    enemy.hp -= power;
    enemy.flash = .12;
    this.emit('hit', { x: enemy.x, y: enemy.y, color: enemy.color });
    if (enemy.hp > 0) return;
    this.kills++;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 2.5;
    const points = enemy.reward * 10 * Math.min(4, 1 + Math.floor(this.combo / 4));
    this.score += points;
    this.credits += enemy.reward;
    this.emit('kill', { x: enemy.x, y: enemy.y, color: enemy.color,
      heavy: enemy.type === 'boss', points, combo: this.combo });
  }

  fire(dt) {
    for (const pad of this.pads) {
      if (!pad.rank) continue;
      pad.wait = Math.max(0, pad.wait - dt);
      const gun = TURRETS[pad.type];
      let target = null;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || enemy.y < FIELD.approach || (target && enemy.y <= target.y)) continue;
        if ((enemy.x - pad.x) ** 2 + (enemy.y - pad.y) ** 2 <= gun.range ** 2) target = enemy;
      }
      if (!target) continue;
      pad.angle = Math.atan2(target.y - pad.y, target.x - pad.x);
      if (pad.wait > 0) continue;
      const power = gun.damage[pad.rank - 1];
      pad.wait = gun.cadence;
      this.emit('shot', { x: pad.x, y: pad.y, toX: target.x, toY: target.y, type: pad.type, color: gun.color });
      this.damage(target, power);
      if (gun.splash) {
        for (const enemy of this.enemies) {
          if (enemy !== target && (enemy.x - target.x) ** 2 + (enemy.y - target.y) ** 2 < gun.splash ** 2) {
            this.damage(enemy, power * .54);
          }
        }
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.emp = Math.max(0, this.emp - dt);
    for (const reserve of Object.values(this.support)) reserve.wait = Math.max(0, reserve.wait - dt);
    if (this.countdown > 0) {
      if (this.countdown > dt) this.countdown -= dt;
      else this.launch();
      return;
    }

    while (this.queue.length && this.queue[0].at <= this.time) this.spawn(this.queue.shift());
    if (this.strike) {
      this.strike.wait -= dt;
      if (this.strike.wait <= 0) {
        const { x, y } = this.strike;
        this.emit('strike', { x, y });
        for (const enemy of this.enemies) {
          if ((enemy.x - x) ** 2 + (enemy.y - y) ** 2 <= SUPPORT.airstrike.radius ** 2) {
            this.damage(enemy, SUPPORT.airstrike.damage);
          }
        }
        this.strike = null;
      }
    }
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.y += enemy.speed * dt * (this.emp ? .16 : 1);
      enemy.x = laneX(enemy.lane, enemy.y);
      if (enemy.y >= FIELD.gate) {
        this.hp = Math.max(0, this.hp - enemy.breach);
        enemy.hp = 0;
        this.emit('breach', { x: enemy.x, y: FIELD.gate });
      }
    }
    this.fire(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (!this.hp) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (!this.enemies.length && !this.queue.length) {
      if (this.wave === this.mission.waves.length) {
        this.score += this.hp * 25;
        this.phase = 'victory';
        this.emit('win');
      } else {
        this.credits += 45 + this.wave * 10;
        this.countdown = 5.5;
        this.emit('resupply', { x: FIELD.coreX, y: FIELD.coreY - 15, text: 'RESUPPLY +' + (45 + this.wave * 10) });
      }
    }
  }
}

const PHASES = { title: 'ready', victory: 'win', gameover: 'loss', playing: 'playing', paused: 'paused' };

export function readState(battle) {
  const phase = PHASES[battle.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: FIELD.coreX, z: FIELD.coreY } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

export function readStats(battle) {
  return {
    tick: battle.tick, score: battle.score, level: battle.level + 1, wave: battle.wave,
    health: battle.hp, credits: battle.credits, kills: battle.kills, combo: battle.combo,
    turrets: battle.pads.filter(pad => pad.rank).length, enemies: battle.enemies.length,
    airstrikes: battle.support.airstrike.charges, empCharges: battle.support.emp.charges,
  };
}

export function applyAction(battle, action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  switch (data.type) {
    case 'start':
      if (battle.phase !== 'title') return false;
      battle.reset();
      return true;
    case 'restart':
      battle.reset();
      return true;
    case 'menu':
      battle.reset(battle.level, 'title');
      return true;
    case 'select_stage':
      if (battle.phase !== 'title' || !Number.isInteger(data.index) || !LEVELS[data.index]) return false;
      battle.reset(data.index, 'title');
      return true;
    case 'pause':
      if (battle.phase !== 'playing') return false;
      battle.phase = 'paused';
      return true;
    case 'resume':
      if (battle.phase !== 'paused') return false;
      battle.phase = 'playing';
      return true;
    case 'next_level':
      if (battle.phase !== 'victory' || battle.level + 1 >= LEVELS.length) return false;
      battle.reset(battle.level + 1);
      return true;
    case 'build':
    case 'upgrade':
    case 'place_turret':
      return battle.build(data.slot ?? data.index);
    case 'launch_wave':
      return battle.launch();
    case 'airstrike':
    case 'emp':
      return battle.useSupport(data.type);
    case 'support':
      return battle.useSupport(data.skill);
    default:
      return false;
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test(new Battle())), detail }; }
    catch (error) { return { pass: false, detail: detail + ' (' + error.message + ')' }; }
  };
  return {
    lifecycle: check('Host phases transition correctly and only playing steps advance the tick.', battle => {
      if (readState(battle).phase !== 'ready' || !applyAction(battle, 'start')) return false;
      battle.step(.025);
      const tick = readStats(battle).tick;
      if (tick !== 1 || !applyAction(battle, 'pause')) return false;
      battle.step(.025);
      return readStats(battle).tick === tick && readStats(battle).tick === tick &&
        readState(battle).phase === 'paused' && applyAction(battle, 'resume') && readState(battle).phase === 'playing';
    }),
    deployment: check('Deploying and upgrading a repeater spends supply and rejects unaffordable or invalid slots.', battle => {
      applyAction(battle, 'start');
      return applyAction(battle, { type: 'build', slot: 0 }) &&
        applyAction(battle, { type: 'upgrade', slot: 0 }) &&
        !applyAction(battle, { type: 'build', slot: -1 }) &&
        !applyAction(battle, { type: 'upgrade', slot: 0 }) &&
        battle.pads[0].rank === 2 && battle.credits === battle.mission.credits - TURRETS.cannon.cost - UPGRADE_COST[1];
    }),
    formations: check('All ten stages schedule three valid enemy formations with a final boss wave.', battle =>
      LEVELS.length === 10 && LEVELS.every((level, index) => {
        battle.reset(index);
        return level.waves.length === 3 && level.waves.every((wave, i) => {
          battle.wave = i;
          battle.queue = [];
          battle.countdown = 1;
          return battle.launch() && battle.queue.length > 0 && battle.queue.every(({ type, lane, at }) =>
            ENEMIES[type] && lane >= 0 && lane < 3 && at > 0) && (i < 2 || battle.queue.some(enemy => enemy.type === 'boss'));
        });
      })),
    combat: check('A turret defeats a scout and awards score, supply and a combo.', battle => {
      battle.reset();
      battle.build(0);
      battle.launch();
      battle.queue = [];
      battle.spawn({ type: 'scout', lane: 0 });
      battle.enemies[0].y = 240;
      battle.enemies[0].hp = 1;
      const credits = battle.credits;
      battle.step(.025);
      return battle.kills === 1 && battle.combo === 1 && battle.score > 0 && battle.credits > credits;
    }),
    support: check('EMP slows enemies and an airstrike spends a charge, deals damage and enters cooldown.', battle => {
      battle.reset();
      battle.launch();
      battle.queue = [];
      battle.spawn({ type: 'boss', lane: 1 });
      const enemy = battle.enemies[0];
      enemy.y = 220;
      if (!applyAction(battle, 'emp') || !applyAction(battle, 'airstrike') || applyAction(battle, 'airstrike')) return false;
      battle.step(.025);
      if (enemy.y >= 221 || battle.emp <= 0) return false;
      for (let i = 0; i < 20; i++) battle.step(.025);
      return enemy.hp < enemy.maxHp && battle.support.airstrike.charges === SUPPORT.airstrike.charges - 1;
    }),
    progression: check('Clearing the last wave awards victory and opens the next stage with a fresh outpost.', battle => {
      battle.reset();
      battle.wave = battle.mission.waves.length;
      battle.countdown = 0;
      battle.step(.025);
      return readState(battle).result === 'win' && applyAction(battle, 'next_level') &&
        readStats(battle).level === 2 && battle.hp === CORE_HP && battle.wave === 0;
    }),
    defeat: check('A fatal breach reports defeat, and restarting restores the selected stage.', battle => {
      battle.reset(3);
      battle.launch();
      battle.spawn({ type: 'boss', lane: 2 });
      battle.enemies[0].y = FIELD.gate - .01;
      battle.hp = 1;
      battle.step(.025);
      return readState(battle).result === 'loss' && applyAction(battle, 'restart') &&
        readStats(battle).level === 4 && battle.hp === CORE_HP && battle.enemies.length === 0;
    }),
  };
}
