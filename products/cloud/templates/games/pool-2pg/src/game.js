import { BALL_COLORS, POCKETS, STAGES, TABLE, clamp } from './config.js';

const { left, right, top, bottom, radius, step } = TABLE;
const diameter = radius * 2;

function makeBall([x, y], number) {
  return { x, y, number, color: BALL_COLORS[number], vx: 0, vy: 0, spin: 0, pocketed: false };
}

function railDistance(x, y, dx, dy) {
  const across = dx > 0 ? (right - radius - x) / dx : dx < 0 ? (left + radius - x) / dx : Infinity;
  const down = dy > 0 ? (bottom - radius - y) / dy : dy < 0 ? (top + radius - y) / dy : Infinity;
  return { distance: Math.min(across, down), vertical: across < down };
}

export class PoolGame {
  constructor() {
    this.reset(0, 'duel', 'title');
  }

  reset(index, mode, phase = 'playing') {
    this.index = index;
    this.mode = mode;
    this.phase = phase;
    this.stage = STAGES[index];
    this.balls = [makeBall(this.stage.cue, 0), ...this.stage.balls.map((point, i) => makeBall(point, i + 1))];
    this.cue = this.balls[0];
    this.scores = [0, 0];
    this.turn = 0;
    this.shots = 0;
    this.scratches = 0;
    this.pocketed = 0;
    this.winner = null;
    this.suddenDeath = false;
    this.shot = null;
    this.tick = 0;
    this.carry = 0;
    this.events = [];
    this.power = .58;
    this.setOpeningAim();
  }

  setOpeningAim() {
    const target = this.balls.find(ball => ball.number && !ball.pocketed);
    if (!target) return;
    const nearest = POCKETS.reduce((a, b) =>
      Math.hypot(a.x - target.x, a.y - target.y) < Math.hypot(b.x - target.x, b.y - target.y) ? a : b);
    const angle = Math.atan2(nearest.y - target.y, nearest.x - target.x);
    this.angle = Math.atan2(target.y - Math.sin(angle) * diameter - this.cue.y,
      target.x - Math.cos(angle) * diameter - this.cue.x);
  }

  get canShoot() { return this.phase === 'playing' && !this.shot; }
  get shotsLeft() { return Math.max(0, this.stage.shots - this.shots - (this.mode === 'solo' ? this.scratches : 0)); }
  get remaining() { return this.balls.filter(ball => ball.number && !ball.pocketed).length; }

  aim(angle, power = this.power) {
    if (!this.canShoot || !Number.isFinite(angle) || !Number.isFinite(power)) return false;
    this.angle = angle;
    this.power = clamp(power, .06, 1);
    return true;
  }

  shoot(angle = this.angle, power = this.power) {
    if (!this.aim(angle, power)) return false;
    const speed = TABLE.minSpeed + (TABLE.maxSpeed - TABLE.minSpeed) * this.power;
    this.cue.vx = Math.cos(angle) * speed;
    this.cue.vy = Math.sin(angle) * speed;
    this.shots++;
    this.shot = { pots: 0, scratch: false };
    this.emit('strike', this.cue, this.power);
    return true;
  }

  emit(type, ball, strength = 1, text = '') {
    this.events.push({ type, x: ball.x, y: ball.y, color: ball.color, strength, text });
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    if (!this.shot) return;
    this.carry += dt;
    while (this.carry >= step && this.shot) {
      this.carry -= step;
      this.physicsStep();
      if (this.balls.every(ball => ball.pocketed || (!ball.vx && !ball.vy))) this.finishShot();
    }
  }

