import { FIELD, RULES, STAGES, clamp } from './config.js';

const { halfWidth, halfLength, goalHeight, ballRadius } = FIELD;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const fighter = (side, z) => ({ side, x: 0, z, h: 0, vy: 0, vx: 0, vz: 0, facingX: 0, facingZ: side === 'home' ? -1 : 1, stride: 0, kick: 0 });
const centerBall = () => ({ x: 0, z: 0, h: ballRadius, vx: 0, vz: 0, vy: 0, spin: 0, owner: null, free: 0, last: null, power: 0 });

export class Game {
  constructor() {
    this.level = 0;
    this.phase = 'ready';
    this.events = [];
    this.reset();
  }

  get stage() { return STAGES[this.level]; }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  reset() {
    this.score = 0;
    this.conceded = 0;
    this.shots = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.time = this.stage.time;
    this.overtime = false;
    this.resetPositions();
  }

  resetPositions() {
    this.home = fighter('home', 53);
    this.away = fighter('away', -57);
    this.ball = centerBall();
    this.charge = 0;
    this.charging = false;
    this.cooldown = 0;
    this.botDelay = 0;
    this.kickoff = RULES.kickoffTime;
    this.goalPause = 0;
  }

  select(level) {
    if (this.phase !== 'ready' || !Number.isInteger(level)) return false;
    this.level = clamp(level, 0, STAGES.length - 1);
    this.reset();
    return true;
  }

  start() {
    this.reset();
    this.events.length = 0;
    this.phase = 'playing';
    this.emit('whistle');
    return true;
  }

  dispatch(action, data = {}) {
    switch (action) {
      case 'start': return this.phase === 'ready' && this.start();
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.charging = false;
        this.charge = 0;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level >= STAGES.length - 1) return false;
        this.level++;
        return this.start();
      case 'menu':
        this.phase = 'ready';
        this.events.length = 0;
        this.reset();
        return true;
      case 'select_stage': return this.select(data.level - 1);
      default: break;
    }

