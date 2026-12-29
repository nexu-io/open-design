import { BUFFER_SIZE, BOX_SIZE, STAGES, boxSlot, bufferSlot } from './config.js';

const BOOSTERS = { hammer: 1, hole: 1, magnet: 1 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function rotate(x, y, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: x * c - y * s, y: x * s + y * c };
}

export function pinPosition(plate, pin) {
  const offset = rotate(pin.x, pin.y, plate.angle);
  return { x: plate.x + offset.x, y: plate.y + offset.y };
}

function covers(plate, point) {
  const p = rotate(point.x - plate.x, point.y - plate.y, -plate.angle);
  return plate.outline.every(([x, y], i, outline) => {
    const [nx, ny] = outline[(i + 1) % outline.length];
    return (nx - x) * (p.y - y) - (ny - y) * (p.x - x) >= -5 * Math.hypot(nx - x, ny - y);
  });
}

export class Game {
  constructor(level = 1) {
    this.reset(level, 'title');
  }

  reset(level = this.level, state = 'playing', score = 0) {
    this.level = level;
    this.stage = STAGES[level - 1];
    this.state = state;
    this.clock = 0;
    this.score = score;
    this.startScore = score;
    this.removed = 0;
    this.sealed = 0;
    this.buffer = Array(BUFFER_SIZE).fill(null);
    this.capacity = BUFFER_SIZE;
    this.boxCursor = 0;
    this.boxes = [this.nextBox(), this.nextBox()];
    this.boosters = { ...BOOSTERS };
    this.armed = false;
    this.events = [];
    this.plates = this.stage.plates.map((layout, index) => ({
      ...layout, index, pivot: null, swing: 0, speed: 0, target: 0, loose: false, vy: 0,
      pins: layout.pins.map(([x, y], slot) => {
        const id = index * BOX_SIZE + slot;
        return { id, x, y, color: this.stage.colors[id], removed: false };
      }),
    }));
  }

  nextBox() {
    const color = this.stage.boxes[this.boxCursor];
    return color ? { color, id: this.boxCursor++, count: 0 } : null;
  }

  emit(type, values = {}) {
    this.events.push({ type, ...values });
  }

  stats() {
    return {
      score: this.score, level: this.level, stages: STAGES.length, removed: this.removed,
      remaining: this.stage.colors.length - this.removed, boxes: this.sealed,
      buffer: this.buffer.filter(Boolean).length, capacity: this.capacity,
      hammer: this.boosters.hammer, hole: this.boosters.hole, magnet: this.boosters.magnet,
    };
  }

  exposed(plate, pin) {
    const point = pinPosition(plate, pin);
    return !this.plates.slice(plate.index + 1).some(front => !front.loose && covers(front, point));
  }

  exposedPins() {
    return this.plates.flatMap(plate => plate.pins
      .filter(pin => !pin.removed && this.exposed(plate, pin))
      .map(pin => ({ plate, pin })));
  }

  match(color) {
    return this.boxes.findIndex(box => box?.color === color);
  }

  putInBox(column, color, from, delay = 0) {
    const box = this.boxes[column];
    const to = boxSlot(column, box.count);
    this.emit('flight', { from, to, color, delay, box: box.id, slot: box.count });
    box.count++;
    if (box.count === BOX_SIZE) {
      this.sealed++;
      this.score += 100;
      this.boxes[column] = this.nextBox();
      this.emit('seal', { column, box: { ...box }, incoming: this.boxes[column]?.id, delay });
    }
  }

  drainBuffer(delay) {
    let moved = 0;
    let index = this.buffer.findIndex(color => color && this.match(color) !== -1);
    while (index !== -1) {
      const color = this.buffer[index];
      this.buffer[index] = null;
      this.putInBox(this.match(color), color, bufferSlot(index), delay + moved * 0.08);
      moved++;
      index = this.buffer.findIndex(value => value && this.match(value) !== -1);
    }
  }

  evaluate() {
    if (this.sealed === this.stage.boxes.length) {
      this.state = 'victory';
      this.emit('victory');
    } else if (this.buffer.every(Boolean) && !this.exposedPins().some(({ pin }) => this.match(pin.color) !== -1)) {
      // Wait for swinging plates before deciding whether a matching pin is reachable.
      if (this.plates.some(plate => plate.pivot && Math.abs(plate.swing - plate.target) > 0.035)) return;
      this.state = 'gameover';
      this.emit('jam');
    }
  }

