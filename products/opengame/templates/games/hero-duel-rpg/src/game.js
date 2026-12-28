import { RULES, SKILLS, STAGES, UPGRADES } from './config.js';

export function createGame() {
  let state = { phase: 'title', level: 0, score: 0, loot: 0, tick: 0, x: 0, z: 0, ranks: { blade: 0, ward: 0, focus: 0 } };
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });

  function enter(level, fresh = false) {
    if (fresh) Object.assign(state, { score: 0, loot: 0, ranks: { blade: 0, ward: 0, focus: 0 }, origin: level });
    const stage = STAGES[level];
    const maxHp = RULES.health + state.ranks.ward * RULES.wardBonus;
    const hp = fresh ? maxHp : Math.min(maxHp, state.hp + RULES.restore);
    Object.assign(state, {
      phase: 'playing', level, hp, maxHp, enemyHp: stage.hp, mana: Math.min(RULES.maxMana, RULES.mana + state.ranks.focus),
      enemyTime: stage.tempo, windup: false, cooldown: 0, guard: 0, combo: 0, comboTime: 0, x: -1, z: 0,
      reward: 0, held: '',
    });
    events.length = 0;
    emit('round');
  }

  function action(type, level = state.level) {
    if (type === 'select' && state.phase === 'title' && Number.isInteger(level) && STAGES[level]) {
      state.level = level;
      return true;
    }
    if (type === 'start' && state.phase === 'title' && Number.isInteger(level) && STAGES[level]) {
      enter(level, true);
      return true;
    }
    if (type === 'restart') {
      enter(state.origin ?? state.level, true);
      return true;
    }
    if (type === 'title') {
      state.phase = 'title';
      state.level = state.origin ?? state.level;
      state.x = 0;
      state.z = 0;
      return true;
    }
    if (type === 'pause' && state.phase === 'playing') {
      state.phase = 'paused';
      return true;
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return true;
    }
    if (state.phase === 'victory') {
      if (type === 'next_level' && STAGES[state.level + 1]) {
        enter(state.level + 1);
        return true;
      }
      if (Object.hasOwn(UPGRADES, type) && STAGES[state.level + 1] && state.loot >= UPGRADES[type].cost
          && (type !== 'focus' || RULES.mana + state.ranks.focus < RULES.maxMana)) {
        state.loot -= UPGRADES[type].cost;
        state.ranks[type]++;
        if (type === 'ward') {
          state.maxHp += RULES.wardBonus;
          state.hp += RULES.wardBonus;
        }
        emit('upgrade');
        return true;
      }
    }
    if (state.phase !== 'playing' || !Object.hasOwn(SKILLS, type) || state.cooldown > 0) return false;
    const skill = SKILLS[type];
    if (state.mana < skill.cost) return false;

    state.mana -= skill.cost;
    state.cooldown = RULES.recovery;
    state.held = type;
    if (type === 'guard') {
      state.guard = RULES.guardWindow;
      emit('guard');
      return true;
    }
    if (type === 'strike') state.mana = Math.min(RULES.maxMana, state.mana + 1);
    if (type === 'frost') state.enemyTime += RULES.frostDelay;
    state.combo++;
    state.comboTime = RULES.comboWindow;
    const damage = skill.damage + (type === 'strike' ? state.ranks.blade * RULES.bladeBonus : 0) + (state.combo % 3 === 0 ? 5 : 0);
    state.enemyHp = Math.max(0, state.enemyHp - damage);
    state.score += damage;
    emit('hit', { skill: type, damage, combo: state.combo });
    if (state.enemyHp === 0) {
      state.phase = 'victory';
      state.reward = state.level % 3 === 2 ? 3 : 2;
      state.loot += state.reward;
      state.score += 100 + state.level * 25;
      emit('victory');
    }
    return true;
  }

  function update(dt) {
    if (state.phase !== 'playing' || dt <= 0) return;
    state.tick++;
    if (state.cooldown > 0) state.cooldown = Math.max(0, state.cooldown - dt);
    state.x = -1 + (state.held === 'strike' ? Math.sin(state.cooldown / RULES.recovery * Math.PI) * 0.7 : 0);
    state.guard = Math.max(0, state.guard - dt);
    state.comboTime -= dt;
    if (state.comboTime <= 0) state.combo = 0;

    const stage = STAGES[state.level];
    state.enemyTime -= dt;
    if (state.enemyTime > 0) return;
    if (!state.windup) {
      state.windup = true;
      state.enemyTime += RULES.windup;
      emit('windup');
      return;
    }

    const guarded = state.guard > 0;
    const damage = guarded ? Math.max(1, Math.round(stage.power * (1 - RULES.guardReduction))) : stage.power;
    state.hp = Math.max(0, state.hp - damage);
    if (guarded) state.mana = Math.min(RULES.maxMana, state.mana + 2);
    else state.combo = 0;
    state.windup = false;
    state.enemyTime += stage.tempo;
    emit('enemyHit', { damage, guarded });
    if (state.hp === 0) {
      state.phase = 'gameover';
      emit('loss');
    }
  }

  return { get state() { return state; }, action, update, drainEvents: () => events.splice(0) };
}

