import { BOARD, LEVELS, PETS } from './config.js';

export const isPet = (kind) => Object.hasOwn(PETS, kind);
export const laneX = (lane) => BOARD.columns[lane];
export const pinY = (pin) => BOARD.shelves[pin.row];
const blend = (a, b, t) => a + (b - a) * t;

export class RescueGame {
  constructor(events = () => {}) {
    this.events = events;
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing', score = 0) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    this.stage = LEVELS[index];
    this.phase = phase;
    this.reason = '';
    this.lastPet = null;
    this.score = this.stageScore = score;
    this.rescued = this.moves = this.combo = 0;
    this.flight = null;
    this.queue = [];
    this.pins = this.stage.pins.map((pin) => ({ ...pin, open: false }));
    this.cargo = this.pins.map((pin) => ({
      id: pin.id, kind: pin.cargo, heldBy: pin.id, active: true, x: laneX(pin.lane), y: pinY(pin) + BOARD.lift,
    }));
    this.basins = this.stage.basins.map((basin) => ({ heat: 0, crates: 0, wet: 0, ...basin }));
    this.total = this.cargo.filter((item) => isPet(item.kind)).length;
    this.events({ type: 'load' });
    return true;
  }

  get busy() { return this.flight !== null || this.queue.length > 0; }

  getState() {
    const pet = this.cargo.find((item) => item.active && isPet(item.kind)) ?? this.lastPet;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: pet?.x ?? 0, z: pet ? -pet.y : 0 } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, moves: this.moves,
      rescued: this.rescued, total: this.total, combo: this.combo,
    };
  }

  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    switch (type) {
      case 'start': return this.load(action?.level ?? this.level);
      case 'restart': return this.load(this.level, 'playing', this.stageScore);
      case 'menu': return this.load(this.level, 'ready');
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'win' && this.load(this.level + 1, 'playing', this.score);
      case 'pull': return this.pull(action.id);
      default: return typeof type === 'string' && type.startsWith('pull:') && this.pull(type.slice(5));
    }
  }

  pull(id) {
    if (this.phase !== 'playing' || this.busy) return false;
    const pin = this.pins.find((candidate) => candidate.id === id);
    if (!pin || pin.open) return false;
    pin.open = true;
    this.moves++;
    const lower = this.pins
      .filter((candidate) => !candidate.open && candidate.lane === pin.lane && candidate.row > pin.row)
      .sort((a, b) => a.row - b.row)[0];
    this.queue = this.cargo
      .filter((item) => item.active && item.heldBy === id)
      .sort((a, b) => a.y - b.y)
      .map((item) => ({ item, lower, lane: pin.outlet }));
    this.events({ type: 'pull', pin });
    this.launch();
    return true;
  }

  launch() {
    const packet = this.queue.shift();
    if (!packet) return;
    const { item, lower, lane } = packet;
    const stack = lower ? this.cargo.filter((other) => other.active && other.heldBy === lower.id) : [];
    item.heldBy = null;
    const x = laneX(lower ? lower.lane : lane);
    const y = lower ? pinY(lower) + BOARD.lift + stack.length * BOARD.stack : BOARD.floor;
    const duration = 0.29 + Math.sqrt(Math.abs(item.y - y) + Math.abs(item.x - x)) * 0.19;
    this.flight = { ...packet, stack, x, y, startX: item.x, startY: item.y, elapsed: 0, duration };
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    const flight = this.flight;
    if (!flight) return;
    flight.elapsed += dt;
    const t = Math.min(1, flight.elapsed / flight.duration);
    const { item, x, y, startX, startY } = flight;
    const gutter = x !== startX;
    if (gutter && t > 0.59) {
      const slide = (t - 0.59) / 0.41;
      item.x = blend(startX, x, slide * slide * (3 - 2 * slide));
      item.y = blend(1.12, y, slide);
    } else {
      const drop = gutter ? t / 0.59 : t;
      item.y = blend(startY, gutter ? 1.12 : y, drop * drop);
    }
    if (t === 1) {
      this.flight = null;
      this.land(flight);
      if (this.phase === 'playing') this.launch();
      else this.queue = [];
    }
  }

  land({ item, lower, stack, lane }) {
    const { kind, x, y } = item;
    if (lower) {
      item.heldBy = lower.id;
      const petBelow = stack.some((other) => isPet(other.kind));
      const emberBelow = stack.some((other) => other.kind === 'ember');
      if ((kind === 'ember' && petBelow) || (isPet(kind) && emberBelow)) this.fail('A pet touched a hot ember. Try changing the order.', item);
      else if (kind === 'stone' && petBelow) this.fail('A falling stone hit a pet. Move the pet first.', item);
      else this.events({ type: 'stack', x, y });
      return;
    }

    const basin = this.basins[lane];
    if (isPet(kind)) {
      if (basin.heat) return this.fail('That exit is too hot. Cool it with water first.', item);
      if (basin.crates) return this.fail('A crate blocks that exit. Break it with a stone first.', item);
      item.active = false;
      this.lastPet = item;
      this.rescued++;
      this.combo++;
      const points = 100 + 35 * (this.combo - 1);
      this.score += points;
      this.events({ type: 'rescue', kind, x, y, points, combo: this.combo });
      if (this.rescued === this.total) this.phase = 'win';
    } else {
      item.active = false;
      let effect = kind;
      let points = 0;
      if (kind === 'water') {
        if (basin.heat) { basin.heat--; effect = 'steam'; points = 25; }
        else basin.wet++;
      } else if (kind === 'ember') {
        if (basin.wet) { basin.wet--; effect = 'steam'; points = 25; }
        else basin.heat++;
      } else if (basin.crates) {
        basin.crates--;
        effect = 'break';
        points = 25;
      }
      this.score += points;
      this.events({ type: effect, x, y, points });
    }
  }

  fail(reason, item) {
    this.reason = reason;
    this.phase = 'loss';
    this.events({ type: 'fail', x: item.x, y: item.y });
  }
}

