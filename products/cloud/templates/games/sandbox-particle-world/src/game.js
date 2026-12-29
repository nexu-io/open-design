import { WIDTH, HEIGHT, STEP, AIR, STONE, CLAY, BRICK, SAND, WATER, LAVA, GLASS, levels, routeX, tools } from './config.js';

const index = (x, y) => y * WIDTH + x;
const inside = (x, y) => x > 0 && y > 0 && x < WIDTH - 1 && y < HEIGHT - 1;
const mobile = kind => kind >= SAND && kind <= LAVA;

export class ParticleWorld {
  constructor(level = 0, phase = 'title') {
    this.load(level, phase);
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.layout = levels[level];
    this.phase = phase;
    this.grid = new Uint8Array(WIDTH * HEIGHT);
    this.targets = new Int8Array(WIDTH * HEIGHT).fill(-1);
    this.events = [];
    this.lanes = [];
    this.tick = 0;
    this.time = 0;
    this.accumulator = 0;
    this.score = 0;
    this.combo = 0;
    this.lastCatch = -Infinity;
    this.spilled = 0;
    this.reactions = 0;
    this.bricks = this.layout.bricks ?? 24;
    this.tool = this.layout.free ? 'sand' : 'dig';
    this.cursor = { x: 18, y: 11 };
    this.version = (this.version ?? 0) + 1;

    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (!inside(x, y)) this.grid[index(x, y)] = STONE;
      }
    }
    if (this.layout.free) {
      for (let x = 5; x < 15; x++) this.grid[index(x, 13 + Math.floor((x - 5) / 3))] = CLAY;
      for (let x = 22; x < 31; x++) this.grid[index(x, 14 - Math.floor((x - 22) / 3))] = STONE;
      return;
    }
    this.layout.lanes.forEach((lane, id) => {
      const [x, y] = lane.route[0];
      const [end, bottom] = lane.route.at(-1);
      this.lanes.push({ ...lane, x, y, end, bottom, collected: 0, remaining: lane.goal + 8 });
      for (let row = y; row <= bottom; row++) {
        const column = routeX(lane.route, row);
        this.grid[index(column - 2, row)] = STONE;
        this.grid[index(column + 2, row)] = STONE;
        if (lane.gates.includes(row)) {
          for (let offset = -1; offset <= 1; offset++) this.grid[index(column + offset, row)] = CLAY;
        }
      }
      for (let offset = -1; offset <= 1; offset++) this.targets[index(end + offset, bottom)] = id;
      if (lane.drain) this.targets[index(...lane.drain)] = -2;
    });
  }

  select(id) {
    if (!tools.some(tool => tool.id === id && (this.layout.free || !tool.material))) return false;
    this.tool = id;
    return true;
  }

  brush(x, y, id = this.tool) {
    if (this.phase !== 'playing' || !Number.isInteger(x) || !Number.isInteger(y) || !inside(x, y)) return false;
    const tool = tools.find(item => item.id === id);
    if (!tool || (tool.material && !this.layout.free)) return false;
    this.cursor = { x, y };
    let changed = 0;
    const offsets = id === 'build' ? [[0, 0]] : [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dx, dy] of offsets) {
      if (!inside(x + dx, y + dy)) continue;
      const at = index(x + dx, y + dy);
      const cell = this.grid[at];
      if (id === 'dig' && cell !== AIR && cell !== STONE && (this.layout.free || !mobile(cell))) {
        this.grid[at] = AIR;
        if (cell === BRICK && !this.layout.free) this.bricks++;
      } else if (id === 'build' && cell === AIR && this.targets[at] < 0 && (this.layout.free || this.bricks > 0)) {
        this.grid[at] = BRICK;
        if (!this.layout.free) this.bricks--;
      } else if (tool.material && cell === AIR) {
        this.grid[at] = tool.material;
      } else {
        continue;
      }
      changed++;
    }
    if (changed) {
      this.version++;
      this.events.push({ type: id, x, y, kind: tool.material ?? (id === 'dig' ? CLAY : BRICK) });
    }
    return changed > 0;
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.accumulator += dt;
    while (this.accumulator >= STEP && this.phase === 'playing') {
      this.accumulator -= STEP;
      this.step();
    }
  }

  step() {
    this.tick++;
    this.time += STEP;
    this.version++;
    for (const lane of this.lanes) {
      const at = index(lane.x, lane.y);
      if (this.tick % 3 === 0 && lane.remaining && this.grid[at] === AIR) {
        this.grid[at] = lane.kind;
        lane.remaining--;
      }
    }

    for (let y = HEIGHT - 2; y > 0; y--) {
      const direction = (this.tick + y) % 2 ? 1 : -1;
      for (let x = direction > 0 ? 1 : WIDTH - 2; inside(x, y); x += direction) {
        const from = index(x, y);
        const kind = this.grid[from];
        if (!mobile(kind)) continue;
        const below = this.grid[from + WIDTH];
        if ((kind === WATER && below === LAVA) || (kind === LAVA && below === WATER)) {
          this.grid[from] = AIR;
          this.grid[from + WIDTH] = GLASS;
          this.reactions++;
          this.events.push({ type: 'react', x, y: y + 1, kind: GLASS });
          continue;
        }
        const bias = (x + this.tick) % 2 ? -1 : 1;
        const target = below === AIR ? from + WIDTH
          : this.grid[from + bias] === AIR && this.grid[from + WIDTH + bias] === AIR ? from + WIDTH + bias
          : this.grid[from - bias] === AIR && this.grid[from + WIDTH - bias] === AIR ? from + WIDTH - bias
          : kind !== SAND && this.grid[from - direction] === AIR ? from - direction
          : -1;
        if (target < 0) continue;
        this.grid[from] = AIR;
        const receiver = this.targets[target];
        if (receiver === -2 || (receiver >= 0 && this.lanes[receiver].kind !== kind)) {
          this.spilled++;
          this.events.push({ type: 'spill', x: target % WIDTH, y: Math.floor(target / WIDTH), kind });
        } else if (receiver >= 0) {
          this.collect(receiver, target);
        } else {
          this.grid[target] = kind;
        }
      }
    }
    if (this.lanes.length && this.lanes.every(lane => lane.collected >= lane.goal)) {
      this.finish('victory');
    } else if (this.spilled > 8) {
      this.finish('gameover');
    }
  }

  collect(id, at) {
    const lane = this.lanes[id];
    lane.collected++;
    this.combo = this.time - this.lastCatch < .29 ? this.combo + 1 : 1;
    this.lastCatch = this.time;
    const points = 10 + Math.min(this.combo - 1, 10) * 2;
    this.score += points;
    this.events.push({
      type: 'catch', x: at % WIDTH, y: Math.floor(at / WIDTH), kind: lane.kind,
      points, combo: this.combo, complete: lane.collected === lane.goal
    });
  }

  finish(phase) {
    this.phase = phase;
    this.events.push({ type: phase });
  }
}
