import { STAGES, DIRS, RULES, buildBoard, cellId, coords, rotateMask } from './config.js';

const HOST_PHASE = { title: 'ready', victory: 'win', gameover: 'loss' };

export class Game {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.setup(0, 'title');
  }

  setup(index, phase = 'playing') {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.index = index;
    this.phase = phase;
    this.board = buildBoard(STAGES[index]);
    this.source = this.board.findIndex(cell => cell.kind === 'source');
    this.tub = this.board.findIndex(cell => cell.kind === 'tub');
    this.cursor = this.source;
    this.moves = 0;
    this.score = 0;
    this.stars = 0;
    this.fill = 0;
    this.flowTime = 0;
    this.network = null;
    this.reason = '';
    this.events.length = 0;
    return true;
  }

  getState() {
    const [x, z] = coords(this.cursor);
    const phase = HOST_PHASE[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      level: this.index + 1, score: this.score, moves: this.moves, stars: this.stars,
      fill: Math.round(this.fill * 100), tick: this.tick,
    };
  }

  edit(type, id) {
    if (this.phase !== 'playing' || this.network) return false;
    const cell = this.board[id];
    if (type === 'rotate' && cell?.kind === 'pipe') {
      cell.mask = rotateMask(cell.mask);
    } else if (type === 'dig' && cell?.kind === 'sand') {
      cell.kind = 'channel';
      cell.mask = 15;
    } else {
      return false;
    }
    this.cursor = id;
    this.moves++;
    this.events.push({ type, id });
    return true;
  }

  trace() {
    const nodes = [{ id: this.source, from: -1, depth: 0 }];
    const seen = new Set([this.source]);
    let hazard;
    let arrival;
    for (const node of nodes) {
      const { id, depth } = node;
      const cell = this.board[id];
      if (cell.kind === 'drain' || cell.kind === 'brine') {
        hazard ??= node;
        continue;
      }
      if (cell.kind === 'tub') {
        arrival = node;
        continue;
      }
      const [x, y] = coords(id);
      for (const dir of DIRS) {
        if (!(cell.mask & dir.bit)) continue;
        const next = cellId(x + dir.dx, y + dir.dy);
        if (seen.has(next) || !(this.board[next]?.mask & dir.back)) continue;
        seen.add(next);
        nodes.push({ id: next, from: id, depth: depth + 1 });
      }
    }
    return { nodes, hazard, arrival, end: nodes.at(-1).depth * RULES.stepTime };
  }

  release() {
    if (this.phase !== 'playing' || this.network) return false;
    this.network = this.trace();
    this.events.push({ type: 'release', id: this.source });
    return true;
  }

  fail(reason, id) {
    this.phase = 'gameover';
    this.reason = reason;
    this.events.push({ type: 'loss', id });
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.network) return;
    const before = this.flowTime;
    this.flowTime += dt;
    const { hazard, arrival, end } = this.network;
    if (hazard && this.flowTime >= hazard.depth * RULES.stepTime) {
      this.fail(this.board[hazard.id].kind, hazard.id);
      return;
    }
    if (!arrival) {
      if (this.flowTime >= end + RULES.dryTime) this.fail('dry', this.network.nodes.at(-1).id);
      return;
    }
    const arrivesAt = arrival.depth * RULES.stepTime;
    if (before < arrivesAt && this.flowTime >= arrivesAt) {
      this.events.push({ type: 'combo', id: this.tub, count: arrival.depth });
    }
    this.fill = Math.max(0, Math.min(1, (this.flowTime - arrivesAt) / RULES.fillTime));
    if (this.fill === 1 && !hazard) {
      const par = STAGES[this.index].par;
      this.stars = this.moves <= par ? 3 : this.moves <= par + 4 ? 2 : 1;
      this.score = this.stars * 500 + arrival.depth * 25 + Math.max(0, par - this.moves) * 50;
      this.phase = 'victory';
      this.events.push({ type: 'win', id: this.tub, score: this.score });
    }
  }

  dispatch(action) {
    const data = typeof action === 'string' ? { type: action } : action;
    if (!data || typeof data !== 'object') return false;
    switch (data.type ?? data.action) {
      case 'start': return this.setup(data.level === undefined ? this.index : data.level - 1);
      case 'restart': return this.setup(this.index);
      case 'menu': return this.setup(this.index, 'title');
      case 'select_level': return this.phase === 'title' && this.setup(data.level - 1, 'title');
      case 'next_level': return this.phase === 'victory' && this.setup(this.index + 1);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'rotate':
      case 'dig': return this.edit(data.type ?? data.action, cellId(data.x, data.y));
      case 'release': return this.release();
      default: return false;
    }
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  return {
    readyState: check('Host sees a connected player and the ready phase.', () => {
      const { selfId, players, phase, result } = new Game().getState();
      return selfId === 'player-1' && players[selfId].connected && phase === 'ready' && result === null;
    }),
    simClock: check('Reads and paused steps preserve tick. Playing advances it.', () => {
      const game = new Game();
      game.dispatch('start');
      game.step(0.02);
      game.dispatch('pause');
      game.step(0.02);
      return game.getStats().tick === 1 && game.getStats().tick === 1
        && game.dispatch('resume') && game.getState().phase === 'playing';
    }),
    editing: check('Digging opens sand once. A full rotation restores the pipe.', () => {
      const game = new Game();
      game.setup(1);
      const id = cellId(2, 1);
      const mask = game.board[id].mask;
      for (let n = 0; n < 4; n++) if (!game.edit('rotate', id)) return false;
      const sand = cellId(4, 3);
      return game.board[id].mask === mask && game.edit('dig', sand) && !game.edit('dig', sand)
        && game.board[sand].mask === 15 && game.moves === 5;
    }),
    dryRun: check('A closed route loses, and restart clears the flow and score.', () => {
      const game = new Game();
      game.dispatch('start');
      game.release();
      for (let n = 0; n < 60; n++) game.step(0.04);
      return game.getState().result === 'loss' && game.reason === 'dry' && game.dispatch('restart')
        && game.network === null && game.score === 0 && game.getState().result === null;
    }),
    spill: check('Connected red drains and purple brine pockets both stop the run.', () => {
      const game = new Game();
      const cases = [
        { stage: 2, cells: [[1, 1], [0, 1], [0, 2]], reason: 'drain' },
        { stage: 4, cells: [[2, 1], [1, 1], [1, 2]], reason: 'brine' },
      ];
      return cases.every(({ stage, cells, reason }) => {
        game.setup(stage);
        for (const [x, y] of cells) game.edit('dig', cellId(x, y));
        game.release();
        for (let n = 0; n < 60; n++) game.step(0.04);
        return game.reason === reason && game.getState().result === 'loss';
      });
    }),
    campaign: check('All ten authored routes fill the tub and qualify for three stars.', () => {
      const game = new Game();
      for (let i = 0; i < STAGES.length; i++) {
        game.setup(i);
        game.board.forEach((cell, id) => {
          if (cell.kind === 'sand' && cell.target) game.edit('dig', id);
          if (cell.kind === 'pipe') {
            for (let n = 0; n < 4 && cell.mask !== cell.target; n++) game.edit('rotate', id);
          }
        });
        game.release();
        for (let n = 0; n < 150; n++) game.step(0.04);
        if (game.getState().result !== 'win' || game.fill !== 1 || game.stars !== 3 || game.score <= 0) {
          throw new Error(`Stage ${i + 1}: ${game.reason || 'score'}; ${game.moves} moves`);
        }
        if (game.dispatch('next_level') !== (i < STAGES.length - 1)) return false;
      }
      return true;
    }),
  };
}
