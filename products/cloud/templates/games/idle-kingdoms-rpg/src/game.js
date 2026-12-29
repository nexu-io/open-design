import { BOSS_STYLES, CHAPTERS, GENERALS, RELICS, TUNING } from './config.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const armyPower = s => GENERALS.reduce((power, general, i) =>
  power + (s.ranks[i] ? general.attack + (s.ranks[i] - 1) * (i + 7) : 0), 0)
  + (RELICS[s.equipped]?.power ?? 0) + s.forge * 9;
export const maxHealth = s => 96 + s.ranks.reduce((total, rank) => total + rank * 14, 0) + s.ranks[2] * 12;
export const upgradeCost = (s, i) => s.ranks[i] ? 19 + i * 9 + s.ranks[i] * 12 : GENERALS[i].cost;
export const forgeCost = s => 4 + s.forge * 3;

export class Campaign {
  constructor() {
    this.events = [];
    this.reset(0, 'ready');
  }

  get chapter() { return CHAPTERS[this.state.level]; }

  reset(level = 0, phase = 'playing') {
    level = clamp(Number.isInteger(level) ? level : 0, 0, CHAPTERS.length - 1);
    // Later chapters can also be opened directly with a balanced starting company.
    const ranks = [1 + level * 2, level ? level * 2 : 0, Math.max(0, level * 2 - 2), Math.max(0, level * 2 - 4)];
    const unlockedRelic = level ? Math.floor((level - 1) / 2) : -1;
    this.state = {
      phase, level, ranks, gold: TUNING.startingGold + level * 20, ore: TUNING.startingOre + level,
      unlockedRelic, equipped: unlockedRelic, forge: Math.floor(level / 2), hp: 0, foeHp: 0, foeMax: 0,
      order: 30, patrols: 0, boss: false, score: 0, kills: 0, tick: 0, turn: 0, combo: 0,
      actor: 0, clock: 0.24, retaliation: 0, recovering: false, cleared: false,
    };
    this.state.hp = maxHealth(this.state);
    this.spawn();
    this.events.length = 0;
  }