  physicsStep() {
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      const speed = Math.hypot(ball.vx, ball.vy);
      ball.x += ball.vx * step;
      ball.y += ball.vy * step;
      ball.spin += (ball.vx - ball.vy * .25) * step / 55;
      const decay = speed > TABLE.stopSpeed ? Math.max(0, 1 - TABLE.drag * step / speed) : 0;
      ball.vx *= decay;
      ball.vy *= decay;
      if (POCKETS.some(pocket => Math.hypot(ball.x - pocket.x, ball.y - pocket.y) < pocket.radius)) {
        this.pot(ball);
      } else {
        this.rails(ball);
      }
    }
    for (let i = 0; i < this.balls.length; i++) {
      if (this.balls[i].pocketed) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        if (!this.balls[j].pocketed) this.collide(this.balls[i], this.balls[j]);
      }
    }
  }

  rails(ball) {
    const cornerMouth = ball.y < top + 29 || ball.y > bottom - 29;
    const endMouth = ball.x < left + 36 || ball.x > right - 36;
    const sideMouth = Math.abs(ball.x - TABLE.width / 2) < 17;
    const gutter = 8;
    const x = clamp(ball.x, cornerMouth ? left - gutter : left + radius, cornerMouth ? right + gutter : right - radius);
    const y = clamp(ball.y, endMouth || sideMouth ? top - gutter : top + radius,
      endMouth || sideMouth ? bottom + gutter : bottom - radius);
    const vx = x !== ball.x && (ball.x - x) * ball.vx > 0 ? ball.vx : 0;
    const vy = y !== ball.y && (ball.y - y) * ball.vy > 0 ? ball.vy : 0;
    ball.x = x;
    ball.y = y;
    if (vx) ball.vx = -vx * TABLE.cushion;
    if (vy) ball.vy = -vy * TABLE.cushion;
    if (Math.abs(vx) + Math.abs(vy) > 26) this.emit('rail', ball, clamp(Math.hypot(vx, vy) / 740, 0, 1));
  }

  collide(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    if (distance >= diameter) return;
    const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
    const overlap = (diameter - distance) * .5;
    a.x -= nx * overlap; a.y -= ny * overlap;
    b.x += nx * overlap; b.y += ny * overlap;
    const approach = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (approach <= 0) return;
    const impulse = approach * (1 + TABLE.bounce) * .5;
    a.vx -= impulse * nx; a.vy -= impulse * ny;
    b.vx += impulse * nx; b.vy += impulse * ny;
    if (approach > 18) this.emit('clack', b, clamp(approach / 760, .04, 1));
  }

  pot(ball) {
    ball.pocketed = true;
    ball.vx = ball.vy = 0;
    if (ball === this.cue) {
      this.shot.scratch = true;
      this.scratches++;
      this.emit('scratch', ball, 1, 'Scratch');
      return;
    }
    this.shot.pots++;
    this.pocketed++;
    this.scores[this.turn]++;
    this.emit('pot', ball, Math.min(3, this.shot.pots), this.shot.pots > 1 ? `${this.shot.pots} in one!` : '+1');
  }

  respotCue() {
    const [x, y] = this.stage.cue;
    let closest = Infinity;
    let spot = [x, y];
    for (let row = top + diameter; row < bottom - radius; row += 27) {
      for (let col = left + diameter; col < right - radius; col += 27) {
        const distance = (col - x) ** 2 + (row - y) ** 2;
        if (distance < closest && this.balls.every(ball => ball.pocketed || Math.hypot(ball.x - col, ball.y - row) > diameter + 2)) {
          closest = distance;
          spot = [col, row];
        }
      }
    }
    if (this.balls.every(ball => ball.pocketed || Math.hypot(ball.x - x, ball.y - y) > diameter + 2)) spot = [x, y];
    Object.assign(this.cue, makeBall(spot, 0));
  }

  finishShot() {
    const { pots, scratch } = this.shot;
    this.shot = null;
    this.carry = 0;
    if (scratch) {
      if (this.mode === 'duel') this.scores[this.turn] = Math.max(0, this.scores[this.turn] - 1);
      this.respotCue();
    }
    if (this.remaining === 0) {
      if (this.mode === 'solo') return this.finish('victory', 0);
      const [first, second] = this.scores;
      if (first !== second) return this.finish('victory', first > second ? 0 : 1);
      this.suddenDeath = true;
      this.balls = [this.cue, makeBall([627, 240], 8)];
      this.cue.pocketed = true;
      this.respotCue();
      this.turn = 1 - this.turn;
      this.emit('tiebreak', { x: 480, y: 185, color: '#f5ce83' }, 1, 'Tiebreak');
    } else if (this.mode === 'solo' && this.shotsLeft === 0) {
      return this.finish('gameover', null);
    } else if (this.mode === 'duel' && (!pots || scratch)) {
      this.turn = 1 - this.turn;
    }
    this.power = .58;
    this.setOpeningAim();
  }

  finish(phase, winner) {
    this.phase = phase;
    this.winner = winner;
    this.emit(phase, { x: 480, y: 240, color: '#f5ce83' });
  }
}

export function traceAim(game) {
  const { x, y } = game.cue;
  const dx = Math.cos(game.angle), dy = Math.sin(game.angle);
  const rail = railDistance(x, y, dx, dy);
  let length = rail.distance, target = null;
  for (const ball of game.balls) {
    if (!ball.number || ball.pocketed) continue;
    const relX = ball.x - x, relY = ball.y - y;
    const along = relX * dx + relY * dy;
    const across = relX * dy - relY * dx;
    if (along <= 0 || Math.abs(across) >= diameter) continue;
    const contact = Math.max(0, along - Math.sqrt(diameter ** 2 - across ** 2));
    if (contact < length) { length = contact; target = ball; }
  }
  for (const pocket of POCKETS) {
    const relX = pocket.x - x, relY = pocket.y - y;
    const along = relX * dx + relY * dy;
    const across = relX * dy - relY * dx;
    if (along <= 0 || Math.abs(across) >= pocket.radius) continue;
    const contact = Math.max(0, along - Math.sqrt(pocket.radius ** 2 - across ** 2));
    if (contact < length) { length = contact; target = pocket; }
  }
  return { x: x + length * dx, y: y + length * dy, target, dx, dy, vertical: rail.vertical };
}
