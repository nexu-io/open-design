import { FLOOR, HERO, LEVELS, STEP, WIDTH } from './config.js';

const elements = ['fire', 'water'];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const overlapsX = (hero, x, width) => hero.x + HERO.width / 2 > x && hero.x - HERO.width / 2 < x + width;
const opponent = (element) => element === 'fire' ? 'water' : 'fire';
const poolAt = (stage, x) => stage.pools.find((pool) => x >= pool.x + 4 && x <= pool.x + pool.width - 4);

export function createGame(emit = () => {}) {
  const state = { phase: 'title', index: 0, active: 'fire', score: 0, tick: 0, elapsed: 0 };
  let stageStartScore = 0;

  function prepare(index) {
    const stage = LEVELS[index];
    Object.assign(state, {
      index, stage, active: 'fire', elapsed: 0, collected: 0, combo: 0, comboTime: 0, lossCause: '',
      heroes: Object.fromEntries(elements.map((element, i) => [element, {
        element, x: stage.spawns?.[i] ?? 60 + i * 38, y: FLOOR, vx: 0, vy: 0, facing: 1,
        grounded: true, docked: false, coyote: 0, buffer: 0,
      }])),
      gems: stage.gems.map((gem) => ({ ...gem, taken: false })),
      levers: stage.levers.map((lever) => ({ ...lever, on: false })),
      gates: stage.gates.map((gate) => ({ ...gate, open: false, latched: false, lift: 0 })),
    });
  }

  function select(index) {
    if (state.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    prepare(index);
    return true;
  }

  function start() {
    stageStartScore = 0;
    return enter(state.index);
  }

  function enter(index) {
    prepare(index);
    state.score = stageStartScore;
    state.phase = 'playing';
    emit('begin', { index });
    return true;
  }

  function next() {
    if (state.phase !== 'victory' || !LEVELS[state.index + 1]) return false;
    stageStartScore = state.score;
    return enter(state.index + 1);
  }

  function title() {
    prepare(state.index);
    state.score = 0;
    state.phase = 'title';
    return true;
  }

  function switchHero() {
    if (state.phase !== 'playing') return false;
    const target = state.heroes[opponent(state.active)];
    if (target.docked) return false;
    const prior = state.heroes[state.active];
    prior.buffer = 0;
    prior.vx = 0;
    state.active = target.element;
    emit('switch', target);
    return true;
  }

  function setPause(paused) {
    if (state.phase !== (paused ? 'playing' : 'paused')) return false;
    state.phase = paused ? 'paused' : 'playing';
    return true;
  }

  function step(dt, axis = 0, jump = false) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.elapsed += dt;
    state.comboTime = Math.max(0, state.comboTime - dt);

    for (const element of elements) {
      const hero = state.heroes[element];
      if (hero.docked) continue;
      moveHero(hero, dt, element === state.active ? axis : 0, element === state.active && jump);
      const pool = hero.grounded && hero.y === FLOOR && poolAt(state.stage, hero.x);
      if (pool && pool.element !== element) {
        state.phase = 'gameover';
        state.lossCause = pool.element === 'void' ? 'The violet pool harms both heroes.'
          : `${element === 'fire' ? 'Fire' : 'Water'} needs to jump over that pool.`;
        emit('loss', hero);
        return;
      }
      collect(hero);
    }

    updateGates(dt);
    if (!state.gates.every((gate) => gate.open)) return;

    for (const element of elements) {
      const hero = state.heroes[element];
      const door = state.stage.doors[element];
      if (hero.docked || !hero.grounded || Math.abs(hero.y - door.y) > 2 || Math.abs(hero.x - door.x) > 17) continue;
      Object.assign(hero, { x: door.x, y: door.y, vx: 0, vy: 0, docked: true });
      emit('dock', hero);
      if (state.active === element) switchHero();
    }
    if (elements.every((element) => state.heroes[element].docked)) {
      state.score += 500 + Math.max(0, 200 - Math.floor(state.elapsed) * 3);
      state.phase = 'victory';
      emit('win', state.stage.doors[state.active]);
    }
  }

  function moveHero(hero, dt, axis, jump) {
    const wasGrounded = hero.grounded;
    hero.coyote = wasGrounded ? 0.086 : Math.max(0, hero.coyote - dt);
    hero.buffer = jump ? 0.12 : Math.max(0, hero.buffer - dt);
    const target = clamp(axis, -1, 1) * HERO.speed;
    const push = (axis ? HERO.acceleration : 3400) * dt;
    hero.vx += clamp(target - hero.vx, -push, push);
    if (axis) hero.facing = Math.sign(axis);
    if (hero.buffer > 0 && hero.coyote > 0) {
      hero.vy = -HERO.jump;
      hero.grounded = false;
      hero.coyote = 0;
      hero.buffer = 0;
      emit('jump', hero);
    }

    const oldX = hero.x;
    const half = HERO.width / 2;
    hero.x = clamp(oldX + hero.vx * dt, half + 12, WIDTH - half - 12);
    for (const gate of state.gates) {
      if (gate.open || hero.y <= gate.y || !overlapsX(hero, gate.x, gate.width)) continue;
      const left = oldX <= gate.x + gate.width / 2;
      hero.x = left ? gate.x - half : gate.x + gate.width + half;
      hero.vx = 0;
    }

    const oldY = hero.y;
    hero.vy += HERO.gravity * dt;
    hero.y += hero.vy * dt;
    hero.grounded = false;
    if (hero.vy < 0) return;

    let landing = FLOOR;
    // Terrace undersides are passable to support vertical routes.
    for (const ledge of state.stage.ledges) {
      if (oldY <= ledge.y && hero.y >= ledge.y && overlapsX(hero, ledge.x, ledge.width)) {
        landing = Math.min(landing, ledge.y);
      }
    }
    if (hero.y >= landing) {
      if (!wasGrounded && hero.vy > 150) emit('land', hero);
      hero.y = landing;
      hero.vy = 0;
      hero.grounded = true;
    }
  }

  function collect(hero) {
    for (const gem of state.gems) {
      if (gem.taken || gem.element !== hero.element || Math.abs(gem.x - hero.x) > 21
        || Math.abs(gem.y - (hero.y - HERO.height / 2)) > 29) continue;
      gem.taken = true;
      state.collected++;
      state.combo = state.comboTime > 0 ? Math.min(4, state.combo + 1) : 1;
      state.comboTime = 5;
      const points = 100 * state.combo;
      state.score += points;
      emit('gem', { ...gem, points, combo: state.combo });
    }
  }

  function updateGates(dt) {
    for (const gate of state.gates) {
      const lever = state.levers.find((item) => item.id === gate.id);
      const hero = state.heroes[lever.element];
      const touching = hero.grounded && Math.abs(hero.x - lever.x) < 23 && Math.abs(hero.y - lever.y) < 2;
      lever.on = lever.plate ? touching : lever.on || touching;
      const partner = state.heroes[opponent(lever.element)];
      if (!gate.latched && gate.relay && gate.open && partner.grounded && partner.x >= gate.relay) {
        gate.latched = true;
        emit('relay', { x: gate.relay, y: gate.relayY - 22, element: lever.element });
      }
      if (gate.open !== (gate.latched || lever.on)) {
        gate.open = gate.latched || lever.on;
        if (gate.open) emit('gate', lever);
      }
      gate.lift += ((gate.open ? 1 : 0) - gate.lift) * Math.min(1, dt * 14);
    }
  }

  prepare(0);
  return { state, select, start, title, next, switchHero, setPause, step, restart: () => enter(state.index) };
}