  spawn(boss = false) {
    const s = this.state;
    s.boss = boss;
    s.foeMax = Math.round(this.chapter.hp * (boss ? 2.85 : 0.75 + Math.min(s.patrols, 3) * 0.08));
    s.foeHp = s.foeMax;
    s.clock = 0.48;
    s.retaliation = 0;
    s.recovering = false;
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  finishFoe() {
    const s = this.state;
    const pay = this.chapter.pay * (s.boss ? 4 : 1);
    s.gold += pay;
    s.ore += s.boss ? 5 : 1;
    s.kills++;
    s.score += pay * 10;
    s.hp = Math.min(maxHealth(s), s.hp + (s.boss ? maxHealth(s) : 24 + s.level * 4));
    this.emit('loot', { pay, boss: s.boss });
    if (s.boss) {
      s.unlockedRelic = Math.max(s.unlockedRelic, Math.floor(s.level / 2));
      s.cleared = true;
      s.phase = 'win';
      this.emit('win');
      return;
    }
    s.patrols++;
    s.order = Math.min(TUNING.orderMax, s.order + 17);
    s.recovering = true;
    s.clock = 0.82;
  }

  hitFoe(damage, actor, special = false, critical = false) {
    const s = this.state;
    s.foeHp = Math.max(0, s.foeHp - damage);
    s.combo = s.combo % 9 + 1;
    this.emit('hit', { damage, actor, special, critical, combo: s.combo });
    if (!s.foeHp) this.finishFoe();
  }

  update(dt) {
    const s = this.state;
    if (s.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, TUNING.maxFrame);
    s.tick++;
    s.clock -= dt;
    s.order = Math.min(TUNING.orderMax, s.order + dt * 2.5);
    if (s.clock > 0) return;
    if (s.recovering) {
      this.spawn();
      return;
    }

    const lineup = s.ranks.flatMap((rank, index) => rank ? [index] : []);
    s.actor = lineup[s.turn % lineup.length];
    s.turn++;
    s.clock += TUNING.attackTime;
    const critical = s.turn % 5 === 0;
    const stance = s.boss ? BOSS_STYLES[this.chapter.style] : null;
    const guard = critical ? 1 : (stance?.guard ?? 1);
    this.hitFoe(Math.round(armyPower(s) * (critical ? 1.58 : 0.85) * guard), s.actor, false, critical);
    if (s.recovering || s.phase !== 'playing') return;

    s.retaliation++;
    if (s.retaliation % (stance?.cadence ?? 3) !== 0) return;
    const incoming = Math.max(1, Math.round(this.chapter.damage * (stance?.damage ?? 0.7) - s.ranks[2] * 1.3));
    s.hp = Math.max(0, s.hp - incoming);
    s.combo = 0;
    this.emit('enemy', { damage: incoming });
    if (s.hp > 0) return;
    if (s.boss) {
      s.phase = 'loss';
      this.emit('loss');
    } else {
      // A patrol setback regroups the company so idle play can continue.
      s.hp = maxHealth(s);
      s.recovering = true;
      s.clock = 1.2;
      this.emit('regroup');
    }
  }

  start(level = this.state.level) {
    const s = this.state;
    if (s.phase !== 'ready') return false;
    if (level !== s.level) this.reset(level);
    else s.phase = s.cleared ? 'win' : 'playing';
    this.emit('march');
    return true;
  }

  restart() {
    const s = this.state;
    if (s.phase !== 'loss') {
      this.reset(s.level);
    } else {
      s.phase = 'playing';
      s.hp = maxHealth(s);
      s.order = Math.max(s.order, 45);
      this.spawn();
    }
    this.emit('march');
    return true;
  }

  next() {
    const s = this.state;
    if (s.phase !== 'win' || s.level >= CHAPTERS.length - 1) return false;
    s.level++;
    s.phase = 'playing';
    s.cleared = false;
    s.patrols = 0;
    s.hp = maxHealth(s);
    this.spawn();
    this.emit('march');
    return true;
  }

  challenge() {
    const s = this.state;
    if (s.phase !== 'playing' || s.boss || s.patrols < TUNING.patrolSize) return false;
    s.hp = maxHealth(s);
    this.spawn(true);
    this.emit('boss');
    return true;
  }

  train(i, recruitOnly = false) {
    const s = this.state;
    if (s.phase !== 'playing' || !Number.isInteger(i) || !GENERALS[i] || (recruitOnly && s.ranks[i])) return false;
    const price = upgradeCost(s, i);
    if (s.gold < price) return false;
    const previousMax = maxHealth(s);
    s.gold -= price;
    s.ranks[i]++;
    s.hp += maxHealth(s) - previousMax;
    this.emit('train', { actor: i });
    return true;
  }

  equip(i = this.state.unlockedRelic) {
    const s = this.state;
    if (s.phase !== 'playing' || !Number.isInteger(i) || !RELICS[i] || i > s.unlockedRelic || i === s.equipped) return false;
    s.equipped = i;
    this.emit('forge');
    return true;
  }

  forge() {
    const s = this.state;
    if (s.phase !== 'playing' || s.equipped < 0 || s.ore < forgeCost(s)) return false;
    s.ore -= forgeCost(s);
    s.forge++;
    this.emit('forge');
    return true;
  }

  rally() {
    const s = this.state;
    if (s.phase !== 'playing' || s.recovering || s.order < TUNING.orderMax) return false;
    s.order = 0;
    s.hp = Math.min(maxHealth(s), s.hp + Math.round(maxHealth(s) * 0.22));
    this.hitFoe(Math.round(armyPower(s) * 2.65), s.actor, true, true);
    return true;
  }

  serialize(now = Date.now()) {
    const { level, ranks, gold, ore, unlockedRelic, equipped, forge, score, kills, patrols, cleared } = this.state;
    return { version: 1, at: now, level, ranks, gold, ore, unlockedRelic, equipped, forge, score, kills, patrols, cleared };
  }

  restore(data, now = Date.now()) {
    if (data?.version !== 1 || !Number.isInteger(data.level) || !CHAPTERS[data.level] || !Array.isArray(data.ranks)
      || data.ranks.length !== GENERALS.length || !data.ranks.every(rank => Number.isSafeInteger(rank) && rank >= 0)
      || !data.ranks[0]) return false;

    this.reset(data.level, 'ready');
    const s = this.state;
    for (const field of ['gold', 'ore', 'forge', 'score', 'kills', 'patrols']) {
      if (Number.isSafeInteger(data[field]) && data[field] >= 0) s[field] = data[field];
    }
    s.ranks = [...data.ranks];
    s.unlockedRelic = Number.isInteger(data.unlockedRelic) ? clamp(data.unlockedRelic, -1, RELICS.length - 1) : -1;
    s.equipped = Number.isInteger(data.equipped) ? clamp(data.equipped, -1, s.unlockedRelic) : -1;
    s.cleared = data.cleared === true;
    s.hp = maxHealth(s);
    this.spawn(s.cleared);
    if (s.cleared) s.foeHp = 0;

    const secondsAway = Number.isFinite(data.at) ? clamp((now - data.at) / 1000, 0, TUNING.maxOfflineSeconds) : 0;
    const idleGold = secondsAway >= 60 ? Math.floor(secondsAway / 12) * Math.ceil(this.chapter.pay / 3) : 0;
    s.gold += idleGold;
    return { idleGold };
  }
}
