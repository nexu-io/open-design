import { COLORS, DROPS, FIELD, LEVELS, POWERS, RULES } from './config.js';

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const startX = FIELD.width / 2;

function enterAxis(position, velocity, low, high) {
  if (velocity === 0) return position >= low && position <= high ? [-Infinity, Infinity] : null;
  const first = (low - position) / velocity;
  const second = (high - position) / velocity;
  return velocity > 0 ? [first, second] : [second, first];
}

function brickImpact(ball, brick, duration) {
  const r = RULES.radius;
  const x = enterAxis(ball.x, ball.vx, brick.x - r, brick.x + RULES.brickWidth + r);
  const y = enterAxis(ball.y, ball.vy, brick.y - r, brick.y + RULES.brickHeight + r);
  if (!x || !y) return null;
  const time = Math.max(x[0], y[0]);
  if (time < 0 || time > duration || time > Math.min(x[1], y[1])) return null;
  return { time, brick, axis: x[0] > y[0] ? 'x' : 'y' };
}

export class Game {
  constructor() {
    this.events = [];
    this.tick = 0;
    this.load(0);
    this.phase = 'title';
  }

  load(index, carry = false) {
    this.level = index;
    this.score = carry ? this.score : 0;
    this.lives = carry ? this.lives : RULES.lives;
    this.bestCombo = carry ? this.bestCombo : 0;
    this.combo = 0;
    this.phase = 'playing';
    this.x = this.target = startX;
    this.width = RULES.paddleWidth;
    this.cloudTime = 0;
    this.ward = 0;
    this.scrolls = [];
    this.events.length = 0;
    const pitch = RULES.brickWidth + RULES.brickGap;
    const left = (FIELD.width - (7 * pitch - RULES.brickGap)) / 2;
    this.bricks = LEVELS[index].rows.flatMap((row, y) => Array.from(row, (tile, x) => {
      const color = tile.toUpperCase();
      return COLORS[color] && {
        x: left + x * pitch,
        y: RULES.rowY + y * (RULES.brickHeight + RULES.brickGap),
        color,
        hp: color === 'A' ? 2 : 1,
        drop: DROPS[tile] ?? null,
      };
    }).filter(Boolean));
    this.readyOrb();
  }

  readyOrb() {
    this.balls = [{ x: this.x, y: RULES.paddleY - 12, vx: 0, vy: 0, served: false }];
  }

  aim(x) {
    if (Number.isFinite(x)) this.target = clamp(x, FIELD.left + this.width / 2, FIELD.right - this.width / 2);
  }

  launch() {
    if (this.phase !== 'playing') return;
    const orb = this.balls.find(ball => !ball.served);
    if (!orb) return;
    const angle = (this.level % 2 ? -1 : 1) * .33;
    const speed = LEVELS[this.level].speed;
    orb.vx = speed * Math.sin(angle);
    orb.vy = -speed * Math.cos(angle);
    orb.served = true;
    this.events.push({ type: 'launch', x: orb.x, y: orb.y });
  }

  action(name, payload) {
    switch (name) {
      case 'start': {
        const level = Number.isInteger(payload) ? clamp(payload, 0, LEVELS.length - 1) : this.level;
        this.load(level);
        break;
      }
      case 'restart': this.load(this.level); break;
      case 'pause': if (this.phase === 'playing') this.phase = 'paused'; break;
      case 'resume': if (this.phase === 'paused') this.phase = 'playing'; break;
      case 'next_level': if (this.phase === 'victory' && this.level < LEVELS.length - 1) this.load(this.level + 1, true); break;
      case 'title': this.phase = 'title'; break;
      case 'launch': this.launch(); break;
      case 'move': if (this.phase === 'playing') this.aim(payload); break;
      case 'left': if (this.phase === 'playing') this.aim(this.target - 45); break;
      case 'right': if (this.phase === 'playing') this.aim(this.target + 45); break;
      default: return false;
    }
    return true;
  }