export function runSelfTests() {
  const results = {};
  function test(name, detail, check) {
    try {
      const sim = createGame();
      results[name] = { pass: Boolean(check(sim, sim.state)), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  const advance = (sim, n, axis = 0) => {
    for (let i = 0; i < n; i++) sim.step(STEP, axis);
  };
  test('phase_clock', 'Ticks run during play and freeze while paused.', (sim, state) => {
    advance(sim, 3);
    sim.start();
    advance(sim, 5);
    sim.setPause(true);
    advance(sim, 4);
    return state.phase === 'paused' && state.tick === 5;
  });
  test('movement_and_switch', 'The active hero moves and jumps; switching passes input to the partner.', (sim, state) => {
    sim.start();
    advance(sim, 20, 1);
    sim.step(STEP, 0, true);
    advance(sim, 12);
    const fireX = state.heroes.fire.x;
    if (fireX <= 84 || state.heroes.fire.y >= FLOOR - 30 || !sim.switchHero()) return false;
    advance(sim, 20, 1);
    return state.heroes.fire.x === fireX && state.heroes.water.x > 120;
  });
  test('pool_affinity', 'Matching pools are safe and opposing pools trigger a loss.', (sim, state) => {
    sim.start();
    state.heroes.fire.x = 321;
    sim.step(STEP);
    if (state.phase !== 'playing') return false;
    state.heroes.water.x = 320;
    sim.step(STEP);
    return state.phase === 'gameover';
  });
  test('lever_affinity', 'Only the matching hero opens a gate; a latch stays open.', (sim, state) => {
    sim.start();
    state.heroes.water.x = 224;
    sim.step(STEP);
    if (state.gates[0].open) return false;
    state.heroes.fire.x = 224;
    sim.step(STEP);
    state.heroes.fire.x = 60;
    sim.step(STEP);
    return state.gates[0].open;
  });
  test('plate_relay', 'A held plate opens the gate and the partner can latch it from the far side.', (sim, state) => {
    sim.select(4);
    sim.start();
    Object.assign(state.heroes.fire, { x: 326, y: 381 });
    sim.step(STEP);
    if (!state.gates[0].open) return false;
    state.heroes.water.x = 462;
    sim.step(STEP);
    state.heroes.fire.x = 60;
    sim.step(STEP);
    return state.gates[0].latched && state.gates[0].open && !state.levers[0].on;
  });
  test('gem_and_retry', 'A matching gem scores once and a retry restores its starting value.', (sim, state) => {
    sim.start();
    state.heroes.fire.x = 321;
    advance(sim, 3);
    const scored = state.score === 100 && state.collected === 1;
    sim.restart();
    return scored && state.score === 0 && state.gems.every((gem) => !gem.taken);
  });
  test('paired_exits', 'Both heroes must enter their own doors before the next stage unlocks.', (sim, state) => {
    sim.start();
    state.levers.forEach((lever) => { lever.on = true; });
    state.heroes.fire.x = 818;
    sim.step(STEP);
    if (!state.heroes.fire.docked || state.phase !== 'playing' || sim.next()) return false;
    state.heroes.water.x = 876;
    sim.step(STEP);
    const won = state.phase === 'victory' && state.score >= 500;
    return won && sim.next() && state.index === 1 && state.phase === 'playing';
  });
  return results;
}
