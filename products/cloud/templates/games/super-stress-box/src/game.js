import { boardCells, RULES, STAGES, trayPoint } from './config.js';

export class Game {
  constructor() {
    this.phase = 'title';
    this.tick = 0;
    this.reset(0);
  }

  reset(index) {
    this.index = index;
    this.stage = STAGES[index];
    this.cells = boardCells(this.stage).map(cell => ({ ...cell, depth: 0, held: false }));
    this.tray = Array(this.stage.slots).fill(null);
    this.lastPicked = null;
    this.total = this.cells.reduce((sum, cell) => sum + cell.stack.length, 0);
    this.remaining = this.total;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.events = [];
  }

  get level() { return this.index + 1; }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const result = phase === 'win' || phase === 'loss' ? phase : null;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result };
  }

  getStats() {
    return {
      score: this.score, level: this.level, combo: this.combo, bestCombo: this.bestCombo,
      remaining: this.remaining, pairs: (this.total - this.remaining) / 2,
      trayUsed: this.tray.filter(Boolean).length, elapsed: this.elapsed, tick: this.tick,
    };
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.tick += 1;
  }

  dispatch(action) {
    switch (action?.type ?? action) {
      case 'start':
        if (this.phase === 'playing') return false;
        return this.start(action.level ?? this.level);
      case 'restart':
        return this.start(this.level);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory') return false;
        return this.start(this.level < STAGES.length ? this.level + 1 : 1);
      case 'title':
        this.reset(this.index);
        this.phase = 'title';
        return true;
      case 'tap':
      case 'select':
        return this.pick(action.id);
      case 'undo':
        return this.undo(action.slot);
      default:
        return false;
    }
  }

  start(level) {
    if (!Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
    this.reset(level - 1);
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  pick(id) {
    if (this.phase !== 'playing') return false;
    const cell = this.cells.find(entry => entry.id === id);
    const kind = cell?.stack[cell.depth];
    if (!kind || cell.held) return false;
    const matchingSlot = this.tray.findIndex(entry => entry?.stack[entry.depth] === kind);
    if (matchingSlot !== -1) {
      const partner = this.tray[matchingSlot];
      this.tray[matchingSlot] = null;
      partner.held = false;
      partner.depth++;
      cell.depth++;
      this.remaining -= 2;
      this.combo = this.tray.some(Boolean) ? 1 : this.combo + 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = RULES.pairScore + (this.combo - 1) * RULES.comboBonus;
      this.score += points;
      const cleared = this.remaining === 0;
      this.events.push({ type: 'match', kind, from: cell, point: trayPoint(matchingSlot, this.stage.slots), combo: this.combo, points, cleared });
      if (cleared) this.phase = 'victory';
      return true;
    }

    const slot = this.tray.indexOf(null);
    if (slot === -1) {
      this.events.push({ type: 'full' });
      return false;
    }
    cell.held = true;
    this.tray[slot] = cell;
    this.lastPicked = cell;
    this.events.push({ type: 'pick', kind, from: cell, point: trayPoint(slot, this.stage.slots), id: cell.id });
    return true;
  }

  undo(slot) {
    if (this.phase !== 'playing') return false;
    const recentSlot = this.tray.indexOf(this.lastPicked);
    const index = slot ?? (recentSlot >= 0 ? recentSlot : this.tray.findLastIndex(Boolean));
    const cell = this.tray[index];
    if (!cell) return false;
    this.tray[index] = null;
    cell.held = false;
    this.combo = 0;
    this.events.push({ type: 'undo', kind: cell.stack[cell.depth], point: cell, from: trayPoint(index, this.stage.slots) });
    return true;
  }
}

function playThrough(game, level) {
  game.start(level);
  while (game.remaining) {
    const open = game.cells.filter(cell => cell.depth < cell.stack.length);
    const first = open.find(cell => open.some(other => other !== cell && other.stack[other.depth] === cell.stack[cell.depth]));
    if (!first) return false;
    const second = open.find(cell => cell !== first && cell.stack[cell.depth] === first.stack[first.depth]);
    if (!game.pick(first.id) || !game.pick(second.id)) return false;
  }
  return game.phase === 'victory';
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new Game();
  const ready = game.getState();
  const contract = ready.phase === 'ready' && ready.result === null && ready.players[ready.selfId].connected;

  game.step(0.05);
  game.dispatch('start');
  game.step(0.02);
  game.dispatch('pause');
  game.step(0.05);
  const paused = game.getStats().tick === 1 && game.getStats().tick === 1 && game.getState().phase === 'paused';
  game.dispatch('resume');
  game.step(0.02);

  game.start(4);
  const covered = game.cells[0];
  const partner = game.cells.find(cell => cell !== covered && cell.stack[0] === covered.stack[0]);
  game.pick(covered.id);
  const blocksDepth = covered.held && covered.depth === 0 && !game.pick(covered.id);
  game.pick(partner.id);
  const revealed = covered.depth === 1 && !covered.held && game.score === RULES.pairScore;

  game.start(3);
  for (const cell of game.cells.slice(0, 3)) game.pick(cell.id);
  const blocked = !game.pick(game.cells[3].id) && game.tray.every(Boolean);
  const undone = game.dispatch('undo') && game.pick(game.cells[3].id);

  const solvable = STAGES.map((_, index) => playThrough(game, index + 1));
  const won = game.getState().result === 'win' && game.getStats().remaining === 0;
  const next = game.dispatch('next_level') && game.level === 1 && game.getStats().score === 0;

  return {
    readyContract: check(contract, 'Ready state exposes the connected local player.'),
    simulationClock: check(paused && game.getStats().tick === 2, 'Only playing simulation steps advance tick.'),
    matchingAndLayers: check(blocksDepth && revealed, 'Matching removes the pair, scores and reveals the next layer.'),
    fullTrayRecovery: check(blocked && undone, 'A full tray can be undone and played again.'),
    authoredStages: check(solvable.every(Boolean), `${solvable.filter(Boolean).length} of ${STAGES.length} stages clear through legal picks.`),
    victoryAndNext: check(won && next, 'The last stage reports a win and can start a fresh run.'),
  };
}