    if (this.phase !== 'playing' || this.goalPause || this.kickoff > .26) return false;
    switch (action) {
      case 'jump': return this.jump(this.home);
      case 'shoot_press':
        this.charging = true;
        this.charge = 0;
        return true;
      case 'shoot_cancel':
        this.charging = false;
        this.charge = 0;
        return true;
      case 'shoot_release':
        if (!this.charging) return false;
        this.charging = false;
        return this.shoot(clamp(this.charge / RULES.chargeTime, 0, 1));
      case 'shoot': return this.shoot(Number.isFinite(data.power) ? clamp(data.power, 0, 1) : .28);
      default: return false;
    }
  }

  jump(actor) {
    if (actor.h > 0 || actor.vy > 0) return false;
    actor.vy = RULES.jumpSpeed;
    this.emit('jump', { x: actor.x, z: actor.z, side: actor.side });
    return true;
  }

  canStrike(actor) {
    const { ball } = this;
    return ball.owner === actor.side || (!ball.owner && distance(actor, ball) < 23 && Math.abs(actor.h + 5 - ball.h) < 15);
  }

  shoot(power) {
    this.charge = 0;
    if (!this.canStrike(this.home)) {
      this.home.kick = .18;
      return false;
    }
    const aim = clamp(this.home.facingX, -1, 1);
    const corner = this.stage.goal - ballRadius - 2;
    const targetX = clamp(aim * corner * (.58 + power * .42) + this.home.x * .08, -corner, corner);
    this.strike(this.home, power, targetX, aim * (18 + power * 75));
    this.shots++;
    return true;
  }

  strike(actor, power, targetX, spin) {
    const ball = this.ball;
    const direction = actor.side === 'home' ? -1 : 1;
    const goalZ = direction * (halfLength + ballRadius);
    const distanceZ = Math.max(11, (goalZ - ball.z) * direction);
    const speed = 250 + power * 175;
    const travel = distanceZ / speed;
    const curve = spin + this.stage.curve;
    const volley = actor.h > 3;
    ball.owner = null;
    ball.last = actor.side;
    ball.power = power;
    ball.free = .24;
    ball.vx = clamp((targetX - ball.x) / travel - curve * travel * .48, -speed * .85, speed * .85);
    ball.vz = speed * direction;
    ball.vy = power < .19 && !volley ? 0 : 26 + power * 47 + (volley ? 15 : 0);
    ball.h = Math.max(ball.h, ballRadius + (volley ? actor.h * .6 : 0));
    ball.spin = spin;
    actor.kick = .25;
    this.cooldown = .52;
    this.emit('shot', { x: ball.x, z: ball.z, h: ball.h, power, side: actor.side, volley });
  }

  move(actor, dx, dz, speed, dt) {
    const length = Math.hypot(dx, dz);
    const scale = Math.max(1, length);
    const response = Math.min(1, dt * 15);
    actor.vx += (dx / scale * speed - actor.vx) * response;
    actor.vz += (dz / scale * speed - actor.vz) * response;
    actor.x = clamp(actor.x + actor.vx * dt, -halfWidth + 9, halfWidth - 9);
    actor.z = clamp(actor.z + actor.vz * dt, -halfLength + 9, halfLength - 9);
    if (length > .08) {
      actor.facingX = dx / length;
      actor.facingZ = dz / length;
    }
    actor.stride += Math.hypot(actor.vx, actor.vz) * dt * .085;
    actor.kick = Math.max(0, actor.kick - dt);
    if (actor.h > 0 || actor.vy > 0) {
      actor.vy -= RULES.gravity * dt;
      actor.h = Math.max(0, actor.h + actor.vy * dt);
      if (!actor.h) actor.vy = 0;
    }
  }

  steerRival(dt) {
    const { ball, away, home, stage } = this;
    const carrying = ball.owner === 'away';
    let x = carrying ? Math.sin(away.z * .04 + this.level) * (28 + stage.press * 25) : ball.x + ball.vx * .11;
    let z = carrying ? halfLength : ball.z + ball.vz * .13;
    if (ball.owner === 'home') {
      const cover = Math.max(0, 1 - stage.press) * 46;
      x = home.x + home.vx * .14;
      z = home.z - cover + home.vz * .12;
    }
    if (distance(away, ball) <= 19 && ball.h > 20 && ball.h < 38 && stage.press >= .7) this.jump(away);
    this.move(away, (x - away.x) / 11, (z - away.z) / 11, stage.speed * (carrying ? .92 : 1), dt);

    if (!carrying) {
      this.botDelay = 0;
      return;
    }
    this.botDelay += dt;
    const lane = halfLength - away.z;
    if (this.botDelay > .57 && (lane < 120 + stage.press * 69 || (distance(away, home) < 32 && lane < 215))) {
      const corner = stage.goal - ballRadius - 4;
      const direction = home.x > 0 ? -1 : 1;
      this.strike(away, .20 + stage.press * .57, corner * direction * stage.accuracy, direction * 35 * stage.press);
    }
  }

  claim(actor, tackle = false) {
    const ball = this.ball;
    ball.owner = actor.side;
    ball.last = actor.side;
    ball.vx = ball.vz = ball.vy = ball.spin = ball.power = 0;
    this.cooldown = tackle ? .76 : .46;
    this.emit(tackle ? 'tackle' : 'touch', { x: ball.x, z: ball.z, side: actor.side });
  }

  followCarrier() {
    const carrier = this.ball.owner === 'home' ? this.home : this.away;
    const marker = carrier === this.home ? this.away : this.home;
    const { ball } = this;
    ball.x = clamp(carrier.x + carrier.facingX * 13, -halfWidth + ballRadius, halfWidth - ballRadius);
    ball.z = clamp(carrier.z + carrier.facingZ * 13, -halfLength + 1, halfLength - 1);
    ball.h = ballRadius + Math.min(carrier.h * .23, 5);
    const crowding = distance(marker, carrier) < RULES.tackleRadius;
    if (this.cooldown <= 0 && crowding && marker.h < 15 && carrier.h < 12) this.claim(marker, true);
  }

  advanceBall(dt) {
    const { ball, stage } = this;
    const lastX = ball.x;
    const lastH = ball.h;
    const lastZ = ball.z;
    ball.free = Math.max(0, ball.free - dt);
    if (Math.abs(ball.vz) > 25) ball.vx += (ball.spin + stage.curve) * dt;
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;

    if (ball.h > ballRadius || ball.vy > 0) {
      ball.vy -= RULES.gravity * dt;
      ball.h += ball.vy * dt;
      if (ball.h <= ballRadius) {
        ball.h = ballRadius;
        ball.vy = ball.vy < -59 ? -ball.vy * .30 : 0;
      }
    }
    const drag = Math.exp(-dt * (ball.h > ballRadius ? .16 : .61));
    ball.vx *= drag;
    ball.vz *= drag;

    if (Math.abs(ball.x) > halfWidth - ballRadius) {
      ball.x = Math.sign(ball.x) * (halfWidth - ballRadius);
      ball.vx *= -.70;
      ball.spin *= -.54;
      this.emit('wall', { x: ball.x, z: ball.z, h: ball.h });
    }
    if (Math.abs(ball.z) >= halfLength - ballRadius) {
      const end = Math.sign(ball.z);
      const line = end * (halfLength - ballRadius);
      const crossing = lastZ === ball.z ? 1 : clamp((line - lastZ) / (ball.z - lastZ), 0, 1);
      const mouthX = lastX + (ball.x - lastX) * crossing;
      const mouthH = lastH + (ball.h - lastH) * crossing;
      if (Math.abs(mouthX) <= stage.goal - ballRadius && mouthH <= goalHeight - ballRadius) {
        if (Math.abs(ball.z) >= halfLength + ballRadius * .5) this.goal(end < 0 ? 'home' : 'away');
      } else {
        ball.z = line;
        ball.vz *= -.66;
        ball.spin *= .36;
        this.emit('wall', { x: ball.x, z: ball.z, h: ball.h });
      }
    }
    if (this.goalPause || this.phase !== 'playing') return;

    const actors = [this.home, this.away].sort((a, b) => distance(a, ball) - distance(b, ball));
    const fast = Math.hypot(ball.vx, ball.vz) > 190;
    for (const actor of actors) {
      if ((ball.free > 0 && ball.last === actor.side) || Math.abs(ball.z) > halfLength - 5) continue;
      if (Math.abs(actor.h + 6 - ball.h) > (fast ? 11 : 13)) continue;
      if (distance(actor, ball) <= (fast ? 11 : RULES.controlRadius)) {
        this.claim(actor, fast);
        break;
      }
    }
  }

  goal(side) {
    if (side === 'home') {
      this.score++;
      this.streak++;
      this.bestStreak = Math.max(this.streak, this.bestStreak);
    } else {
      this.conceded++;
      this.streak = 0;
    }
    const { ball } = this;
    const corner = Math.abs(ball.x) > this.stage.goal * .58 && ball.h > 13;
    this.emit('goal', { x: ball.x, z: ball.z, h: ball.h, side, streak: this.streak, corner, power: ball.power });
    ball.vx = ball.vz = ball.vy = 0;
    this.goalPause = RULES.goalTime;
    this.charge = 0;
    this.charging = false;
  }

  finish() {
    this.phase = this.score > this.conceded ? 'win' : 'loss';
    this.emit('finish', { won: this.phase === 'win' });
  }

  update(dt, input = { x: 0, z: 0 }) {
    if (this.phase !== 'playing') return;
    if (this.goalPause > 0) {
      this.goalPause -= dt;
      if (this.goalPause <= 0) {
        if (this.overtime || Math.max(this.score, this.conceded) >= this.stage.target) this.finish();
        else {
          this.resetPositions();
          this.emit('whistle');
        }
      }
      return;
    }
    if (this.kickoff > 0) {
      this.kickoff = Math.max(0, this.kickoff - dt);
      if (this.kickoff > .26) return;
    }
    this.cooldown -= dt;
    if (this.charging) this.charge = Math.min(RULES.chargeTime, this.charge + dt);
    this.move(this.home, input.x, input.z, RULES.playerSpeed * (this.charging ? .79 : 1), dt);
    this.steerRival(dt);
    if (this.ball.owner) this.followCarrier();
    else this.advanceBall(dt);

    if (this.goalPause > 0 || this.overtime) return;
    this.time = Math.max(0, this.time - dt);
    if (this.time === 0) {
      if (this.score !== this.conceded) this.finish();
      else {
        this.resetPositions();
        this.overtime = true;
        this.emit('overtime');
      }
    }
  }
}

