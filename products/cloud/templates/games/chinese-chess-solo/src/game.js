const XiangqiGame = (() => {
  const { levels, value, aiDelay } = XiangqiConfig;
  const RED = 1, BLACK = -1, SIZE = 90, MATE = 100000;
  const xy = (x, y) => y * 9 + x;
  const palace = (x, y, side) => x >= 3 && x <= 5 && (side === RED ? y >= 7 : y <= 2);
  const home = (y, side) => side === RED ? y >= 5 : y <= 4;
  const orthogonal = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const diagonal = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
  const horse = [[1,-2],[2,-1],[2,1],[1,2],[-1,2],[-2,1],[-2,-1],[-1,-2]];

  function parse(position) {
    return position.split('/').flatMap(rank => [...rank].flatMap(char => {
      if (/^[1-9]$/.test(char)) return Array(Number(char)).fill(null);
      const type = char.toLowerCase();
      return { type, side: char === type ? BLACK : RED };
    }));
  }

  function targets(board, from, visit) {
    const { type, side } = board[from];
    const x = from % 9, y = Math.floor(from / 9);
    const trySquare = (dx, dy, allowed = true) => {
      const tx = x + dx, ty = y + dy;
      if (!allowed || tx < 0 || tx > 8 || ty < 0 || ty > 9) return false;
      const to = xy(tx, ty);
      return board[to]?.side !== side && visit(to);
    };
    if (type === 'r' || type === 'c' || type === 'k') {
      for (const [dx, dy] of orthogonal) {
        let screened = false;
        for (let tx = x + dx, ty = y + dy; tx >= 0 && tx < 9 && ty >= 0 && ty < 10; tx += dx, ty += dy) {
          const to = xy(tx, ty), piece = board[to];
          if (type === 'k') {
            const step = Math.abs(tx - x) + Math.abs(ty - y) === 1 && palace(tx, ty, side);
            const flying = dx === 0 && piece?.type === 'k';
            if ((step || flying) && piece?.side !== side && visit(to)) return true;
            if (piece || dx !== 0) break;
          } else if (type === 'r') {
            if (piece?.side !== side && visit(to)) return true;
            if (piece) break;
          } else if (screened) {
            if (!piece) continue;
            if (piece.side !== side && visit(to)) return true;
            break;
          } else if (piece) {
            screened = true;
          } else if (visit(to)) return true;
        }
      }
      return false;
    }
    if (type === 'p') {
      return trySquare(0, -side) || (!home(y, side) && (trySquare(-1, 0) || trySquare(1, 0)));
    }
    if (type === 'h') {
      return horse.some(([dx, dy]) => {
        const leg = xy(x + (Math.abs(dx) === 2 ? Math.sign(dx) : 0), y + (Math.abs(dy) === 2 ? Math.sign(dy) : 0));
        return trySquare(dx, dy, !board[leg]);
      });
    }
    return diagonal.some(([dx, dy]) => type === 'a'
      ? trySquare(dx, dy, palace(x + dx, y + dy, side))
      : trySquare(dx * 2, dy * 2, home(y + dy * 2, side) && !board[xy(x + dx, y + dy)]));
  }

  function inCheck(board, side) {
    const king = board.findIndex(piece => piece?.side === side && piece.type === 'k');
    if (king < 0) return true;
    for (let from = 0; from < SIZE; from++) {
      if (board[from]?.side === -side && targets(board, from, to => to === king)) return true;
    }
    return false;
  }

  function make(board, { from, to }) {
    const captured = board[to];
    board[to] = board[from];
    board[from] = null;
    return captured;
  }

  function unmake(board, { from, to }, captured) {
    board[from] = board[to];
    board[to] = captured;
  }

  function legal(board, side, selected = -1, firstOnly = false) {
    const moves = [];
    const start = selected < 0 ? 0 : selected, end = selected < 0 ? SIZE : selected + 1;
    for (let from = start; from < end; from++) {
      if (board[from]?.side !== side) continue;
      if (targets(board, from, to => {
        const move = { from, to, priority: board[to] ? value[board[to].type] * 10 - value[board[from].type] : 0 };
        const captured = make(board, move);
        const safe = !inCheck(board, side);
        unmake(board, move, captured);
        if (safe) moves.push(move);
        return safe && firstOnly;
      })) break;
    }
    return moves;
  }

  function evaluate(board, side) {
    let score = 0;
    for (let i = 0; i < SIZE; i++) {
      const piece = board[i];
      if (!piece) continue;
      const { type, side: owner } = piece;
      const x = i % 9, y = Math.floor(i / 9), progress = owner === RED ? 9 - y : y;
      const center = 4 - Math.abs(4 - x);
      let position = 0;
      if (type === 'p') position = progress * 5 + (progress >= 5 ? 22 + center * 3 : 0);
      if (type === 'h' || type === 'c') position = center * 5 + Math.min(progress, 6) * 3;
      if (type === 'r') position = center * 2 + Math.min(progress, 7) * 3;
      score += (value[type] + position) * owner;
    }
    return score * side;
  }

  function choose(board, side, depth, budget) {
    const moves = legal(board, side).sort((a, b) => b.priority - a.priority);
    let best = moves[0] ?? null, nodes = 0, exhausted = false;
    function search(turn, remaining, alpha, beta, ply) {
      if (++nodes > budget) { exhausted = true; return 0; }
      if (!remaining) {
        if (!legal(board, turn, -1, true).length) return -MATE + ply;
        return evaluate(board, turn);
      }
      const replies = legal(board, turn).sort((a, b) => b.priority - a.priority);
      if (!replies.length) return -MATE + ply;
      for (const move of replies) {
        const capture = make(board, move);
        const score = capture?.type === 'k' ? MATE - ply : -search(-turn, remaining - 1, -beta, -alpha, ply + 1);
        unmake(board, move, capture);
        if (exhausted || score >= beta) return score;
        alpha = Math.max(alpha, score);
      }
      return alpha;
    }
    for (let horizon = 1; best && horizon <= depth; horizon++) {
      let roundBest = best, high = -Infinity;
      moves.sort((a, b) => Number(b === best) - Number(a === best) || b.priority - a.priority);
      for (const move of moves) {
        const captured = make(board, move);
        const score = captured?.type === 'k' ? MATE : -search(-side, horizon - 1, -Infinity, -high, 1);
        unmake(board, move, captured);
        if (exhausted) break;
        if (score > high) { high = score; roundBest = move; }
      }
      if (exhausted) break;
      best = roundBest;
      if (Math.abs(high) > MATE / 2) break;
    }
    return best;
  }

  class Game {
    constructor(level = 0) { this.reset(level); }

    reset(level = this.level, phase = 'title') {
      this.level = level;
      this.phase = phase;
      this.board = parse(levels[level].position);
      this.turn = RED;
      this.selected = -1;
      this.moves = [];
      this.events = [];
      this.score = this.combo = this.captures = this.plies = this.tick = 0;
      this.elapsed = this.wait = 0;
      this.last = null;
      this.checked = inCheck(this.board, RED);
      this.reason = '';
    }

    step(dt) {
      if (this.phase !== 'playing') return;
      this.tick++;
      this.elapsed += dt;
      if (this.turn !== BLACK) return;
      this.wait -= dt;
      if (this.wait > 0) return;
      const { depth, budget } = levels[this.level];
      const move = choose(this.board, BLACK, depth, budget);
      if (move) this.play(move);
      else this.finish('victory', this.checked ? 'Checkmate' : 'Jade has no legal moves');
    }

    tap(square) {
      if (this.phase !== 'playing' || this.turn !== RED || !Number.isInteger(square) || square < 0 || square >= SIZE) return false;
      const move = this.moves.find(({ to }) => to === square);
      if (move) { this.play(move); return true; }
      if (this.board[square]?.side !== RED || square === this.selected) {
        this.selected = -1;
        this.moves = [];
        return false;
      }
      this.selected = square;
      this.moves = legal(this.board, RED, square);
      this.events.push({ type: 'select' });
      return true;
    }

    play(move) {
      const piece = this.board[move.from];
      const captured = make(this.board, move);
      this.last = move;
      this.selected = -1;
      this.moves = [];
      this.plies++;
      this.turn *= -1;
      this.checked = inCheck(this.board, this.turn);
      let points = 0;
      if (piece.side === RED) {
        this.combo = captured ? this.combo + 1 : 0;
        if (captured) {
          this.captures++;
          points = (captured.type === 'k' ? 80 : Math.round(value[captured.type] / 10)) * this.combo;
          this.score += points;
        }
      }
      this.events.push({ type: 'move', move, piece, captured, points, combo: this.combo, check: this.checked });
      if (captured?.type === 'k' || !legal(this.board, this.turn, -1, true).length) {
        this.finish(piece.side === RED ? 'victory' : 'gameover', this.checked ? 'Checkmate' : 'No legal moves');
      }
      if (this.turn === BLACK) this.wait = aiDelay;
    }

    finish(phase, reason) {
      this.phase = phase;
      this.reason = reason;
      if (phase === 'victory') this.score += 250 + this.level * 50;
      this.events.push({ type: phase });
    }
  }

  function selfTests() {
    const set = (board, x, y, type, side = RED) => { board[xy(x, y)] = { type, side }; };
    const allows = (board, from, to) => targets(board, from, square => square === to);
    const cases = [
      ['Stage positions', 'Ten valid positions with a legal opening move for both sides.', () =>
        levels.length === 10 && levels.every(({ position }) => {
          const ranks = position.split('/');
          if (ranks.length !== 10 || ranks.some(rank => parse(rank).length !== 9 || /[^1-9rheakcp]/i.test(rank))) return false;
          const board = parse(position);
          return board.length === SIZE && [RED, BLACK].every(side =>
            board.filter(piece => piece?.type === 'k' && piece.side === side).length === 1 &&
            !inCheck(board, side) && legal(board, side, -1, true).length);
        })],
      ['Cannon screens', 'One screen allows the capture; two screens stop it.', () => {
        const board = Array(SIZE).fill(null);
        set(board, 0, 5, 'c'); set(board, 2, 5, 'p'); set(board, 6, 5, 'r', BLACK);
        const first = allows(board, xy(0, 5), xy(6, 5)) && !allows(board, xy(0, 5), xy(4, 5));
        set(board, 4, 5, 'p');
        return first && !allows(board, xy(0, 5), xy(6, 5));
      }],
      ['Horse and elephant', 'Blocked legs, blocked eyes and the river prevent moves.', () => {
        const board = Array(SIZE).fill(null);
        set(board, 2, 5, 'e'); set(board, 4, 5, 'h'); set(board, 4, 4, 'p'); set(board, 1, 6, 'p');
        return !allows(board, xy(4, 5), xy(5, 3)) && allows(board, xy(4, 5), xy(6, 4)) &&
          !allows(board, xy(2, 5), xy(0, 7)) && !allows(board, xy(2, 5), xy(4, 3)) &&
          allows(board, xy(2, 5), xy(4, 7));
      }],
      ['Facing generals', 'The pinned blocker cannot expose its own general.', () => {
        const board = parse('4k4/9/9/9/4R4/9/9/9/9/4K4');
        return legal(board, RED, xy(4, 4)).every(move => move.to % 9 === 4) && !inCheck(board, RED);
      }],
      ['Palace and river', 'Advisors stay inside the palace and crossed soldiers can move sideways.', () => {
        const board = Array(SIZE).fill(null);
        set(board, 3, 7, 'a'); set(board, 2, 4, 'p'); set(board, 6, 5, 'p');
        return allows(board, xy(3, 7), xy(4, 8)) && !allows(board, xy(3, 7), xy(2, 8)) &&
          allows(board, xy(2, 4), xy(3, 4)) && !allows(board, xy(6, 5), xy(7, 5));
      }],
      ['AI response', 'The offline AI moves a legal jade piece and returns control to red.', () => {
        const game = new Game(9);
        game.reset(9, 'playing');
        game.tap(xy(0, 6)); game.tap(xy(0, 5));
        const replies = legal(game.board, BLACK);
        game.step(aiDelay);
        return game.turn === RED && game.plies === 2 && replies.some(move => move.from === game.last.from && move.to === game.last.to);
      }],
      ['Checkmate and clock', 'The first stage ends in mate and the simulation clock freezes.', () => {
        const game = new Game();
        game.step(.02);
        if (game.tick !== 0) return false;
        game.reset(0, 'playing');
        game.step(.02);
        game.tap(xy(0, 2)); game.tap(xy(0, 0));
        game.step(.02);
        return game.phase === 'victory' && game.reason === 'Checkmate' && game.tick === 1 && game.score > 0;
      }],
    ];
    return Object.fromEntries(cases.map(([name, detail, test]) => {
      try { return [name, { pass: Boolean(test()), detail }]; }
      catch (error) { return [name, { pass: false, detail: error.message }]; }
    }));
  }

  return { Game, parse, selfTests, xy, RED, BLACK };
})();
