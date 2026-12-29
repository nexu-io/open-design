import { STAGES, TUNING } from './config.js';

const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };

export class Puzzle {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.elapsed = 0;
    this.title();
  }

  title() {
    this.load(0, 0, 'title');
  }

  load(level, baseScore = 0, phase = 'playing') {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.board = [...this.stage.board];
    this.total = this.board.filter(Boolean).length;
    this.fitted = this.board.filter((part, index) => part === index + 1).length;
    this.rewarded = new Set(this.board.filter((part, index) => part === index + 1));
    this.baseScore = baseScore;
    this.score = baseScore;
    this.moves = 0;
    this.combo = 0;
    this.selected = -1;
    this.focus = -1;
    this.slide = null;
    this.hint = '';
    this.hintTime = 0;
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.hintTime = Math.max(0, this.hintTime - dt);
    if (this.slide) {
      this.slide.time += dt;
      if (this.slide.time >= TUNING.slideTime) this.finishSlide();
    }
  }

  neighbors(from) {
    const { cols, rows } = this.stage;
    if (!Number.isInteger(from) || from < 0 || from >= this.board.length) return [];
    const col = from % cols;
    const row = Math.floor(from / cols);
    const adjacent = [];
    if (col > 0) adjacent.push(from - 1);
    if (col < cols - 1) adjacent.push(from + 1);
    if (row > 0) adjacent.push(from - cols);
    if (row < rows - 1) adjacent.push(from + cols);
    return adjacent;
  }

  holes(from) {
    return this.neighbors(from).filter((index) => this.board[index] === 0);
  }

  activate(index) {
    if (this.phase !== 'playing' || this.slide || !this.neighbors(index).length) return false;
    if (!this.board[index]) {
      return this.selected >= 0 && this.move(this.selected, index);
    }
    if (this.selected === index) {
      this.selected = -1;
      return true;
    }
    const holes = this.holes(index);
    if (holes.length === 1) return this.move(index, holes[0]);
    this.selected = index;
    if (!holes.length) return this.blocked(index);
    this.emit({ type: 'select' });
    return true;
  }

  blocked(from) {
    this.hint = 'Slide into an empty socket beside the piece.';
    this.hintTime = 2.1;
    this.emit({ type: 'blocked', from });
    return false;
  }

  move(from, to) {
    if (this.phase !== 'playing' || this.slide) return false;
    if (!this.board[from] || !this.holes(from).includes(to)) return this.blocked(from);
    const part = this.board[from];
    this.board[from] = 0;
    this.board[to] = part;
    this.moves++;
    this.selected = -1;
    if (this.focus >= 0) this.focus = to;
    this.hintTime = 0;
    this.slide = { from, to, part, time: 0 };
    this.emit({ type: 'slide', part });
    return true;
  }

  finishSlide() {
    const { from, to, part } = this.slide;
    this.slide = null;
    this.fitted += Number(part === to + 1) - Number(part === from + 1);
    if (part === to + 1) {
      const fresh = !this.rewarded.has(part);
      this.combo = fresh ? this.combo + 1 : 0;
      const points = fresh ? TUNING.fitPoints + (this.combo - 1) * TUNING.comboPoints : 0;
      this.rewarded.add(part);
      this.score += points;
      this.emit({ type: 'fit', to, part, combo: this.combo, points });
    } else {
      this.combo = 0;
    }

    if (this.fitted === this.total) {
      this.score += TUNING.clearPoints + Math.max(0, this.stage.limit - this.moves) * TUNING.spareMovePoints;
      this.phase = 'victory';
      this.emit({ type: 'victory' });
    } else if (this.moves >= this.stage.limit) {
      this.phase = 'gameover';
      this.emit({ type: 'gameover' });
    }
  }

  action(action) {
    const { type, level, from, to, index } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start': return this.load(level ?? this.level);
      case 'restart': return this.load(this.level, this.baseScore);
      case 'title': this.title(); return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.load(this.level + 1, this.score);
      case 'tap':
      case 'select': return this.activate(index);
      case 'move': return this.move(from, to);
      default: return false;
    }
  }

  state() {
    const phase = phaseNames[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, moves: this.moves,
      remaining: this.stage.limit - this.moves, fitted: this.fitted, parts: this.total,
      combo: this.combo, elapsed: this.elapsed,
    };
  }
}

