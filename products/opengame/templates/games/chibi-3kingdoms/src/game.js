import { FOES, HEROES, STAGES, WORLD } from './config.js';

export function createGame(formation = [0, 1, 2]) {
  const events = [];
  const state = {
    phase: 'title', level: 0, wave: 0, tick: 0, time: 0, x: 0, camera: 0,
    score: 0, loot: 0, kills: 0, chain: 0, bestChain: 0, chainTime: 0,
    shield: 0, shieldTime: 0, threat: 0, travel: 0, heroes: [], foes: [],
  };

  function equip(slots) {
    state.heroes = slots.map((id, slot) => ({
      ...HEROES[id], id, slot, x: 306 - slot * 95, hp: 150, maxHp: 150,
      rage: 64 + slot * 2, clock: .28 + slot * .17, flash: 0, swing: 0,
    }));
  }

  function deploy() {
    const strength = 1 + state.level * .062;
    state.foes = STAGES[state.level].waves[state.wave].split(' ').map((id, slot) => {
      const foe = FOES[id];
      const hp = Math.round(foe.hp * strength);
      return { ...foe, id, slot, hp, maxHp: hp, damage: foe.damage * strength,
        x: 770 + slot * 139, clock: .8 + slot * .32, flash: 0, swing: 0 };
    });
    state.threat = 1.45;
    events.push({ type: 'wave', value: state.wave + 1 });
  }

  function start(level = state.level, slots = state.heroes.map(hero => hero.id)) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    Object.assign(state, {
      phase: 'playing', level, wave: 0, tick: 0, time: 0, x: 0, camera: 0,
      score: 0, loot: 0, kills: 0, chain: 0, bestChain: 0, chainTime: 0,
      shield: 0, shieldTime: 0, travel: 0,
    });
    events.length = 0;
    equip(slots);
    deploy();
    return true;
  }

  function hit(target, damage, source, friendly, special = false) {
    const absorbed = friendly ? Math.min(state.shield, damage) : 0;
    state.shield -= absorbed;
    target.hp = Math.max(0, target.hp - (damage - absorbed));
    target.flash = .19;
    events.push({ type: 'hit', target, source, value: Math.round(damage - absorbed), friendly, special });
    if (friendly) {
      target.rage = Math.min(WORLD.rageMax, target.rage + 9);
    } else if (!target.hp) {
      state.kills++;
      state.loot += target.loot;
      state.score += target.loot * 10;
      events.push({ type: 'loot', target, value: target.loot });
    }
  }

  function ultimate(slot) {
    const hero = state.heroes[slot];
    const foes = state.foes.filter(target => target.hp > 0);
    if (state.phase !== 'playing' || !hero?.hp || hero.rage < WORLD.rageMax || !foes.length) return false;
    hero.rage = 0;
    hero.swing = .65;
    state.chain = state.chainTime > 0 ? state.chain + 1 : 1;
    state.chainTime = WORLD.chainWindow;
    state.bestChain = Math.max(state.bestChain, state.chain);
    state.score += 55 * state.chain;
    events.push({ type: 'ultimate', hero, chain: state.chain });
    if (hero.shape === 'guard') {
      state.shield += hero.id === 4 ? 120 : 84;
      state.shieldTime = 5;
      for (const ally of state.heroes) {
        if (ally.hp) ally.hp = Math.min(ally.maxHp, ally.hp + 38);
      }
    }
    const multiplier = 1 + (state.chain - 1) * .4;
    const targets = hero.shape === 'pierce' ? foes.slice(0, 2) : foes;
    targets.forEach((target, i) => {
      const falloff = hero.shape === 'pierce' && i > 0 ? .68 : 1;
      hit(target, hero.power * multiplier * falloff, hero, false, true);
    });
    return true;
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.chainTime = Math.max(0, state.chainTime - dt);
    state.shieldTime = Math.max(0, state.shieldTime - dt);
    if (!state.shieldTime) state.shield = 0;
    for (const unit of [...state.heroes, ...state.foes]) {
      unit.flash = Math.max(0, unit.flash - dt);
      unit.swing = Math.max(0, unit.swing - dt);
    }
    const allies = state.heroes.filter(hero => hero.hp > 0);
    if (!allies.length) {
      state.phase = 'gameover';
      events.push({ type: 'end', win: false });
      return;
    }
    for (const hero of allies) {
      hero.rage = Math.min(WORLD.rageMax, hero.rage + dt * 10);
    }
    if (state.travel > 0) {
      const move = Math.min(dt, state.travel);
      state.travel -= move;
      state.camera += move * WORLD.scrollSpeed;
      state.x += move * WORLD.scrollSpeed;
      if (!state.travel) deploy();
      return;
    }
    if (!state.foes.some(foe => foe.hp > 0)) {
      if (state.wave + 1 === STAGES[state.level].waves.length) {
        state.phase = 'victory';
        state.score += Math.round(allies.reduce((total, hero) => total + hero.hp, 0));
        events.push({ type: 'end', win: true });
      } else {
        state.wave++;
        state.travel = 1.35;
        state.foes = [];
        for (const hero of allies) hero.hp = Math.min(hero.maxHp, hero.hp + 22);
        events.push({ type: 'march' });
      }
      return;
    }
    state.threat -= dt;
    for (const foe of state.foes) {
      if (!foe.hp) continue;
      const position = (foe.id === 'archer' ? 755 : 544) + foe.slot * 116;
      foe.x = Math.max(position, foe.x - dt * 226);
    }
    if (state.threat > .9) return;

    for (const hero of allies) {
      hero.clock -= dt;
      const target = state.foes.find(foe => foe.hp > 0);
      if (hero.clock > 0 || !target) continue;
      hero.clock += hero.rate;
      hero.swing = .32;
      hit(target, hero.damage * (target.id === 'guard' ? .73 : 1), hero, false);
      hero.rage = Math.min(WORLD.rageMax, hero.rage + 7);
    }
    if (state.threat > 0) return;
    for (const foe of state.foes) {
      if (!foe.hp) continue;
      foe.clock -= dt;
      const living = allies.filter(hero => hero.hp > 0);
      const target = foe.id === 'archer' ? living.at(-1) : living[0];
      if (foe.clock > 0 || !target) continue;
      foe.clock += foe.rate;
      foe.swing = .34;
      hit(target, foe.damage, foe, true);
    }
  }

  function action(name, value, slots) {
    switch (name) {
      case 'start': return start(value, slots);
      case 'restart': return state.phase !== 'title' && start();
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        return state.phase === 'victory' && start(state.level + 1);
      case 'ultimate': return ultimate(value);
      case 'menu':
        state.phase = 'title';
        events.length = 0;
        return true;
      default: return false;
    }
  }

  equip(formation);
  return { state, events, step, action, equip };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  check('campaign', 'Ten distinct stages reference valid enemies', () =>
    STAGES.length === 10 && new Set(STAGES.map(stage => stage.name)).size === 10 &&
    STAGES.every(stage => stage.waves.every(wave => wave.split(' ').every(id => FOES[id]))));
  check('liveTick', 'Only a playing simulation step advances the tick', () => {
    const game = createGame();
    game.step(.03);
    const idle = game.state.tick === 0;
    game.action('start'); game.step(.03);
    game.action('pause'); game.step(.03);
    const frozen = game.state.tick === 1;
    game.action('resume'); game.step(.03);
    return idle && frozen && game.state.tick === 2;
  });
  check('rage', 'An ultimate needs a full meter and spends it', () => {
    const game = createGame();
    game.action('start');
    const blocked = !game.action('ultimate', 0);
    game.state.heroes[0].rage = 100;
    return blocked && game.action('ultimate', 0) && game.state.heroes[0].rage === 0;
  });
  check('combos', 'Linked ultimates amplify damage and raise the combo count', () => {
    const game = createGame();
    game.action('start', 7);
    game.state.heroes.forEach(hero => { hero.rage = 100; });
    const target = game.state.foes[0];
    const fired = game.action('ultimate', 0);
    const hp = target.hp;
    return fired && game.action('ultimate', 2) && game.state.bestChain === 2 && hp - target.hp > HEROES[2].power;
  });
  check('defense', 'Wei restores health and intercepts the next incoming attack', () => {
    const game = createGame();
    game.action('start');
    const hero = game.state.heroes[0];
    hero.hp = 40;
    game.state.heroes[1].rage = 100;
    game.state.threat = 0;
    game.state.foes[0].clock = 0;
    game.action('ultimate', 1);
    game.step(.03);
    return hero.hp === 78 && game.state.shield < 84 && game.state.shield > 0;
  });
  check('progression', 'Wave travel advances position and a clear opens the next stage', () => {
    const game = createGame();
    game.action('start');
    game.state.foes.forEach(foe => { foe.hp = 0; });
    game.step(.03);
    for (let frame = 0; frame < 50; frame++) game.step(.03);
    if (game.state.wave !== 1 || game.state.x === 0) return false;
    game.state.foes.forEach(foe => { foe.hp = 0; });
    game.step(.03);
    return game.state.phase === 'victory' && game.action('next_level') && game.state.level === 1;
  });
  check('retry', 'A defeated squad can retry the same stage with fresh health', () => {
    const game = createGame();
    game.action('start', 5);
    game.state.heroes.forEach(hero => { hero.hp = 0; });
    game.step(.03);
    return game.state.phase === 'gameover' && game.action('restart') &&
      game.state.level === 5 && game.state.heroes.every(hero => hero.hp === hero.maxHp);
  });
  return checks;
}