export function runSelfTests() {
  const checks = {};
  const settle = (game) => {
    for (let frame = 0; frame < 300 && game.busy && game.phase === 'playing'; frame++) game.step(1 / 60);
  };
  const check = (name, detail, operation) => {
    try {
      checks[name] = { pass: Boolean(operation()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('bridgeState', 'Ready and playing report the connected local player.', () => {
    const game = new RescueGame();
    const ready = game.getState();
    game.sendAction('start');
    return ready.phase === 'ready' && ready.result === null && ready.selfId === 'player-1'
      && ready.players[ready.selfId].connected && game.getState().phase === 'playing';
  });
  check('liveTick', 'Tick advances only on playing simulation updates.', () => {
    const game = new RescueGame();
    game.step(0.02);
    game.sendAction('start');
    game.step(0.02);
    game.sendAction('pause');
    game.step(0.02);
    return game.getStats().tick === 1 && game.getStats().tick === 1 && game.sendAction('resume');
  });
  check('blockedInput', 'Duplicate, unknown and concurrent pin pulls are rejected.', () => {
    const game = new RescueGame();
    game.sendAction('start');
    const pulled = game.sendAction('pull:water');
    const locked = !game.sendAction('pull:puppy');
    settle(game);
    return pulled && locked && !game.sendAction('pull:water') && !game.sendAction('pull:unknown');
  });
  check('unsafeOrder', 'Lava causes a loss and Retry restores the original puzzle.', () => {
    const game = new RescueGame();
    game.sendAction('start');
    game.sendAction('pull:puppy');
    settle(game);
    const lost = game.getState().result === 'loss';
    game.sendAction('restart');
    return lost && game.basins[1].heat === 1 && game.getStats().moves === 0;
  });
  check('redirectAndStack', 'A lower pin catches a pet and redirects it along its chute.', () => {
    const game = new RescueGame();
    game.load(7);
    for (const id of ['water', 'stone', 'puppy']) {
      if (!game.pull(id)) return false;
      settle(game);
    }
    if (game.cargo.find((item) => item.id === 'puppy').heldBy !== 'bunny') return false;
    game.pull('bunny');
    settle(game);
    return game.rescued === 2 && game.lastPet.x === laneX(1);
  });
  check('stageSolutions', 'Every authored stage can be cleared using its intended sequence.', () =>
    LEVELS.every((stage, index) => {
      const game = new RescueGame();
      game.load(index);
      for (const id of stage.solution) {
        if (game.phase === 'win') break;
        if (!game.pull(id)) return false;
        settle(game);
      }
      return game.phase === 'win' && game.score >= game.total * 100;
    }));
  check('nextStage', 'Next carries score forward and loads fresh pins.', () => {
    const game = new RescueGame();
    game.sendAction('start');
    for (const id of LEVELS[0].solution) {
      game.pull(id);
      settle(game);
    }
    const score = game.score;
    return game.sendAction('next_level') && game.level === 1 && game.score === score && game.moves === 0;
  });
  return checks;
}
