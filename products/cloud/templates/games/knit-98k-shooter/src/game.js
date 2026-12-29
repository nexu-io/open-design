import { COLORS, GRID, LEVELS, PARTS } from './config.js';

export function tilePosition(index) {
  return { x: GRID.x + index % GRID.columns * GRID.step, y: GRID.y + Math.floor(index / GRID.columns) * GRID.step };
}

export function targetPosition(target, time) {
  const beat = time * target.speed + target.index * 1.7;
  return { x: target.x + Math.sin(beat) * target.drift,
    y: target.y + Math.cos(beat * 1.35) * target.swing };
}

export function createGame() {
  const state = { phase: 'title', level: 0, tick: 0, events: [], aim: null };
  const stage = () => LEVELS[state.level];

  function begin(level, phase) {
    const config = LEVELS[level];
    Object.assign(state, { phase, level, mode: 'loom', board: [...config.board],
      reserve: config.reserve, selected: -1, shots: config.shots, hits: 0, score: 0,
      combo: 0, bestCombo: 0, misses: 0, time: 0, aim: null, events: [],
      targets: config.targets.map((target, index) => ({ ...target, index })),
      message: level ? 'Tap two matching pieces to merge them.' : 'Weave yarn, then tap two matching pieces.',
    });
    state.board.length = GRID.columns * GRID.rows;
    for (let i = 0; i < state.board.length; i++) state.board[i] ||= 0;
    return true;
  }

  function canAssemble() {
    const pieces = state.board.slice();
    return stage().recipe.every((tier) => {
      const found = pieces.indexOf(tier);
      if (found < 0) return false;
      pieces[found] = 0;
      return true;
    });
  }

  function emit(kind, x, y, label = '', color = COLORS.lime) {
    state.events.push({ kind, x, y, label, color });
  }

  function award(base) {
    state.bestCombo = Math.max(state.bestCombo, ++state.combo);
    const points = base + Math.min(5, state.combo - 1) * 15;
    state.score += points;
    return '+' + points + (state.combo > 1 ? '  /  ×' + state.combo : '');
  }

  function checkLoom() {
    if (canAssemble()) {
      state.message = 'Pattern complete. Assemble your launcher.';
      return;
    }

    const values = state.board.filter(Boolean);
    const possible = stage().recipe.every((threshold) => {
      const required = stage().recipe.reduce((sum, tier) => sum + (tier <= threshold ? 2 ** (tier - 1) : 0), 0);
      const available = values.reduce((sum, tier) => sum + (tier <= threshold ? 2 ** (tier - 1) : 0), state.reserve);
      return available >= required;
    });
    const mergeable = values.some((tier, index) => tier < PARTS.length && values.indexOf(tier) !== index);
    if (!possible || (!mergeable && (!state.reserve || !state.board.includes(0)))) {
      state.phase = 'gameover';
      state.message = 'The pattern needs a different set of pieces.';
      emit('loss');
    }
  }

  function tile(index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.board.length) return false;
    const tier = state.board[index];
    const picked = state.selected;
    const point = tilePosition(index);
    const x = point.x + GRID.size / 2;
    const y = point.y + GRID.size / 2;
    if (!tier) {
      if (picked < 0) return weave(index);
      state.board[index] = state.board[picked];
      state.board[picked] = 0;
      state.selected = -1;
      emit('pick', x, y);
      return true;
    }
    if (picked !== index && tier === state.board[picked] && tier < PARTS.length) {
      state.board[picked] = 0;
      state.board[index]++;
      state.selected = -1;
      state.message = PARTS[tier] + ' made. Keep matching pieces.';
      emit('merge', x, y, award(tier * 40));
      checkLoom();
    } else {
      state.selected = picked === index ? -1 : index;
      emit('pick', x, y);
    }
    return true;
  }

  function weave(index = state.board.indexOf(0)) {
    if (!state.reserve || index < 0) return false;
    state.reserve--;
    state.board[index] = 1;
    state.selected = -1;
    state.message = 'Fresh yarn. Match it with another yarn.';
    const { x, y } = tilePosition(index);
    emit('weave', x + GRID.size / 2, y + GRID.size / 2);
    checkLoom();
    return true;
  }

  function assemble() {
    if (!canAssemble()) return false;
    for (const tier of stage().recipe) state.board[state.board.indexOf(tier)] = 0;
    state.mode = 'range';
    state.combo = 0;
    state.time = 0;
    state.message = 'Tap the center of each patch for a bullseye.';
    emit('assemble', 195, 374);
    return true;
  }

  function shoot(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 18 || x > 372 || y < 229 || y > 552) return false;
    state.aim = { x, y };
    let impact;
    for (const target of state.targets) {
      if (!target.layers) continue;
      const position = targetPosition(target, state.time);
      const ratio = Math.hypot(x - position.x, y - position.y) / target.radius;
      if (ratio <= 1 && (!impact || ratio < impact.ratio)) impact = { target, ratio };
    }
    state.shots--;
    if (impact) {
      const bullseye = impact.ratio < 0.38;
      if (--impact.target.layers === 0) state.hits++;
      state.message = bullseye ? 'Bullseye!' : 'Patch hit!';
      emit('hit', x, y, award(bullseye ? 150 : 100));
    } else {
      state.misses++;
      state.combo = 0;
      state.message = 'Miss. Watch the path of each moving patch.';
      emit('miss', x, y, 'MISS', COLORS.coral);
    }
    if (state.targets.every((target) => !target.layers)) {
      state.phase = 'victory';
      state.score += state.shots * 50;
      emit('win', x, y);
    } else if (state.shots < state.targets.reduce((sum, target) => sum + target.layers, 0)) {
      state.phase = 'gameover';
      state.message = 'Too few shots left to clear the patches.';
      emit('loss');
    }
    return true;
  }

  function action(input) {
    const command = typeof input === 'string' ? { type: input } : input;
    if (!command || typeof command !== 'object') return false;
    switch (command.type ?? command.action) {
      case 'start': {
        const level = command.level ?? state.level + 1;
        return Number.isInteger(level) && LEVELS[level - 1] ? begin(level - 1, 'playing') : false;
      }
      case 'title': return begin(state.level, 'title');
      case 'restart': return begin(state.level, 'playing');
      case 'next_level':
        return state.phase === 'victory' && LEVELS[state.level + 1] ? begin(state.level + 1, 'playing') : false;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
    }
    if (state.phase !== 'playing') return false;
    const type = command.type ?? command.action;
    if (state.mode === 'range') return type === 'shoot' && shoot(command.x, command.y);
    if (type === 'weave') return weave();
    if (type === 'tile') return tile(command.index);
    return type === 'assemble' && assemble();
  }

  function update(dt) {
    if (state.phase === 'playing' && dt > 0) {
      state.tick++;
      state.time += dt;
    }
  }

  begin(0, 'title');
  return { state, action, update, canAssemble };
}
