import { SETTINGS, STAGES } from './config.js';

export function createGame() {
  const game = { phase: 'ready', level: 0, mode: 'challenge', tick: 0, clock: 0, x: 0, z: 0 };
  let serial = 13;

  function seed(angle = -.22) {
    return { id: serial++, angle, turn: angle, charge: 0, opening: 0, fade: 0 };
  }

  function reset(phase) {
    Object.assign(game, {
      phase, score: 0, blooms: 0, combo: 0, time: STAGES[game.level].time, tick: 0,
      lastInput: -Infinity, elapsed: 0, x: 0, z: 0, tree: seed(), fading: [], effects: [],
    });
  }

  function act(type, options = {}) {
    if (type === 'start' || type === 'restart') {
      reset('playing');
      return true;
    }
    if (type === 'next_level' && game.phase === 'win' && game.level < STAGES.length - 1) {
      game.level++;
      reset('playing');
      return true;
    }
    if (type === 'title') {
      reset('ready');
      return true;
    }
    if (type === 'stage' && game.phase === 'ready' && Number.isInteger(options.level) && STAGES[options.level]) {
      game.level = options.level;
      reset('ready');
      return true;
    }
    if (type === 'mode' && game.phase === 'ready') {
      game.mode = game.mode === 'challenge' ? 'free' : 'challenge';
      return true;
    }
    if (type === 'pause' && game.phase === 'playing') {
      game.phase = 'paused';
      game.combo = 0;
      game.lastInput = -Infinity;
      return true;
    }
    if (type === 'resume' && game.phase === 'paused') {
      game.phase = 'playing';
      return true;
    }
    if (type === 'grow') return grow(options);
    return false;
  }

  function grow({ x = 0, z = 0, intensity = 1 } = {}) {
    const idle = game.elapsed - game.lastInput;
    if (game.phase !== 'playing' || idle < SETTINGS.inputInterval) return false;
    game.x = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
    game.z = Number.isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0;
    game.lastInput = game.elapsed;
    game.combo = idle <= SETTINGS.comboWindow ? Math.min(SETTINGS.maxCombo, game.combo + 1) : 1;
    const stage = STAGES[game.level];
    const weight = intensity >= 2 ? 2 : 1;
    const tree = game.tree;
    tree.charge = Math.min(stage.beats, tree.charge + weight);
    tree.turn += game.x * .055 + game.z * .025;
    const depth = tree.charge / stage.beats;
    const bloom = tree.charge === stage.beats;
    const points = 10 * weight * game.combo + (bloom ? 100 : 0);
    game.score += points;
    game.effects.push({ age: 0, x: game.x, z: game.z, combo: game.combo, points, bloom, id: game.tick });
    if (bloom) {
      game.blooms++;
      if (game.mode === 'challenge' && game.blooms >= stage.blooms) {
        game.phase = 'win';
      } else {
        game.fading.push(tree);
        game.tree = seed(tree.turn + stage.twist + .17);
      }
    }
    return { depth, combo: game.combo, bloom };
  }

  function update(dt) {
    if (game.phase === 'paused') return;
    game.clock += dt;
    if (game.phase === 'ready') return;
    if (game.phase === 'playing') {
      game.tick++;
      game.elapsed += dt;
      if (game.mode === 'challenge') {
        game.time = Math.max(0, game.time - dt);
        if (game.time === 0) game.phase = 'loss';
      }
      if (game.elapsed - game.lastInput > SETTINGS.comboWindow) game.combo = 0;
    }
    const stage = STAGES[game.level];
    game.tree.opening += (game.tree.charge / stage.beats - game.tree.opening) * Math.min(1, 13 * dt);
    game.tree.angle += (game.tree.turn - game.tree.angle) * Math.min(1, 8 * dt);
    for (const tree of game.fading) {
      tree.opening += (1 - tree.opening) * Math.min(1, 15 * dt);
      tree.fade += dt / SETTINGS.fadeTime;
    }
    game.fading = game.fading.filter(tree => tree.fade < 1);
    for (const effect of game.effects) effect.age += dt;
    game.effects = game.effects.filter(effect => effect.age < 1);
  }

  reset('ready');
  return { game, act, update };
}

export function getState(game) {
  const result = game.phase === 'win' || game.phase === 'loss' ? game.phase : null;
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: game.x, z: game.z } }, phase: game.phase, result };
}

export function getStats(game) {
  const { score, tick, blooms, combo, time, level, tree } = game;
  return { score, tick, blooms, combo, time, level: level + 1, growth: tree.charge };
}

export function runSelfTests() {
  const { game, act, update } = createGame();
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass: Boolean(pass), detail }; };
  check('ready state', getState(game).phase === 'ready' && getState(game).players['player-1'].connected,
    'A fresh instance exposes the connected local player on the title screen.');
  act('start');
  update(.016);
  const tick = getStats(game).tick;
  check('live tick', tick === 1 && getStats(game).tick === tick, 'Only a playing update advances the tick.');
  const first = act('grow', { x: .5, z: -.5 });
  const repeated = act('grow');
  update(.12);
  const second = act('grow');
  check('gesture and combo', first.depth > 0 && !repeated && second.combo === 2 && game.score === 30,
    'Growth is rate-limited and consecutive gestures earn extra points.');
  act('pause');
  const elapsed = game.elapsed;
  update(.5);
  const frozen = game.elapsed === elapsed && getState(game).phase === 'paused';
  act('resume');
  check('pause and resume', frozen && game.phase === 'playing', 'Pause freezes the clock and resume continues the stage.');
  for (let index = 2; index < STAGES[0].beats; index++) {
    update(.12);
    act('grow');
  }
  const won = getState(game).result === 'win';
  act('next_level');
  check('bloom and progression', won && game.level === 1 && game.score === 0 && game.phase === 'playing',
    'Completing a bloom wins the first stage and the next stage starts clean.');
  update(STAGES[1].time);
  const lost = getState(game).result === 'loss';
  act('restart');
  check('timeout and restart', lost && game.phase === 'playing' && game.tick === 0 && game.time === STAGES[1].time,
    'The timer can expire and restart resets the current stage.');
  act('title');
  act('mode');
  act('start');
  for (let index = 0; index < STAGES[1].beats; index++) {
    update(.12);
    act('grow');
  }
  check('free growth and renewal', game.phase === 'playing' && game.blooms === 1 && game.tree.charge === 0 && game.fading.length === 1,
    'Free play fades a dense tree and plants a new one without stopping.');
  return checks;
}
