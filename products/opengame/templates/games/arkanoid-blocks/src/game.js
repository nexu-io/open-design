import { BRICK, FIELD, POWER, POWER_ORDER, STAGES, createBricks } from './config.js';

const EPSILON = 1e-7;
const CONTACT_GAP = 0.035;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Test the four offset faces and the four circular corner arcs. Using an
// expanded rectangle alone would falsely collide with empty corner space.
export function sweepCircleAabb(x, y, vx, vy, radius, box, limit) {
  const left = box.x;
  const right = box.x + box.w;
  const top = box.y;
  const bottom = box.y + box.h;
  let hit = null;

  function consider(t, nx, ny) {
    if (t < -EPSILON || t > limit + EPSILON || vx * nx + vy * ny >= -EPSILON) return;
    if (!hit || t < hit.t) hit = { t: Math.max(0, t), nx, ny };
  }

  if (Math.abs(vx) > EPSILON) {
    const nx = vx > 0 ? -1 : 1;
    const face = nx < 0 ? left : right;
    const t = (face + nx * radius - x) / vx;
    const atY = y + vy * t;
    if (atY >= top - EPSILON && atY <= bottom + EPSILON) consider(t, nx, 0);
  }
  if (Math.abs(vy) > EPSILON) {
    const ny = vy > 0 ? -1 : 1;
    const face = ny < 0 ? top : bottom;
    const t = (face + ny * radius - y) / vy;
    const atX = x + vx * t;
    if (atX >= left - EPSILON && atX <= right + EPSILON) consider(t, 0, ny);
  }

  const speedSquared = vx * vx + vy * vy;
  if (speedSquared < EPSILON) return hit;
  for (const cx of [left, right]) {
    for (const cy of [top, bottom]) {
      const dx = x - cx;
      const dy = y - cy;
      const projection = dx * vx + dy * vy;
      const discriminant = projection ** 2 - speedSquared * (dx * dx + dy * dy - radius ** 2);
      if (discriminant < 0) continue;
      const t = (-projection - Math.sqrt(discriminant)) / speedSquared;
      const qx = dx + vx * t;
      const qy = dy + vy * t;
      if (qx * (cx === left ? -1 : 1) < -EPSILON || qy * (cy === top ? -1 : 1) < -EPSILON) continue;
      consider(t, qx / radius, qy / radius);
    }
  }
  return hit;
}

export class Game {
  constructor() {
    this.reset();
  }

  reset(state = 'title', stageIndex = 0) {
    this.state = state;
    this.stageIndex = stageIndex;
    this.score = 0;
    this.lives = FIELD.startingLives;
    this.breaks = 0;
    this.ballId = 0;
    this.events = [];
    this.loadStage();
  }

  loadStage() {
    this.bricks = createBricks(this.stageIndex);
    this.stageBreaks = 0;
    this.remaining = this.bricks.filter((brick) => brick.kind !== 'bumper').length;
    this.paddle = { x: FIELD.width / 2, width: FIELD.paddleWidth };
    this.targetX = this.paddle.x;
    this.direction = 0;
    this.pendingMulti = false;
    this.serveDirection = this.stageIndex % 2 ? -1 : 1;
    this.resetServe();
  }

  resetServe() {
    this.hitstop = 0;
    this.paddle.width = FIELD.paddleWidth;
    this.balls = [this.makeBall(this.paddle.x, FIELD.paddleY - FIELD.radius - 2)];
    this.balls[0].attached = true;
    this.drops = [];
    this.shots = [];
    this.timers = { wide: 0, laser: 0, fire: 0, slow: 0 };
    this.laserClock = 0;
    this.pendingMulti = false;
    this.combo = 0;
  }

  makeBall(x, y, vx = 0, vy = 0) {
    return { id: this.ballId++, x, y, vx, vy, attached: false };
  }

  get level() {
    return STAGES[this.stageIndex];
  }

