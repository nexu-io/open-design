(() => {
  'use strict';
  const config = window.GolfConfig;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const inside = (x, z, patch) => ((x - patch.x) / patch.rx) ** 2 + ((z - patch.y) / patch.ry) ** 2 < 1;
  const speed = ball => Math.hypot(ball.vx, ball.vz);

  class GolfGame {
    constructor() {
      this.levelIndex = 0;
      this.tick = 0;
      this.score = 0;
      this.combo = 0;
      this.completed = 0;
      this.load(0, 'ready');
    }

    load(index, phase) {
      this.levelIndex = clamp(index, 0, config.levels.length - 1);
      this.level = config.levels[this.levelIndex];
      const [x, z] = this.level.tee;
      this.ball = { x, z, vx: 0, vz: 0 };
      this.lie = { x, z };
      this.phase = phase;
      this.shots = 0;
      this.penalties = 0;
      this.earned = 0;
      this.events = [];
      this.moving = false;
      this.resetTime = 0;
      this.sinkTime = 0;
      this.timeBank = 0;
    }

    select(index) {
      if (Number.isInteger(index) && this.phase === 'ready') this.load(index, 'ready');
    }

    start(index = this.levelIndex) {
      this.score = 0;
      this.combo = 0;
      this.completed = 0;
      this.load(index, 'playing');
    }

    restart() {
      if (this.phase === 'win') {
        this.score -= this.earned;
        this.combo = this.previousCombo;
        this.completed -= 1;
      }
      this.load(this.levelIndex, 'playing');
    }

    next() {
      if (this.phase !== 'win' || this.levelIndex + 1 >= config.levels.length) return false;
      this.load(this.levelIndex + 1, 'playing');
      return true;
    }

    readyForShot() {
      return this.phase === 'playing' && !this.moving;
    }

    putt(x, z, power) {
      if (!this.readyForShot() || ![x, z, power].every(Number.isFinite)) return false;
      const length = Math.hypot(x, z);
      if (length < 0.01 || power <= 0) return false;
      const velocity = clamp(power, 0.075, 1) * config.maxSpeed;
      const ball = this.ball;
      this.lie = { x: ball.x, z: ball.z };
      ball.vx = x / length * velocity;
      ball.vz = z / length * velocity;
      this.shots += 1;
      this.moving = true;
      this.emit('putt', ball.x, ball.z, power);
      return true;
    }

    tap(x, z) {
      const dx = x - this.ball.x;
      const dz = z - this.ball.z;
      const distance = Math.hypot(dx, dz);
      const power = Math.sqrt(2 * config.roll * Math.min(distance + 15, 1600)) / config.maxSpeed;
      return this.putt(dx, dz, power);
    }

    emit(type, x, z, value = 0) {
      this.events.push({ type, x, z, value });
    }

    update(dt) {
      if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      this.tick += 1;
      this.timeBank += Math.min(dt, 0.05);
      while (this.timeBank >= config.step && this.phase === 'playing') {
        this.timeBank -= config.step;
        if (this.moving) this.step(config.step);
      }
    }

    step(dt) {
      const ball = this.ball;
      if (this.resetTime > 0) {
        this.resetTime -= dt;
        if (this.resetTime <= 0) {
          Object.assign(ball, this.lie, { vx: 0, vz: 0 });
          this.finishStroke();
        }
        return;
      }
      if (this.sinkTime > 0) {
        this.sinkTime -= dt;
        if (this.sinkTime <= 0) this.win();
        return;
      }

      ball.x += ball.vx * dt;
      ball.z += ball.vz * dt;
      this.collide();
      const [pinX, pinZ] = this.level.pin;
      const distance = Math.hypot(ball.x - pinX, ball.z - pinZ);
      if (distance < config.cupRadius && speed(ball) <= config.cupSpeed) {
        Object.assign(ball, { x: pinX, z: pinZ, vx: 0, vz: 0 });
        this.sinkTime = 0.33;
        this.emit('cup', pinX, pinZ);
        return;
      }
      if (this.level.water.some(patch => inside(ball.x, ball.z, patch))) {
        this.penalties += 1;
        this.shots += 1;
        this.resetTime = 0.62;
        this.emit('splash', ball.x, ball.z, 1);
        return;
      }
      const friction = this.level.sand.some(patch => inside(ball.x, ball.z, patch)) ? config.sandRoll : config.roll;
      const velocity = speed(ball);
      const next = velocity - friction * dt;
      if (next <= config.settleSpeed) {
        this.finishStroke();
        return;
      }
      ball.vx *= next / velocity;
      ball.vz *= next / velocity;
    }

    collide() {
      const b = this.ball;
      const low = config.rail + config.ballRadius;
      const highX = config.width - low;
      const highZ = config.depth - low;
      const impact = speed(b);
      const nextX = clamp(b.x, low, highX);
      const nextZ = clamp(b.z, low, highZ);
      let hit = b.x !== nextX || b.z !== nextZ;
      if (b.x !== nextX) b.vx = -b.vx * config.rebound;
      if (b.z !== nextZ) b.vz = -b.vz * config.rebound;
      b.x = nextX;
      b.z = nextZ;
      for (const { x, y, w, h } of this.level.walls) {
        const radius = config.ballRadius;
        const dx = b.x - clamp(b.x, x, x + w);
        const dz = b.z - clamp(b.z, y, y + h);
        const distance = Math.hypot(dx, dz);
        if (distance >= radius) continue;
        let nx = dx / distance;
        let nz = dz / distance;
        let separation = radius - distance;
        if (distance === 0) {
          const sides = [b.x - x, x + w - b.x, b.z - y, y + h - b.z];
          const side = sides.indexOf(Math.min(...sides));
          [nx, nz] = [[-1, 0], [1, 0], [0, -1], [0, 1]][side];
          separation = radius + sides[side];
        }
        b.x += nx * separation;
        b.z += nz * separation;
        const dot = b.vx * nx + b.vz * nz;
        if (dot < 0) {
          b.vx -= (1 + config.rebound) * dot * nx;
          b.vz -= (1 + config.rebound) * dot * nz;
          hit = true;
        }
      }
      if (hit && impact > 50) this.emit('bank', b.x, b.z, impact / config.maxSpeed);
    }

    finishStroke() {
      this.ball.vx = 0;
      this.ball.vz = 0;
      this.moving = false;
      if (this.shots >= this.level.limit) {
        this.phase = 'loss';
        this.emit('loss', this.ball.x, this.ball.z);
      }
    }

    win() {
      this.previousCombo = this.combo;
      this.combo = this.shots <= this.level.par ? this.combo + 1 : 0;
      this.earned = Math.max(100, 500 + 125 * (this.level.par - this.shots)) + 75 * Math.max(0, this.combo - 1);
      this.score += this.earned;
      this.completed += 1;
      this.moving = false;
      this.phase = 'win';
      this.emit('win', this.ball.x, this.ball.z, this.earned);
    }
  }

  window.GolfGame = GolfGame;
})();
