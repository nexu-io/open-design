import { GEMS, LEVELS, RULES } from './config.js';

function makeDeck(level, random) {
  const deck = Array.from({ length: level.pairs * 2 }, (_, i) => ({
    symbol: (Math.floor(i / 2) + level.offset) % GEMS.length,
    owner: null,
    flip: 0,
  }));
  for (let i = deck.length - 1; i > 0; i--) {
    const swap = Math.floor(random() * (i + 1));
    [deck[i], deck[swap]] = [deck[swap], deck[i]];
  }
  return deck;
}

export function createGame({ random = Math.random, emit = () => {} } = {}) {
  const state = {
    phase: 'ready', mode: 'duel', level: 0, deck: [], turn: 0, preview: 0, pending: null,
    picks: [], scores: [0, 0], pairs: [0, 0], misses: [0, 0], streak: 0, seconds: 0,
    tick: 0, winner: null, lastPair: null, activeCard: 0,
  };

  function start(level = state.level, mode = state.mode) {
    if (!Number.isInteger(level) || !LEVELS[level] || !['duel', 'solo'].includes(mode)) return false;
    const setup = LEVELS[level];
    Object.assign(state, {
      phase: 'playing', mode, level, deck: makeDeck(setup, random), turn: 0, preview: setup.preview,
      pending: null, picks: [], scores: [0, 0], pairs: [0, 0], misses: [0, 0], streak: 0,
      seconds: setup.seconds, tick: 0, winner: null, lastPair: null, activeCard: 0,
    });
    emit('start');
    return true;
  }

  function finish(cleared) {
    if (state.mode === 'solo') {
      state.winner = cleared ? 0 : null;
    } else {
      const lead = state.pairs[0] - state.pairs[1] || state.misses[1] - state.misses[0];
      state.winner = lead === 0 ? state.lastPair : Number(lead < 0);
    }
    state.phase = state.winner === 0 ? 'win' : 'loss';
    emit(state.phase);
  }

  function reveal(index) {
    const card = state.deck[index];
    if (!Number.isInteger(index) || !card || state.phase !== 'playing' || state.preview > 0 ||
        state.pending || card.owner !== null || state.picks.includes(index)) return false;
    state.activeCard = index;
    state.picks.push(index);
    emit('flip', { index, symbol: card.symbol });
    if (state.picks.length === 2) {
      const other = state.deck[state.picks[0]];
      const match = other.symbol === card.symbol;
      state.pending = { match, time: match ? RULES.matchTime : RULES.missTime };
    }
    return true;
  }

  function resolvePair() {
    const { picks, pending, turn } = state;
    state.pending = null;
    state.picks = [];
    if (pending.match) {
      for (const index of picks) state.deck[index].owner = turn;
      state.streak++;
      const points = RULES.pointsPerPair + Math.min(state.streak - 1, RULES.maximumComboBonus) * RULES.pointsPerCombo;
      state.scores[turn] += points;
      state.pairs[turn]++;
      state.lastPair = turn;
      emit('match', { picks, points, streak: state.streak, turn });
      if (state.pairs[0] + state.pairs[1] === LEVELS[state.level].pairs) finish(true);
    } else {
      state.misses[turn]++;
      state.streak = 0;
      if (state.mode === 'duel') state.turn = 1 - turn;
      emit('miss', { picks, turn });
    }
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    if (state.preview > 0) {
      state.preview = Math.max(0, state.preview - dt);
      if (state.preview === 0) emit('ready');
    } else {
      const finalMatch = state.pending?.match && state.pairs[0] === LEVELS[state.level].pairs - 1;
      if (state.mode === 'solo' && !finalMatch) {
        state.seconds = Math.max(0, state.seconds - dt);
        if (state.seconds === 0) finish(false);
      }
      if (state.phase === 'playing' && state.pending) {
        state.pending.time -= dt;
        if (state.pending.time <= 0) resolvePair();
      }
    }

    for (const [index, card] of state.deck.entries()) {
      const direction = state.preview > 0 || card.owner !== null || state.picks.includes(index) ? 1 : -1;
      card.flip = Math.max(0, Math.min(1, card.flip + direction * dt / RULES.flipTime));
    }
  }

  function action(input) {
    const type = typeof input === 'string' ? input : input?.type ?? input?.action;
    switch (type) {
      case 'start': return start(input?.level, input?.mode);
      case 'restart': return start();
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        return state.level < LEVELS.length - 1 && start(state.level + 1);
      case 'select_stage':
        if (state.phase !== 'ready' || !Number.isInteger(input.level) || !LEVELS[input.level]) return false;
        state.level = input.level;
        return true;
      case 'select_mode':
        if (state.phase !== 'ready' || !['duel', 'solo'].includes(input.mode)) return false;
        state.mode = input.mode;
        return true;
      case 'flip':
      case 'reveal':
        return reveal(input?.index ?? state.activeCard);
      case 'menu':
        Object.assign(state, { phase: 'ready', deck: [], winner: null, scores: [0, 0], pairs: [0, 0], misses: [0, 0],
          tick: 0, preview: 0, seconds: 0, turn: 0, activeCard: 0, pending: null, picks: [], streak: 0, lastPair: null });
        return true;
      default: return false;
    }
  }

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: state.phase,
      result: ['win', 'loss'].includes(state.phase) ? state.phase : null,
    };
  }

  function getStats() {
    return { score: state.scores[0], opponentScore: state.scores[1], level: state.level + 1, tick: state.tick,
      pairs: state.pairs[0], opponentPairs: state.pairs[1], combo: state.streak, turn: state.turn + 1,
      seconds: Math.ceil(state.seconds) };
  }

  return { state, action, update, getState, getStats };
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  };
  const fresh = (mode = 'duel') => {
    const game = createGame({ random: () => 0.42 });
    game.action({ type: 'start', mode });
    game.update(LEVELS[0].preview);
    return game;
  };
  const partner = (deck, i) => deck.findIndex((card, j) => j !== i && card.symbol === deck[i].symbol);
  const flip = (game, index) => game.action({ type: 'flip', index });
  check('deck', 'Each stage contains exactly two cards for each symbol.', () => LEVELS.every((level, i) => {
    const game = createGame();
    game.action({ type: 'start', level: i });
    const { deck } = game.state;
    return deck.length === level.pairs * 2 && deck.every((card) => deck.filter((other) => other.symbol === card.symbol).length === 2);
  }));
  check('preview', 'Cards cannot be selected during the opening preview.', () => {
    const game = createGame();
    return game.getState().phase === 'ready' && game.action('start') && !flip(game, 0);
  });
  check('match', 'A pair scores once and the same player retains the turn.', () => {
    const game = fresh();
    flip(game, 0);
    if (flip(game, 0)) return false;
    flip(game, partner(game.state.deck, 0));
    game.update(RULES.matchTime);
    return game.state.turn === 0 && game.getStats().score === RULES.pointsPerPair && !flip(game, 0);
  });
  check('handoff', 'A mismatch locks a third flip and passes the turn after the reveal.', () => {
    const game = fresh();
    const different = game.state.deck.findIndex((card) => card.symbol !== game.state.deck[0].symbol);
    flip(game, 0);
    flip(game, different);
    if (flip(game, partner(game.state.deck, 0))) return false;
    game.update(RULES.missTime);
    return game.state.turn === 1 && game.state.picks.length === 0 && game.state.misses[0] === 1;
  });
  check('clock', 'Reads and paused frames never advance tick. A solo timeout produces a loss.', () => {
    const game = fresh('solo');
    const { tick, seconds } = game.getStats();
    game.action('pause');
    game.update(1);
    if (game.getStats().tick !== tick || game.getStats().seconds !== seconds) return false;
    game.action('resume');
    game.update(seconds);
    return game.getStats().tick === tick + 1 && game.getState().result === 'loss';
  });
  check('finish', 'Clearing a solo board wins. Advancing starts a clean stage.', () => {
    const game = fresh('solo');
    game.state.deck.forEach((card, i) => {
      if (card.owner !== null) return;
      flip(game, i);
      flip(game, partner(game.state.deck, i));
      game.update(RULES.matchTime);
    });
    return game.getState().result === 'win' && game.action('next_level') &&
      game.getState().phase === 'playing' && game.getStats().level === 2 && game.getStats().score === 0;
  });
  check('tiebreak', 'An exact tie in pairs and misses goes to the player who found the final pair.', () => {
    const game = fresh();
    game.action({ type: 'start', level: 1 });
    game.update(LEVELS[1].preview);
    const playPair = () => {
      const i = game.state.deck.findIndex((card) => card.owner === null);
      flip(game, i);
      flip(game, partner(game.state.deck, i));
      game.update(RULES.matchTime);
    };
    const missPair = () => {
      const i = game.state.deck.findIndex((card) => card.owner === null);
      const j = game.state.deck.findIndex((card) => card.owner === null && card.symbol !== game.state.deck[i].symbol);
      flip(game, i);
      flip(game, j);
      game.update(RULES.missTime);
    };
    playPair();
    missPair();
    playPair();
    playPair();
    playPair();
    missPair();
    playPair();
    playPair();
    return game.getStats().pairs === 3 && game.getStats().opponentPairs === 3 && game.getState().result === 'win';
  });
  return results;
}
