import { FIELD, LEVELS, RULES, clamp } from './config.js';

function buildBricks(level) {
  const columns = level.rows[0].length;
  const width = (FIELD.right - FIELD.left - 20 - (columns - 1) * FIELD.brickGap) / columns;
  return level.rows.flatMap((row, rowIndex) => Array.from(row).flatMap((cell, column) => {
    if (cell === '.') return [];
    const drop = cell === 'M' ? 'multi' : cell === 'W' ? 'wide' : null;
    const hp = drop ? 1 : Number(cell);
    return [{
      x: FIELD.left + 10 + column * (width + FIELD.brickGap),
      y: FIELD.brickY + rowIndex * (FIELD.brickHeight + FIELD.brickGap),
      w: width, h: FIELD.brickHeight, hp, maxHp: hp, drop,
      color: level.colors[rowIndex], flash: 0,
    }];
  }));
}

export class Game {
  constructor() {
    this.index = 0;
    this.entry = 0;
    this.tick = 0;
    this.events = [];
    this.load('ready', 0);
  }

  get level() { return LEVELS[this.index]; }
  get paddleWidth() { return this.wide > 0 ? FIELD.wideWidth : FIELD.paddleWidth; }
  get docked() { return this.balls.length === 1 && this.balls[0].docked; }
  get ballSpeed() { return RULES.baseSpeed + this.index * RULES.stageSpeed; }

  load(phase, index, score = 0, lives = RULES.lives) {
    this.phase = phase;
    this.index = index;
    this.score = score;
    this.lives = lives;
    this.x = this.target = FIELD.width / 2;
    this.wide = this.combo = this.comboTime = 0;
    this.remaining = (this.bricks = buildBricks(this.level)).length;
    this.total = this.remaining;
    this.drops = [];
    this.events.length = 0;
    this.serveIn = phase === 'playing' ? RULES.serveDelay : 0;
    this.dock();
  }

  dock() {
    this.balls = [{ x: this.x, y: FIELD.paddleY - FIELD.ballRadius - 3, vx: 0, vy: 0, docked: true }];
  }

