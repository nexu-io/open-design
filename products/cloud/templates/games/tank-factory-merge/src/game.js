import { BREACH, ENEMIES, SLOTS, STAGES, SUPPLY_COST, TIERS } from './config.js';

export function createGame() {
  const state = { phase: 'title', level: 0, tick: 0, slots: [], enemies: [], shots: [], events: [], x: 0, z: 0 };
  let plan = [];
  let charge = 0;

  function emit(type, data = {}) {
    state.events.push({ type, ...data });
  }

  function makeTank(tier) {
    return { tier, cooldown: 0, angle: 0, recoil: 0 };
  }

  function start() {
    const stage = STAGES[state.level];
    plan = stage.waves.map((wave) => wave.split(' '));
    charge = 0;
    Object.assign(state, {
      phase: 'playing', score: 0, kills: 0, merges: 0, combo: 0, comboTime: 0,
      health: stage.armor, cash: stage.cash, time: 0, wave: 0, spawned: 0,
      waiting: true, timer: 5, slots: SLOTS.map(() => null), enemies: [], shots: [],
      events: [], x: SLOTS[1].x, z: SLOTS[1].y,
    });
    state.slots[1] = makeTank(1);
    stage.reserve.forEach((tier, index) => { state.slots[index + 3] = makeTank(tier); });
    emit('start');
    return true;
  }

  function move(from, to, mode) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to ||
        !SLOTS[from] || !SLOTS[to] || !state.slots[from]) return false;
    const tank = state.slots[from];
    const target = state.slots[to];
    const slot = SLOTS[to];
    const matches = target?.tier === tank.tier && tank.tier < TIERS.length;
    if (mode === 'merge' && !matches) return false;
    if (mode === 'deploy' && (to > 2 || (target && !matches))) return false;

    if (matches) {
      state.slots[to] = makeTank(tank.tier + 1);
      state.slots[from] = null;
      state.score += tank.tier * 50;
      state.merges++;
      emit('merge', { x: slot.x, y: slot.y, tier: tank.tier + 1 });
    } else {
      if (target?.tier === tank.tier) return false;
      state.slots[to] = tank;
      state.slots[from] = target;
      emit('place', slot);
    }
    state.x = slot.x;
    state.z = slot.y;
    return true;
  }

  function supply() {
    const index = state.slots.findIndex((tank, slot) => slot >= 3 && !tank);
    if (index < 0 || state.cash < SUPPLY_COST) return false;
    state.cash -= SUPPLY_COST;
    state.slots[index] = makeTank(1);
    emit('supply', SLOTS[index]);
    return true;
  }

  function sendAction(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type ?? action?.action) {
      case 'select_stage': {
        if (state.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
        state.level = action.level - 1;
        return true;
      }
      case 'menu':
        if (state.phase === 'title') return false;
        Object.assign(state, { phase: 'title', x: 0, z: 0, events: [] });
        return true;
      case 'start': return state.phase === 'title' && start();
      case 'restart': return start();
      case 'next_level':
        if (state.phase !== 'victory' || state.level >= STAGES.length - 1) return false;
        state.level++;
        return start();
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'move':
      case 'merge':
      case 'deploy':
        return state.phase === 'playing' && move(action.from, action.to, action.type ?? action.action);
      case 'supply': return state.phase === 'playing' && supply();
      default: return false;
    }
  }

  function spawn(token) {
    const kind = token[0];
    const spec = ENEMIES[kind];
    const lane = Number(token[1]) - 1;
    const x = [88, 200, 312][lane];
    const scale = 1 + state.level * .052;
    const hp = Math.round(spec.hp * scale);
    const speed = spec.speed * (1 + state.level * .04);
    state.enemies.push({ kind, x, y: 122, hp, maxHp: hp, speed, flash: 0 });
  }

  function advanceWave(dt) {
    state.timer -= dt;
    if (state.timer > 0) return;
    if (state.waiting) {
      state.waiting = false;
      state.spawned = 0;
      emit('wave', { wave: state.wave + 1 });
    }
    const current = plan[state.wave];
    if (state.spawned < current.length) {
      spawn(current[state.spawned++]);
      state.timer = STAGES[state.level].beat;
    } else if (state.enemies.length === 0) {
      if (state.wave === plan.length - 1) {
        state.phase = 'victory';
        state.score += 100 * state.health;
        emit('victory');
      } else {
        state.wave++;
        state.waiting = true;
        state.timer = 3.4;
        state.cash += 14;
      }
    }
  }

  function advanceEnemies(dt) {
    state.enemies = state.enemies.filter((enemy) => {
      enemy.y += enemy.speed * dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (enemy.y < BREACH) return true;
      state.health = Math.max(0, state.health - ENEMIES[enemy.kind].armor);
      emit('breach', enemy);
      return false;
    });
    if (!state.health) {
      state.phase = 'gameover';
      emit('gameover');
    }
  }

  function fire(dt) {
    for (let index = 0; index < 3; index++) {
      const tank = state.slots[index];
      if (!tank) continue;
      tank.recoil = Math.max(0, tank.recoil - dt * 5);
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      const slot = SLOTS[index];
      const spec = TIERS[tank.tier - 1];
      let target;
      let priority = -Infinity;
      for (const enemy of state.enemies) {
        if (Math.hypot(enemy.x - slot.x, enemy.y - slot.y) > spec.range) continue;
        const value = enemy.y - Math.abs(enemy.x - slot.x) * .18;
        if (value > priority) {
          target = enemy;
          priority = value;
        }
      }
      if (!target) continue;
      const angle = Math.atan2(target.x - slot.x, slot.y - target.y);
      tank.angle += (angle - tank.angle) * Math.min(1, dt * 11);
      if (tank.cooldown > 0) continue;
      const x = slot.x + Math.sin(angle) * 22;
      const y = slot.y - Math.cos(angle) * 22;
      state.shots.push({ x, y, angle, target, tier: tank.tier });
      tank.cooldown = spec.interval;
      tank.recoil = 1;
      emit('fire', { x, y, angle, tier: tank.tier });
    }
  }

  function hit(enemy, damage) {
    if (enemy.hp <= 0) return;
    enemy.hp -= damage;
    enemy.flash = .13;
    if (enemy.hp > 0) return;
    state.kills++;
    state.combo = state.comboTime > 0 ? state.combo + 1 : 1;
    state.comboTime = 2.1;
    const reward = ENEMIES[enemy.kind].reward;
    const points = reward * 10 + Math.min(5, state.combo - 1) * 20;
    state.cash += reward;
    state.score += points;
    emit('kill', { x: enemy.x, y: enemy.y, points, combo: state.combo, heavy: enemy.kind === 'c' });
  }

  function advanceShots(dt) {
    const living = new Set(state.enemies);
    state.shots = state.shots.filter((shot) => {
      const { target, tier } = shot;
      const spec = TIERS[tier - 1];
      const dx = target.x - shot.x;
      const dy = target.y - shot.y;
      const distance = Math.hypot(dx, dy);
      const travel = spec.speed * dt;
      if (distance > travel) {
        shot.angle = Math.atan2(dx, -dy);
        shot.x += dx * travel / distance;
        shot.y += dy * travel / distance;
        return true;
      }
      emit('impact', { x: target.x, y: target.y, tier });
      if (living.has(target)) hit(target, spec.damage);
      if (spec.radius) {
        for (const enemy of state.enemies) {
          if (enemy !== target && Math.hypot(enemy.x - target.x, enemy.y - target.y) <= spec.radius) {
            hit(enemy, Math.floor(spec.damage * .58));
          }
        }
      }
      return false;
    });
    state.enemies = state.enemies.filter((enemy) => enemy.hp > 0);
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.comboTime = Math.max(0, state.comboTime - dt);
    charge += dt;
    if (charge >= 5) {
      state.cash += 5;
      charge -= 5;
    }
    advanceWave(dt);
    if (state.phase !== 'playing') return;
    advanceEnemies(dt);
    if (state.phase !== 'playing') return;
    fire(dt);
    advanceShots(dt);
  }

  return { state, sendAction, step };
}

