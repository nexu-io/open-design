import { LEVELS, RANKS, RULES } from "./config.js";

export function buildLevel(level) {
  const cells = new Map();
  const blanks = new Set(level.blanks.trim().split(/\s+/u));
  let cols = 0;
  let rows = 0;
  const words = level.words.map(([phrase, x, y, direction], word) =>
    [...phrase].map((char, offset) => {
      const col = x + (direction === "H" ? offset : 0);
      const row = y + (direction === "V" ? offset : 0);
      const id = `${col},${row}`;
      if (!cells.has(id)) cells.set(id, { id, col, row, char, blank: blanks.has(id), words: [] });
      const cell = cells.get(id);
      if (cell.char !== char) throw new Error(`Conflicting characters at ${id}`);
      cell.words.push(word);
      cols = Math.max(cols, col + 1);
      rows = Math.max(rows, row + 1);
      return id;
    })
  );
  for (const id of blanks) if (!cells.has(id)) throw new Error(`Blank outside the board at ${id}`);
  const tiles = [...cells.values()].sort((a, b) => a.row - b.row || a.col - b.col);
  return { ...level, cells, words, tiles, cols, rows, blanks: tiles.filter(cell => cell.blank) };
}

export const BOARDS = LEVELS.map(buildLevel);
export function rankFor(clears) {
  return RANKS[[0, 2, 4, 7, BOARDS.length].findLastIndex(threshold => clears >= threshold)];
}

export function createGame(random = Math.random) {
  let state = { phase: "title", level: 0, score: 0, tick: 0 };
  const selectStage = level => Number.isInteger(level) && BOARDS[level] ? level : state.level;

  function start(level = state.level) {
    level = selectStage(level);
    const board = BOARDS[level];
    const bank = [...new Set([...board.blanks.map(cell => cell.char), ...board.decoys.split(" ")])];
    for (let i = bank.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [bank[i], bank[j]] = [bank[j], bank[i]];
    }
    state = {
      phase: "playing", level, board, bank, selected: board.blanks[0].id,
      filled: new Set(), complete: new Set(), score: 0, combo: 0,
      mistakes: 0, hints: RULES.hints, tick: 0, seconds: 0,
    };
    return { type: "start" };
  }

  function available(char) {
    const matching = state.board.blanks.filter(cell => cell.char === char);
    return matching.length === 0 || matching.some(cell => !state.filled.has(cell.id));
  }

  function place(char, hinted = false) {
    const cell = state.board.cells.get(state.selected);
    if (!cell || typeof char !== "string" || !state.bank.includes(char) || !available(char)) return null;
    if (char !== cell.char) {
      state.combo = 0;
      state.mistakes++;
      if (state.mistakes >= RULES.mistakes) state.phase = "gameover";
      return { type: "wrong", id: cell.id, ended: state.phase === "gameover" };
    }
    state.filled.add(cell.id);
    const completed = cell.words.filter(index =>
      state.board.words[index].every(id => !state.board.cells.get(id).blank || state.filled.has(id))
    );
    completed.forEach(index => state.complete.add(index));
    const points = hinted ? 0 : RULES.tileScore + RULES.comboStep * Math.min(8, state.combo++) + completed.length * RULES.phraseScore;
    state.score += points;
    const remaining = state.board.blanks.filter(tile => !state.filled.has(tile.id));
    const sharedWord = remaining.find(tile => tile.words.some(word => cell.words.includes(word)));
    state.selected = sharedWord?.id ?? remaining[0]?.id ?? null;
    if (!remaining.length) {
      state.phase = "victory";
      state.score += (RULES.mistakes - state.mistakes) * RULES.clearScore;
    }
    return { type: "right", id: cell.id, points, completed, combo: state.combo, hinted, ended: !remaining.length };
  }

  return {
    get state() { return state; },
    available,
    step(dt) {
      if (state.phase === "playing") {
        state.tick++;
        state.seconds += dt;
      }
    },
    act(type, payload) {
      if (type === "start" || type === "restart") return start(type === "start" ? selectStage(payload) : state.level);
      if (type === "stage" && state.phase === "title") {
        state.level = selectStage(payload);
        return { type };
      }
      if (type === "title") {
        state = { phase: "title", level: state.level, score: 0, tick: 0 };
        return { type };
      }
      if (type === "pause" && state.phase === "playing") {
        state.phase = "paused";
        return { type };
      }
      if (type === "resume" && state.phase === "paused") {
        state.phase = "playing";
        return { type };
      }
      if (type === "next_level" && state.phase === "victory" && state.level < BOARDS.length - 1) return start(state.level + 1);
      if (state.phase !== "playing") return null;
      if (type === "select" && state.board.cells.get(payload)?.blank && !state.filled.has(payload)) {
        state.selected = payload;
        return { type };
      }
      if (type === "choose") return place(payload);
      if (type === "hint" && state.hints > 0 && state.selected) {
        state.hints--;
        state.combo = 0;
        return place(state.board.cells.get(state.selected).char, true);
      }
      return null;
    },
  };
}
