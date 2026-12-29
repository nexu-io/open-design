import { CATEGORIES, JUDGING_SECONDS, LEVELS, PAGE_SIZE, WARDROBE } from './config.js';

export function scoreLook(level, look) {
  const pieces = CATEGORIES.map(({ id }) => WARDROBE[id][look[id]]);
  const style = pieces.filter(item => item.style === level.style).length * 9;
  const palette = pieces.filter(item => level.colors.includes(item.family)).length * 6;
  const families = new Set(pieces.map(item => item.family)).size;
  const harmony = (families <= 2 ? 8 : families === 3 ? 4 : 0) + (style === 36 ? 8 : 0);
  return { base: 24, style, palette, harmony, score: 24 + style + palette + harmony };
}

function starterLook(level) {
  return Object.fromEntries(CATEGORIES.map(({ id }, index) => {
    const options = WARDROBE[id].slice(0, 24).filter(item => item.style !== level.style && !level.colors.includes(item.family));
    return [id, options[(index * 3 + 2) % options.length].index];
  }));
}

export function createGame(onEvent = () => {}) {
  let phase = 'ready';
  let index = 0;
  let look = starterLook(LEVELS[0]);
  let category = 'hair';
  let page = 0;
  let tick = 0;
  let elapsed = 0;
  let changes = 0;
  let streak = 0;
  let judging = 0;
  let fit = scoreLook(LEVELS[0], look);

  function reset(nextIndex, nextPhase) {
    index = nextIndex;
    phase = nextPhase;
    look = starterLook(LEVELS[index]);
    fit = scoreLook(LEVELS[index], look);
    category = 'hair';
    page = 0;
    elapsed = changes = streak = judging = 0;
  }

  function pageCount() {
    return Math.ceil(WARDROBE[category].length / PAGE_SIZE);
  }

  function send(raw) {
    const action = typeof raw === 'string' ? { type: raw } : raw;
    if (!action) return false;
    const level = action.level ?? index;
    switch (action.type) {
      case 'select_stage':
        if (phase !== 'ready' || !LEVELS[level] || !Number.isInteger(level)) return false;
        reset(level, 'ready');
        break;
      case 'start':
        if (phase !== 'ready' || !LEVELS[level] || !Number.isInteger(level)) return false;
        reset(level, 'playing');
        break;
      case 'restart':
        reset(index, 'playing');
        break;
      case 'home':
        reset(index, 'ready');
        break;
      case 'pause':
        if (phase !== 'playing') return false;
        phase = 'paused';
        break;
      case 'resume':
        if (phase !== 'paused') return false;
        phase = 'playing';
        break;
      case 'refit':
        if (phase !== 'loss') return false;
        phase = 'playing';
        streak = 0;
        break;
      case 'next_level':
        if (phase !== 'win' || index === LEVELS.length - 1) return false;
        reset(index + 1, 'playing');
        break;
      case 'category':
        if (phase !== 'playing' || judging || !CATEGORIES.some(item => item.id === action.category)) return false;
        category = action.category;
        page = Math.floor(look[category] / PAGE_SIZE);
        break;
      case 'page':
        if (phase !== 'playing' || judging || !Number.isInteger(action.delta)) return false;
        page = ((page + action.delta) % pageCount() + pageCount()) % pageCount();
        break;
      case 'equip': {
        if (phase !== 'playing' || judging || !CATEGORIES.some(item => item.id === action.category)) return false;
        const item = WARDROBE[action.category][action.index];
        if (!Number.isInteger(action.index) || !item || look[action.category] === item.index) return false;
        const previous = fit.score;
        look = { ...look, [action.category]: item.index };
        fit = scoreLook(LEVELS[index], look);
        changes += 1;
        const gain = fit.score - previous;
        streak = gain > 0 ? streak + 1 : 0;
        onEvent('equip', { gain, streak, item, category: action.category });
        return true;
      }
      case 'submit':
        if (phase !== 'playing' || judging) return false;
        judging = JUDGING_SECONDS;
        onEvent('submit');
        return true;
      default: return false;
    }
    onEvent(action.type);
    return true;
  }

  function step(dt) {
    if (phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    tick += 1;
    elapsed += dt;
    if (judging <= 0) return;
    judging = Math.max(0, judging - dt);
    if (judging > 0) return;
    phase = fit.score >= LEVELS[index].target ? 'win' : 'loss';
    onEvent(phase, { score: fit.score });
  }

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  return {
    send, step, getState,
    getStats: () => ({ score: fit.score, level: index + 1, target: LEVELS[index].target, tick, elapsed, changes, combo: streak }),
    view: () => ({ phase, index, level: LEVELS[index], look, category, page, pages: pageCount(), fit, judging }),
  };
}

export function runSelfTests() {
  const perfect = (game, index) => {
    const level = LEVELS[index];
    for (const { id } of CATEGORIES) {
      const item = WARDROBE[id].find(piece => piece.style === level.style && piece.family === level.colors[0]);
      game.send({ type: 'equip', category: id, index: item.index });
    }
  };
  const judge = game => {
    game.send('submit');
    for (let i = 0; i < 30; i += 1) game.step(1 / 30);
  };
  const checks = {
    bridgeShape() {
      const game = createGame();
      const state = game.getState();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    },
    tickOnlyWhilePlaying() {
      const game = createGame();
      game.step(.03);
      game.send('start');
      game.step(.03);
      game.send('pause');
      const before = game.getStats().tick;
      game.step(.03);
      const paused = game.getStats().tick === before && before === 1;
      game.send('resume');
      game.step(.03);
      return paused && game.getStats().tick === 2;
    },
    wardrobeAndValidation() {
      const game = createGame();
      game.send('start');
      game.send({ type: 'category', category: 'dress' });
      const { page, pages } = game.view();
      game.send({ type: 'page', delta: -1 });
      const rejected = !game.send({ type: 'equip', category: 'dress', index: -1 });
      const chosen = game.send({ type: 'equip', category: 'dress', index: 95 });
      return rejected && chosen && game.view().look.dress === 95 &&
        game.view().page === (page - 1 + pages) % pages && WARDROBE.hair.length === 240;
    },
    allRunwaysAreWinnable() {
      return LEVELS.every((level, index) => {
        const game = createGame();
        game.send({ type: 'start', level: index });
        perfect(game, index);
        judge(game);
        return game.getState().result === 'win' && game.getStats().score === 100 && game.getStats().target === level.target;
      });
    },
    lossAndRetry() {
      const game = createGame();
      game.send('start');
      const replacement = WARDROBE.hair.find(item => item.index !== game.view().look.hair && game.view().level.style !== item.style);
      game.send({ type: 'equip', category: 'hair', index: replacement.index });
      judge(game);
      const lost = game.getState().result === 'loss';
      const nextRejected = !game.send('next_level');
      const refitted = game.send('refit') && game.view().look.hair === replacement.index && game.getStats().changes === 1;
      game.send('restart');
      return lost && nextRejected && refitted && game.getState().phase === 'playing' && game.getStats().changes === 0;
    },
    stageProgression() {
      const game = createGame();
      game.send('start');
      perfect(game, 0);
      judge(game);
      return game.send('next_level') && game.getStats().level === 2 && game.getState().phase === 'playing';
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check() === true;
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
