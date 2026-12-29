'use strict';

const NailGame = (() => {
  const { levels, tuning } = NailConfig;

  function create() {
    let state;
    let selection = 0;
    let events = [];

    function reset(phase) {
      const level = levels[selection];
      events = [];
      state = {
        phase, level, index: selection, step: 'polish', score: 0, combo: 0, bestCombo: 0,
        time: level.seconds, misses: 0, tick: 0, lamp: 0, curing: false, x: 0, z: 0,
        tool: level.palette[0], failure: '',
        nails: level.look.map(() => ({ coats: 0, charm: null }))
      };
    }

    function emit(kind, nail, label = '') {
      events.push({ kind, nail, label });
    }

    function miss(nail, message) {
      state.combo = 0;
      state.score = Math.max(0, state.score - tuning.penalty);
      state.misses += 1;
      emit('miss', nail, message);
      if (state.misses >= state.level.misses) {
        state.failure = 'Too many mix-ups';
        state.phase = 'gameover';
      }
    }

    function reward(nail, kind, points) {
      state.combo += 1;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      const earned = points + 20 * Math.min(8, state.combo - 1);
      state.score += earned;
      const combo = state.combo > 1 ? '  ·  ×' + state.combo : '';
      emit(kind, nail, '+' + earned + combo);
    }

    function touch(index, action) {
      if (!Number.isInteger(index) || state.step === 'cure') return false;
      const nail = state.nails[index];
      if (!nail) return false;
      state.x = Number.isFinite(action.x) ? action.x : (index - 2) / 2;
      state.z = Number.isFinite(action.z) ? action.z : 0;
      if (state.step === 'polish') {
        if (nail.coats === state.level.coats) return false;
        if (state.tool !== state.level.look[index]) {
          miss(index, 'Match the shade');
          return true;
        }
        nail.coats += 1;
        reward(index, 'coat', tuning.coatPoints);
        if (state.nails.every(item => item.coats === state.level.coats)) {
          state.tool = state.level.art.find(Boolean) || null;
          state.step = state.tool ? 'charm' : 'cure';
        }
      } else {
        if (nail.charm || !state.level.art[index]) return false;
        if (state.level.art[index] !== state.tool) {
          miss(index, 'Match the charm');
          return true;
        }
        nail.charm = state.tool;
        reward(index, 'charm', tuning.charmPoints);
        if (state.nails.every((item, i) => item.charm === state.level.art[i])) {
          state.step = 'cure';
          state.tool = null;
        }
      }
      return true;
    }

    function lamp() {
      if (state.step !== 'cure') return false;
      if (!state.curing) {
        state.curing = true;
        state.lamp = 0;
        emit('lamp', null);
      } else if (Math.abs(state.lamp - tuning.lampCenter) <= state.level.window / 2) {
        state.curing = false;
        state.score += tuning.curePoints + Math.ceil(state.time) * tuning.timePoints;
        state.phase = 'victory';
        emit('win', null, 'Set complete');
      } else {
        state.curing = false;
        state.lamp = 0;
        miss(null, 'Aim for the glowing band');
      }
      return true;
    }

    function update(dt) {
      if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      dt = Math.min(dt, tuning.maxDt);
      state.tick += 1;
      state.time = Math.max(0, state.time - dt);
      if (state.time === 0) {
        state.phase = 'gameover';
        state.failure = 'The appointment ended';
        emit('loss', null);
        return;
      }
      if (state.curing) {
        state.lamp = Math.min(1, state.lamp + dt / tuning.lampSeconds);
        if (state.lamp === 1) {
          state.curing = false;
          state.lamp = 0;
          miss(null, 'Release a little sooner');
        }
      }
    }

    function dispatch(input) {
      const action = typeof input === 'string' ? { type: input } : input;
      if (!action || typeof action !== 'object') return false;
      switch (action.type) {
        case 'select_level':
          if (state.phase !== 'title' || !Number.isInteger(action.level) || !levels[action.level - 1]) return false;
          selection = action.level - 1;
          reset('title');
          return true;
        case 'title': reset('title'); return true;
        case 'start':
          if (state.phase !== 'title') return false;
          reset('playing');
          return true;
        case 'restart': reset('playing'); return true;
        case 'pause':
          if (state.phase !== 'playing') return false;
          state.phase = 'paused';
          return true;
        case 'resume':
          if (state.phase !== 'paused') return false;
          state.phase = 'playing';
          return true;
        case 'next_level':
          if (state.phase !== 'victory' || selection >= levels.length - 1) return false;
          selection += 1;
          reset('playing');
          return true;
        default:
          if (state.phase !== 'playing') return false;
      }
      if (action.type === 'apply') return touch(action.nail, action);
      if (action.type === 'cure') return lamp();
      if (action.type === 'select_tool') {
        const options = state.step === 'polish' ? state.level.palette : state.level.art.filter(Boolean);
        if (state.step === 'cure' || !options.includes(action.tool)) return false;
        state.tool = action.tool;
        return true;
      }
      return false;
    }

    function getState() {
      const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[state.phase] || state.phase;
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: state.x, z: state.z } },
        phase, result: phase === 'win' || phase === 'loss' ? phase : null
      };
    }

    function getStats() {
      return {
        score: state.score, level: state.index + 1, tick: state.tick, combo: state.combo,
        bestCombo: state.bestCombo, timeLeft: Math.ceil(state.time), mistakes: state.misses,
        polished: state.nails.filter(item => item.coats === state.level.coats).length,
        decorated: state.nails.filter(item => item.charm).length
      };
    }

    reset('title');
    return {
      get state() { return state; },
      getState, getStats, dispatch, update,
      drain() { return events.splice(0); }
    };
  }

  function runSelfTests() {
    // Each check uses a fresh simulation and cannot mutate the active appointment.
    const results = {};
    function check(name, detail, test) {
      try { results[name] = { pass: Boolean(test(create())), detail }; }
      catch (error) { results[name] = { pass: false, detail: error.message }; }
    }

    check('initialContract', 'Ready exposes one connected player and stable numeric stats.', game => {
      const view = game.getState();
      return view.phase === 'ready' && view.selfId === 'player-1' &&
        view.players[view.selfId].connected && view.result === null && game.getStats().tick === 0;
    });
    check('liveTick', 'Only playing simulation steps advance tick, including after resume.', game => {
      game.dispatch('start');
      game.update(.016);
      game.dispatch('pause');
      game.update(.016);
      if (game.getStats().tick !== 1 || game.getStats().tick !== 1) return false;
      game.dispatch('resume');
      game.update(.016);
      return game.getStats().tick === 2;
    });
    check('matching', 'Correct shade builds coats and combo. A mix-up consumes one chance.', game => {
      game.dispatch({ type: 'select_level', level: 4 });
      game.dispatch('start');
      game.dispatch({ type: 'apply', nail: 2 });
      game.dispatch({ type: 'apply', nail: 0 });
      game.dispatch({ type: 'apply', nail: 0 });
      return game.getStats().polished === 1 && game.getStats().combo === 2 && game.getStats().mistakes === 1;
    });
    check('allAppointments', 'All ten looks can be painted, decorated and cured.', game => {
      return levels.every((level, i) => {
        game.dispatch('title');
        game.dispatch({ type: 'select_level', level: i + 1 });
        game.dispatch('start');
        level.look.forEach((tool, nail) => {
          game.dispatch({ type: 'select_tool', tool });
          for (let coat = 0; coat < level.coats; coat += 1) game.dispatch({ type: 'apply', nail });
        });
        level.art.forEach((tool, nail) => {
          if (!tool) return;
          game.dispatch({ type: 'select_tool', tool });
          game.dispatch({ type: 'apply', nail });
        });
        game.dispatch('cure');
        for (let step = 0; step < 21; step += 1) game.update(.05);
        game.dispatch('cure');
        return game.getState().result === 'win' && game.getStats().score > tuning.curePoints;
      });
    });
    check('timeout', 'An expired appointment ends in loss. Restart clears its score and clock.', game => {
      game.dispatch('start');
      for (let step = 0; step <= levels[0].seconds / .05 + 1; step += 1) game.update(.05);
      if (game.getState().result !== 'loss') return false;
      game.dispatch('restart');
      return game.getState().phase === 'playing' && game.getStats().tick === 0 &&
        game.getStats().timeLeft === levels[0].seconds;
    });
    check('boundaries', 'Invalid nails, tools and locked transitions leave the appointment intact.', game => {
      if (game.dispatch('next_level') || game.dispatch({ type: 'select_level', level: 0 })) return false;
      game.dispatch('start');
      return !game.dispatch({ type: 'apply', nail: 'length' }) &&
        !game.dispatch({ type: 'select_tool', tool: 'bare' }) && !game.dispatch('cure') &&
        game.getStats().score === 0;
    });
    return results;
  }

  return { create, runSelfTests };
})();