  applyPower(scroll) {
    if (scroll.power === 'cloud') this.cloudTime = RULES.powerDuration;
    if (scroll.power === 'ward') this.ward = 1;
    if (scroll.power === 'echo') {
      const source = this.balls.find(ball => ball.served);
      if (source && this.balls.length < 3) {
        const angle = Math.atan2(source.vx, -source.vy);
        const speed = Math.hypot(source.vx, source.vy);
        for (const offset of [-.44, .44].slice(0, 3 - this.balls.length)) {
          const heading = angle + offset;
          this.balls.push({ ...source, vx: Math.sin(heading) * speed, vy: -Math.cos(heading) * speed });
        }
      }
    }
    this.events.push({ type: 'power', x: scroll.x, y: RULES.paddleY, power: scroll.power });
  }

  hitBrick(brick) {
    brick.hp -= 1;
    if (brick.hp > 0) {
      this.events.push({ type: 'chip', color: brick.color, x: brick.x + RULES.brickWidth / 2, y: brick.y + RULES.brickHeight / 2 });
      return;
    }
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = 100 + Math.min(this.combo - 1, 8) * 25;
    this.score += points;
    const x = brick.x + RULES.brickWidth / 2;
    const y = brick.y + RULES.brickHeight / 2;
    if (brick.drop) this.scrolls.push({ x, y, power: brick.drop });
    this.events.push({ type: 'break', x, y, color: brick.color, points, combo: this.combo });
  }