export function runSelfTests() {
  const game = new Game();
  const results = {};
  const check = (name, condition, detail) => { results[name] = { pass: Boolean(condition), detail }; };
  const step = (seconds, input) => {
    for (let frame = 0; frame < seconds * 120; frame++) game.update(1 / 120, input);
  };

  check('stageSelection', game.select(9) && game.stage.name === 'Cage Final' && game.phase === 'ready', 'Stage selection updates rules while ready.');
  game.select(0);
  game.dispatch('start');
  step(1);
  game.dispatch('pause');
  const pausedTime = game.time;
  step(.5, { x: 1, z: 0 });
  check('pauseAndResume', game.time === pausedTime && game.home.x === 0 && game.dispatch('resume'), 'Pause freezes the match clock and movement.');
  step(.4, { x: 1, z: 0 });
  game.dispatch('jump');
  step(.15);
  check('moveAndJump', game.home.x > 15 && game.home.h > 8, 'Movement and jump advance through simulation steps.');

  game.start();
  game.kickoff = 0;
  game.home.x = 16;
  game.home.z = -102;
  game.away.x = -108;
  game.home.facingX = .8;
  Object.assign(game.ball, { x: 16, z: -100, owner: 'home' });
  game.dispatch('shoot_press');
  step(.8);
  const shot = game.dispatch('shoot_release');
  const curled = game.ball.vz < -350 && game.ball.spin > 30;
  step(.5);
  check('chargedCurve', shot && curled && game.shots === 1 && game.score === 1, 'Charged shots curve, cross the goal line and count once.');

  step(1.6);
  game.score = game.stage.target - 1;
  game.goal('home');
  step(1.5);
  check('winAndAdvance', game.phase === 'win' && game.dispatch('next_level') && game.level === 1 && game.score === 0, 'Reaching the target wins and the next stage starts fresh.');

  game.time = .01;
  game.kickoff = 0;
  step(.1);
  game.goal('away');
  step(1.5);
  check('goldenGoal', game.overtime && game.phase === 'loss' && game.conceded === 1, 'A tie enters golden goal and the next score decides the match.');

  game.start();
  game.ball.x = halfWidth;
  game.ball.vx = 100;
  game.advanceBall(1 / 120);
  check('wallRebound', game.ball.vx < 0 && game.ball.x <= halfWidth - ballRadius, 'The cage walls rebound the ball within bounds.');
  return results;
}
