import { heroes, levels, modes, rules } from './config.js';

const ratio = (value, max) => Math.min(1, Math.max(0, value / max));
const stageIndex = (index) => Number.isInteger(index) ? Math.max(0, Math.min(levels.length - 1, index)) : 0;

export function createGame() {
  let state;
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });
  const maxVitality = () => rules.vitality + state.ward * 23;
  const level = () => levels[state.index];

  function reset(phase = 'title', index = 0, mode = 'story') {
    const kit = Math.floor(index / 2);
    state = {
      phase, index, origin: index, mode, score: 0, cleared: 0, tick: 0,
      gold: 0, forge: kit, ward: kit, maxHp: 0, hp: 0, maxEnemy: 0, enemy: 0,
      swing: 0, ally: 0, allyTimer: 0, attack: 0, guard: 0, combo: 0,
      comboTimer: 0, bestCombo: 0, charge: [], earned: 0,
    };
    events.length = 0;
    prepare();
  }

  function prepare() {
    state.maxHp = maxVitality();
    state.hp = state.maxHp;
    state.maxEnemy = Math.round(level().hp * modes[state.mode].health);
    state.enemy = state.maxEnemy;
    state.attack = level().cadence;
    state.allyTimer = 0.8;
    state.guard = state.swing = state.combo = state.comboTimer = state.ally = 0;
    state.charge = heroes.map((hero) => hero.charge);
  }

  function hit(amount, type, hero, chains = true) {
    const damage = Math.min(state.enemy, Math.round(amount));
    state.enemy -= damage;
    if (chains) {
      state.combo++;
      state.comboTimer = 1.8;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
    }
    const score = Math.round(damage * modes[state.mode].score);
    state.score += score;
    emit(type, { damage, hero, score, combo: chains ? state.combo : 0 });
    if (state.enemy > 0) return;
    state.cleared++;
    state.earned = level().reward;
    state.gold += state.earned;
    state.score += Math.round((level().reward + state.hp) * modes[state.mode].score);
    state.phase = state.index === levels.length - 1 ? 'victory' : 'camp';
    emit(state.phase === 'victory' ? 'victory' : 'clear');
  }

  function step(dt) {
    if (state.phase !== 'playing' || !(dt > 0)) return;
    state.tick++;
    state.swing = Math.max(0, state.swing - dt);
    state.guard = Math.max(0, state.guard - dt);
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = 0;
    state.charge = state.charge.map((charge) => Math.min(100, charge + dt * rules.chargeRate));
    state.allyTimer -= dt;
    if (state.allyTimer <= 0) {
      state.allyTimer += rules.allyAttack;
      const hero = state.ally++ % heroes.length;
      hit(7 + state.forge * 3, 'ally', hero, false);
      if (state.phase !== 'playing') return;
    }
    state.attack -= dt;
    if (state.attack > 0) return;
    state.attack += level().cadence;
    const damage = Math.max(1, Math.round(level().damage * modes[state.mode].damage * (state.guard > 0 ? 0.26 : 1) - state.ward * 1.5));
    state.hp = Math.max(0, state.hp - damage);
    emit('enemy', { damage, guarded: state.guard > 0 });
    if (state.hp === 0) {
      state.phase = 'gameover';
      emit('defeat');
    }
  }

  function action(input) {
    const { type, index, mode, hero } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
        reset('playing', stageIndex(index), mode === 'veteran' ? mode : 'story');
        emit('begin');
        return true;
      case 'restart':
        reset('playing', state.origin, state.mode);
        emit('begin');
        return true;
      case 'title':
        reset();
        return true;
      case 'pause':
      case 'resume': {
        const from = type === 'pause' ? 'playing' : 'paused';
        if (state.phase !== from) return false;
        state.phase = type === 'pause' ? 'paused' : 'playing';
        return true;
      }
      case 'next_level':
        if (state.phase !== 'camp') return false;
        state.index++;
        prepare();
        state.phase = 'playing';
        emit('begin');
        return true;
      case 'upgrade_forge':
      case 'upgrade_ward': {
        const slot = type === 'upgrade_forge' ? 'forge' : 'ward';
        if (state.phase !== 'camp' || state.gold < upgradeCost(slot) || state[slot] >= rules.upgradeLimit) return false;
        state.gold -= upgradeCost(slot);
        state[slot]++;
        emit('upgrade');
        return true;
      }
      case 'tap':
      case 'strike':
        if (state.phase === 'camp') return action('next_level');
        if (state.phase !== 'playing' || state.swing > 0) return false;
        state.swing = rules.strikeInterval;
        state.charge = state.charge.map((charge) => Math.min(100, charge + 2.7));
        hit(rules.strike + state.forge * 4 + Math.min(8, state.combo), 'strike', 0);
        return true;
      case 'skill':
      case 'skill_1':
      case 'skill_2':
      case 'skill_3': {
        const slot = type === 'skill' ? (typeof hero === 'string' ? heroes.findIndex((entry) => entry.id === hero) : hero) : Number(type.at(-1)) - 1;
        if (state.phase !== 'playing' || !Number.isInteger(slot) || !(state.charge[slot] >= 100)) return false;
        state.charge[slot] = 0;
        if (slot === 2) {
          const healing = Math.min(state.maxHp - state.hp, 31 + state.ward * 5);
          state.hp += healing;
          state.guard = 4.5;
          emit('heal', { healing, hero: slot });
        } else {
          hit((slot === 0 ? 63 : 89) + 9 * state.forge, 'ultimate', slot);
        }
        return true;
      }
      default:
        return false;
    }
  }

  function upgradeCost(slot) {
    return 24 + state[slot] * 11;
  }

  reset();
  return {
    get state() { return state; },
    level, step, action, upgradeCost,
    drainEvents: () => events.splice(0),
    vitals: () => ({ player: ratio(state.hp, state.maxHp), enemy: ratio(state.enemy, state.maxEnemy) }),
    getState: () => ({
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: ({ title: 'ready', camp: 'paused', victory: 'win', gameover: 'loss' })[state.phase] ?? state.phase,
      result: state.phase === 'victory' ? 'win' : state.phase === 'gameover' ? 'loss' : null,
    }),
    getStats: () => ({
      score: state.score, level: state.index + 1, tick: state.tick, vitality: state.hp,
      enemyHealth: state.enemy, gold: state.gold, combo: state.combo, stagesCleared: state.cleared,
      bestCombo: state.bestCombo, weaponRank: state.forge, armorRank: state.ward,
    }),
  };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, callback) {
    try {
      checks[name] = { pass: Boolean(callback(createGame())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }
  const advance = (game, time) => {
    for (let i = 0; i < time * 50; i++) game.step(0.02);
  };
  const clear = (game) => {
    for (let i = 0; i < 800 && game.state.phase === 'playing'; i++) {
      game.action('strike');
      game.action('skill_1');
      game.action('skill_2');
      game.action('skill_3');
      game.step(0.02);
    }
  };
  check('bridge_state', 'Ready state, identity, and numeric stats are available on creation.', (game) => {
    const snapshot = game.getState();
    return snapshot.phase === 'ready' && snapshot.result === null && snapshot.players[snapshot.selfId].connected
      && Object.values(game.getStats()).every(Number.isFinite);
  });
  check('live_tick', 'Only active simulation advances the tick. Pause and reads leave it fixed.', (game) => {
    game.action('start');
    advance(game, 1);
    game.action('pause');
    const tick = game.getStats().tick;
    advance(game, 1);
    return tick === 50 && game.getStats().tick === tick && game.action('resume')
      && (game.step(0.02), game.getStats().tick === tick + 1);
  });
  check('strike', 'A tap hits the enemy and builds combo, with a cooldown between attacks.', (game) => {
    game.action('start');
    return game.action('tap') && !game.action('tap') && game.state.enemy < game.state.maxEnemy && game.state.combo === 1;
  });
  check('ultimate', 'A charged warden restores vitality and activates guard.', (game) => {
    game.action('start');
    advance(game, 7);
    const hp = game.state.hp;
    return game.action({ type: 'skill', hero: 'mira' }) && game.state.hp > hp && game.state.guard > 0 && game.state.charge[2] === 0;
  });
  check('camp', 'Clearing a stage pays for gear and opens the next chapter.', (game) => {
    game.action('start');
    clear(game);
    return game.getState().phase === 'paused' && game.action('upgrade_forge') && game.getStats().weaponRank === 1
      && game.action('next_level') && game.getStats().level === 2;
  });
  check('victory', 'The final encounter returns a win.', (game) => {
    game.action({ type: 'start', index: levels.length - 1 });
    clear(game);
    return game.getState().phase === 'win' && game.getState().result === 'win';
  });
  check('loss_and_retry', 'Idle play at the final Veteran stage can lose and can be restarted.', (game) => {
    game.action({ type: 'start', index: levels.length - 1, mode: 'veteran' });
    advance(game, 40);
    return game.getState().phase === 'loss' && game.getState().result === 'loss' && game.action('restart')
      && game.getState().phase === 'playing' && game.getStats().tick === 0 && game.getStats().level === levels.length;
  });
  return checks;
}