  unbolt(id, delay = 0) {
    if (this.state !== 'playing' || !Number.isInteger(id) || id < 0) return false;
    const plate = this.plates[Math.floor(id / BOX_SIZE)];
    const pin = plate?.pins[id % BOX_SIZE];
    if (!pin || pin.removed) return false;
    const from = pinPosition(plate, pin);
    if (!this.armed && !this.exposed(plate, pin)) {
      this.emit('blocked', from);
      return false;
    }
    const column = this.match(pin.color);
    const hole = this.buffer.indexOf(null);
    if (column === -1 && hole === -1) {
      this.emit('full');
      this.evaluate();
      return false;
    }
    if (this.armed) {
      this.armed = false;
      this.boosters.hammer--;
      this.emit('hammer', from);
    }
    pin.removed = true;
    this.removed++;
    this.score += 25;
    if (column >= 0) {
      this.putInBox(column, pin.color, from, delay);
      this.drainBuffer(delay + 0.23);
    } else {
      this.buffer[hole] = pin.color;
      this.emit('flight', { from, to: bufferSlot(hole), color: pin.color, delay, hole });
    }
    const remaining = plate.pins.filter(bolt => !bolt.removed);
    if (remaining.length === 1) {
      const anchor = remaining[0];
      const point = pinPosition(plate, anchor);
      const center = rotate(-anchor.x, -anchor.y, plate.angle);
      const direction = center.x < 0 ? -1 : 1;
      plate.pivot = { point, anchor, angle: plate.angle };
      plate.target = direction * clamp(Math.abs(center.x) / 115, 0.20, 0.52);
      plate.speed = direction * 1.2;
    }
    if (!remaining.length) {
      plate.pivot = null;
      plate.loose = true;
      plate.vy = -55;
      plate.speed += plate.angle >= 0 ? 0.9 : -0.9;
      this.emit('drop', { x: plate.x, y: plate.y, color: plate.tint, delay });
    }
    this.evaluate();
    return true;
  }

  tap(x, y) {
    const candidates = this.plates.flatMap(plate => plate.pins
      .filter(pin => !pin.removed)
      .map(pin => {
        const point = pinPosition(plate, pin);
        return { pin, plate, distance: Math.hypot(point.x - x, point.y - y) };
      }))
      .filter(candidate => candidate.distance <= 18)
      .sort((a, b) => a.distance - b.distance || b.plate.index - a.plate.index);
    const hit = this.armed ? candidates[0]
      : candidates.find(({ plate, pin }) => this.exposed(plate, pin)) ?? candidates[0];
    return hit ? this.unbolt(hit.pin.id) : false;
  }

  boost(name) {
    if (!this.boosters[name] || (this.state !== 'playing' && this.state !== 'gameover')) return false;
    if (name === 'hammer' && this.state === 'playing') {
      this.armed = !this.armed;
      return true;
    }
    if (name === 'hole') {
      this.capacity++;
      this.buffer.push(null);
      this.state = 'playing';
    }
    if (name === 'magnet' && this.state === 'playing' && !this.armed) {
      const targets = this.exposedPins();
      const box = this.boxes.filter(value => value && targets.some(({ pin }) => pin.color === value.color))
        .sort((a, b) => b.count - a.count)[0];
      if (!box) {
        this.emit('no_magnet');
        return false;
      }
      const count = BOX_SIZE - box.count;
      for (let i = 0; i < count && this.state === 'playing'; i++) {
        const hit = this.exposedPins().find(({ pin }) => pin.color === box.color);
        if (!hit) break;
        this.unbolt(hit.pin.id, i * 0.09);
      }
    } else if (name !== 'hole') {
      return false;
    }
    this.boosters[name]--;
    this.emit('boost', { name });
    return true;
  }

  update(dt) {
    if (this.state === 'paused') return;
    this.clock += dt;
    for (const plate of this.plates) {
      if (plate.loose) {
        plate.vy += 1900 * dt;
        plate.y += plate.vy * dt;
        plate.angle += plate.speed * dt;
      } else if (plate.pivot) {
        plate.speed += ((plate.target - plate.swing) * 52 - plate.speed * 8) * dt;
        plate.swing += plate.speed * dt;
        plate.angle = plate.pivot.angle + plate.swing;
        const offset = rotate(plate.pivot.anchor.x, plate.pivot.anchor.y, plate.angle);
        plate.x = plate.pivot.point.x - offset.x;
        plate.y = plate.pivot.point.y - offset.y;
      }
    }
    if (this.state === 'playing' && this.buffer.every(Boolean)) this.evaluate();
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'select_stage':
        if (this.state !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
        this.reset(action.level, 'title');
        return true;
      case 'start':
        if (this.state !== 'title') return false;
        this.reset();
        return true;
      case 'restart':
        this.reset(this.level, 'playing', this.startScore);
        return true;
      case 'title':
        this.reset(this.level, 'title');
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.level === STAGES.length) return false;
        this.reset(this.level + 1, 'playing', this.score);
        return true;
      case 'tap':
        return this.state === 'playing' && this.tap(action.x, action.y);
      case 'unscrew':
        return this.unbolt(action.id);
      case 'hammer':
      case 'hole':
      case 'magnet':
        return this.boost(action.type);
      default:
        return false;
    }
  }
}