// Each pair records the source and destination cell indices in hexadecimal.
const solutions = [
  '1031',
  '3403104154',
  '542512413403104154',
  '21528536431401306376',
  '457487584574673643140130637687',
  '1421524574673643748758457467360310215285',
  '120140549589ba7b3723125165a69a596598a9baa6',
  '150140546526120140549589480410516576b7ab6a76b7',
  'a6ba7b37231251652612014054152162a6ba7befaebafbb7abea',
  '10216276b7abeade9d591521625695a9ba7b67564584985915213273b7fbefaebafb',
];

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try {
      tests[name] = { pass: Boolean(test(new Puzzle())), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  const settle = (puzzle) => {
    const frames = Math.ceil(TUNING.slideTime / TUNING.maxFrame) + 1;
    for (let i = 0; i < frames; i++) puzzle.step(TUNING.maxFrame);
  };
  const solve = (puzzle, level) => {
    puzzle.load(level);
    const trace = solutions[level];
    for (let i = 0; i < trace.length; i += 2) {
      if (!puzzle.move(parseInt(trace[i], 16), parseInt(trace[i + 1], 16))) return false;
      settle(puzzle);
    }
    return puzzle.state().phase === 'win' && puzzle.moves === puzzle.stage.par;
  };

  check('bridgeState', 'Ready state includes the connected local player and numeric stats.', (puzzle) => {
    const state = puzzle.state();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected
      && Object.values(puzzle.stats()).every(Number.isFinite);
  });
  check('clock', 'Ticks advance only during play; repeated stats reads leave time alone.', (puzzle) => {
    puzzle.step(0.02);
    if (puzzle.tick !== 0) return false;
    puzzle.action('start');
    puzzle.step(0.02);
    puzzle.action('pause');
    puzzle.step(0.02);
    if (puzzle.stats().tick !== 1 || puzzle.stats().tick !== 1) return false;
    puzzle.action('resume');
    puzzle.step(0.02);
    return puzzle.tick === 2;
  });
  check('legalSlides', 'Occupied, diagonal and edge-wrap moves are rejected; a neighboring tap slides.', (puzzle) => {
    puzzle.action('start');
    return !puzzle.move(1, 3) && !puzzle.move(3, 0) && !puzzle.move(2, 1)
      && puzzle.action({ type: 'tap', index: 1 }) && puzzle.moves === 1 && puzzle.board[0] === 1;
  });
  check('twoOpenSockets', 'A part with two adjacent open sockets can be selected then placed.', (puzzle) => {
    puzzle.load(6);
    return puzzle.activate(6) && puzzle.selected === 6 && puzzle.activate(2) && puzzle.board[2] === 9;
  });
  check('allStages', 'All ten authored layouts clear on their recorded par routes.', (puzzle) =>
    STAGES.length === solutions.length && STAGES.every((stage, level) =>
      stage.board.length === stage.cols * stage.rows && solve(puzzle, level)));
  check('progression', 'Victory advances the stage and banks the score; retry resets the current round.', (puzzle) => {
    if (!solve(puzzle, 0)) return false;
    const score = puzzle.score;
    return score > 0 && puzzle.action('next_level') && puzzle.level === 1
      && puzzle.move(3, 4) && puzzle.action('restart') && puzzle.moves === 0 && puzzle.score === score;
  });
  check('lossAndRetry', 'Exhausting the move allowance ends the round and restart rebuilds it.', (puzzle) => {
    puzzle.action('start');
    for (let i = 0; i < puzzle.stage.limit; i++) {
      if (!puzzle.move(i % 2 ? 0 : 1, i % 2 ? 1 : 0)) return false;
      settle(puzzle);
    }
    return puzzle.state().result === 'loss' && puzzle.action('restart')
      && puzzle.state().phase === 'playing' && puzzle.score === 0 && puzzle.moves === 0;
  });
  return tests;
}