  advanceOrb(ball, duration) {
    if (!ball.served) {
      ball.x = this.x;
      return;
    }
    const r = RULES.radius;
    let remaining = duration;
    for (let collision = 0; collision < 5 && remaining > 0.000001; collision++) {
      let impact = { time: remaining, type: 'free' };
      const offer = (time, type, axis) => {
        if (time >= 0 && time <= impact.time) impact = { time, type, axis };
      };
      if (ball.vx < 0) offer((FIELD.left + r - ball.x) / ball.vx, 'wall', 'x');
      if (ball.vx > 0) offer((FIELD.right - r - ball.x) / ball.vx, 'wall', 'x');
      if (ball.vy < 0) offer((FIELD.top + r - ball.y) / ball.vy, 'wall', 'y');
      if (ball.vy > 0) {
        const face = (RULES.paddleY - r - ball.y) / ball.vy;
        const contactX = ball.x + ball.vx * face;
        if (Math.abs(contactX - this.x) <= this.width / 2 + r) offer(face, 'paddle', 'y');
        if (this.ward) offer((RULES.paddleY + 30 - ball.y) / ball.vy, 'ward', 'y');
      }
      for (const brick of this.bricks) {
        if (!brick.hp) continue;
        const contact = brickImpact(ball, brick, impact.time);
        if (contact) impact = { ...contact, type: 'brick' };
      }

      ball.x += ball.vx * impact.time;
      ball.y += ball.vy * impact.time;
      remaining -= impact.time;
      if (impact.type === 'free') break;

      if (impact.type === 'paddle') {
        const offset = clamp((ball.x - this.x) / (this.width / 2), -1, 1);
        const angle = offset * 1.05;
        const base = LEVELS[this.level].speed;
        const speed = Math.min(base + 118, Math.hypot(ball.vx, ball.vy) + 9);
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        this.combo = 0;
      } else {
        if (impact.axis === 'x') ball.vx *= -1;
        else ball.vy *= -1;
      }
      // Nudge past the contacted plane so an adjacent seal cannot repeat the same impact.
      ball[impact.axis] += Math.sign(impact.axis === 'x' ? ball.vx : ball.vy) * .003;
      if (impact.type === 'brick') this.hitBrick(impact.brick);
      else {
        if (impact.type === 'ward') this.ward = 0;
        this.events.push({ type: impact.type, x: ball.x, y: ball.y, offset: (ball.x - this.x) / this.width });
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.cloudTime = Math.max(0, this.cloudTime - dt);
    this.width = this.cloudTime ? RULES.wideWidth : RULES.paddleWidth;
    this.aim(this.target);
    const half = this.width / 2;
    this.x = clamp(this.x + clamp(this.target - this.x, -RULES.paddleSpeed * dt, RULES.paddleSpeed * dt),
      FIELD.left + half, FIELD.right - half);

    for (const ball of this.balls) this.advanceOrb(ball, dt);
    if (this.bricks.every(brick => brick.hp === 0)) {
      this.score += 500 + this.lives * 100;
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
      return;
    }
    const remaining = [];
    for (const scroll of this.scrolls) {
      const previousY = scroll.y;
      scroll.y += RULES.scrollSpeed * dt;
      if (previousY <= RULES.paddleY + 10 && scroll.y >= RULES.paddleY - 7 &&
          Math.abs(scroll.x - this.x) <= this.width / 2 + 9) this.applyPower(scroll);
      else if (scroll.y < RULES.paddleY + 53) remaining.push(scroll);
    }
    this.scrolls = remaining;
    this.balls = this.balls.filter(ball => ball.y < RULES.paddleY + 56);
    if (this.balls.length > 0) return;

    this.lives -= 1;
    this.combo = this.cloudTime = this.ward = 0;
    this.scrolls = [];
    this.events.push({ type: 'miss', x: this.x, y: RULES.paddleY + 30 });
    if (this.lives > 0) this.readyOrb();
    else {
      this.phase = 'gameover';
      this.events.push({ type: 'gameover' });
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  check('formations', 'Ten distinct seven-column formations with valid seal types.', () =>
    LEVELS.length === 10 &&
    new Set(LEVELS.map(level => level.rows.join('/'))).size === LEVELS.length &&
    LEVELS.every(level => level.rows.every(row => /^[RJVGArjvg.]{7}$/.test(row))));
  check('movementAndLaunch', 'Paddle stays within the rails and the orb launches upward.', game => {
    game.action('start');
    game.aim(-100);
    for (let i = 0; i < 100; i++) game.step(RULES.step);
    game.launch();
    return game.x === FIELD.left + game.width / 2 && game.balls[0].served && game.balls[0].vy < 0;
  });
  check('paddleBounce', 'An edge return travels upward and outward.', game => {
    game.action('start');
    Object.assign(game.balls[0], { served: true, x: game.x + 30, y: RULES.paddleY - 7, vy: 350 });
    game.step(RULES.step);
    return game.balls[0].vx > 0 && game.balls[0].vy < 0;
  });
  check('armorAndScoring', 'An armored seal absorbs a hit, then scores and emits a scroll.', game => {
    game.action('start', 2);
    const brick = game.bricks.find(tile => tile.hp === 2);
    brick.drop = 'cloud';
    const strike = () => {
      Object.assign(game.balls[0], { served: true, x: brick.x + 20, y: brick.y - 8, vx: 0, vy: 400 });
      game.step(RULES.step);
    };
    strike();
    const damaged = brick.hp === 1 && game.score === 0 && game.balls[0].vy < 0;
    strike();
    return damaged && brick.hp === 0 && game.score === 100 && game.scrolls.length === 1;
  });
  check('scrollCatch', 'A caught scroll grants a timed wider cloud.', game => {
    game.action('start');
    game.scrolls.push({ x: game.x, y: RULES.paddleY - 8, power: 'cloud' });
    for (let i = 0; i < 3; i++) game.step(RULES.step);
    return game.cloudTime > 0 && game.width === RULES.wideWidth && game.scrolls.length === 0;
  });
  check('pauseAndLoss', 'Pause freezes the tick and a final miss ends the run.', game => {
    game.action('start');
    game.action('pause');
    game.step(RULES.step);
    if (game.tick !== 0) return false;
    game.action('resume');
    game.lives = 1;
    Object.assign(game.balls[0], { served: true, y: RULES.paddleY + 55, vy: 300 });
    game.step(RULES.step);
    return game.phase === 'gameover' && game.tick === 1 && game.lives === 0;
  });
  check('stageClear', 'Clearing a formation awards a bonus and carries score into the next stage.', game => {
    game.action('start');
    for (const brick of game.bricks) brick.hp = 0;
    game.step(RULES.step);
    if (game.phase !== 'victory' || game.score !== 800) return false;
    game.action('next_level');
    return game.phase === 'playing' && game.level === 1 && game.score === 800;
  });
  return checks;
}
