import { FLOW_TIME, LEVELS, POINTS } from './config.js';

export class RescueGame {
  constructor(index = 0) {
    this.tick = 0;
    this.load(index, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.contents = Object.fromEntries(Object.values(this.level.nodes)
      .filter(({ kind }) => ['w', 'l', 's'].includes(kind))
      .map(({ id, kind }) => [id, kind]));
    this.open = new Set();
    this.events = [];
    this.flow = null;
    this.delivered = 0;
    this.score = 0;
    this.combo = 0;
    this.reason = '';
  }

  emit(type, id, points = 0) {
    this.score += points;
    this.events.push({ type, node: this.level.nodes[id], points, combo: this.combo });
  }

  pull(id) {
    if (this.phase !== 'playing' || this.flow || this.open.has(id)) return false;
    const pin = this.level.pins.find((candidate) => candidate.id === id);
    if (!pin) return false;
    this.open.add(id);
    this.combo = 0;
    this.events.push({ type: 'pin', pin, node: pinHandle(this.level, pin), combo: 0 });
    this.advance();
    return true;
  }

  outlet(chamber) {
    return this.level.pins.find(({ id, from, to }) =>
      from === chamber && this.open.has(id) && this.contents[from] !== this.contents[to]);
  }

  advance() {
    const pin = this.level.pins.find(({ id, from }) => this.contents[from] && this.outlet(from)?.id === id);
    if (pin) {
      const kind = this.contents[pin.from];
      delete this.contents[pin.from];
      this.flow = { ...pin, kind, elapsed: 0 };
      this.emit('flow_' + kind, pin.from);
      return;
    }

    this.flow = null;
    const hazards = this.hazards;
    if (this.delivered >= this.level.goal && hazards === 0) {
      this.phase = 'victory';
      this.emit('win', this.level.home.id, POINTS.rescue);
    } else if (this.delivered + Object.values(this.contents).filter((kind) => kind === 'w').length < this.level.goal) {
      this.fail('Too little water reached the mermaid.');
    } else if (this.open.size === this.level.pins.length) {
      this.fail('The current got stuck. Try a different pin order.');
    }
  }

  fail(reason) {
    this.reason = reason;
    this.phase = 'gameover';
    this.emit('loss', this.level.home.id);
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    if (!this.flow) return;
    this.flow.elapsed += dt;
    if (this.flow.elapsed < FLOW_TIME) return;

    const { to, kind } = this.flow;
    const destination = this.level.nodes[to];
    const resident = this.contents[to];
    this.flow = null;
    if (destination.kind === 'm') {
      if (kind !== 'w') {
        this.fail(kind === 's' ? 'A shark reached the mermaid.' : 'Lava reached the mermaid.');
        return;
      }
      this.delivered += 1;
      this.combo += 1;
      this.emit('water', to, POINTS.water);
    } else if (destination.kind === 'd') {
      if (kind !== 'w') this.combo += 1;
      this.emit('drain', to, kind === 'w' ? 0 : POINTS.diversion);
    } else if (resident) {
      if (kind === 'l' || resident === 'l') {
        delete this.contents[to];
        this.combo += 1;
        this.emit('steam', to, POINTS.reaction);
      } else {
        this.contents[to] = 's';
        this.emit('bite', to);
      }
    } else {
      this.contents[to] = kind;
      this.emit('arrive', to);
    }
    this.advance();
  }

  get hazards() {
    const stored = Object.values(this.contents).filter((kind) => kind !== 'w').length;
    return stored + Number(Boolean(this.flow && this.flow.kind !== 'w'));
  }
}

export function pointOnPin(level, pin, progress = 0.5) {
  const from = level.nodes[pin.from];
  const to = level.nodes[pin.to];
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress };
}

export function pinHandle(level, pin) {
  const point = pointOnPin(level, pin);
  if (level.nodes[pin.from].x === level.nodes[pin.to].x) point.x += 17;
  else point.y -= 17;
  return point;
}