function settle(game) {
  for (let i = 0; i < 75; i++) game.update(1 / 60);
}

export function runSelfTests() {
  const check = (fn) => {
    try { return { pass: true, detail: fn() }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  const require = (condition, message) => { if (!condition) throw new Error(message); };
  return {
    stages: check(() => {
      for (const [index, stage] of STAGES.entries()) {
        const game = new Game(index + 1);
        game.action('start');
        require(new Set(stage.solution).size === stage.plates.length * BOX_SIZE, stage.name + ' has an invalid screw list.');
        for (const id of stage.solution) {
          require(game.unbolt(id), stage.name + ' cannot reach screw ' + id + '.');
          settle(game);
        }
        require(game.state === 'victory' && game.stats().buffer === 0, stage.name + ' did not finish cleanly.');
      }
      return 'All ten stages clear using their authored routes without boosters.';
    }),
    lifecycle: check(() => {
      const game = new Game();
      require(game.action({ type: 'select_stage', level: 3 }) && game.action('start'), 'Stage selection failed.');
      require(game.action('pause') && !game.unbolt(12) && game.action('resume'), 'Pause did not protect the board.');
      require(game.action('restart') && game.level === 3 && game.score === 0, 'Restart retained board progress.');
      return 'Stage selection, pause, resume and restart respect the current state.';
    }),
    stacking: check(() => {
      const game = new Game();
      game.action('start');
      const plate = game.plates[2];
      const covered = game.plates.flatMap(part => part.pins.filter(pin => !game.exposed(part, pin)))[0];
      require(covered && !game.unbolt(covered.id), 'A covered screw could be removed without the Hammer.');
      require(game.unbolt(6) && game.unbolt(8), 'Top plate did not unbolt.');
      const pivot = pinPosition(plate, plate.pins[1]);
      settle(game);
      require(Math.abs(plate.swing) > 0.1 && Math.hypot(pivot.x - pinPosition(plate, plate.pins[1]).x, pivot.y - pinPosition(plate, plate.pins[1]).y) < 0.01, 'Hinge moved its anchor.');
      require(game.unbolt(7), 'Final screw stayed pinned.');
      settle(game);
      require(plate.loose && plate.y > 700, 'Released plate did not fall.');
      return 'Covered screws reject taps, anchored plates swing, and free plates fall.';
    }),
    sorting: check(() => {
      const game = new Game();
      game.action('start');
      const queued = game.stage.boxes[2];
      const hole = 2;
      game.buffer[hole] = queued;
      const column = 0;
      const color = game.boxes[column].color;
      for (let i = 0; i < BOX_SIZE; i++) game.putInBox(column, color, boxSlot(column, i));
      game.drainBuffer(0);
      require(game.boxes[column].color === queued && game.boxes[column].count === 1 && !game.buffer[hole], 'The new box did not collect a matching held screw.');
      return 'A sealed box is replaced and held screws transfer into the matching box.';
    }),
    boosters: check(() => {
      const game = new Game();
      game.action('start');
      const covered = game.plates.flatMap(part => part.pins.filter(pin => !game.exposed(part, pin)))
        .find(pin => game.match(pin.color) >= 0);
      require(covered && game.action('hammer') && game.unbolt(covered.id) && game.boosters.hammer === 0, 'Hammer did not extract a covered screw.');
      require(game.action('magnet') && game.removed > 1 && game.boosters.magnet === 0, 'Magnet did not pull exposed matching screws.');
      require(game.action('hole') && game.capacity === 6 && !game.action('hole'), 'Extra Hole was not single-use.');
      return 'All three boosters take effect and consume their charges.';
    }),
    jam: check(() => {
      const game = new Game(10);
      game.action('start');
      for (const id of [2, 25, 18, 21, 23, 26, 19, 24, 12, 9, 14, 17, 22, 15, 20]) {
        require(game.unbolt(id), 'The jam sequence changed.');
        settle(game);
      }
      require(game.state === 'gameover' && game.action('hole') && game.state === 'playing', 'Extra Hole did not recover the jam.');
      return 'A full buffer with no exposed match jams and Extra Hole resumes play.';
    }),
    progression: check(() => {
      const game = new Game();
      game.action('start');
      for (const id of game.stage.solution) {
        game.unbolt(id);
        settle(game);
      }
      const score = game.score;
      require(game.action('next_level') && game.level === 2 && game.score === score && game.removed === 0, 'Next stage lost the run score or kept old screws.');
      return 'Next stage resets the board and carries the completed score.';
    }),
  };
}