export function runSelfTests() {
  function check(name, detail, verify) {
    try {
      return [name, { pass: Boolean(verify(createGame())), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }
  return Object.fromEntries([
    check('phase_and_tick', 'Only active simulation advances the tick.', ({ state, step, sendAction }) => {
      step(.02);
      if (state.tick !== 0 || !sendAction('start')) return false;
      step(.02);
      sendAction('pause');
      step(.02);
      if (state.tick !== 1 || state.phase !== 'paused') return false;
      sendAction('resume');
      step(.02);
      return state.tick === 2 && state.phase === 'playing';
    }),
    check('merge', 'Matching tanks consume the source and upgrade the destination.', ({ state, sendAction }) => {
      sendAction('start');
      return sendAction({ type: 'merge', from: 3, to: 4 }) && !state.slots[3] &&
        state.slots[4].tier === 2 && state.merges === 1;
    }),
    check('deploy', 'Deployment updates the frontline and reported position.', ({ state, sendAction }) => {
      sendAction('start');
      return !sendAction({ type: 'deploy', from: 3, to: 6 }) &&
        sendAction({ type: 'deploy', from: 3, to: 0 }) && state.slots[0].tier === 1 &&
        state.x === SLOTS[0].x && state.z === SLOTS[0].y;
    }),
    check('supply', 'Fabrication charges once and stops when funds run out.', ({ state, sendAction }) => {
      sendAction('start');
      return sendAction('supply') && sendAction('supply') && !sendAction('supply') &&
        state.cash === 0 && state.slots[6].tier === 1 && state.slots[7].tier === 1;
    }),
    check('combat_and_progression', 'A merged frontline wins the first operation and can advance.', ({ state, step, sendAction }) => {
      sendAction('start');
      sendAction({ type: 'merge', from: 3, to: 4 });
      sendAction({ type: 'deploy', from: 4, to: 0 });
      sendAction({ type: 'deploy', from: 5, to: 2 });
      for (let frame = 0; frame < 3600 && state.phase === 'playing'; frame++) step(1 / 60);
      return state.phase === 'victory' && state.kills === 11 && state.health === 8 &&
        sendAction('next_level') && state.level === 1 && state.phase === 'playing';
    }),
    check('breach_and_retry', 'An undefended base falls and restarting restores its armor.', ({ state, step, sendAction }) => {
      sendAction({ type: 'select_stage', level: 10 });
      sendAction('start');
      sendAction({ type: 'move', from: 1, to: 7 });
      for (let frame = 0; frame < 5400 && state.phase === 'playing'; frame++) step(1 / 60);
      return state.phase === 'gameover' && state.health === 0 &&
        sendAction('restart') && state.health === 8 && state.level === 9 && state.kills === 0;
    }),
  ]);
}
