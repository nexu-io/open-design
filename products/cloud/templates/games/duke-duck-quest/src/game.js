import { LEVELS, PHYSICS as P, REWARDS, VIEW } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const approach = (value, target, amount) => value + clamp(target - value, -amount, amount);
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export class Game {
  constructor(stage = 0, mode = 'adventure') {
    this.load(stage, mode);
  }

  load(stage, mode = this.mode, score = 0) {
    this.stage = stage;
    this.mode = mode;
    const level = this.level = LEVELS[stage];
    this.phase = 'title';
    this.score = this.entryScore = score;
    this.hearts = P.hearts;
    this.combo = this.bestCombo = 0;
    this.comboTime = 0;
    this.elapsed = 0;
    this.collected = this.stomps = 0;
    this.camera = 0;
    this.checkpoint = false;
    this.events = [];
    this.ground = level.ground.map(([x, end, y = P.ground]) => ({ x, y, w: end - x, h: VIEW.height + 32 - y, ground: true }));
    this.platforms = [...this.ground, ...level.ledges.map(([x, y, w]) => ({ x, y, w, h: 29 }))];
    this.spikes = level.spikes.map(([x, w, floor = P.ground]) => ({ x, y: floor - 21, w, h: 21 }));
    this.coins = level.coins.flatMap(([x, baseline, count, arc = 0, spacing = 31]) =>
      Array.from({ length: count }, (_, i) => ({
        x: x + i * spacing, y: baseline - Math.sin(Math.PI * i / (count - 1)) * arc, taken: false,
      })));
    this.enemies = level.enemies.map(([left, right, floor = P.ground, kind = 0], i) => ({
      x: (left + right - 36) / 2, y: floor - 30, w: 36, h: 30, left, right,
      kind, direction: i % 2 === 0 ? -1 : 1, alive: true,
    }));
    const end = this.ground.at(-1);
    this.chest = { x: level.length - 122, y: end.y - 54, w: 58, h: 54 };
    this.spawn(82);
  }

  spawn(x, immune = 0) {
    const floor = this.ground.find(ground => x >= ground.x && x < ground.x + ground.w);
    this.player = {
      x, y: floor.y - 46, w: 37, h: 46, vx: 0, vy: 0, facing: 1, grounded: true,
      coyote: P.coyote, jumpBuffer: 0, dashTime: 0, canDash: true, immune, stride: 0,
    };
  }

  start() {
    if (this.phase !== 'title') return;
    this.phase = 'playing';
    this.emit('start');
  }

  restart() {
    this.load(this.stage, this.mode, this.entryScore);
    this.start();
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.stage === LEVELS.length - 1) return false;
    this.load(this.stage + 1, this.mode, this.score);
    this.start();
    return true;
  }

  emit(type, x = this.player.x + this.player.w / 2, y = this.player.y, value = 0) {
    this.events.push({ type, x, y, value });
  }

  hurt(fatal = false) {
    const p = this.player;
    if (p.immune > 0 && !fatal) return;
    this.emit('hurt', p.x + p.w / 2, Math.min(p.y, P.ground - 10));
    this.combo = this.comboTime = 0;
    if (this.mode !== 'practice') this.hearts--;
    if (this.hearts === 0) {
      this.phase = 'gameover';
      this.emit('loss');
      return;
    }
    if (fatal) {
      this.spawn(this.checkpoint ? this.level.checkpoint : 82, 1.25);
      this.camera = clamp(this.player.x - VIEW.width * 0.29, 0, this.level.length - VIEW.width);
      return;
    }
    p.immune = 1.15;
    p.dashTime = 0;
    p.vx = -p.facing * 260;
    p.vy = -410;
  }

  update(dt, input) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;

    const p = this.player;
    const direction = Number(input.right) - Number(input.left);
    p.immune = Math.max(0, p.immune - dt);
    p.coyote = p.grounded ? P.coyote : Math.max(0, p.coyote - dt);
    p.jumpBuffer = input.jump ? P.jumpBuffer : Math.max(0, p.jumpBuffer - dt);
    if (direction && p.dashTime <= 0) p.facing = direction;
    if (p.jumpBuffer > 0 && p.coyote > 0) {
      p.vy = -P.jump;
      p.grounded = false;
      p.coyote = p.jumpBuffer = 0;
      this.emit('jump', p.x + p.w / 2, p.y + p.h);
    }

    if (input.dash && p.canDash) {
      p.dashTime = P.dashTime;
      p.canDash = false;
      p.vy = 0;
      this.emit('dash', p.x + p.w / 2, p.y + p.h / 2);
    }
    if (p.dashTime > 0) {
      p.dashTime -= dt;
      p.vx = p.facing * P.dash;
    } else {
      const traction = !direction && p.grounded ? 1.4 : 1;
      p.vx = approach(p.vx, direction * P.speed, P.acceleration * traction * dt);
      p.vy = Math.min(P.fallSpeed, p.vy + P.gravity * dt);
    }

    const previousFeet = p.y + p.h;
    const wasGrounded = p.grounded;
    p.x = clamp(p.x + p.vx * dt, 0, this.level.length - p.w);
    p.y += p.vy * dt;
    p.stride += Math.abs(p.vx) * dt * 0.055;
    p.grounded = false;

    if (p.vy >= 0) {
      let landing;
      for (const surface of this.platforms) {
        if (p.x + p.w <= surface.x || p.x >= surface.x + surface.w) continue;
        if (previousFeet <= surface.y + 0.1 && p.y + p.h >= surface.y && (!landing || surface.y < landing.y)) landing = surface;
      }
      if (landing) {
        p.y = landing.y - p.h;
        if (!wasGrounded && p.vy > 260) this.emit('land', p.x + p.w / 2, landing.y);
        p.vy = 0;
        p.grounded = true;
        if (p.dashTime <= 0) p.canDash = true;
      }
    }

    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.x += e.direction * [68, 93, 122][e.kind] * dt;
      if (e.x <= e.left || e.x >= e.right - e.w) {
        e.x = clamp(e.x, e.left, e.right - e.w);
        e.direction *= -1;
      }
      if (!overlaps(p, e)) continue;
      if (p.vy > 0 && previousFeet <= e.y + 10) {
        e.alive = false;
        p.y = e.y - p.h;
        p.vy = -P.stomp;
        p.canDash = true;
        this.stomps++;
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.comboTime = 2.5;
        const points = REWARDS.stomp * this.combo;
        this.score += points;
        this.emit('stomp', e.x + e.w / 2, e.y, points);
      } else {
        this.hurt();
      }
    }

    if (this.phase !== 'playing') return;
    for (const spike of this.spikes) {
      if (overlaps(p, { x: spike.x + 5, y: spike.y + 7, w: spike.w - 10, h: spike.h - 7 })) this.hurt();
    }
    if (this.phase !== 'playing') return;
    if (p.y > VIEW.height + 24) {
      this.hurt(true);
      return;
    }
    for (const coin of this.coins) {
      if (!coin.taken && overlaps(p, { x: coin.x - 13, y: coin.y - 15, w: 26, h: 30 })) {
        coin.taken = true;
        this.collected++;
        this.score += REWARDS.coin;
        this.emit('coin', coin.x, coin.y, REWARDS.coin);
      }
    }
    if (!this.checkpoint && p.x >= this.level.checkpoint) {
      this.checkpoint = true;
      this.emit('checkpoint', this.level.checkpoint + 18, p.y - 12);
    }
    if (overlaps(p, this.chest)) {
      this.score += REWARDS.treasure;
      this.phase = 'victory';
      this.emit('win', this.chest.x + 29, this.chest.y, REWARDS.treasure);
    }
    const target = clamp(p.x - VIEW.width * 0.29, 0, this.level.length - VIEW.width);
    this.camera += (target - this.camera) * Math.min(1, dt * 6.6);
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const playing = (stage, mode) => {
    const game = new Game(stage, mode);
    game.start();
    return game;
  };
  const step = (game, input = {}) => game.update(P.step, { left: false, right: false, ...input });
  check('stageData', 'All ten stages have safe spawn, checkpoint and treasure locations.', () => LEVELS.length === 10 && LEVELS.every((level, i) => {
    const game = new Game(i);
    return [82, level.checkpoint, game.chest.x].every(x =>
      game.ground.some(g => x >= g.x && x + 37 <= g.x + g.w) &&
      !game.spikes.some(s => x + 37 > s.x && x < s.x + s.w));
  }));
  check('jumpAndLand', 'A jump leaves the floor and lands cleanly.', () => {
    const game = playing();
    step(game, { jump: true });
    const rising = game.player.vy < 0 && !game.player.grounded;
    for (let frame = 0; frame < 125; frame++) step(game);
    return rising && game.player.grounded && game.player.y + game.player.h === P.ground;
  });
  check('airDash', 'A dash moves Duke and consumes the air charge.', () => {
    const game = playing();
    step(game, { jump: true });
    step(game, { dash: true });
    return game.player.vx === P.dash && !game.player.canDash && game.events.some(event => event.type === 'dash');
  });
  check('coinPickup', 'A coin scores once even across consecutive updates.', () => {
    const game = playing();
    const coin = game.coins[0];
    game.player.x = coin.x - game.player.w / 2 - 2;
    game.player.y = coin.y;
    step(game);
    step(game);
    return coin.taken && game.collected === 1 && game.score === REWARDS.coin;
  });
  check('enemyStomp', 'Landing on a beetle awards points and bounces Duke.', () => {
    const game = playing();
    const e = game.enemies[0];
    Object.assign(game.player, { x: e.x + 5, y: e.y - game.player.h - 1, vy: 360, grounded: false });
    step(game);
    return !e.alive && game.player.vy === -P.stomp && game.score === REWARDS.stomp;
  });
  check('fallAndLoss', 'Falls respawn at a raised checkpoint and the final heart ends the run.', () => {
    const game = playing(8);
    game.checkpoint = true;
    for (let i = 0; i < P.hearts; i++) {
      game.player.y = VIEW.height + 32;
      step(game);
      if (i === 0 && game.player.x !== game.level.checkpoint) return false;
    }
    return game.phase === 'gameover' && game.hearts === 0 && game.nextLevel() === false;
  });
  check('treasureAndProgress', 'The chest clears the stage and the next stage carries the score.', () => {
    const game = playing();
    Object.assign(game.player, { x: game.chest.x, y: game.chest.y });
    step(game);
    return game.phase === 'victory' && game.nextLevel() && game.stage === 1 &&
      game.phase === 'playing' && game.score === REWARDS.treasure && game.hearts === P.hearts;
  });
  return checks;
}
