import { LEVELS, RULES, TRAY, VIEW } from './config.js';

const { radius, left, right, top, floor } = TRAY;
const diameter = radius * 2;
const linkDistanceSquared = (diameter + RULES.linkGap) ** 2;
const lanes = 7;
const spacing = 51;
const laneX = (lane) => (left + right) / 2 + (lane - (lanes - 1) / 2) * spacing;

export class Game {
  constructor() {
    this.events = [];
    this.load(0, 'stage', 'title');
  }

  load(index, mode, phase = 'playing') {
    this.index = Math.max(0, Math.min(LEVELS.length - 1, Number.isInteger(index) ? index : 0));
    this.mode = mode === 'zen' ? 'zen' : 'stage';
    this.phase = phase;
    this.level = LEVELS[this.index];
    this.colors = [...new Set(this.level.rows.join(''))];
    this.randomState = 81731 + this.index * 721;
    this.balls = [];
    this.events.length = 0;
    this.nextId = 1;
    this.score = 0;
    this.popped = 0;
    this.moves = this.level.moves;
    this.chain = 0;
    this.bestChain = 0;
    this.tick = 0;
    this.wait = 0;
    this.spawnClock = 0;
    this.pending = [];
    this.previousGroups = new Map();
    this.lastX = 0;
    this.lastY = 0;

    this.level.rows.forEach((row, y) => {
      [...row].forEach((color, x) => {
        const height = this.level.rows.length - 1 - y;
        this.addBall(color, laneX(x), floor - radius - height * diameter);
      });
    });
  }

