import { FIELD, MODES, MONSTERS, RULES, STAGES, UPGRADES } from './config.js';

export const maxHealth = s => RULES.initialHealth + (s.heroLevel - 1) * 15 + s.guard * 23;
export const attackPower = s => 14 + (s.heroLevel - 1) * 4 + s.power * 5 + s.forge * 7 + s.lootRank * 5;
export const upgradeCost = (s, type) => UPGRADES[type].base + s[type] * UPGRADES[type].step;

export class Game {
  constructor() {
    this.events = [];
    this.state = this.fresh(0, 0, 'title');
  }

  fresh(stage, mode, phase = 'playing') {
    const s = {
      phase, stage, mode, tick: 0, score: 0, kills: 0, stageKills: 0, xp: 0,
      heroLevel: 1 + stage, gold: 26 + stage * 12, power: stage, guard: Math.floor(stage / 2),
      forge: Math.floor(stage / 2), lootRank: stage, weapon: STAGES[stage - 1]?.weapon ?? 'Wayfarer Blade',
      hp: 0, x: FIELD.heroX, z: 0, strike: 0, attackTimer: 0, skillTimer: 0,
      ward: 0, hurt: 0, combo: 0, comboTimer: 0, spawnTimer: 0, bossQueued: false, enemy: null,
    };
    s.hp = maxHealth(s);
    return s;
  }

  emit(type, detail = {}) { this.events.push({ type, ...detail }); }

  start(stage, mode) {
    if (!STAGES[stage] || !MODES[mode]) return false;
    this.events.length = 0;
    this.state = this.fresh(stage, mode);
    this.spawn();
    return true;
  }

  spawn(boss = false) {
    const s = this.state;
    const stage = STAGES[s.stage];
    const kind = boss ? stage.order.at(-1) : stage.order[s.stageKills % stage.order.length];
    const hp = Math.round((boss ? stage.bossHp : stage.hp * (kind === 'knight' ? 1.18 : 1)) * MODES[s.mode].health);
    s.enemy = {
      kind, name: boss ? stage.boss : MONSTERS[kind].name, hp, maxHp: hp, boss,
      x: FIELD.enemyX + 63, wait: boss ? 1.5 : 1.05, tell: 0, swing: 0, hit: 0,
    };
    if (boss) this.emit('boss', { name: stage.boss });
  }

  challenge() {
    const s = this.state;
    if (s.phase !== 'playing' || s.stageKills < STAGES[s.stage].order.length || s.bossQueued || s.enemy?.boss) return false;
    s.bossQueued = true;
    if (!s.enemy) {
      s.bossQueued = false;
      this.spawn(true);
    }
    return true;
  }

  upgrade(type) {
    const s = this.state;
    if (!Object.hasOwn(UPGRADES, type) || !['playing', 'victory'].includes(s.phase)) return false;
    const cost = upgradeCost(s, type);
    if (s.gold < cost) return false;
    s.gold -= cost;
    s[type]++;
    if (type === 'guard') s.hp = Math.min(maxHealth(s), s.hp + 36);
    this.emit('upgrade', { label: UPGRADES[type].label + ' improved' });
    return true;
  }

  attack(skill = false) {
    const s = this.state;
    const e = s.enemy;
    if (s.phase !== 'playing' || !e || (skill ? s.skillTimer > 0 : s.attackTimer > 0)) return false;
    if (skill) {
      s.skillTimer = RULES.skillDelay;
      s.attackTimer = Math.max(s.attackTimer, .18);
      s.ward = .8;
      if (e.tell > 0) {
        e.tell = 0;
        e.wait = 1.05;
        this.emit('interrupt', { x: e.x });
      }
    } else {
      s.attackTimer = RULES.attackDelay;
    }
    s.combo++;
    s.comboTimer = RULES.comboWindow;
    const critical = !skill && s.combo % 5 === 0;
    const damage = Math.round(attackPower(s) * (skill ? 2.8 : critical ? 1.7 : 1));
    e.hp = Math.max(0, e.hp - damage);
    e.hit = .18;
    s.strike = skill ? .32 : .22;
    s.x = FIELD.heroX + (skill ? 53 : 38);
    this.emit(skill ? 'skill' : 'slash', { x: e.x, damage, critical, combo: s.combo });
    if (!e.hp) this.defeat(e);
    return true;
  }

