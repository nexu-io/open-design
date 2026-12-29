import { LEVELS, RULES } from './config.js';

const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

export function createGame(emit = () => {}) {
  const state = {};
  let checkpoint = 0;

  function load(index, score) {
    Object.assign(state, {
      phase: 'playing', index, roundIndex: 0, score, attempts: RULES.attempts,
      combo: 0, selected: null, filled: [], hinted: false, transition: 0,
      feedback: '', tick: state.tick ?? 0,
    });
    checkpoint = score;
  }

  load(0, 0);
  state.phase = 'title';
  const level = () => LEVELS[state.index];
  const round = () => level().rounds[state.roundIndex];
  const playable = () => state.phase === 'playing' && !state.transition;

  function miss(id, slotIndex) {
    state.attempts--;
    state.combo = 0;
    state.selected = null;
    state.feedback = '墨迹未合，再试一笔。';
    if (!state.attempts) state.phase = 'gameover';
    emit({ type: 'miss', id, slotIndex });
    return false;
  }

  function accept(tile, slotIndex) {
    state.combo++;
    const gain = RULES.baseScore + (state.combo - 1) * RULES.chainBonus;
    state.score += gain;
    state.feedback = '';
    state.selected = null;
    const current = round();
    if (current.type === 'place') state.filled[slotIndex] = tile.id;
    const solved = current.type === 'choose' || current.slots.every((slot, i) => !slot.tileId || state.filled[i]);
    emit({ type: 'good', id: tile.id, slotIndex, gain, combo: state.combo, solved });
    if (solved) {
      if (state.roundIndex + 1 === level().rounds.length) {
        state.phase = 'victory';
        emit({ type: 'victory' });
      } else {
        state.transition = 0.9;
      }
    }
    return true;
  }

  function submit(id, slotIndex) {
    if (!playable()) return false;
    const current = round();
    const tile = current.tiles.find(entry => entry.id === id);
    if (!tile || state.filled.includes(id)) return false;
    if (current.type === 'choose') return id === current.answer ? accept(tile) : miss(id);
    const slot = current.slots[slotIndex];
    if (!slot || state.filled[slotIndex]) return false;
    return slot.tileId === id ? accept(tile, slotIndex) : miss(id, slotIndex);
  }

  function select(id) {
    if (!playable()) return false;
    const current = round();
    if (!current.tiles.some(tile => tile.id === id) || state.filled.includes(id)) return false;
    if (current.type === 'choose') return submit(id);
    if (current.base === '木') {
      state.selected = state.selected === id ? null : id;
      state.feedback = state.selected ? '再点一个落笔处。' : '';
      emit({ type: 'pick', id });
      return true;
    }
    const unfilled = current.slots.findIndex((slot, i) => slot.tileId && !state.filled[i]);
    return submit(id, unfilled);
  }

  function action(input) {
    const { type, level: stage = 1, id, slot } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
        if (!Number.isInteger(stage) || stage < 1 || stage > LEVELS.length) return false;
        load(stage - 1, 0);
        emit({ type: 'open' });
        return true;
      case 'restart':
        load(state.index, checkpoint);
        emit({ type: 'open' });
        return true;
      case 'title':
        state.phase = 'title';
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || state.index + 1 >= LEVELS.length) return false;
        load(state.index + 1, state.score);
        emit({ type: 'open' });
        return true;
      case 'hint':
        if (!playable()) return false;
        if (!state.hinted) state.score = Math.max(0, state.score - RULES.hintCost);
        state.hinted = true;
        state.feedback = level().hint;
        emit({ type: 'hint' });
        return true;
      case 'tap': return select(id);
      case 'place': return submit(id, slot);
      case 'target': return state.selected ? submit(state.selected, slot) : false;
      default: return false;
    }
  }

  function step(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    if (!state.transition) return;
    state.transition = Math.max(0, state.transition - dt);
    if (!state.transition) {
      state.roundIndex++;
      state.filled = [];
      state.selected = null;
    }
  }

  return {
    state, level, round, action, step,
    getState: () => ({
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: phaseMap[state.phase],
      result: state.phase === 'victory' ? 'win' : state.phase === 'gameover' ? 'loss' : null,
    }),
    getStats: () => ({
      score: state.score, level: state.index + 1, round: state.roundIndex + 1,
      attempts: state.attempts, combo: state.combo, tick: state.tick,
    }),
  };
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  const solve = game => {
    const round = game.round();
    if (round.type === 'choose') game.action({ type: 'tap', id: round.answer });
    else round.slots.forEach((entry, slot) => {
      if (entry.tileId) game.action({ type: 'place', id: entry.tileId, slot });
    });
  };
  return {
    ready: check('A fresh game exposes a connected player and a ready phase.', () => {
      const game = createGame();
      const state = game.getState();
      return state.phase === 'ready' && state.players[state.selfId].connected && state.result === null;
    }),
    clock: check('Only playing simulation steps advance the tick.', () => {
      const game = createGame();
      game.step(0.02);
      game.action('start');
      game.step(0.02);
      game.getStats();
      game.action('pause');
      game.step(0.02);
      const paused = game.getStats().tick === 1 && game.getState().phase === 'paused';
      game.action('resume');
      game.step(0.02);
      return paused && game.getStats().tick === 2;
    }),
    campaign: check('Every stage can be solved, and each completed stage unlocks the next action.', () => {
      const game = createGame();
      game.action('start');
      return LEVELS.every((levelData, i) => {
        for (const current of levelData.rounds) {
          if (game.round() !== current || game.getStats().level !== i + 1) return false;
          solve(game);
          while (game.state.transition) game.step(RULES.maxDt);
        }
        return game.getState().result === 'win' &&
          game.action('next_level') === (i + 1 < LEVELS.length);
      });
    }),
    placement: check('A wrong landing costs one attempt and leaves the slot open.', () => {
      const game = createGame();
      game.action({ type: 'start', level: 2 });
      game.action({ type: 'place', id: 'moon', slot: 0 });
      return game.state.attempts === RULES.attempts - 1 && !game.state.filled.length &&
        game.action({ type: 'place', id: 'sun', slot: 0 }) && game.state.filled[0] === 'sun';
    }),
    retry: check('Running out of ink ends the stage and restart restores its checkpoint.', () => {
      const game = createGame();
      game.action('start');
      solve(game);
      game.action('next_level');
      const score = game.getStats().score;
      for (let i = 0; i < RULES.attempts; i++) game.action({ type: 'tap', id: 'eye' });
      const lost = game.getState().result === 'loss';
      game.action('restart');
      return lost && game.getStats().score === score && game.getStats().attempts === RULES.attempts;
    }),
    hints: check('The stage hint has a single charge and drag-free placement works.', () => {
      const game = createGame();
      game.action({ type: 'start', level: 4 });
      solve(game);
      game.action('next_level');
      const score = game.state.score;
      game.action('hint');
      game.action('hint');
      const chargedOnce = game.state.score === score - RULES.hintCost;
      game.action({ type: 'tap', id: 'stroke' });
      return chargedOnce && game.action({ type: 'target', slot: 2 }) && game.getState().result === 'win';
    }),
  };
}
