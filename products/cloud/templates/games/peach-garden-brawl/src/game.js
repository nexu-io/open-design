import { ALLIES, RIVALS, STAGES, DEFAULT_FORMATION, RULES, allySlots, enemySlots } from './config.js';

export const PHASES = { title: 'ready', formation: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const alive = units => units.filter(unit => unit.hp > 0);
const clamp = (value, max) => Math.max(0, Math.min(value, max));

function makeUnit(id, slot, enemy, scale = 1) {
  const data = (enemy ? RIVALS : ALLIES)[id];
  const maxHp = Math.round(data.hp * scale * (!enemy && slot < 3 ? 1.12 : 1));
  return {
    id, slot, enemy, data, ...(enemy ? enemySlots : allySlots)[slot],
    hp: maxHp, maxHp, attack: Math.round(data.attack * scale), rage: enemy ? 0 : RULES.openingRage,
    cooldown: .7 + (slot % 3) * .22 + (enemy ? .34 : 0), shield: 0, stun: 0,
    hit: 0, swing: 0,
  };
}

function targetFor(unit, opponents, backFirst = false) {
  const live = alive(opponents);
  const row = live.filter(target => backFirst ? target.slot >= 3 : target.slot < 3);
  const candidates = row.length ? row : live;
  const lane = unit.slot % 3;
  return candidates.find(target => target.slot % 3 === lane) ||
    candidates.reduce((best, target) => !best || Math.abs(target.slot % 3 - lane) < Math.abs(best.slot % 3 - lane) ? target : best, null);
}

export class Game {
  constructor(level = 0) {
    this.phase = 'title';
    this.level = level;
    this.formation = [...DEFAULT_FORMATION];
    this.selected = 'guan';
    this.events = [];
    this.tick = 0;
    this.resetBattle();
  }

  get stage() { return STAGES[this.level]; }

  resetBattle() {
    this.score = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTime = 0;
    this.lastUltimate = '';
    this.ultimates = 0;
    this.defeated = 0;
    this.castTime = this.stage.cast;
    this.caster = null;
    this.allies = this.formation.flatMap((id, slot) => id ? [makeUnit(id, slot, false)] : []);
    this.enemies = this.stage.lineup.flatMap((id, slot) => id ? [makeUnit(id, slot, true, this.stage.scale)] : []);
    this.events.length = 0;
  }

  selectStage(level) {
    if (!['title', 'formation'].includes(this.phase) || !Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.resetBattle();
    return true;
  }

  setup() {
    if (this.phase === 'playing' || this.phase === 'paused') return false;
    this.resetBattle();
    this.phase = 'formation';
    return true;
  }

  selectHero(id) {
    if (this.phase !== 'formation' || !Object.hasOwn(ALLIES, id)) return false;
    this.selected = id;
    return true;
  }

  place(slot, id = this.selected) {
    if (this.phase !== 'formation' || !Number.isInteger(slot) || slot < 0 || slot >= this.formation.length ||
        (id !== null && !Object.hasOwn(ALLIES, id))) return false;
    const previous = this.formation.indexOf(id);
    const occupant = this.formation[slot];
    if (occupant === id) {
      this.formation[slot] = null;
    } else {
      if (id && previous === -1 && !occupant && this.formation.filter(Boolean).length >= RULES.squadSize) return false;
      if (id && previous >= 0) this.formation[previous] = occupant;
      this.formation[slot] = id;
    }
    this.resetBattle();
    return true;
  }

  start() {
    if (!this.formation.some(Boolean)) return false;
    this.resetBattle();
    this.phase = 'playing';
    this.events.push({ kind: 'begin' });
    return true;
  }

  next() {
    if (this.phase !== 'victory' || this.level >= STAGES.length - 1) return false;
    this.level++;
    return this.setup();
  }

  damage(target, amount, critical = false) {
    if (!target || target.hp <= 0) return;
    const absorbed = Math.min(target.shield, amount);
    target.shield -= absorbed;
    const dealt = Math.min(target.hp, Math.round(amount - absorbed));
    target.hp -= dealt;
    target.hit = .21;
    this.events.push({ kind: 'hit', target, amount: dealt, critical });
    if (target.enemy) {
      this.score += dealt;
      if (target.hp === 0) {
        this.defeated++;
        this.score += 100;
        this.events.push({ kind: 'defeat', target });
      }
    }
  }

  strike(unit, opposing) {
    const target = targetFor(unit, opposing, !unit.enemy && unit.id === 'zhao' && unit.slot >= 3);
    if (!target) return;
    const ranged = unit.data.art === 'bow';
    const formationBonus = unit.slot >= 3 && ranged ? 1.22 : 1;
    unit.swing = .28;
    this.events.push({ kind: 'strike', unit, target, ranged });
    this.damage(target, unit.attack * formationBonus);
  }

  ultimate(id) {
    if (this.phase !== 'playing') return false;
    const unit = this.allies.find(hero => hero.id === id);
    if (!unit || unit.hp <= 0 || unit.rage < RULES.maxRage || unit.stun > 0) return false;
    unit.rage = 0;
    unit.swing = .52;
    this.combo = this.comboTime > 0 && this.lastUltimate !== id ? this.combo + 1 : 1;
    this.lastUltimate = id;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.comboTime = RULES.comboWindow;
    this.ultimates++;
    const power = 1 + (this.combo - 1) * RULES.comboBonus;
    this.events.push({ kind: 'ultimate', unit, combo: this.combo });
    switch (id) {
      case 'liu':
        for (const ally of alive(this.allies)) {
          const heal = Math.min(ally.maxHp - ally.hp, Math.round(82 * power));
          ally.hp += heal;
          if (ally.slot < 3) ally.shield += Math.round(47 * power);
          this.events.push({ kind: 'heal', target: ally, amount: heal });
        }
        break;
      case 'guan':
        for (const rival of alive(this.enemies)) this.damage(rival, (rival.slot < 3 ? 109 : 69) * power, true);
        break;
      case 'zhang':
        unit.shield += Math.round(72 * power);
        for (const rival of alive(this.enemies)) {
          rival.stun = Math.max(rival.stun, 2.2);
          this.damage(rival, 47 * power, true);
        }
        if (this.caster) {
          this.caster = null;
          this.castTime = this.stage.cast;
          this.events.push({ kind: 'interrupt' });
        }
        break;
      case 'zhao': {
        const target = targetFor(unit, this.enemies, true);
        this.damage(target, 213 * power, true);
        const second = alive(this.enemies).find(rival => rival !== target && rival.slot % 3 === unit.slot % 3);
        this.damage(second, 73 * power, true);
        break;
      }
      case 'huang':
        for (const rival of alive(this.enemies)) this.damage(rival, (rival.slot >= 3 ? 98 : 76) * power, true);
        break;
    }
    if (this.combo > 1) this.score += 60 * (this.combo - 1);
    this.checkResult();
    return true;
  }

  checkResult() {
    if (!alive(this.enemies).length) {
      this.phase = 'victory';
      this.score += 400 + Math.ceil((RULES.roundTime - this.elapsed) * 6);
      this.events.push({ kind: 'victory' });
    } else if (!alive(this.allies).length || this.elapsed >= RULES.roundTime) {
      this.phase = 'gameover';
      this.events.push({ kind: 'gameover' });
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed = Math.min(RULES.roundTime, this.elapsed + dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    for (const unit of [...this.allies, ...this.enemies]) {
      unit.hit = Math.max(0, unit.hit - dt);
      unit.swing = Math.max(0, unit.swing - dt);
      if (unit.hp <= 0) continue;
      if (!unit.enemy) unit.rage = clamp(unit.rage + RULES.rageRate * dt, RULES.maxRage);
      if (unit.stun > 0) {
        unit.stun = Math.max(0, unit.stun - dt);
        continue;
      }
      unit.cooldown -= dt;
      if (unit.cooldown <= 0) {
        this.strike(unit, unit.enemy ? this.allies : this.enemies);
        unit.cooldown += unit.data.cadence;
      }
    }
    if (this.caster && this.caster.hp <= 0) {
      this.caster = null;
      this.castTime = this.stage.cast;
    }
    this.castTime -= dt;
    if (this.castTime <= 1.65 && !this.caster) {
      this.caster = alive(this.enemies).reduce((best, unit) => !best || unit.maxHp > best.maxHp ? unit : best, null);
      if (this.caster) this.events.push({ kind: 'charge', unit: this.caster });
    }
    if (this.castTime <= 0 && this.caster) {
      this.events.push({ kind: 'enemyUltimate', unit: this.caster });
      for (const ally of alive(this.allies)) {
        const covered = ally.slot >= 3 && this.allies.some(front => front.slot === ally.slot - 3 && front.hp > 0);
        this.damage(ally, Math.round(this.caster.attack * (covered ? 1.35 : 2.7)), true);
      }
      this.caster = null;
      this.castTime = this.stage.cast;
    }
    this.checkResult();
  }

  drainEvents() { return this.events.splice(0); }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  check('campaign', 'Ten authored stages contain valid enemy formations and escalating threat.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) => stage.lineup.length === 6 && stage.lineup.some(Boolean) &&
      stage.lineup.every(id => !id || RIVALS[id]) && (index === 0 || stage.scale > STAGES[index - 1].scale)));
  check('formation', 'Placement caps the squad and moving an occupied hero swaps both slots.', game => {
    game.setup();
    const refused = !game.place(2, 'zhao');
    game.place(0, 'guan');
    game.place(4, 'zhao');
    return refused && game.formation[0] === 'guan' && game.formation[1] === 'zhang' && game.formation[4] === 'zhao';
  });
  check('clock', 'Only playing updates advance tick, and pause freezes elapsed time.', game => {
    game.update(.05);
    game.start();
    game.update(.05);
    game.phase = 'paused';
    game.update(.05);
    return game.tick === 1 && game.elapsed === .05;
  });
  check('combos', 'Charging unlocks ultimates, and different heroes can chain them.', game => {
    game.start();
    if (game.ultimate('guan')) return false;
    for (let frame = 0; frame < 78; frame++) game.update(.05);
    return game.ultimate('guan') && game.ultimate('liu') && game.bestCombo === 2 && game.allies[1].rage === 0;
  });
  check('interrupt', 'Thunder Roar cancels a charged attack and stuns its caster.', game => {
    game.start();
    const caster = game.enemies[0];
    game.caster = caster;
    game.allies[0].rage = RULES.maxRage;
    return game.ultimate('zhang') && !game.caster && caster.stun > 0;
  });
  check('progression', 'A victory opens the next formation and timeout causes a loss.', game => {
    game.start();
    game.enemies.forEach(enemy => game.damage(enemy, enemy.hp));
    game.update(.05);
    if (game.phase !== 'victory' || !game.next() || game.level !== 1 || game.phase !== 'formation') return false;
    game.start();
    game.elapsed = RULES.roundTime - .01;
    game.update(.05);
    return game.phase === 'gameover' && game.start() && game.elapsed === 0;
  });
  return checks;
}
