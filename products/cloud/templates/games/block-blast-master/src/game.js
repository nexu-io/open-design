import { ENDLESS, PALETTES, RULES, SHAPES, SIZE, STAGES } from "./config.js";

const emptyBoard = () => Array.from({ length: SIZE }, () => Array(SIZE).fill(0));

function randomStream(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export class Puzzle {
  constructor() {
    this.reset(0, 1, "ready");
  }

  reset(level, seed, phase = "playing") {
    this.level = level;
    this.stage = STAGES[level] ?? ENDLESS;
    this.phase = phase;
    this.random = randomStream(seed);
    this.bag = [];
    this.board = emptyBoard();
    this.score = this.lines = this.combo = this.bestCombo = this.moves = this.tick = 0;
    this.time = 0;
    this.stage.rows.forEach((row, y) => {
      [...row].forEach((cell, x) => {
        if (cell === "#") this.board[y][x] = (x + 2 * y + level) % 7 < 4 ? 1 : 2 + (x + y) % 3;
      });
    });
    this.deal(this.stage.opening);
  }

  nextShape() {
    if (!this.bag.length) {
      this.bag = this.stage.pool.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const other = Math.floor(this.random() * (i + 1));
        [this.bag[i], this.bag[other]] = [this.bag[other], this.bag[i]];
      }
    }
    return this.bag.pop();
  }

  deal(opening = []) {
    this.hand = Array.from({ length: RULES.handSize }, (_, i) => ({
      ...SHAPES[opening[i] ?? this.nextShape()],
      color: 1 + (this.moves + i + Math.max(this.level, 0)) % PALETTES.length,
    }));
  }

  update(dt) {
    if (this.phase !== "playing") return;
    this.tick++;
    this.time += dt;
  }

  fits(piece, x, y) {
    return Boolean(piece) && Number.isInteger(x) && Number.isInteger(y)
      && x >= 0 && y >= 0 && x + piece.width <= SIZE && y + piece.height <= SIZE
      && piece.cells.every(([dx, dy]) => this.board[y + dy][x + dx] === 0);
  }

  hasMove() {
    return this.hand.some(piece => {
      if (!piece) return false;
      for (let y = 0; y <= SIZE - piece.height; y++) {
        for (let x = 0; x <= SIZE - piece.width; x++) {
          if (this.fits(piece, x, y)) return true;
        }
      }
      return false;
    });
  }

  place(slot, x, y) {
    if (this.phase !== "playing" || !Number.isInteger(slot)) return null;
    const piece = this.hand[slot];
    if (!this.fits(piece, x, y)) return null;

    const placed = piece.cells.map(([dx, dy]) => ({ x: x + dx, y: y + dy, color: piece.color }));
    for (const block of placed) this.board[block.y][block.x] = block.color;

    const rows = [];
    const cols = [];
    for (let i = 0; i < SIZE; i++) {
      if (this.board[i].every(Boolean)) rows.push(i);
      if (this.board.every(row => row[i])) cols.push(i);
    }

    const cleared = [];
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        if (rows.includes(row) || cols.includes(col)) {
          cleared.push({ x: col, y: row, color: this.board[row][col] });
          this.board[row][col] = 0;
        }
      }
    }

    const count = rows.length + cols.length;
    this.combo = count ? this.combo + 1 : 0;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = placed.length * RULES.pointsPerBlock + (count
      ? RULES.pointsPerLine * count + RULES.extraLineBonus * (count - 1) + RULES.comboBonus * (this.combo - 1)
      : 0);
    this.score += points;
    this.lines += count;
    this.moves++;
    this.hand[slot] = null;
    if (this.hand.every(piece => !piece)) this.deal();

    if (this.stage.goal && this.lines >= this.stage.goal) this.phase = "win";
    else if (!this.hasMove()) this.phase = "loss";
    return { placed, cleared, rows, cols, count, points, combo: this.combo };
  }
}

export function runSelfTests() {
  const check = (name, detail, test) => {
    try { return [name, { pass: Boolean(test()), detail }]; }
    catch (error) { return [name, { pass: false, detail: String(error) }]; }
  };
  const sandbox = () => {
    const game = new Puzzle();
    game.reset(-1, 19);
    game.hand = Array.from({ length: 3 }, () => ({ ...SHAPES.dot, color: 1 }));
    return game;
  };

  return Object.fromEntries([
    check("placement", "Valid cells score once. Collisions, off-board drops and spent slots change nothing.", () => {
      const game = sandbox();
      return game.place(0, 0, 0)?.points === 5 && !game.place(0, 1, 0)
        && !game.place(1, 0, 0) && !game.place(1, SIZE, 0) && game.moves === 1 && game.score === 5;
    }),
    check("crossClear", "A single drop clears both axes and counts their intersection once.", () => {
      const game = sandbox();
      for (let i = 1; i < SIZE; i++) game.board[0][i] = game.board[i][0] = 2;
      const outcome = game.place(0, 0, 0);
      return outcome.count === 2 && outcome.cleared.length === 15 && !game.board.flat().some(Boolean);
    }),
    check("combo", "Consecutive line clears increase the award and a quiet drop resets the combo.", () => {
      const game = sandbox();
      game.board[6].fill(1, 1);
      game.board[7].fill(1, 1);
      const first = game.place(0, 0, 6);
      const second = game.place(1, 0, 7);
      game.place(2, 0, 0);
      return first.combo === 1 && second.combo === 2 && second.points > first.points && game.combo === 0;
    }),
    check("handRefill", "A fresh hand arrives only after all three shapes are placed.", () => {
      const game = sandbox();
      game.place(1, 0, 0);
      game.place(0, 1, 0);
      if (game.hand.filter(Boolean).length !== 1) return false;
      game.place(2, 2, 0);
      return game.hand.length === 3 && game.hand.every(Boolean);
    }),
    check("stageWin", "The opening has a winning drop and every stage starts with a legal move.", () => {
      const game = new Puzzle();
      game.reset(0, 1);
      game.place(0, 3, 7);
      return game.phase === "win" && STAGES.every((stage, i) => {
        game.reset(i, i + 1);
        return stage.rows.length === SIZE && stage.rows.every(row => row.length === SIZE) && game.hasMove();
      });
    }),
    check("blockedHand", "The game ends when none of the remaining pieces fits.", () => {
      const game = sandbox();
      game.board = game.board.map((row, y) => row.map((_, x) => (x + y) % 2));
      game.hand[1] = game.hand[2] = SHAPES.duo;
      return Boolean(game.place(0, 0, 0)) && game.phase === "loss";
    }),
    check("clock", "The simulation clock runs during play and stays still while paused.", () => {
      const game = sandbox();
      game.update(1 / 60);
      game.phase = "paused";
      game.update(1 / 60);
      return game.tick === 1 && game.time === 1 / 60;
    }),
  ]);
}