  defeat(e) {
    const s = this.state;
    const stage = STAGES[s.stage];
    const gold = Math.round((e.boss ? 68 + s.stage * 14 : 8 + s.stage * 3) * MODES[s.mode].gold);
    s.gold += gold;
    s.score += (e.boss ? 700 : 100) + s.combo * 4;
    s.kills++;
    s.enemy = null;
    this.emit('kill', { gold, x: e.x });
    if (e.boss) {
      this.loot(stage.weapon);
      s.phase = 'victory';
      return;
    }
    s.stageKills++;
    s.xp++;
    s.hp = Math.min(maxHealth(s), s.hp + 5);
    if (s.xp >= RULES.xpPerLevel) {
      s.xp = 0;
      s.heroLevel++;
      s.hp = Math.min(maxHealth(s), s.hp + 28);
      this.emit('upgrade', { label: 'Hero leveled up' });
    }
    if (s.stageKills % 6 === 0) this.loot(['Moonsteel Edge', 'Graveglass Saber', 'Duskfang'][Math.floor(s.stageKills / 6 - 1) % 3]);
    s.spawnTimer = RULES.spawnDelay;
  }

  loot(name) {
    const s = this.state;
    s.weapon = name;
    s.lootRank++;
    this.emit('loot', { label: name });
  }

  next() {
    const s = this.state;
    if (s.phase !== 'victory' || s.stage + 1 >= STAGES.length) return false;
    Object.assign(s, {
      phase: 'playing', stage: s.stage + 1, stageKills: 0, combo: 0, comboTimer: 0,
      attackTimer: 0, skillTimer: 0, strike: 0, hurt: 0, ward: 0, x: FIELD.heroX,
      bossQueued: false, spawnTimer: 0, hp: maxHealth(s),
    });
    this.spawn();
    return true;
  }

  update(dt) {
    const s = this.state;
    if (s.phase !== 'playing' || dt <= 0) return;
    s.tick++;
    for (const timer of ['attackTimer', 'skillTimer', 'comboTimer', 'strike', 'ward', 'hurt']) {
      s[timer] = Math.max(0, s[timer] - dt);
    }
    if (!s.comboTimer) s.combo = 0;
    s.x += (FIELD.heroX - s.x) * Math.min(1, dt * 13);
    const e = s.enemy;
    if (!e) {
      s.spawnTimer -= dt;
      if (s.spawnTimer <= 0) {
        this.spawn(s.bossQueued);
        s.bossQueued = false;
      }
      return;
    }
    const stage = STAGES[s.stage];
    e.x += (FIELD.enemyX - e.x) * Math.min(1, dt * 6);
    e.hit = Math.max(0, e.hit - dt);
    e.swing = Math.max(0, e.swing - dt);
    if (e.tell > 0) {
      e.tell = Math.max(0, e.tell - dt);
      if (e.tell > 0) return;
      const damage = Math.max(2, Math.round(stage.force * MODES[s.mode].damage * (e.boss ? 1.85 : 1) - s.guard * 1.3));
      const dealt = s.ward > 0 ? Math.ceil(damage * .25) : damage;
      e.swing = .28;
      s.hurt = .24;
      s.hp = Math.max(0, s.hp - dealt);
      this.emit('hurt', { x: s.x, damage: dealt });
      e.wait = e.boss && e.hp < e.maxHp / 2 ? .64 : e.boss ? 1.04 : 1.25;
      if (!s.hp) s.phase = 'gameover';
      return;
    }
    e.wait -= dt;
    if (e.wait <= 0) {
      e.tell = stage.tell * (e.boss ? 1 : .76);
      if (e.boss) this.emit('warning');
    }
  }
}
