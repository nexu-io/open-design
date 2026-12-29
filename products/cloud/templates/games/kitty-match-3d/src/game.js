import { STAGES, PIECES, TRIPLET, CHAIN_SECONDS, MATCH_POINTS, MAX_STREAK } from './config.js';

export function collectable(piece, pieces) {
  return !piece.taken && !pieces.some((other) => !other.taken &&
    other.row === piece.row && other.col === piece.col && other.depth > piece.depth);
}

export function buildStage(level) {
  const stage = STAGES[level];
  const columns = stage.rows.flatMap((row, y) => [...row].map((height, x) => ({
    row: y, col: x, depth: Number(height) - 1,
  })));
  // Interleave pairs of triplets so a full solution fits even in the smallest dock.
  const sequence = [];
  for (let i = 0; i < stage.groups.length; i += 2) {
    const pair = [...stage.groups.slice(i, i + 2)];
    for (let n = 0; n < TRIPLET; n++) sequence.push(...pair);
  }

  let seed = 1297 + level * 733;
  return sequence.map((type, id) => {
    const available = columns.filter((column) => column.depth >= 0);
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const column = available[seed % available.length];
    const piece = { ...column, id, type, taken: false };
    column.depth--;
    return piece;
  });
}

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = Math.min(STAGES.length - 1, Math.max(0, level));
    this.stage = STAGES[this.level];
    this.phase = phase;
    this.pieces = buildStage(this.level);
    this.dock = [];
    this.score = 0;
    this.streak = 0;
    this.matches = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.lastMatch = -Infinity;
    this.undoLeft = 1;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  pick(id) {
    if (this.phase !== 'playing') return null;
    const piece = this.pieces[id];
    if (!piece || piece.taken) return null;
    if (!collectable(piece, this.pieces)) return { kind: 'blocked', piece };

    piece.taken = true;
    const last = this.dock.findLastIndex((entry) => entry.type === piece.type);
    const slot = last < 0 ? this.dock.length : last + 1;
    this.dock.splice(slot, 0, piece);
    this.lastPick = piece;
    const group = this.dock.filter((entry) => entry.type === piece.type);
    if (group.length === TRIPLET) {
      this.dock = this.dock.filter((entry) => entry.type !== piece.type);
      this.lastPick = null;
      this.streak = this.elapsed - this.lastMatch < CHAIN_SECONDS ?
        Math.min(MAX_STREAK, this.streak + 1) : 1;
      this.lastMatch = this.elapsed;
      const points = MATCH_POINTS * this.streak;
      this.score += points;
      this.matches++;
      if (this.matches * TRIPLET === this.pieces.length) this.phase = 'victory';
      return { kind: 'match', piece, slot, points, streak: this.streak };
    }

    if (this.dock.length === this.stage.capacity) this.phase = 'gameover';
    return { kind: 'pick', piece, slot };
  }

  undo() {
    if (this.phase !== 'playing' || !this.undoLeft || !this.lastPick || !this.dock.includes(this.lastPick)) return null;
    const piece = this.lastPick;
    this.dock.splice(this.dock.indexOf(piece), 1);
    piece.taken = false;
    this.lastPick = null;
    this.undoLeft--;
    return { kind: 'undo', piece };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, matches: this.matches,
      remaining: this.pieces.length - this.matches * TRIPLET, dock: this.dock.length,
      streak: this.elapsed - this.lastMatch < CHAIN_SECONDS ? this.streak : 0,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('stageCatalog', 'Ten filled layouts use known figures and whole triplets.', () =>
    STAGES.length === 10 && STAGES.every((stage, level) => {
      const pieces = buildStage(level);
      return pieces.length === stage.rows.join('').split('').reduce((sum, digit) => sum + Number(digit), 0) &&
        pieces.every((piece) => PIECES[piece.type]);
    }));
  check('stackRules', 'A covered piece stays put until the pieces above it are collected.', () => {
    const game = new Game();
    game.load(0);
    const bottom = game.pieces.find((piece) => !collectable(piece, game.pieces));
    const top = game.pieces.find((piece) => piece.row === bottom.row && piece.col === bottom.col &&
      collectable(piece, game.pieces));
    return game.pick(bottom.id)?.kind === 'blocked' && game.pick(top.id)?.kind === 'pick' &&
      collectable(bottom, game.pieces);
  });
  check('tripletAndCombo', 'A triplet clears its slots and a quick second match doubles its score.', () => {
    const game = new Game();
    game.load(0);
    for (let id = 0; id < 6; id++) game.pick(id);
    return game.matches === 2 && game.streak === 2 && game.score === MATCH_POINTS * 3 && !game.dock.length;
  });
  check('dockOverflow', 'An unmatched full dock ends the run.', () => {
    const game = new Game();
    game.load(0);
    while (game.phase === 'playing') {
      const piece = game.pieces.find((entry) => collectable(entry, game.pieces) &&
        game.dock.filter((held) => held.type === entry.type).length < 2);
      if (!piece) break;
      game.pick(piece.id);
    }
    return game.phase === 'gameover' && game.dock.length === game.stage.capacity && game.matches === 0;
  });
  check('undo', 'Undo returns the last piece and can only be used once per stage.', () => {
    const game = new Game();
    game.load(0);
    game.pick(0);
    return game.undo()?.piece.id === 0 && game.undo() === null && !game.dock.length && !game.pieces[0].taken;
  });
  check('simulationClock', 'Reading stats and stepping a paused game leave ticks alone.', () => {
    const game = new Game();
    game.step(.016);
    if (game.stats().tick !== 0) return false;
    game.load(0);
    game.step(.016);
    game.phase = 'paused';
    game.step(.016);
    return game.stats().tick === 1 && game.stats().tick === 1;
  });
  check('allStagesPlayable', 'Every stage clears through legal moves without filling the dock.', () =>
    STAGES.every((stage, level) => {
      const game = new Game();
      game.load(level);
      return game.pieces.every((piece) => ['pick', 'match'].includes(game.pick(piece.id)?.kind)) &&
        game.phase === 'victory' && game.matches === stage.groups.length && !game.dock.length;
    }));
  return checks;
}
