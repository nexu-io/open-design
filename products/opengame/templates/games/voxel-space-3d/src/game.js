import { BOUNDS, COLORS, PALETTE, STAGES, cellId, voxel } from './config.js';

const PHASES = { title: 'ready', victory: 'win', gameover: 'loss' };

export function createGame() {
  const game = {
    phase: 'title', level: 0, mode: 'restore', tool: 'build', ink: 'rose',
    tick: 0, score: 0, combo: 0, time: 0, lastRepair: -Infinity,
    focus: { x: 0, z: 0 }, blocks: new Map(), missing: new Map(), debris: new Set(), events: [],
  };

  function load() {
    const stage = STAGES[game.level];
    const activePuzzle = game.phase === 'playing' && game.mode === 'restore';
    const missing = new Set(activePuzzle ? stage.missing : []);
    game.blocks = new Map(stage.target.filter((block) => !missing.has(block.id)).map((block) => [block.id, block]));
    game.missing = new Map(stage.target.filter((block) => missing.has(block.id)).map((block) => [block.id, block]));
    game.debris = new Set();
    if (activePuzzle) {
      for (const block of stage.debris) {
        game.blocks.set(block.id, block);
        game.debris.add(block.id);
      }
    }
    game.tool = 'build';
    game.ink = game.missing.values().next().value?.color ?? PALETTE[0];
    game.focus = { x: 0, z: 0 };
    game.score = game.combo = game.time = 0;
    game.lastRepair = -Infinity;
    game.events = [{ type: 'load' }];
  }

  function edit(type, action) {
    const { x, y, z } = action;
    if (![x, y, z].every(Number.isInteger) || Math.abs(x) > BOUNDS.x || Math.abs(z) > BOUNDS.z || y < 0 || y >= BOUNDS.height) return false;
    const id = cellId(x, y, z);
    const block = game.blocks.get(id);
    const target = game.missing.get(id);
    const color = action.color ?? game.ink;
    const free = game.mode === 'sandbox';
    if (type === 'inspect') {
      if (!block && !target) return false;
      game.focus = { x, z };
      const inspected = block ?? target;
      const name = COLORS[inspected.color].name;
      const label = target ? 'Needs ' + name : game.debris.has(id) ? 'Removable debris' : name;
      game.events.push({ type, block: inspected, label });
      return true;
    }
    const canEdit = type === 'place'
      ? !block && PALETTE.includes(color) && (free || target?.color === color)
      : block && (free || game.debris.has(id));
    if (!canEdit) {
      const label = type === 'place'
        ? (block ? 'CELL TAKEN' : target ? 'MATCH THE COLOR' : 'FIND AN OUTLINE')
        : (block ? 'PART OF THE MODEL' : 'NOTHING TO CLEAR');
      game.events.push({ type: 'miss', block: voxel(x, y, z, 'rose'), label });
      return false;
    }
    const edited = type === 'place' ? voxel(x, y, z, color) : block;
    if (type === 'place') {
      game.blocks.set(id, edited);
      game.missing.delete(id);
    } else {
      game.blocks.delete(id);
      game.debris.delete(id);
    }
    game.focus = { x, z };
    if (!free) {
      game.combo = game.time - game.lastRepair < 3.5 ? game.combo + 1 : 1;
      game.lastRepair = game.time;
      const earned = (type === 'place' ? 100 : 75) * Math.min(game.combo, 5);
      game.score += earned;
      game.events.push({ type, block: edited, label: '+' + earned, combo: game.combo });
      if (!game.missing.size && !game.debris.size) {
        game.phase = 'victory';
        game.events.push({ type: 'win' });
      }
    } else {
      game.events.push({ type, block: edited, label: type === 'place' ? 'BUILT' : 'CLEARED' });
    }
    return true;
  }

  function sendAction(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start':
      case 'restart':
        game.phase = 'playing';
        load();
        return true;
      case 'title':
        game.phase = 'title';
        load();
        return true;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        if (game.level + 1 >= STAGES.length) return false;
        game.level++;
        game.phase = 'playing';
        load();
        return true;
      case 'select_level':
        if (game.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level]) return false;
        game.level = action.level;
        load();
        return true;
      case 'select_mode':
        if (game.phase !== 'title' || !['restore', 'sandbox'].includes(action.mode)) return false;
        game.mode = action.mode;
        return true;
      case 'tool':
        if (game.phase !== 'playing' || !['build', 'clear', 'inspect'].includes(action.tool)) return false;
        game.tool = action.tool;
        return true;
      case 'color':
        if (game.phase !== 'playing' || !PALETTE.includes(action.color)) return false;
        game.ink = action.color;
        game.tool = 'build';
        return true;
      case 'place':
      case 'clear':
      case 'inspect':
        return game.phase === 'playing' && edit(action.type, action);
      default:
        return false;
    }
  }

  function step(dt) {
    if (game.phase !== 'playing') return;
    game.tick++;
    game.time += dt;
    if (game.time - game.lastRepair >= 3.5) game.combo = 0;
  }

  function getState() {
    const phase = PHASES[game.phase] ?? game.phase;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, ...game.focus } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, combo: game.combo,
      blocks: game.blocks.size, remaining: game.missing.size + game.debris.size,
    };
  }

  load();
  return { game, sendAction, step, getState, getStats };
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, verify) {
    try { tests[name] = { pass: Boolean(verify()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: String(error) }; }
  }
  check('bridge', 'Ready phase, connected player and numeric stats', () => {
    const sim = createGame();
    const state = sim.getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected &&
      Object.values(sim.getStats()).every(Number.isFinite);
  });
  check('clock', 'Only playing updates advance the tick', () => {
    const sim = createGame();
    sim.step(0.016);
    sim.sendAction('start');
    sim.getStats();
    sim.step(0.016);
    sim.sendAction('pause');
    sim.step(0.016);
    const paused = sim.getState().phase === 'paused' && sim.getStats().tick === 1;
    sim.sendAction('resume');
    sim.step(0.016);
    return paused && sim.getStats().tick === 2;
  });
  check('catalog', 'Every repair references a unique in-bounds cell and debris never overlaps the model', () =>
    STAGES.every((stage) => {
      const ids = new Map(stage.target.map(({ id, color }) => [id, color]));
      return ids.size === stage.target.length && new Set(stage.missing).size === stage.missing.length &&
        stage.missing.every((id) => PALETTE.includes(ids.get(id))) && stage.debris.every(({ id }) => !ids.has(id)) &&
        [...stage.target, ...stage.debris].every(({ x, y, z }) => Math.abs(x) <= BOUNDS.x &&
          Math.abs(z) <= BOUNDS.z && y >= 0 && y < BOUNDS.height);
    }));
  check('repair', 'Wrong colors fail, correct repairs score and the final repair wins', () => {
    const sim = createGame();
    sim.sendAction('start');
    const targets = [...sim.game.missing.values()];
    if (sim.sendAction({ ...targets[0], color: 'sky', type: 'place' })) return false;
    for (const block of targets) sim.sendAction({ ...block, type: 'place' });
    return sim.getState().result === 'win' && sim.getStats().score === 600;
  });
  check('debris', 'Clearing debris preserves the model and restart restores the puzzle', () => {
    const sim = createGame();
    sim.sendAction({ type: 'select_level', level: 2 });
    sim.sendAction('start');
    const debris = STAGES[2].debris[0];
    const blocked = !sim.sendAction({ ...STAGES[2].target.at(-1), type: 'clear' });
    const cleared = sim.sendAction({ ...debris, type: 'clear' });
    sim.sendAction('restart');
    return blocked && cleared && sim.game.blocks.has(debris.id) && sim.getStats().score === 0;
  });
  check('sandbox', 'Free build, inspect and clear update the selected player position', () => {
    const sim = createGame();
    sim.sendAction({ type: 'select_mode', mode: 'sandbox' });
    sim.sendAction('start');
    const cell = { x: 3, y: 0, z: 2 };
    return sim.sendAction({ ...cell, type: 'place' }) && sim.sendAction({ ...cell, type: 'inspect' }) &&
      sim.getState().players['player-1'].x === 3 && sim.sendAction({ ...cell, type: 'clear' }) &&
      sim.getState().phase === 'playing';
  });
  check('progression', 'Each stage can be completed and progression stops at the final stage', () => {
    const sim = createGame();
    sim.sendAction('start');
    for (let level = 0; level < STAGES.length; level++) {
      for (const block of sim.game.missing.values()) sim.sendAction({ ...block, type: 'place' });
      for (const block of STAGES[level].debris) sim.sendAction({ ...block, type: 'clear' });
      if (sim.getState().phase !== 'win' || sim.sendAction('next_level') !== (level < STAGES.length - 1)) return false;
    }
    return true;
  });
  return tests;
}