  random() {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  addBall(color, x, y, vx = 0, vy = 0) {
    const ball = { id: this.nextId++, color, x, y, vx, vy, wobble: 0 };
    this.balls.push(ball);
    return ball;
  }

  groups() {
    const seen = new Set();
    const groups = [];
    for (const ball of this.balls) {
      if (seen.has(ball.id)) continue;
      const group = [ball];
      seen.add(ball.id);
      for (const source of group) {
        for (const other of this.balls) {
          if (other.color !== source.color || seen.has(other.id)) continue;
          if (!linked(source, other)) continue;
          seen.add(other.id);
          group.push(other);
        }
      }
      groups.push(group);
    }
    return groups;
  }

  hit(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    let closest = null;
    let best = (radius + 5) ** 2;
    for (const ball of this.balls) {
      const distance = (x - ball.x) ** 2 + (y - ball.y) ** 2;
      if (distance >= best) continue;
      best = distance;
      closest = ball;
    }
    return closest;
  }

  get busy() {
    return this.wait > 0 || this.pending.length > 0;
  }

  pop(x, y, id) {
    if (this.phase !== 'playing' || this.busy) return false;
    const ball = id === undefined ? this.hit(x, y) : this.balls.find((item) => item.id === id);
    if (!ball) return false;
    this.lastX = ball.x;
    this.lastY = ball.y;
    const groups = this.groups();
    const selected = groups.find((group) => group.includes(ball));
    if (selected.length < RULES.minGroup) {
      ball.wobble = 0.34;
      this.events.push({ type: 'reject', ball });
      return false;
    }
    if (this.mode === 'stage') this.moves--;
    this.chain = 0;
    this.rememberGroups(groups);
    this.burst(selected);
    return true;
  }

  rememberGroups(groups) {
    this.previousGroups.clear();
    for (const group of groups) {
      for (const ball of group) this.previousGroups.set(ball.id, group);
    }
  }

  burst(group) {
    const ids = new Set(group.map((ball) => ball.id));
    this.balls = this.balls.filter((ball) => !ids.has(ball.id));
    this.chain++;
    this.bestChain = Math.max(this.bestChain, this.chain);
    const points = (group.length * 20 + (group.length - 3) * 10) * this.chain;
    this.score += points;
    this.popped += group.length;
    this.events.push({ type: 'pop', group, points, chain: this.chain });
    for (const ball of this.balls) {
      for (const removed of group) {
        if (Math.abs(ball.y - removed.y) > diameter || Math.abs(ball.x - removed.x) > diameter) continue;
        ball.vx += Math.sign(ball.x - removed.x) * 27;
        ball.vy -= 17;
      }
    }
    const firstLane = Math.floor(this.random() * lanes);
    group.forEach((_, index) => {
      this.pending.push({
        lane: (firstLane + index * 3) % lanes,
        color: this.colors[Math.floor(this.random() * this.colors.length)],
      });
    });
    this.spawnClock = RULES.refillDelay;
    this.wait = RULES.settleTime;
  }

  resolve() {
    const groups = this.groups();
    const created = groups
      .filter((group) => {
        if (group.length < this.level.chain) return false;
        const previous = this.previousGroups.get(group[0].id);
        return !previous || group.some((ball) => this.previousGroups.get(ball.id) !== previous);
      })
      .sort((a, b) => b.length - a.length)[0];

    if (this.chain <= RULES.maxChain && created) {
      this.rememberGroups(groups);
      this.burst(created);
      return;
    }
    if (this.mode === 'stage' && this.popped >= this.level.goal) {
      this.phase = 'victory';
    } else if (this.mode === 'stage' && this.moves === 0) {
      this.phase = 'gameover';
    }
    if (this.phase !== 'playing') {
      this.events.push({ type: this.phase });
    } else if (!groups.some((group) => group.length >= RULES.minGroup)) {
      this.restoreMatch();
    }
  }

  restoreMatch() {
    // Recolor a physically connected cluster when the tray has no legal move.
    for (const center of this.balls) {
      const group = [center];
      for (const source of group) {
        for (const ball of this.balls) {
          if (group.length >= RULES.minGroup) break;
          if (!group.includes(ball) && linked(source, ball)) group.push(ball);
        }
      }
      if (group.length < RULES.minGroup) continue;
      for (const ball of group) ball.color = center.color;
      this.events.push({ type: 'refresh' });
      return;
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    for (const ball of this.balls) {
      if (ball.wobble > 0) ball.wobble = Math.max(0, ball.wobble - dt);
    }
    if (this.pending.length) {
      this.spawnClock -= dt;
      if (this.spawnClock <= 0) {
        const { lane, color } = this.pending.shift();
        this.addBall(color, laneX(lane) + (this.random() - 0.5) * 7, top + radius, (this.random() - 0.5) * 48, 95);
        this.spawnClock += RULES.refillInterval;
      }
    } else if (this.wait > 0) {
      this.wait = Math.max(0, this.wait - dt);
      if (this.wait === 0) this.resolve();
    }
    if (this.phase === 'playing' && this.busy) this.integrate(dt);
  }

  integrate(dt) {
    for (const ball of this.balls) {
      ball.vy += RULES.gravity * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      ball.vx *= Math.exp(-1.45 * dt);
    }
    for (let iteration = 0; iteration < 4; iteration++) {
      for (let i = 0; i < this.balls.length; i++) {
        const a = this.balls[i];
        for (let j = i + 1; j < this.balls.length; j++) separate(a, this.balls[j]);
        this.confine(a);
      }
    }
  }

  confine(ball) {
    if (ball.x < left + radius || ball.x > right - radius) {
      ball.x = Math.max(left + radius, Math.min(right - radius, ball.x));
      ball.vx *= -0.48;
    }
    if (ball.y < top + radius) {
      ball.y = top + radius;
      ball.vy = Math.max(0, ball.vy);
    }
    if (ball.y > floor - radius) {
      ball.y = floor - radius;
      ball.vy = ball.vy > 75 ? -ball.vy * 0.35 : 0;
      ball.vx *= 0.89;
    }
  }
}

function linked(a, b) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= linkDistanceSquared;
}

function separate(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = dx * dx + dy * dy;
  if (squared >= diameter * diameter) return;
  const distance = Math.sqrt(squared);
  const nx = distance ? dx / distance : 1;
  const ny = distance ? dy / distance : 0;
  const overlap = (diameter - distance) * 0.5;
  a.x -= nx * overlap;
  a.y -= ny * overlap;
  b.x += nx * overlap;
  b.y += ny * overlap;
  const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (speed >= 0) return;
  const impulse = (speed < -65 ? 1 + RULES.bounce : 1) * speed * 0.5;
  a.vx += impulse * nx;
  a.vy += impulse * ny;
  b.vx -= impulse * nx;
  b.vy -= impulse * ny;
}

export function stateOf(game) {
  const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.lastX, z: game.lastY } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

export function statsOf(game) {
  return {
    tick: game.tick, score: game.score, level: game.index + 1, popped: game.popped,
    moves: game.mode === 'zen' ? 0 : game.moves, goal: game.mode === 'zen' ? 0 : game.level.goal,
    remaining: game.balls.length, combo: game.bestChain,
    width: VIEW.width, height: VIEW.height, busy: Number(game.busy),
  };
}
