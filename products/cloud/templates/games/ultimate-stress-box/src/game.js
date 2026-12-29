import { boardFor, COMBO_WINDOW, STAGES } from './config.js';

export function createGame() {
  const state = {
    phase: 'title', level: 0, tick: 0, items: [], targets: [],
    selected: null, drag: null, focus: null, events: [],
  };

  function load(index, phase) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    Object.assign(state, boardFor(STAGES[index]), {
      phase, level: index, stage: STAGES[index], score: 0, progress: 0, combo: 0,
      elapsed: 0, lastSuccess: -Infinity, selected: null, drag: null, focus: null, events: [],
    });
    return true;
  }

  load(0, 'title');
  const itemById = id => state.items.find(item => item.id === id);
  const available = item => {
    if (!item || item.done) return false;
    if (state.stage.mode === 'sort') return true;
    const blockedBy = state.stage.mode === 'pop'
      ? other => other.color < item.color
      : other => other.lane === item.lane && other.depth < item.depth;
    return !state.items.some(other => !other.done && blockedBy(other));
  };
  const canPlace = (item, target) => available(item) && item.color === target?.color
    && (state.stage.mode === 'sort' || item.size === 3 - target.stack.length);
  const itemAt = (x, y) => state.items.find(item => !item.done && Math.hypot(x - item.x, y - item.y) <= item.r + 4);
  const targetAt = (x, y) => state.targets.find(target => Math.abs(x - target.x) <= target.w / 2 + 3
    && y >= target.y - target.h + 16 && y <= target.y + 28);

  function reject(point) {
    if (point) state.events.push({ kind: 'reject', x: point.x, y: point.y });
    state.drag = null;
    return false;
  }

  function success(item, target) {
    item.done = true;
    if (target) target.stack.push(item);
    state.selected = null;
    state.drag = null;
    state.progress++;
    state.combo = state.elapsed - state.lastSuccess <= COMBO_WINDOW ? state.combo + 1 : 1;
    state.lastSuccess = state.elapsed;
    const points = 100 + 20 * (Math.min(state.combo, 8) - 1);
    state.score += points;
    state.events.push({
      kind: state.stage.mode, x: target?.x ?? item.x, y: target ? target.y - 13 : item.y,
      color: item.color, size: item.size, combo: state.combo, points,
    });
    if (state.progress === state.items.length) {
      state.phase = 'victory';
      state.events.push({ kind: 'complete' });
    }
    return true;
  }

  function activate(item) {
    if (!available(item)) return reject(item);
    if (state.stage.mode === 'pop') return success(item);
    state.selected = state.selected === item.id ? null : item.id;
    if (state.selected !== null) state.events.push({ kind: 'pick', color: item.color });
    return true;
  }

  function place(item, target) {
    return canPlace(item, target) ? success(item, target) : reject(target ?? item);
  }

  function advance(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.elapsed += dt;
    if (state.elapsed - state.lastSuccess > COMBO_WINDOW) state.combo = 0;
  }

  function action(command) {
    const input = typeof command === 'string' ? { type: command } : command;
    switch (input?.type) {
      case 'start': return state.phase === 'title' && load(state.level, 'playing');
      case 'restart': return load(state.level, 'playing');
      case 'select_level': return load(input.level - 1, 'title');
      case 'menu': return load(state.level, 'title');
      case 'next_level': return state.phase === 'victory' && load(state.level + 1, 'playing');
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        state.drag = null;
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
    }
    if (state.phase !== 'playing') return false;
    const item = itemById(input?.id ?? state.selected);
    switch (input?.type) {
      case 'pop': return state.stage.mode === 'pop' && activate(item);
      case 'pick': return state.stage.mode !== 'pop' && activate(item);
      case 'place': return state.stage.mode !== 'pop' && place(item, state.targets[input.target]);
      case 'tap': {
        const target = targetAt(input.x, input.y);
        return target && item ? place(item, target) : activate(itemAt(input.x, input.y));
      }
      default: return false;
    }
  }

  function pointerDown(x, y) {
    if (state.phase !== 'playing') return;
    const item = itemAt(x, y);
    if (state.stage.mode === 'pop' || !available(item)) return;
    state.drag = { id: item.id, x: item.x, y: item.y, dx: item.x - x, dy: item.y - y, startX: x, startY: y, moved: false };
  }

  function pointerMove(x, y) {
    const { drag } = state;
    if (!drag) return;
    drag.x = x + drag.dx;
    drag.y = y + drag.dy;
    drag.moved ||= Math.hypot(x - drag.startX, y - drag.startY) > 5;
  }

  function pointerUp(x, y) {
    pointerMove(x, y);
    const { drag } = state;
    state.drag = null;
    if (drag?.moved) return place(itemById(drag.id), targetAt(x, y) ?? targetAt(drag.x, drag.y));
    return action({ type: 'tap', x, y });
  }

  return { state, advance, action, available, canPlace, pointerDown, pointerMove, pointerUp };
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(createGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('simulation_clock', 'Only a playing update advances the clock.', game => {
    game.advance(.016);
    game.action('start');
    game.advance(.016);
    game.action('pause');
    game.advance(.016);
    game.action('resume');
    game.advance(.016);
    return game.state.tick === 2;
  });
  check('color_sort', 'A mismatched tray leaves the gem available.', game => {
    game.action('start');
    return !game.action({ type: 'place', id: 0, target: 0 })
      && game.action({ type: 'place', id: 0, target: 1 }) && game.state.score === 100;
  });
  check('drag_and_drop', 'Dragging a gem to the matching tray clears it.', game => {
    game.action('start');
    const gem = game.state.items[0], tray = game.state.targets[gem.color];
    game.pointerDown(gem.x, gem.y);
    return game.pointerUp(tray.x, tray.y) && game.state.progress === 1 && !game.state.drag;
  });
  check('pop_waves', 'Locked bubbles open after the previous wave.', game => {
    game.action({ type: 'select_level', level: 5 });
    game.action('start');
    const locked = game.state.items.find(item => item.color === 1);
    if (game.action({ type: 'pop', id: locked.id })) return false;
    for (const item of game.state.items.filter(item => item.color === 0)) game.action({ type: 'pop', id: item.id });
    return game.action({ type: 'pop', id: locked.id });
  });
  check('stack_order', 'Buried coasters and undersized bases cannot be placed.', game => {
    game.action({ type: 'select_level', level: 6 });
    game.action('start');
    return !game.action({ type: 'place', id: 0, target: 1 })
      && !game.action({ type: 'place', id: 1, target: 0 })
      && game.action({ type: 'place', id: 10, target: 0 })
      && game.available(game.state.items.find(item => item.id === 11));
  });
  check('stage_completion', 'All stage layouts can be completed and advance in order.', game => {
    game.action('start');
    for (let index = 0; index < STAGES.length; index++) {
      const { state } = game;
      if (state.level !== index) return false;
      while (state.phase === 'playing') {
        const item = state.items.find(candidate => state.stage.mode === 'pop'
          ? game.available(candidate) : game.canPlace(candidate, state.targets[candidate.color]));
        if (!item || !game.action(state.stage.mode === 'pop'
          ? { type: 'pop', id: item.id } : { type: 'place', id: item.id, target: item.color })) return false;
      }
      if (state.phase !== 'victory' || state.progress !== state.items.length) return false;
      if (game.action('next_level') !== (index < STAGES.length - 1)) return false;
    }
    return true;
  });
  return results;
}