  select(index) {
    if (this.phase !== 'ready' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.load('ready', index);
    return true;
  }

  start() {
    if (this.phase !== 'ready') return false;
    this.entry = this.index;
    this.load('playing', this.index);
    return true;
  }

  restart() {
    if (this.phase === 'ready') this.entry = this.index;
    this.load('playing', this.entry);
    return true;
  }

  nextLevel() {
    if (this.phase !== 'win' || this.index + 1 >= LEVELS.length) return false;
    this.load('playing', this.index + 1, this.score, this.lives);
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  move(x) {
    if (this.phase !== 'playing' || !Number.isFinite(x)) return false;
    this.target = this.limitPaddle(x);
    return true;
  }

  limitPaddle(x) {
    const half = this.paddleWidth / 2;
    return clamp(x, FIELD.left + half, FIELD.right - half);
  }

  launch() {
    if (this.phase !== 'playing' || !this.docked) return false;
    const ball = this.balls[0];
    const angle = (this.index % 2 === 0 ? 1 : -1) * 0.32;
    ball.x = this.x;
    ball.vx = Math.sin(angle) * this.ballSpeed;
    ball.vy = -Math.cos(angle) * this.ballSpeed;
    ball.docked = false;
    this.serveIn = 0;
    this.events.push({ type: 'launch' });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    if (this.comboTime > 0) {
      this.comboTime -= dt;
      if (this.comboTime <= 0) this.combo = 0;
    }
    this.wide = Math.max(0, this.wide - dt);
    const oldX = this.x;
    const motion = RULES.paddleSpeed * dt;
    this.x = this.limitPaddle(oldX + clamp(this.target - oldX, -motion, motion));
    for (const brick of this.bricks) {
      if (brick.flash > 0) brick.flash = Math.max(0, brick.flash - dt);
    }

    if (this.docked) {
      this.balls[0].x = this.x;
      if (this.serveIn > 0) {
        this.serveIn = Math.max(0, this.serveIn - dt);
        if (this.serveIn === 0) this.launch();
      }
      return;
    }

    for (const ball of this.balls) {
      this.advanceBall(ball, dt, oldX);
      if (this.remaining === 0) {
        this.phase = 'win';
        this.score += 500;
        this.events.push({ type: 'clear' });
        return;
      }
    }
    this.balls = this.balls.filter(ball => ball.y < FIELD.height + FIELD.ballRadius);
    if (!this.balls.length) {
      this.lives -= 1;
      this.wide = this.combo = this.comboTime = 0;
      this.drops.length = 0;
      this.events.push({ type: 'miss', x: this.x, y: FIELD.paddleY });
      if (this.lives === 0) this.phase = 'loss';
      else {
        this.x = this.target = this.limitPaddle(this.x);
        this.dock();
      }
      return;
    }

    this.drops = this.drops.filter(drop => {
      const before = drop.y;
      drop.y += RULES.dropSpeed * dt;
      if (before + 8 <= FIELD.paddleY && drop.y + 8 >= FIELD.paddleY
        && Math.abs(drop.x - this.x) < this.paddleWidth / 2 + 11) {
        this.collect(drop);
        return false;
      }
      return drop.y < FIELD.height + 12;
    });
  }

  advanceBall(ball, dt, oldPaddleX) {
    const r = FIELD.ballRadius;
    const previousX = ball.x;
    const previousY = ball.y;
    const incomingX = ball.vx;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    let wall = false;
    if (ball.x < FIELD.left + r || ball.x > FIELD.right - r) {
      const direction = ball.x < FIELD.left + r ? 1 : -1;
      ball.x = clamp(ball.x, FIELD.left + r, FIELD.right - r);
      ball.vx = direction * Math.abs(ball.vx);
      wall = true;
    }
    if (ball.y < FIELD.top + r) {
      ball.y = FIELD.top + r;
      ball.vy = Math.abs(ball.vy);
      wall = true;
    }
    if (wall) this.events.push({ type: 'wall', x: ball.x, y: ball.y });

    if (ball.vy > 0 && previousY + r <= FIELD.paddleY && ball.y + r >= FIELD.paddleY) {
      const fraction = (FIELD.paddleY - r - previousY) / (ball.y - previousY);
      const paddleX = oldPaddleX + (this.x - oldPaddleX) * fraction;
      const hitX = clamp(previousX + incomingX * dt * fraction, FIELD.left + r, FIELD.right - r);
      const offset = clamp((hitX - paddleX) / (this.paddleWidth / 2 + r), -1, 1);
      if (Math.abs(hitX - paddleX) <= this.paddleWidth / 2 + r) {
        let angle = offset * 1.12 + clamp((this.x - oldPaddleX) / (RULES.paddleSpeed * dt), -1, 1) * 0.13;
        if (Math.abs(angle) < 0.13) angle = ball.vx >= 0 ? 0.13 : -0.13;
        const speed = Math.min(RULES.maxSpeed, Math.max(this.ballSpeed, Math.hypot(ball.vx, ball.vy)) + 6);
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        ball.y = FIELD.paddleY - r - 0.15;
        this.events.push({ type: 'paddle', x: hitX, y: FIELD.paddleY });
      }
    }
    if (ball.y <= FIELD.brickY + this.level.rows.length * (FIELD.brickHeight + FIELD.brickGap) + r) {
      this.collideBrick(ball);
    }
  }

  collideBrick(ball) {
    const r = FIELD.ballRadius;
    for (const brick of this.bricks) {
      if (!brick.hp) continue;
      const dx = ball.x - clamp(ball.x, brick.x, brick.x + brick.w);
      const dy = ball.y - clamp(ball.y, brick.y, brick.y + brick.h);
      const distance = Math.hypot(dx, dy);
      // Each physics step is shorter than the radius, so contact occurs outside the brick.
      if (distance === 0 || distance > r) continue;
      const nx = dx / distance;
      const ny = dy / distance;
      const approach = ball.vx * nx + ball.vy * ny;
      if (approach >= 0) continue;
      ball.x += nx * (r - distance + 0.05);
      ball.y += ny * (r - distance + 0.05);
      ball.vx -= 2 * approach * nx;
      ball.vy -= 2 * approach * ny;
      // Keep grazing shots from settling into a horizontal orbit.
      if (Math.abs(ball.vy) < 34) ball.vy = (ball.vy || ny || 1) > 0 ? 34 : -34;

      brick.hp -= 1;
      brick.flash = 0.1;
      const x = brick.x + brick.w / 2;
      const y = brick.y + brick.h / 2;
      if (brick.hp > 0) {
        this.score += 25;
        this.events.push({ type: 'chip', x, y, color: brick.color, hp: brick.hp });
        return;
      }
      this.remaining -= 1;
      this.combo += 1;
      this.comboTime = RULES.comboSeconds;
      const points = (100 + (brick.maxHp - 1) * 50) * Math.min(this.combo, 5);
      this.score += points;
      if (brick.drop) this.drops.push({ type: brick.drop, x, y });
      this.events.push({ type: 'break', x, y, color: brick.color, points, combo: this.combo });
      return;
    }
  }

  collect(drop) {
    if (drop.type === 'wide') {
      this.wide = RULES.wideSeconds;
      this.x = this.limitPaddle(this.x);
    } else {
      const parent = this.balls[0];
      const angle = Math.atan2(parent.vx, -Math.abs(parent.vy));
      const speed = Math.min(RULES.maxSpeed, Math.max(this.ballSpeed, Math.hypot(parent.vx, parent.vy)));
      for (const spread of [-0.42, 0.42]) {
        if (this.balls.length >= RULES.maxBalls) break;
        const direction = clamp(angle + spread, -1.2, 1.2);
        this.balls.push({
          x: parent.x, y: Math.min(parent.y, FIELD.paddleY - FIELD.ballRadius - 1),
          vx: Math.sin(direction) * speed, vy: -Math.cos(direction) * speed, docked: false,
        });
      }
    }
    this.score += 250;
    this.events.push({ type: drop.type, x: drop.x, y: drop.y });
  }
}

export function runSelfTests() {
  const verify = (name, detail, test) => {
    try {
      return [name, { pass: Boolean(test()), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  };
  const serve = () => {
    const game = new Game();
    game.start();
    game.launch();
    return game;
  };
  const hitBrick = (game, brick) => {
    Object.assign(game.balls[0], { x: brick.x + brick.w / 2, y: brick.y + brick.h + FIELD.ballRadius, vx: 0, vy: -game.ballSpeed });
    game.step(RULES.step);
  };
  // Fixtures use isolated simulations and never advance the live game.
  return Object.fromEntries([
    verify('authoredStages', 'All ten layouts are valid and contain a multiball brick.', () =>
      LEVELS.length === 10 && LEVELS.every(level => level.rows.length === level.colors.length
        && level.rows.every(row => row.length === level.rows[0].length && /^[.123MW]+$/.test(row))
        && level.rows.some(row => row.includes('M')))),
    verify('simulationClock', 'Ready and paused states freeze the simulation tick.', () => {
      const game = new Game();
      game.step(RULES.step);
      if (game.tick !== 0 || !game.start()) return false;
      game.step(RULES.step);
      game.pause();
      game.step(RULES.step);
      return game.tick === 1 && game.resume() && game.phase === 'playing';
    }),
    verify('paddleRicochet', 'An off-center paddle hit rebounds upward and to the right.', () => {
      const game = serve();
      const ball = game.balls[0];
      Object.assign(ball, { x: game.x + 24, y: FIELD.paddleY - FIELD.ballRadius, vx: 0, vy: 300 });
      game.step(RULES.step);
      return ball.vx > 0 && ball.vy < 0;
    }),
    verify('armoredBrick', 'Armor chips first, then breaks and scores on a second hit.', () => {
      const game = new Game();
      game.select(2);
      game.start();
      game.launch();
      const brick = game.bricks.find(item => item.hp === 2 && item.x === game.bricks[0].x);
      const remaining = game.remaining;
      hitBrick(game, brick);
      if (brick.hp !== 1 || game.remaining !== remaining || game.score !== 25) return false;
      hitBrick(game, brick);
      return brick.hp === 0 && game.remaining === remaining - 1 && game.score > 25;
    }),
    verify('powerUpCatch', 'Catching a capsule adds balls and the wide boost is timed.', () => {
      const game = serve();
      game.drops.push({ x: game.x, y: FIELD.paddleY - 8, type: 'multi' });
      game.step(RULES.step);
      if (game.balls.length !== 3 || game.drops.length) return false;
      game.drops.push({ x: game.x, y: FIELD.paddleY - 8, type: 'wide' });
      game.step(RULES.step);
      if (game.paddleWidth !== FIELD.wideWidth) return false;
      game.wide = RULES.step;
      game.step(RULES.step);
      return game.paddleWidth === FIELD.paddleWidth;
    }),
    verify('lifeAndRestart', 'A missed volley docks the ball, the last miss ends the run, and restart resets it.', () => {
      const game = serve();
      for (let i = 0; i < RULES.lives; i += 1) {
        game.launch();
        game.balls[0].y = FIELD.height + FIELD.ballRadius + 20;
        game.step(RULES.step);
      }
      return game.phase === 'loss' && game.lives === 0 && game.restart()
        && game.lives === RULES.lives && game.score === 0 && game.docked;
    }),
    verify('stageProgression', 'Clearing a wall awards a bonus and carries points and lives forward.', () => {
      const game = serve();
      const brick = game.bricks.at(-1);
      game.bricks = [brick];
      game.remaining = 1;
      hitBrick(game, brick);
      const score = game.score;
      return game.phase === 'win' && score > 500 && game.nextLevel()
        && game.index === 1 && game.score === score && game.lives === RULES.lives;
    }),
  ]);
}
