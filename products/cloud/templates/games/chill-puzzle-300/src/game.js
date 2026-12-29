import { DIRECTIONS, LEVELS, RULES } from "./config.js";

export function createBoard({ rows }) {
  const pieces = new Map();
  rows.forEach((row, y) => {
    [...row].forEach((arrow, x) => {
      if (DIRECTIONS[arrow]) pieces.set(y * rows[0].length + x, { x, y, arrow });
    });
  });
  return { width: rows[0].length, height: rows.length, pieces };
}

export function firstBlocker(board, piece) {
  const { dx, dy } = DIRECTIONS[piece.arrow];
  let x = piece.x + dx;
  let y = piece.y + dy;
  while (x >= 0 && y >= 0 && x < board.width && y < board.height) {
    const blocker = board.pieces.get(y * board.width + x);
    if (blocker) return blocker;
    x += dx;
    y += dy;
  }
  return null;
}

export class Game {
  constructor() {
    this.level = 0;
    this.mode = "relax";
    this.tick = 0;
    this.reset("title");
  }

  reset(phase) {
    this.phase = phase;
    this.board = createBoard(LEVELS[this.level]);
    this.total = this.board.pieces.size;
    this.score = 0;
    this.combo = 0;
    this.moves = 0;
    this.misses = 0;
    this.elapsed = 0;
    this.hint = null;
    this.cursor = null;
  }

  select(level, mode) {
    if (validLevel(level)) this.level = level;
    if (mode === "relax" || mode === "focus") this.mode = mode;
  }

  step(dt) {
    if (this.phase !== "playing") return;
    this.tick += 1;
    this.elapsed += dt;
    if (this.hint && this.elapsed >= this.hint.until) this.hint = null;
  }

  pieceAt(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return undefined;
    if (x < 0 || y < 0 || x >= this.board.width || y >= this.board.height) return undefined;
    return this.board.pieces.get(y * this.board.width + x);
  }

  tap(x, y) {
    if (this.phase !== "playing") return null;
    const piece = this.pieceAt(x, y);
    if (!piece) return null;

    this.cursor = piece;
    const blocker = firstBlocker(this.board, piece);
    if (blocker) {
      this.combo = 0;
      this.misses += 1;
      if (this.mode === "focus" && this.lives === 0) this.phase = "gameover";
      return { type: "blocked", piece, blocker };
    }

    this.board.pieces.delete(y * this.board.width + x);
    if (this.hint?.piece === piece) this.hint = null;
    this.moves += 1;
    this.combo += 1;
    const points = RULES.basePoints + Math.min(this.combo - 1, RULES.maxChainBonus) * RULES.chainPoints;
    this.score += points;
    if (this.board.pieces.size === 0) this.phase = "victory";
    return { type: "clear", piece, points, combo: this.combo };
  }

  showHint() {
    if (this.phase !== "playing") return null;
    const piece = [...this.board.pieces.values()].find((candidate) => !firstBlocker(this.board, candidate));
    if (!piece) return null;
    this.hint = { piece, until: this.elapsed + RULES.hintDuration };
    return { type: "hint", piece };
  }

  get lives() {
    return Math.max(0, RULES.focusLives - this.misses);
  }

  action(type, data = {}) {
    switch (type) {
      case "start":
        this.select(data.level, data.mode);
        this.reset("playing");
        break;
      case "restart":
        this.reset("playing");
        break;
      case "pause":
        if (this.phase !== "playing") return null;
        this.phase = "paused";
        break;
      case "resume":
        if (this.phase !== "paused") return null;
        this.phase = "playing";
        break;
      case "next_level":
        if (this.level >= LEVELS.length - 1) return null;
        this.level += 1;
        this.reset("playing");
        break;
      case "title":
        this.reset("title");
        break;
      case "tap":
        return this.tap(data.x, data.y);
      case "hint":
        return this.showHint();
      default:
        return null;
    }

    return { type };
  }

  getState() {
    const phase = { title: "ready", victory: "win", gameover: "loss" }[this.phase] ?? this.phase;
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: this.cursor?.x ?? 0, z: this.cursor?.y ?? 0 } },
      phase,
      result: phase === "win" || phase === "loss" ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score,
      level: this.level + 1,
      tick: this.tick,
      elapsed: this.elapsed,
      moves: this.moves,
      combo: this.combo,
      misses: this.misses,
      remaining: this.board.pieces.size,
      lives: this.lives,
    };
  }
}

function validLevel(level) {
  return Number.isInteger(level) && level >= 0 && level < LEVELS.length;
}

export function runSelfTests() {
  function check(test) {
    try {
      const detail = test(new Game());
      return { pass: Boolean(detail), detail: detail || "Unexpected simulation state." };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  }

  return {
    bridgeState: check((game) => {
      const state = game.getState();
      return state.phase === "ready" && state.result === null && state.players[state.selfId].connected
        && game.getStats().tick === 0 && "Ready state exposes a connected local player and a zero tick.";
    }),
    blockedLane: check((game) => {
      game.action("start");
      return game.tap(2, 1)?.type === "blocked" && game.getStats().remaining === 5 && game.score === 0
        && "A blocked lane keeps every tile on the board and awards no points.";
    }),
    clearAndCombo: check((game) => {
      game.action("start");
      const first = game.tap(2, 2);
      const second = game.tap(2, 1);
      const expected = RULES.basePoints * 2 + Math.min(1, RULES.maxChainBonus) * RULES.chainPoints;
      return first?.type === "clear" && second?.combo === 2 && game.score === expected
        && game.getState().players["player-1"].z === 1 && "Removing a blocker opens its lane and builds the combo.";
    }),
    pausedClock: check((game) => {
      game.action("start");
      game.step(0.016);
      game.getStats();
      game.action("pause");
      game.step(0.05);
      const paused = game.getStats().tick === 1 && game.getState().phase === "paused";
      game.action("resume");
      game.step(0.016);
      return paused && game.getStats().tick === 2 && "Only playing simulation steps advance the tick.";
    }),
    focusRetry: check((game) => {
      game.action("start", { mode: "focus" });
      for (let attempt = 0; attempt < RULES.focusLives; attempt += 1) game.tap(2, 1);
      const lost = game.getState().result === "loss" && game.lives === 0;
      game.action("restart");
      return lost && game.lives === RULES.focusLives && game.getState().phase === "playing"
        && "Focus ends at the mistake limit and restart resets the attempt.";
    }),
    stageAdvance: check((game) => {
      game.action("start");
      while (game.phase === "playing") {
        const hint = game.showHint();
        if (!hint) return false;
        game.tap(hint.piece.x, hint.piece.y);
      }
      const won = game.getState().result === "win";
      game.action("next_level");
      return won && game.getStats().level === 2 && game.score === 0 && game.getState().phase === "playing"
        && "Clearing the board wins the stage and Next opens a fresh board.";
    }),
    authoredStages: check((game) => {
      const solved = LEVELS.every((level, index) => {
        if (!level.rows.every((row) => row.length === level.rows[0].length && /^[.^>v<]+$/.test(row))) {
          return false;
        }
        game.action("start", { level: index });
        while (game.phase === "playing") {
          const hint = game.showHint();
          if (!hint || game.tap(hint.piece.x, hint.piece.y)?.type !== "clear") return false;
        }
        return game.getState().phase === "win";
      });
      return solved && `All ${LEVELS.length} authored boards are rectangular and solvable.`;
    }),
  };
}
