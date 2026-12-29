import { compile, LEVELS, RULES } from './config.js';

const stages = LEVELS.map(compile);

export function createGame(emit = () => {}) {
  const state = { phase: 'title', index: 0, mode: 'story', tick: 0 };
  const stage = () => stages[state.index];

  function refreshHand() {
    const puzzle = stage();
    const remaining = puzzle.blanks.filter(id => !state.filled.has(id));
    const answers = [state.active, ...remaining].filter(Boolean).map(id => puzzle.cells.get(id).glyph);
    const choices = [...new Set([...answers, ...puzzle.decoys])].slice(0, RULES.handSize);
    if (!state.hand.length) {
      const spread = [5, 2, 7, 0, 4, 1, 6, 3];
      state.hand = Array.from({ length: RULES.handSize }, () => null);
      choices.forEach((glyph, index) => { state.hand[spread[(index + state.index) % spread.length]] = glyph; });
      return;
    }
    state.hand = state.hand.map(glyph => choices.includes(glyph) ? glyph : null);
    for (const glyph of choices) {
      if (!state.hand.includes(glyph)) state.hand[state.hand.indexOf(null)] = glyph;
    }
  }

  function selectStage(index) {
    if (state.phase !== 'title' || !Number.isInteger(index) || !stages[index]) return false;
    state.index = index;
    return true;
  }

  function setMode(mode) {
    if (state.phase !== 'title' || !Object.hasOwn(RULES.lives, mode)) return false;
    state.mode = mode;
    return true;
  }

  function start(index = state.index, baseScore = 0) {
    if (!Number.isInteger(index) || !stages[index]) return false;
    state.index = index;
    Object.assign(state, {
      phase: 'playing', baseScore, score: baseScore, elapsed: 0, combo: 0, bestCombo: 0,
      mistakes: 0, lives: RULES.lives[state.mode], hints: state.mode === 'story' ? RULES.hints : 0,
      filled: new Set(), solved: new Set(), active: stage().blanks[0], hand: [],
      notice: '点击下方字牌，填入高亮空格。',
    });
    refreshHand();
    emit({ type: 'open' });
    return true;
  }

  function selectCell(id) {
    if (state.phase !== 'playing' || !stage().cells.get(id)?.blank || state.filled.has(id)) return false;
    if (state.active !== id) {
      state.active = id;
      refreshHand();
      emit({ type: 'select' });
    }
    return true;
  }

  function fill(glyph, hinted = false) {
    if (state.phase !== 'playing' || !state.hand.includes(glyph) || !glyph) return false;
    const id = state.active;
    if (stage().cells.get(id).glyph !== glyph) {
      state.lives -= 1;
      state.mistakes += 1;
      state.combo = 0;
      state.notice = '此字与成语不合，再查一查。';
      emit({ type: 'wrong', id, glyph });
      if (!state.lives) {
        state.phase = 'gameover';
        emit({ type: 'loss' });
      }
      return true;
    }

    const words = stage().words.filter(word => word.ids.includes(id));
    state.filled.add(id);
    const newlySolved = words.filter(word => word.ids.every(slot => !stage().cells.get(slot).blank || state.filled.has(slot)));
    for (const word of newlySolved) state.solved.add(word.text);
    state.combo = hinted ? 0 : state.combo + 1;
    state.bestCombo = Math.max(state.combo, state.bestCombo);
    const points = hinted ? -RULES.points.hint :
      RULES.points.letter + (state.combo - 1) * RULES.points.streak + newlySolved.length * RULES.points.word;
    const priorScore = state.score;
    state.score = Math.max(state.baseScore, state.score + points);
    const story = state.solved.size >= stage().words.length - 1;
    state.notice = newlySolved.length
      ? (story ? '供词已录，查清余下空格即可结案。' : '新线索已呈上，继续查案。')
      : (hinted ? '师爷代填一字，连击已重置。' : '笔录无误，继续取证。');
    emit({ type: hinted ? 'hint' : 'correct', id, glyph, combo: state.combo, points: state.score - priorScore });
    if (newlySolved.length) emit({ type: 'word', id, count: newlySolved.length });

    state.active = stage().blanks.find(slot => !state.filled.has(slot)) ?? null;
    if (!state.active) {
      state.phase = 'victory';
      state.score += state.lives * RULES.points.remainingLife;
      emit({ type: 'win' });
    } else {
      refreshHand();
    }
    return true;
  }

  function hint() {
    if (state.phase !== 'playing' || !state.hints) return false;
    state.hints -= 1;
    return fill(stage().cells.get(state.active).glyph, true);
  }

  function changePhase(from, to) {
    if (state.phase !== from) return false;
    state.phase = to;
    return true;
  }

  return {
    state, stage, selectStage, setMode, start, selectCell, fill, hint,
    restart: () => start(state.index, state.baseScore ?? 0),
    next: () => state.phase === 'victory' && start(state.index + 1, state.score),
    pause: () => changePhase('playing', 'paused'),
    resume: () => changePhase('paused', 'playing'),
    title: () => {
      state.phase = 'title';
      return true;
    },
    update(dt) {
      if (state.phase !== 'playing' || !(dt > 0)) return;
      state.tick += 1;
      state.elapsed += Math.min(dt, RULES.maxFrameSeconds);
    },
  };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  const solve = game => {
    while (game.state.phase === 'playing') {
      const glyph = game.stage().cells.get(game.state.active).glyph;
      if (!game.fill(glyph)) return false;
    }
    return game.state.phase === 'victory';
  };

  check('caseLayouts', 'Ten connected cases with valid letters, blanks and fresh clues for each word.', () =>
    stages.length === 10 && stages.every(stage => {
      const reachable = new Set(stage.words[0].ids);
      for (const _word of stage.words) {
        for (const word of stage.words) {
          if (word.ids.some(id => reachable.has(id))) word.ids.forEach(id => reachable.add(id));
        }
      }
      return reachable.size === stage.cells.size && stage.blanks.every(id => stage.cells.has(id)) &&
        new Set(stage.blanks).size === stage.blanks.length &&
        stage.words.every(word => word.ids.length === 4 && word.ids.some(id => stage.cells.get(id).blank));
    }));
  check('allVerdicts', 'Every case is solvable using the offered tiles, including the final promotion.', game =>
    stages.every((stage, index) => game.start(index) && solve(game) &&
      game.state.solved.size === stage.words.length && game.state.score > 0) && !game.next());
  check('crossing', 'A shared blank can be selected first and fills both intersecting idioms.', game => {
    game.start(1);
    game.selectCell('3,0');
    return game.state.hand.includes('飞') && game.fill('飞') &&
      game.stage().words.filter(word => word.ids.includes('3,0')).length === 2 && game.state.filled.has('3,0');
  });
  check('lossAndRetry', 'Wrong tiles consume resolve, trigger loss, and allow a fresh retry.', game => {
    game.start();
    const wrong = game.state.hand.find(glyph => glyph && glyph !== '丝');
    for (let turn = 0; turn < RULES.lives.story; turn += 1) game.fill(wrong);
    return game.state.phase === 'gameover' && !game.fill('丝') && game.restart() &&
      game.state.lives === RULES.lives.story && !game.state.filled.size;
  });
  check('pauseAndTick', 'Only live simulation frames advance time and tick.', game => {
    game.update(0.1);
    game.start();
    game.update(0.1);
    game.pause();
    game.update(0.1);
    if (game.fill('丝') || game.state.tick !== 1 || game.state.elapsed !== RULES.maxFrameSeconds) return false;
    game.resume();
    game.update(0.01);
    return game.state.tick === 2;
  });
  check('modesAndHints', 'Story hints reveal an answer and challenge mode uses stricter rules.', game => {
    game.start();
    if (!game.hint() || game.state.hints !== RULES.hints - 1 || !game.state.filled.has('1,0')) return false;
    game.title();
    return game.setMode('challenge') && game.start() && game.state.lives === RULES.lives.challenge && !game.hint();
  });
  check('caseProgression', 'Next case carries the score, and retries restore the case entry score.', game => {
    game.start();
    if (!solve(game)) return false;
    const earned = game.state.score;
    return game.next() && game.state.index === 1 && game.state.score === earned && game.hint() &&
      game.restart() && game.state.score === earned && !game.state.filled.size;
  });
  return checks;
}
