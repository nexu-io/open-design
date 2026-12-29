import { BREEDS, RULES, STAGES, WORLD } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const breeds = Object.keys(BREEDS);

export function createGame({ emit = () => {} } = {}) {
  let state;
  let tick = 0;

  function setup(level, phase) {
    const stage = STAGES[level];
    state = {
      phase, level, stage, time: 0, score: 0, amber: RULES.startingAmber,
      home: RULES.fortress, rival: stage.fort, units: [], eggs: [],
      ranks: Object.fromEntries(breeds.map(breed => [breed, 1])),
      reserve: Object.fromEntries(breeds.map(breed => [breed, 0])),
      lane: 1, breed: 'raptor', roar: 0, wave: 1, raidIndex: 0,
      raids: stage.raids.flatMap((wave, index) => wave.map(([at, lane, breed]) => ({ at, lane, breed, wave: index + 1 }))),
      combo: 0, lastKill: -10, deployed: 0, defeated: 0, serial: 0
    };
  }

  function spawn(breed, lane, side) {
    const stats = BREEDS[breed];
    const rank = side === 1 ? state.ranks[breed] : 1 + Math.floor(state.level / 4);
    const maxHp = stats.hp * (1 + (rank - 1) * 0.28) * (side === 1 ? 1 : 0.87 + state.level * 0.049);
    const unit = {
      id: ++state.serial, breed, lane, side, rank, hp: maxHp, maxHp,
      y: side === 1 ? WORLD.south - 28 : WORLD.north + 25, cooldown: 0.24,
      strike: 0, flash: 0, moving: false
    };
    state.units.push(unit);
    emit('deploy', { ...unit, enemy: side === -1 });
  }

  function hurt(unit, damage, silent = false) {
    if (unit.hp <= 0) return;
    unit.hp -= damage;
    unit.flash = 0.16;
    if (!silent) emit('hit', { ...unit, damage });
    if (unit.hp > 0) return;
    emit('fall', unit);
    if (unit.side === 1) return;
    state.defeated++;
    state.combo = state.time - state.lastKill <= 3 ? state.combo + 1 : 1;
    state.lastKill = state.time;
    const points = 100 + Math.min(state.combo - 1, 6) * 35;
    state.score += points;
    state.amber = Math.min(RULES.maxAmber, state.amber + RULES.bounty);
    emit('score', { ...unit, points, combo: state.combo });
  }

  function finish(won) {
    state.phase = won ? 'victory' : 'gameover';
    if (won) state.score += 500 + Math.round(state.home) + state.level * 75;
    emit(won ? 'win' : 'loss');
  }

  function availability(breed = state.breed) {
    const pending = state.eggs.filter(egg => egg.breed === breed).length;
    const cost = RULES.evolveCosts[state.ranks[breed]];
    return {
      pending, cost, hatch: state.amber >= BREEDS[breed].price && pending + state.reserve[breed] < RULES.maxReserve,
      deploy: state.reserve[breed] > 0 && state.units.filter(unit => unit.side === 1 && unit.hp > 0).length < RULES.maxSquad,
      evolve: state.ranks[breed] < RULES.maxRank && state.amber >= cost,
      roar: state.roar <= 0 && state.amber >= RULES.roarCost
    };
  }

  function action(input) {
    const { type, lane, breed, level } = typeof input === 'string' ? { type: input } : input ?? {};
    const validLevel = Number.isInteger(level) && level >= 1 && level <= STAGES.length;
    const validLane = Number.isInteger(lane) && lane >= 0 && lane < WORLD.lanes.length;
    const chosenBreed = Object.hasOwn(BREEDS, breed) ? breed : state.breed;
    if (type === 'start') { setup(validLevel ? level - 1 : state.level, 'playing'); emit('start'); return true; }
    if (type === 'restart') { setup(state.level, 'playing'); emit('start'); return true; }
    if (type === 'menu') { setup(state.level, 'title'); return true; }
    if (type === 'select_stage' && state.phase === 'title' && validLevel) { setup(level - 1, 'title'); return true; }
    if (type === 'next_level' && state.phase === 'victory' && state.level < STAGES.length - 1) {
      setup(state.level + 1, 'playing'); emit('start'); return true;
    }
    if (type === 'pause' && state.phase === 'playing') { state.phase = 'paused'; return true; }
    if (type === 'resume' && state.phase === 'paused') { state.phase = 'playing'; return true; }
    if (state.phase !== 'playing') return false;

    const available = availability(chosenBreed);
    const targetLane = validLane ? lane : state.lane;
    switch (type) {
      case 'select_lane':
        if (!validLane) return false;
        state.lane = lane;
        return true;
      case 'select_breed':
        state.breed = chosenBreed;
        return true;
      case 'hatch':
        if (!available.hatch) return false;
        state.amber -= BREEDS[chosenBreed].price;
        state.eggs.push({ breed: chosenBreed, remaining: BREEDS[chosenBreed].hatch });
        emit('egg', { breed: chosenBreed });
        return true;
      case 'deploy':
        if (!available.deploy) return false;
        state.reserve[chosenBreed]--;
        state.lane = targetLane;
        state.deployed++;
        spawn(chosenBreed, targetLane, 1);
        return true;
      case 'upgrade':
        if (!available.evolve) return false;
        state.amber -= available.cost;
        state.ranks[chosenBreed]++;
        for (const unit of state.units) {
          if (unit.side !== 1 || unit.breed !== chosenBreed || unit.hp <= 0) continue;
          const extraHp = BREEDS[chosenBreed].hp * 0.28;
          unit.rank++;
          unit.maxHp += extraHp;
          unit.hp += extraHp;
        }
        emit('evolve', { breed: chosenBreed, lane: targetLane });
        return true;
      case 'skill':
        if (!available.roar) return false;
        state.amber -= RULES.roarCost;
        state.roar = RULES.roarCooldown;
        state.lane = targetLane;
        emit('roar', { lane: targetLane });
        for (const unit of state.units) {
          if (unit.side === -1 && unit.lane === targetLane) hurt(unit, RULES.roarDamage, true);
        }
        return true;
      default: return false;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    tick++;
    state.time += dt;
    state.amber = Math.min(RULES.maxAmber, state.amber + dt * RULES.income);
    state.roar = Math.max(0, state.roar - dt);
    if (state.time - state.lastKill > 3) state.combo = 0;
    state.eggs = state.eggs.filter(egg => {
      egg.remaining -= dt;
      if (egg.remaining > 0) return true;
      state.reserve[egg.breed]++;
      emit('hatch', egg);
      return false;
    });
    while (state.raids[state.raidIndex]?.at <= state.time) {
      const raid = state.raids[state.raidIndex++];
      if (raid.wave !== state.wave) emit('wave', { wave: raid.wave });
      state.wave = raid.wave;
      spawn(raid.breed, raid.lane, -1);
    }

    const units = state.units;
    for (const unit of units) {
      if (unit.hp <= 0) continue;
      const stats = BREEDS[unit.breed];
      const gate = unit.side === 1 ? WORLD.north + 17 : WORLD.south - 13;
      let target;
      let nearest = Math.abs(unit.y - gate);
      let ahead = nearest;
      for (const other of units) {
        if (unit.lane !== other.lane || other.hp <= 0 || unit === other) continue;
        const distance = (unit.y - other.y) * unit.side;
        if (other.side === unit.side) {
          if ((distance > 0 || (distance === 0 && other.id < unit.id)) && distance < ahead) ahead = distance;
        } else if (distance >= -3 && Math.abs(distance) < nearest) {
          nearest = Math.abs(distance);
          target = other;
        }
      }
      unit.cooldown -= dt;
      unit.flash = Math.max(0, unit.flash - dt);
      unit.strike = Math.max(0, unit.strike - dt);
      const inRange = nearest <= stats.range;
      const move = inRange ? 0 : clamp(Math.min(nearest - stats.range + 2, ahead - 14), 0, dt * stats.speed);
      unit.moving = move > 0;
      unit.y -= unit.side * move;
      if (!inRange || unit.cooldown > 0) continue;
      unit.cooldown = stats.rate;
      unit.strike = 0.21;
      const damage = stats.damage * (1 + (unit.rank - 1) * 0.32) * (unit.side === 1 ? 1 : 0.81 + state.level * 0.038);
      if (unit.breed === 'spitter') emit('shot', { ...unit, end: target?.y ?? gate });
      if (target) hurt(target, damage);
      else {
        const fort = unit.side === 1 ? 'rival' : 'home';
        state[fort] = Math.max(0, state[fort] - damage);
        emit('fort', { lane: unit.lane, y: gate, side: -unit.side, damage });
      }
    }

    state.units = units.filter(unit => unit.hp > 0);
    if (state.home <= 0) finish(false);
    else if (state.rival <= 0 || (state.raidIndex === state.raids.length && state.units.every(unit => unit.side === 1))) finish(true);
  }

  function getState() {
    const phase = ({ title: 'ready', victory: 'win', gameover: 'loss' })[state.phase] ?? state.phase;
    const leader = state.units.find(unit => unit.side === 1 && unit.hp > 0 && unit.lane === state.lane);
    const x = leader ? WORLD.lanes[leader.lane] : 0;
    const z = leader?.y ?? 0;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  function getStats() {
    return { tick, score: state.score, level: state.level + 1, wave: state.wave,
      amber: Math.floor(state.amber), fortress: Math.ceil(state.home), rival: Math.ceil(state.rival),
      deployed: state.deployed, defeated: state.defeated, combo: state.combo };
  }

  setup(0, 'title');
  return { get state() { return state; }, getState, getStats, action, step, availability };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, verify) {
    try { tests[name] = { pass: Boolean(verify(createGame())), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  }
  const advance = (game, seconds) => { for (let frame = 0; frame < seconds * 60; frame++) game.step(1 / 60); };
  check('bridgePhases', 'Ready, playing and paused states map to the host contract.', game =>
    game.getState().phase === 'ready' && game.getState().players['player-1'].connected &&
    game.action('start') && game.getState().phase === 'playing' && game.action('pause') &&
    game.getState().phase === 'paused' && game.action('resume'));
  check('liveTick', 'Only live simulation frames advance the tick.', game => {
    game.step(0.02);
    game.action('start');
    game.step(0.02);
    game.action('pause');
    game.step(0.02);
    return game.getStats().tick === 1 && game.getStats().tick === 1;
  });
  check('hatchAndDeploy', 'Hatching spends amber and produces a deployable unit in the chosen lane.', game => {
    game.action('start');
    game.action({ type: 'hatch', breed: 'trike' });
    const paid = game.state.amber === RULES.startingAmber - BREEDS.trike.price;
    advance(game, 1.25);
    return paid && game.action({ type: 'deploy', breed: 'trike', lane: 2 }) &&
      game.state.reserve.trike === 0 && game.getState().players['player-1'].x === WORLD.lanes[2];
  });
  check('evolution', 'Evolution strengthens deployed dinosaurs and preserves their current damage.', game => {
    game.action('start');
    game.action('hatch');
    advance(game, 1);
    game.action('deploy');
    const unit = game.state.units[0];
    unit.hp -= 10;
    return game.action('upgrade') && unit.rank === 2 && unit.maxHp > BREEDS.raptor.hp &&
      Math.abs(unit.maxHp - unit.hp - 10) < 0.001;
  });
  check('primalRoar', 'Primal Roar damages only its selected lane and enforces its cooldown.', game => {
    game.action({ type: 'start', level: 4 });
    advance(game, 3.1);
    const left = game.state.units.find(unit => unit.lane === 0);
    const right = game.state.units.find(unit => unit.lane === 2);
    return game.action({ type: 'skill', lane: 0 }) && left.hp < left.maxHp && right.hp === right.maxHp && !game.action('skill');
  });
  check('victoryAndProgress', 'A captured fortress earns a win and advances to the next handcrafted stage.', game => {
    game.action('start');
    game.state.rival = 1;
    game.action('hatch');
    advance(game, 1);
    game.action('deploy');
    game.state.units[0].y = WORLD.north + 18;
    advance(game, 0.5);
    return game.getState().result === 'win' && game.getStats().score > 0 && game.action('next_level') && game.getStats().level === 2;
  });
  check('defeatAndRetry', 'An unattended final stage falls and can be restarted with a clean squad.', game => {
    game.action({ type: 'start', level: STAGES.length });
    advance(game, 50);
    return game.getState().result === 'loss' && game.action('restart') &&
      game.getState().phase === 'playing' && game.state.units.length === 0 && game.state.home === RULES.fortress;
  });
  return tests;
}
