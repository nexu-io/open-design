import { LEVELS, PHYSICS } from './config.js';

const { radius, acceleration, grip, braking, topSpeed, gravity, edgeGrace, attempts } = PHYSICS;
const closeTo = (a, b, reach) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 <= reach ** 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const bridgeLive = (piece, switches, time) => !piece.switchId || (switches[piece.switchId] ?? 0) > time;
export const heightOn = (piece, z) => piece.low + (piece.high - piece.low) * clamp((-z - piece.from) / (piece.to - piece.from), 0, 1);
export const bumperX = (bumper, time) => bumper.x + bumper.range * Math.sin(time * 2 * Math.PI / bumper.period + bumper.phase);

export function surfaceAt(level, x, z, switches = {}, time = 0, margin = 0) {
  let surface;
  let height = -Infinity;
  for (const piece of level.track) {
    if (!bridgeLive(piece, switches, time) || Math.abs(x - piece.x) > piece.width / 2 + margin ||
        -z < piece.from - margin || -z > piece.to + margin) continue;
    const candidate = heightOn(piece, z);
    if (candidate > height) {
      height = candidate;
      surface = piece;
    }
  }
  return { surface, height };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.time = 0;
    this.score = 0;
    this.combo = 0;
    this.lastGem = -Infinity;
    this.lives = attempts;
    this.gems = new Set();
    this.switches = {};
    this.plateContact = new Set();
    this.checkpoint = false;
    this.bumpReady = 0;
    this.events = [];
    this.spawn(this.level.start);
    return true;
  }

  spawn(point) {
    const { surface, height } = surfaceAt(this.level, point.x, point.z, this.switches, this.time);
    this.ball = { ...point, y: height + radius, vx: 0, vz: 0, vy: 0, surface };
    this.plateContact.clear();
  }

  emit(type, extra = {}) {
    const { x, y, z } = this.ball;
    this.events.push({ type, x, y, z, ...extra });
  }

  step(dt, inputX = 0, inputZ = 0) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 1 / 60);
    this.tick++;
    this.time += dt;

    const ball = this.ball;
    const magnitude = Math.hypot(inputX, inputZ);
    const resistance = magnitude > 0.025 ? grip : braking;
    const push = acceleration * (ball.surface ? 1 : 0.32) * dt / Math.max(1, magnitude);
    const drag = Math.exp(-resistance * dt * (ball.surface ? 1 : 0.23));
    ball.vx = ball.vx * drag + inputX * push;
    ball.vz = ball.vz * drag + inputZ * push;
    const speed = Math.hypot(ball.vx, ball.vz);
    if (speed > topSpeed) {
      ball.vx *= topSpeed / speed;
      ball.vz *= topSpeed / speed;
    }

    const x = ball.x + ball.vx * dt;
    const z = ball.z + ball.vz * dt;
    const { surface, height } = surfaceAt(this.level, x, z, this.switches, this.time, edgeGrace);
    const floor = height + radius;
    const grounded = Boolean(ball.surface);
    if (grounded && floor > ball.y + 0.25) {
      ball.vx *= -0.22;
      ball.vz *= -0.22;
    } else {
      ball.x = x;
      ball.z = z;
      if (grounded && Math.abs(ball.y - floor) < 0.25) {
        ball.y = floor;
        ball.surface = surface;
      } else {
        if (grounded && ball.surface.launch && -z > ball.surface.to && ball.vz < -2) {
          const slope = (ball.surface.high - ball.surface.low) / (ball.surface.to - ball.surface.from);
          ball.vy = -ball.vz * slope + 0.52;
          this.emit('launch');
        }
        ball.surface = undefined;
        const previousY = ball.y;
        ball.vy -= gravity * dt;
        ball.y += ball.vy * dt;
        if (ball.vy < 0 && previousY >= floor - 0.025 && ball.y <= floor) {
          if (ball.vy < -1.8) this.emit('land');
          ball.y = floor;
          ball.vy = 0;
          ball.surface = surface;
        }
      }
    }

    if (ball.y < Math.min(-3.4, -radius - 2.5)) {
      this.lives--;
      this.combo = 0;
      this.lastGem = -Infinity;
      if (this.lives === 0) {
        this.phase = 'gameover';
        this.emit('loss');
      } else {
        this.spawn(this.checkpoint ? this.level.checkpoint : this.level.start);
        this.emit('respawn');
      }
      return;
    }

    if (ball.surface) this.checkTrack();
  }

  checkTrack() {
    const ball = this.ball;
    for (const plate of this.level.switches ?? []) {
      if (!closeTo(ball, plate, 0.53)) {
        this.plateContact.delete(plate.id);
      } else if (!this.plateContact.has(plate.id)) {
        this.plateContact.add(plate.id);
        this.switches[plate.id] = plate.duration ? this.time + plate.duration : Infinity;
        this.emit('switch');
      }
    }

    if (!this.checkpoint && this.level.checkpoint && closeTo(ball, this.level.checkpoint, 0.55)) {
      this.checkpoint = true;
      this.emit('checkpoint');
    }

    for (const bumper of this.level.bumpers ?? []) {
      const dx = ball.x - bumperX(bumper, this.time);
      const dz = ball.z - bumper.z;
      const distance = Math.hypot(dx, dz);
      if (distance >= 0.81) continue;
      const nx = distance < 0.001 ? 0 : dx / distance;
      const nz = distance < 0.001 ? 1 : dz / distance;
      ball.x += nx * (0.81 - distance);
      ball.z += nz * (0.81 - distance);
      if (this.time >= this.bumpReady) {
        ball.vx = nx * 5;
        ball.vz = nz * 5;
        this.bumpReady = this.time + 0.22;
        this.emit('bump');
      }
    }

    this.level.gems.forEach((gem, i) => {
      if (this.gems.has(i) || !closeTo(ball, gem, 0.55)) return;
      this.gems.add(i);
      this.combo = this.time - this.lastGem <= 3.5 ? this.combo + 1 : 1;
      this.lastGem = this.time;
      const points = 100 * this.combo;
      this.score += points;
      this.emit('gem', { points, combo: this.combo });
    });

    if (closeTo(ball, this.level.goal, 0.62)) {
      this.phase = 'victory';
      const points = 500 + this.lives * 100;
      this.score += points;
      this.emit('win', { points });
    }
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }

  check('idleAndPause', 'Only playing advances the simulation tick.', game => {
    game.step(1 / 60);
    game.load(0);
    game.step(1 / 60);
    game.phase = 'paused';
    game.step(1 / 60);
    return game.tick === 1;
  });
  check('rollingAndBraking', 'Steering rolls forward and releasing slows the ball.', game => {
    game.load(0);
    for (let i = 0; i < 20; i++) game.step(1 / 60, 0, -1);
    const speed = Math.abs(game.ball.vz);
    for (let i = 0; i < 20; i++) game.step(1 / 60);
    return game.ball.z < -0.8 && Math.abs(game.ball.vz) < speed / 10;
  });
  check('firstStageClear', 'The first ramp, all three gems, and home can be reached with live physics.', game => {
    game.load(0);
    for (let i = 0; i < 240; i++) game.step(1 / 60, 0, -1);
    return game.phase === 'victory' && game.gems.size === 3 && game.score === 1400;
  });
  check('timedBridge', 'A timed switch activates its bridge and the bridge expires.', game => {
    game.load(5);
    const bridge = game.level.track.find(piece => piece.switchId);
    if (bridgeLive(bridge, game.switches, game.time)) return false;
    game.spawn(game.level.switches[0]);
    game.step(1 / 60);
    const active = bridgeLive(bridge, game.switches, game.time);
    for (let i = 0; i < 241; i++) game.step(1 / 60);
    return active && !bridgeLive(bridge, game.switches, game.time);
  });
  check('launchAndLanding', 'Full speed carries the ball across the launch gap.', game => {
    game.load(6);
    for (let i = 0; i < 250; i++) game.step(1 / 60, 0, -1);
    return game.events.some(event => event.type === 'launch') && game.events.some(event => event.type === 'land') &&
      game.phase === 'victory' && game.lives === attempts;
  });
  check('checkpointAndLoss', 'A fall returns to the checkpoint until all attempts are used.', game => {
    game.load(4);
    game.spawn(game.level.checkpoint);
    game.step(1 / 60);
    const fall = () => {
      for (let i = 0; i < 180 && game.phase === 'playing'; i++) {
        const lives = game.lives;
        game.step(1 / 60, 1, 0);
        if (lives !== game.lives) break;
      }
    };
    fall();
    const respawned = game.lives === 2 && closeTo(game.ball, game.level.checkpoint, 0.01);
    fall();
    fall();
    return respawned && game.phase === 'gameover' && game.lives === 0;
  });
  return results;
}
