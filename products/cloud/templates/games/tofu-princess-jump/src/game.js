import { CENTER, FIELD, FLIGHT_TO_SLAB, LEVELS } from './config.js';

const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STARTING_SLAB = { x: CENTER, width: 168, z: 0, color: 0 };

export function createGame(emit = () => {}) {
  const state = { scene: 'title', levelIndex: 0, tick: 0 };
  let debt = 0;

  function reset() {
    Object.assign(state, {
      score: 0, combo: 0, bestCombo: 0, perfects: 0, layers: 0,
      player: { x: CENTER, z: 0, velocity: 0, airborne: false, age: 0 },
      tower: [{ ...STARTING_SLAB }], incoming: null,
    });
    debt = 0;
  }

  function spawn() {
    const level = LEVELS[state.levelIndex];
    const direction = level.pattern[state.layers % level.pattern.length];
    const width = Math.max(88, level.width - (level.goal === Infinity ? state.layers * 1.1 : state.layers * 0.6));
    const pace = Math.min(358, level.speed + state.layers * level.growth);
    state.incoming = {
      x: direction > 0 ? -width / 2 : FIELD.width + width / 2,
      z: (state.layers + 1) * FIELD.slabHeight,
      velocity: direction * pace, width, color: (state.layers + state.levelIndex + 1) % 4,
    };
  }

  function start() {
    reset();
    state.scene = 'playing';
    spawn();
    emit('start');
    return true;
  }

  function select(index) {
    if (state.scene !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    state.levelIndex = index;
    return true;
  }

  function jump() {
    if (state.scene !== 'playing' || state.player.airborne) return false;
    Object.assign(state.player, { airborne: true, velocity: FIELD.jumpSpeed, age: 0 });
    emit('jump');
    return true;
  }

  function fail(reason) {
    state.scene = 'gameover';
    emit('loss', { reason });
  }

  function land(x) {
    const slab = state.incoming;
    const offset = Math.abs(x - CENTER);
    const perfect = offset <= FIELD.perfect;
    state.layers += 1;
    state.combo = perfect ? state.combo + 1 : 0;
    state.perfects += Number(perfect);
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const points = perfect ? 100 + 50 * state.combo : 100;
    state.score += points;
    state.tower.push({ ...slab, x });
    if (state.tower.length > 36) state.tower.shift();
    Object.assign(state.player, { airborne: false, z: slab.z, velocity: 0 });
    emit('land', { x: CENTER, z: slab.z, perfect, points, combo: state.combo });
    if (state.layers >= LEVELS[state.levelIndex].goal) {
      state.scene = 'victory';
      state.incoming = null;
      emit('win');
      return;
    }
    spawn();
  }

  function step(dt) {
    const { incoming: slab, player } = state;
    const previousX = slab.x;
    const floor = state.layers * FIELD.slabHeight;
    slab.x += slab.velocity * dt;

    if (player.airborne) {
      const previousAge = player.age;
      player.age += dt;
      player.z = floor + FIELD.jumpSpeed * player.age - 0.5 * FIELD.gravity * player.age ** 2;
      player.velocity = FIELD.jumpSpeed - FIELD.gravity * player.age;
      if (previousAge < FLIGHT_TO_SLAB && player.age >= FLIGHT_TO_SLAB) {
        const x = previousX + slab.velocity * (FLIGHT_TO_SLAB - previousAge);
        if (Math.abs(x - CENTER) <= slab.width / 2 - 3) {
          land(x);
          return;
        }
      }
      if (player.z <= floor) {
        player.z = floor;
        player.airborne = false;
        fail('early');
        return;
      }
    }

    const leadingEdge = slab.x + Math.sign(slab.velocity) * (slab.width / 2 - 24);
    const overlapsPlayer = Math.abs(slab.x - CENTER) < slab.width / 2 + FIELD.playerRadius;
    if (overlapsPlayer && player.z < slab.z - 4 && (leadingEdge - CENTER) * slab.velocity >= 0) {
      fail(player.velocity > 0 || !player.airborne ? 'late' : 'miss');
    }
  }

  function advance(dt) {
    if (state.scene !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick += 1;
    debt += Math.min(dt, 0.05);
    while (debt >= FIELD.step && state.scene === 'playing') {
      step(FIELD.step);
      debt -= FIELD.step;
    }
  }

  function action(name) {
    switch (name) {
      case 'start': return state.scene === 'title' && start();
      case 'restart': return start();
      case 'jump':
      case 'tap':
      case 'primary': return jump();
      case 'pause':
        if (state.scene !== 'playing') return false;
        state.scene = 'paused';
        return true;
      case 'resume':
        if (state.scene !== 'paused') return false;
        state.scene = 'playing';
        return true;
      case 'next_level':
        if (state.scene !== 'victory') return false;
        state.levelIndex = Math.min(state.levelIndex + 1, LEVELS.length - 1);
        return start();
      case 'title':
        reset();
        state.scene = 'title';
        return true;
      default: return false;
    }
  }

  function getState() {
    const phase = PHASES[state.scene];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.player.x, z: state.player.z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    const { score, levelIndex, layers, combo, bestCombo, perfects, tick } = state;
    return { score, level: levelIndex + 1, layers, combo, bestCombo, perfects, tick };
  }

  reset();
  return { state, action, select, advance, getState, getStats };
}

export function runSelfTests() {
  function check(test, detail) {
    try {
      return { pass: Boolean(test(createGame())), detail };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  }

  function approach(game, offset = 0) {
    const slab = game.state.incoming;
    const target = CENTER + offset - slab.velocity * FLIGHT_TO_SLAB;
    while ((slab.x - target) * slab.velocity < 0 && game.state.scene === 'playing') game.advance(FIELD.step);
    if (!game.action('jump')) throw new Error('Jump was rejected');
    for (let frame = 0; frame < 80 && game.state.player.airborne && game.state.scene === 'playing'; frame += 1) {
      game.advance(FIELD.step);
    }
  }

  return {
    ready: check(game => game.getState().phase === 'ready' && game.getState().result === null,
      'A fresh game exposes a connected player in the ready phase.'),
    jump: check(game => {
      game.action('start');
      game.action('tap');
      game.advance(0.05);
      return game.getState().players['player-1'].z > 0 && !game.action('jump');
    }, 'A tap lifts the princess and another tap in midair is ignored.'),
    combo: check(game => {
      game.action('start');
      approach(game);
      approach(game);
      approach(game, 29);
      return game.state.score === 450 && game.state.bestCombo === 2 && game.state.combo === 0;
    }, 'Two centered landings earn bonuses, and an edge landing breaks the streak.'),
    loss: check(game => {
      game.action('start');
      for (let frame = 0; frame < 250; frame += 1) game.advance(FIELD.step);
      return game.getState().result === 'loss' && game.action('restart') && game.state.layers === 0;
    }, 'Missing the jump causes a loss, and retry clears the tower.'),
    victory: check(game => {
      game.action('start');
      for (let layer = 0; layer < LEVELS[0].goal; layer += 1) approach(game);
      return game.getState().result === 'win' && game.action('next_level') && game.getStats().level === 2;
    }, 'Completing the tower wins the stage and advances to the next one.'),
    allStages: check(game => LEVELS.every((level, index) => {
      game.action('title');
      game.select(index);
      game.action('start');
      const target = Number.isFinite(level.goal) ? level.goal : 42;
      for (let layer = 0; layer < target; layer += 1) approach(game);
      return game.state.layers === target && game.state.perfects === target;
    }), 'Every course and a 42-layer endless run can be cleared with centered timing.'),
    pause: check(game => {
      game.action('start');
      game.advance(0.05);
      const tick = game.getStats().tick;
      game.action('pause');
      game.advance(0.05);
      return game.getState().phase === 'paused' && game.getStats().tick === tick
        && game.getStats().tick === tick && game.action('resume');
    }, 'Pause and stats reads leave the simulation tick unchanged.'),
  };
}
