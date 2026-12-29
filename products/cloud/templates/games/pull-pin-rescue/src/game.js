import { LEVELS, PIECES, REACTIONS, TIMING, VIEW } from './config.js';

const pinId = (row, column) => row * VIEW.columns.length + column;
export const holdY = (row) => VIEW.shelves[row] - 28;
export const basinX = (type, origin) => type === 'H' ? 259 : type === 'G' ? 112 + origin % 3 * 24 : VIEW.columns[origin % 3];

export class Game {
  constructor(level = 0) {
    this.load(level);
    this.phase = 'ready';
    this.tick = 0;
  }

  load(level, bank = 0) {
    this.level = level;
    this.bank = bank;
    this.score = bank;
    this.moves = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.events = [];
    this.reason = '';
    this.fall = null;
    this.basin = [];
    this.phase = 'playing';
    this.pins = LEVELS[level].rows.flatMap((line, row) => Array.from(line).flatMap((type, column) =>
      type === '.' ? [] : [{
        id: pinId(row, column), row, column, open: false, openedAt: 0,
        pieces: [{ type, origin: pinId(row, column) }],
      }],
    ));
  }

  action(type, value) {
    if (type === 'select' && this.phase === 'ready' && Number.isInteger(value) && LEVELS[value]) {
      this.load(value);
      this.phase = 'ready';
      return true;
    }
    if (type === 'start' && this.phase === 'ready') {
      this.load(this.level);
      return true;
    }
    if (type === 'restart') {
      this.load(this.level, this.bank);
      return true;
    }
    if (type === 'menu') {
      this.load(this.level);
      this.phase = 'ready';
      return true;
    }
    if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (type === 'next_level' && this.phase === 'win' && this.level < LEVELS.length - 1) {
      this.load(this.level + 1, this.score);
      return true;
    }
    if (type === 'pull') return this.pull(value);
    return false;
  }

  emit(sound, x, y, color, label, strength = 1) {
    this.events.push({ sound, x, y, color, label, strength });
  }

  pull(id) {
    if (this.phase !== 'playing' || this.fall) return false;
    const pin = this.pins.find((item) => item.id === id && !item.open);
    if (!pin) return false;
    pin.open = true;
    pin.openedAt = this.elapsed;
    this.moves += 1;
    const x = VIEW.columns[pin.column];
    this.emit('pull', x, VIEW.shelves[pin.row], 'gold', '');
    if (pin.pieces.length) {
      const target = this.pins.find((item) => !item.open && item.column === pin.column && item.row > pin.row);
      const toY = target ? holdY(target.row) : VIEW.basin;
      this.fall = { pieces: pin.pieces, x, fromY: holdY(pin.row), toY, target, time: 0 };
      pin.pieces = [];
    } else {
      this.combo = 0;
    }
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.elapsed += dt;
    if (!this.fall) return;
    this.fall.time += dt;
    if (this.fall.time >= TIMING.pull + TIMING.fall) this.land();
  }

  land() {
    const { pieces, x, toY, target } = this.fall;
    const chamber = target ? target.pieces : this.basin;
    this.fall = null;
    chamber.push(...pieces);
    let reacted = false;

    // Resolve in arrival order. Existing contents meet incoming pieces first.
    for (const incoming of pieces) {
      if (!chamber.includes(incoming)) continue;
      for (const resident of chamber) {
        if (incoming === resident) continue;
        const reaction = REACTIONS.find(({ pair }) => pair.includes(incoming.type) && pair.includes(resident.type) && incoming.type !== resident.type);
        if (!reaction) continue;
        chamber.splice(chamber.indexOf(incoming), 1);
        chamber.splice(chamber.indexOf(resident), 1);
        this.combo += 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const points = reaction.points * this.combo;
        this.score += points;
        const bonus = this.combo > 1 ? ` ×${this.combo} COMBO` : '';
        this.emit(reaction.sound, x, toY, reaction.color, `+${points}  ${reaction.name}${bonus}`, this.combo > 1 ? 2 : 1.4);
        reacted = true;
        break;
      }
    }
    if (!reacted) this.combo = 0;

    const danger = chamber.find(({ type }) => PIECES[type].danger);
    const exposed = chamber.find(({ type }) => type === 'H' || type === 'G');
    if (danger && exposed) {
      this.phase = 'loss';
      const subject = exposed.type === 'H' ? 'The heroine reached' : 'The treasure fell into';
      this.reason = `${subject} ${{ F: 'the flames', M: 'a monster', T: 'a snare' }[danger.type]}.`;
      this.emit('loss', x, toY, 'fire', 'RESCUE FAILED', 2);
      return;
    }

    const delivered = target ? 0 : pieces.filter(({ type }) => type === 'G').length;
    if (delivered) {
      const points = 250 * delivered;
      this.score += points;
      this.emit('treasure', x, toY, 'treasure', `+${points}  TREASURE SECURED`, 1.3);
    } else if (!reacted) {
      this.emit('land', x, toY, PIECES[pieces[0].type].color, '');
    }

    const remaining = this.pins.flatMap((pin) => pin.pieces);
    const rescued = this.basin.some(({ type }) => type === 'H');
    if (rescued && !remaining.some(({ type }) => type === 'G') &&
        ![...this.basin, ...remaining].some(({ type }) => PIECES[type].danger)) {
      this.phase = 'win';
      this.score += 500;
      this.emit('win', 259, VIEW.basin, 'hero', '+500  RESCUE COMPLETE', 2);
    }
  }

  fallProgress() {
    return this.fall ? Math.max(0, Math.min(1, (this.fall.time - TIMING.pull) / TIMING.fall)) : 0;
  }

  playerPosition() {
    if (this.fall?.pieces.some(({ type }) => type === 'H')) {
      const progress = this.fallProgress();
      const { x, fromY, toY, target } = this.fall;
      return {
        x: target ? x : x + (259 - x) * progress ** 3,
        z: fromY + (toY - fromY) * progress ** 2,
      };
    }
    if (this.basin.some(({ type }) => type === 'H')) return { x: 259, z: VIEW.basin };
    const pin = this.pins.find(({ pieces }) => pieces.some(({ type }) => type === 'H'));
    return pin ? { x: VIEW.columns[pin.column], z: holdY(pin.row) } : { x: 0, z: 0 };
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, ...this.playerPosition() } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, pulls: this.moves, combo: this.combo, bestCombo: this.bestCombo };
  }
}