export function runSelfTests() {
  const tests = {
    'Live simulation clock': game => {
      game.update(0.1);
      game.action('start');
      game.update(0.1);
      game.action('pause');
      game.update(0.1);
      const stopped = game.state.tick === 1;
      game.action('resume');
      game.update(0.1);
      return stopped && game.state.tick === 2;
    },
    'Melee and spell economy': game => {
      game.action('start');
      const cast = game.action('ember');
      const locked = !game.action('strike');
      game.update(RULES.recovery);
      const strike = game.action('strike');
      return cast && locked && strike && game.state.enemyHp === STAGES[0].hp - SKILLS.ember.damage - SKILLS.strike.damage
        && game.state.mana === Math.min(RULES.maxMana, RULES.mana - SKILLS.ember.cost + 1);
    },
    'Timed guard mitigates a strike': game => {
      game.action('start');
      game.update(STAGES[0].tempo);
      game.action('guard');
      game.update(RULES.windup);
      const blockedDamage = Math.max(1, Math.round(STAGES[0].power * (1 - RULES.guardReduction)));
      return game.state.hp === RULES.health - blockedDamage && game.state.mana === Math.min(RULES.maxMana, RULES.mana + 2)
        && !game.state.windup;
    },
    'Frost delays the windup': game => {
      game.action('start');
      game.update(STAGES[0].tempo);
      const before = game.state.enemyTime;
      game.action('frost');
      return game.state.enemyTime === before + RULES.frostDelay && game.state.enemyHp === STAGES[0].hp - SKILLS.frost.damage;
    },
    'Loot carries upgrades into the next round': game => {
      game.action('start');
      for (const skill of ['ember', 'ember', 'strike']) {
        game.action(skill);
        game.update(RULES.recovery);
      }
      return game.state.phase === 'victory' && game.action('blade') && game.action('next_level')
        && game.state.level === 1 && game.state.loot === 0 && game.state.ranks.blade === 1;
    },
    'Defeat and restart reset the run': game => {
      const level = STAGES.length - 1;
      game.action('start', level);
      const hits = Math.ceil(RULES.health / STAGES[level].power);
      for (let i = 0; i < hits; i++) {
        game.update(STAGES[level].tempo + 0.001);
        game.update(RULES.windup + 0.001);
      }
      return game.state.phase === 'gameover' && game.action('restart') && game.state.phase === 'playing'
        && game.state.level === level && game.state.hp === RULES.health && game.state.score === 0;
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    try {
      const pass = Boolean(test(createGame()));
      return [name, { pass, detail: pass ? 'Passed on an isolated simulation.' : 'Simulation returned an unexpected state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