  getStats() {
    return {
      score: this.score, level: this.stageIndex + 1, lives: this.lives, combo: this.combo,
      bricksRemaining: this.remaining, balls: this.balls.length, paddleX: this.paddle.x,
      launched: Number(this.balls.some((ball) => !ball.attached)),
    };
  }

  action(action) {
    switch (action) {
      case 'start':
        if (this.state !== 'title') return false;
        this.reset('playing', this.stageIndex);
        return true;
      case 'title':
        this.reset('title', this.stageIndex);
        return true;
      case 'retry_stage':
        if (this.state !== 'gameover') return false;
        this.reset('playing', this.stageIndex);
        return true;
      case 'restart':
        this.reset('playing');
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        this.direction = 0;
        this.targetX = this.paddle.x;
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.stageIndex >= STAGES.length - 1) return false;
        this.stageIndex += 1;
        this.loadStage();
        this.state = 'playing';
        return true;
      case 'launch':
      case 'primary':
        if (this.state !== 'playing') return false;
        return this.launch();
      case 'left':
      case 'right':
        if (this.state !== 'playing') return false;
        this.moveTo(this.paddle.x + (action === 'left' ? -1 : 1) * 54);
        return true;
      default:
        return false;
    }
  }

  moveTo(x) {
    if (Number.isFinite(x)) this.targetX = clamp(x, FIELD.side, FIELD.width - FIELD.side);
  }

  selectStage(number) {
    if (this.state !== 'title' || !Number.isInteger(number) || number < 1 || number > STAGES.length) return false;
    this.stageIndex = number - 1;
    this.loadStage();
    return true;
  }

  trackPointer(x) {
    this.moveTo(x);
    this.positionPaddle(this.targetX);
  }

  positionPaddle(x) {
    const half = this.paddle.width / 2;
    this.paddle.x = clamp(x, FIELD.side + half, FIELD.width - FIELD.side - half);
    for (const ball of this.balls) if (ball.attached) ball.x = this.paddle.x;
  }

  get serveAngle() {
    const offset = (this.paddle.x - FIELD.width / 2) / (FIELD.width / 2 - FIELD.side);
    return this.serveDirection * 0.29 + offset * 0.27;
  }

  launch() {
    const ball = this.balls.find((item) => item.attached);
    if (!ball) return false;
    const speed = Math.min(FIELD.maxSpeed, FIELD.startSpeed + FIELD.stageSpeedStep * this.stageIndex + this.stageBreaks * 1.2);
    const angle = this.serveAngle;
    ball.attached = false;
    ball.vx = Math.sin(angle) * speed;
    ball.vy = -Math.cos(angle) * speed;
    this.serveDirection *= -1;
    if (this.pendingMulti) {
      this.pendingMulti = false;
      this.splitBall(ball);
    }
    this.emit('launch', ball.x, ball.y, '#a3fce2');
    return true;
  }

  emit(type, x = 0, y = 0, color = '#a3fce2', data = '', impact = {}) {
    this.events.push({ type, x, y, color, data, ...impact });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  step(dt) {
    if (this.state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, FIELD.maxFrame);
    const travel = FIELD.paddleSpeed * dt;
    if (this.direction) this.targetX = this.paddle.x + this.direction * travel;
    this.positionPaddle(this.paddle.x + clamp(this.targetX - this.paddle.x, -travel, travel));
    const frozen = Math.min(this.hitstop, dt);
    this.hitstop -= frozen;
    dt -= frozen;
    if (dt <= EPSILON) return;
    for (const name of Object.keys(this.timers)) this.timers[name] = Math.max(0, this.timers[name] - dt);
    this.paddle.width = this.timers.wide > 0 ? FIELD.wideWidth : FIELD.paddleWidth;
    this.positionPaddle(this.paddle.x);

    for (const ball of this.balls) {
      if (!ball.attached) this.moveBall(ball, dt * (this.timers.slow > 0 ? FIELD.slowScale : 1));
      if (this.remaining === 0 || this.hitstop > 0) break;
    }

    if (this.remaining > 0 && this.hitstop === 0) this.updateLasers(dt);
    if (this.remaining === 0) {
      this.state = 'victory';
      this.emit('clear', FIELD.width / 2, 290, this.level.accent);
      return;
    }

    if (this.hitstop > 0) return;
    this.updateDrops(dt);
    this.balls = this.balls.filter((ball) => ball.y - FIELD.radius < FIELD.height);
    if (this.balls.length > 0) return;
    this.lives -= 1;
    this.emit('lose', this.paddle.x, FIELD.paddleY, '#ff8b9d');
    if (this.lives === 0) this.state = 'gameover';
    else this.resetServe();
  }

  moveBall(ball, time) {
    const radius = FIELD.radius;
    const fiery = this.timers.fire > 0;
    for (let count = 0; count < 16 && time > EPSILON; count += 1) {
      let first = time + EPSILON;
      let contacts = [];
      function add(hit, kind, brick) {
        if (!hit || hit.t < -EPSILON || hit.t > time + EPSILON) return;
        if (hit.t < first - EPSILON) {
          first = hit.t;
          contacts = [];
        }
        if (Math.abs(hit.t - first) <= EPSILON) contacts.push({ ...hit, kind, brick });
      }

      if (ball.vx < 0) add({ t: (FIELD.side + radius - ball.x) / ball.vx, nx: 1, ny: 0 }, 'wall');
      if (ball.vx > 0) add({ t: (FIELD.width - FIELD.side - radius - ball.x) / ball.vx, nx: -1, ny: 0 }, 'wall');
      if (ball.vy < 0) add({ t: (FIELD.ceiling + radius - ball.y) / ball.vy, nx: 0, ny: 1 }, 'wall');

      if (ball.vy > 0 && ball.y <= FIELD.paddleY) {
        const paddle = {
          x: this.paddle.x - this.paddle.width / 2, y: FIELD.paddleY,
          w: this.paddle.width, h: FIELD.paddleHeight,
        };
        const hit = sweepCircleAabb(ball.x, ball.y, ball.vx, ball.vy, radius, paddle, time);
        if (hit && hit.ny <= 0) add(hit, 'paddle');
        // A pointer can move the paddle under a ball between physics ticks.
        if (ball.y > paddle.y - radius && ball.x >= paddle.x && ball.x <= paddle.x + paddle.w) {
          add({ t: 0, nx: 0, ny: -1 }, 'paddle');
        }
      }

      for (const brick of this.bricks) {
        if (!brick.alive) continue;
        add(sweepCircleAabb(ball.x, ball.y, ball.vx, ball.vy, radius, brick, time), 'brick', brick);
      }

      if (contacts.length === 0) {
        ball.x += ball.vx * time;
        ball.y += ball.vy * time;
        return;
      }

      const travel = Math.max(0, first);
      ball.x += ball.vx * travel;
      ball.y += ball.vy * travel;
      time -= travel;

      const breaksBefore = this.stageBreaks;
      const solid = [];
      let paddleHit = false;
      for (const contact of contacts) {
        if (contact.kind === 'brick') {
          if (contact.brick.alive) this.hitBrick(contact.brick, fiery, contact.nx, contact.ny);
          if (!fiery || contact.brick.kind === 'bumper') solid.push(contact);
        } else if (contact.kind === 'paddle') {
          paddleHit = true;
        } else {
          solid.push(contact);
        }
      }

      if (paddleHit) {
        const speed = Math.min(FIELD.maxSpeed, Math.hypot(ball.vx, ball.vy) + 8);
        const offset = clamp((ball.x - this.paddle.x) / (this.paddle.width / 2), -1, 1);
        const angle = offset * FIELD.maxBounceAngle;
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        ball.y = Math.min(ball.y, FIELD.paddleY - radius - CONTACT_GAP);
        this.combo = 0;
        this.nudge(ball, speed, []);
        this.emit('paddle', ball.x, ball.y, '#a3fce2', '', { nx: offset, ny: -1 });
      }

      if (solid.length) {
        const normals = solid.filter((hit, index) =>
          solid.findIndex((other) => other.nx * hit.nx + other.ny * hit.ny > 0.9999) === index);
        const nx = normals.reduce((sum, hit) => sum + hit.nx, 0);
        const ny = normals.reduce((sum, hit) => sum + hit.ny, 0);
        const length = Math.hypot(nx, ny);
        if (length > EPSILON) {
          const ux = nx / length;
          const uy = ny / length;
          const dot = ball.vx * ux + ball.vy * uy;
          if (dot < 0) {
            ball.vx -= 2 * dot * ux;
            ball.vy -= 2 * dot * uy;
          }
        }
        // A combined corner response can point back into one of the faces.
        // Project against any such face while preserving the incoming speed.
        const speed = Math.hypot(ball.vx, ball.vy);
        for (const hit of normals) {
          const dot = ball.vx * hit.nx + ball.vy * hit.ny;
          if (dot < 0) {
            ball.vx -= 2 * dot * hit.nx;
            ball.vy -= 2 * dot * hit.ny;
          }
        }
        this.nudge(ball, speed, normals);
        if (length > EPSILON) {
          ball.x += CONTACT_GAP * nx / length;
          ball.y += CONTACT_GAP * ny / length;
        }
        if (solid.some((hit) => hit.kind === 'wall')) this.emit('wall', ball.x, ball.y, '#82d6ff');
      }
      if (this.stageBreaks > breaksBefore) {
        const speed = Math.hypot(ball.vx, ball.vy);
        const scale = Math.min(FIELD.maxSpeed, speed + (this.stageBreaks - breaksBefore) * 1.5) / speed;
        ball.vx *= scale;
        ball.vy *= scale;
      }
      if (this.remaining === 0 || this.hitstop > 0) return;
    }
  }

  nudge(ball, speed, normals) {
    if (Math.abs(ball.vy) < speed * FIELD.minVerticalRatio) {
      const vertical = speed * FIELD.minVerticalRatio;
      const horizontal = Math.sqrt(speed ** 2 - vertical ** 2);
      const xSign = Math.sign(ball.vx) || 1;
      const ySign = Math.sign(ball.vy) || 1;
      for (const [vx, vy] of [[xSign * horizontal, ySign * vertical], [xSign * horizontal, -ySign * vertical]]) {
        if (normals.every((hit) => vx * hit.nx + vy * hit.ny >= -EPSILON)) {
          ball.vx = vx;
          ball.vy = vy;
          return;
        }
      }
    }
    if (Math.abs(ball.vx) < speed * 0.045) {
      const horizontal = speed * 0.085;
      const vy = Math.sign(ball.vy) * Math.sqrt(speed ** 2 - horizontal ** 2);
      for (const vx of [horizontal, -horizontal]) {
        if (normals.every((hit) => vx * hit.nx + vy * hit.ny >= -EPSILON)) {
          ball.vx = vx;
          ball.vy = vy;
          return;
        }
      }
    }
  }

  hitBrick(brick, force = false, nx = 0, ny = 1) {
    if (!brick.alive) return;
    const x = brick.x + brick.w / 2;
    const y = brick.y + brick.h / 2;
    const impact = { id: brick.id, nx, ny };
    if (brick.kind === 'bumper') {
      this.emit('bumper', x, y, brick.color, '', impact);
      return;
    }

    brick.hp -= 1;
    if (brick.hp > 0 && !force) {
      this.emit('armor', x, y, brick.color, '', impact);
      return;
    }

    brick.alive = false;
    this.remaining -= 1;
    this.combo += 1;
    const points = BRICK[brick.kind].points + 20 * Math.min(10, this.combo - 1);
    this.score += points;
    this.breaks += 1;
    this.stageBreaks += 1;
    const event = { armor: 'armorBreak', tnt: 'blast' }[brick.kind] ?? 'brick';
    this.hitstop = Math.max(this.hitstop, { blast: 0.024, armorBreak: 0.020 }[event] ?? 0);
    this.emit(event, x, y, brick.color, '', { ...impact, combo: this.combo, points });
    if (this.stageBreaks % FIELD.dropEvery === 0) {
      const name = POWER_ORDER[(this.stageBreaks / FIELD.dropEvery - 1 + this.stageIndex) % POWER_ORDER.length];
      this.drops.push({ name, x, y });
    }

    if (brick.kind === 'tnt') {
      for (const neighbor of this.bricks) {
        if (neighbor.alive && neighbor.kind !== 'bumper' &&
          Math.abs(neighbor.row - brick.row) <= 1 && Math.abs(neighbor.column - brick.column) <= 1) {
          this.hitBrick(neighbor, true, Math.sign(neighbor.column - brick.column), Math.sign(neighbor.row - brick.row));
        }
      }
    }
  }

  updateDrops(dt) {
    const half = this.paddle.width / 2;
    this.drops = this.drops.filter((drop) => {
      const before = drop.y;
      drop.y += FIELD.dropSpeed * dt;
      const reaches = drop.y + FIELD.dropRadius >= FIELD.paddleY;
      const aboveBase = before - FIELD.dropRadius <= FIELD.paddleY + FIELD.paddleHeight;
      if (reaches && aboveBase && Math.abs(drop.x - this.paddle.x) <= half + FIELD.dropRadius) {
        this.collect(drop.name, drop.x, drop.y);
        return false;
      }
      return drop.y < FIELD.height + FIELD.dropRadius;
    });
  }

  collect(name, x, y) {
    if (name === 'multi') {
      const source = this.balls.find((ball) => !ball.attached && ball.y < FIELD.paddleY - FIELD.radius);
      if (source) this.splitBall(source);
      else this.pendingMulti = true;
    } else {
      this.timers[name] = POWER[name].duration;
      if (name === 'wide') {
        this.paddle.width = FIELD.wideWidth;
        this.positionPaddle(this.paddle.x);
      }
      if (name === 'laser') this.laserClock = 0;
    }
    this.emit('power', x, y, POWER[name].color, name);
  }

  splitBall(source) {
    for (const angle of [-0.31, 0.31]) {
      if (this.balls.length >= FIELD.maxBalls) break;
      const vx = source.vx * Math.cos(angle) - source.vy * Math.sin(angle);
      const vy = source.vx * Math.sin(angle) + source.vy * Math.cos(angle);
      const ball = this.makeBall(source.x, source.y, vx, vy);
      this.nudge(ball, Math.hypot(vx, vy), []);
      this.balls.push(ball);
    }
  }

  updateLasers(dt) {
    if (this.timers.laser > 0) {
      this.laserClock -= dt;
      if (this.laserClock <= 0) {
        this.laserClock += FIELD.laserInterval;
        const offset = this.paddle.width / 2 - 7;
        for (const x of [this.paddle.x - offset, this.paddle.x + offset]) {
          this.shots.push({ x, y: FIELD.paddleY });
        }
        this.emit('laser', this.paddle.x, FIELD.paddleY);
      }
    }

    this.shots = this.shots.filter((shot) => {
      const end = shot.y - FIELD.laserSpeed * dt;
      let hit = null;
      for (const brick of this.bricks) {
        if (!brick.alive || shot.x < brick.x || shot.x > brick.x + brick.w) continue;
        const bottom = brick.y + brick.h;
        if (end <= bottom && shot.y >= brick.y && (!hit || brick.y > hit.y)) hit = brick;
      }
      if (hit) {
        this.hitBrick(hit);
        return false;
      }
      shot.y = end;
      return shot.y > FIELD.ceiling;
    });
  }
}
