import { ACHIEVEMENTS, BOARD, createPegs, SIMULATION, STAGES, UPGRADES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createProfile(saved) {
  return Object.fromEntries(['prestige', 'landed', 'edges', 'earned', 'bought'].map(stat => {
    const value = saved?.[stat];
    return [stat, Number.isSafeInteger(value) && value >= 0 ? value : 0];
  }));
}

export class PlinkoGame {
  constructor(profile = createProfile(), random = Math.random) {
    this.profile = profile;
    this.random = random;
    this.tick = 0;
    this.selectStage(0);
  }

  selectStage(index) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.stageIndex = index;
    this.reset('title');
    return true;
  }

  reset(phase) {
    this.stage = STAGES[this.stageIndex];
    this.pegs = createPegs(this.stage);
    this.phase = phase;
    this.balls = [];
    this.events = [];
    this.ranks = Object.fromEntries(UPGRADES.map(upgrade => [upgrade.id, 0]));
    this.gold = 0;
    this.score = 0;
    this.landed = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.cooldown = 0;
    this.autoTimer = 0;
    this.demoTimer = 0;
    this.time = 0;
    this.aim = 320;
  }

  start() {
    this.reset('playing');
    this.drop();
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

  advance() {
    if (this.phase !== 'victory' || this.stageIndex >= STAGES.length - 1) return false;
    this.stageIndex += 1;
    this.stage = STAGES[this.stageIndex];
    this.pegs = createPegs(this.stage);
    this.phase = 'playing';
    this.score = 0;
    this.landed = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.cooldown = 0;
    this.autoTimer = 0;
    this.drop();
    return true;
  }

  prestige() {
    if (this.phase !== 'victory') return false;
    this.profile.prestige += 1;
    this.selectStage(0);
    this.start();
    return true;
  }

  get bonus() {
    return 1 + this.profile.prestige * 0.25;
  }

  get achievements() {
    return ACHIEVEMENTS.filter(item => this.profile[item.stat] >= item.target);
  }

  cost(upgrade) {
    return Math.ceil(upgrade.cost * upgrade.growth ** this.ranks[upgrade.id]);
  }

  buy(id) {
    const upgrade = UPGRADES.find(item => item.id === id);
    if (!upgrade || this.phase !== 'playing' || this.ranks[id] >= upgrade.cap) return false;
    const cost = this.cost(upgrade);
    if (this.gold < cost) return false;
    this.gold -= cost;
    this.ranks[id] += 1;
    this.profile.bought += 1;
    this.events.push({ kind: 'buy' });
    return true;
  }

  setAim(x) {
    if (Number.isFinite(x)) this.aim = clamp(x, 83, 557);
  }

  launch(x, count, demo = false) {
    const spread = (count - 1) * 8;
    for (let i = 0; i < count && this.balls.length < SIMULATION.maxBalls; i += 1) {
      this.balls.push({
        x: clamp(x + i * 16 - spread + (this.random() - 0.5) * 7, 55, 585),
        y: 73 - i * 4, vx: (this.random() - 0.5) * 95, vy: 48,
        life: 0, phase: this.random(), trail: [],
      });
    }
    if (!demo) this.events.push({ kind: 'drop' });
  }

  drop() {
    if (this.phase !== 'playing' || this.cooldown > 0 || this.balls.length >= SIMULATION.maxBalls) return false;
    this.cooldown = SIMULATION.cooldown;
    this.launch(this.aim, this.ranks.batch + 1);
    return true;
  }

  land(ball, demo) {
    const index = clamp(Math.floor((ball.x - BOARD.left) / ((BOARD.right - BOARD.left) / this.stage.rewards.length)), 0, this.stage.rewards.length - 1);
    const edge = index === 0 || index === this.stage.rewards.length - 1;
    let value = this.stage.rewards[index];
    if (!demo) {
      this.combo = this.comboTimer > 0 ? this.combo + 1 : 1;
      this.comboTimer = 1.15;
      value = Math.round(value * (1 + this.ranks.boost * 0.5) * this.bonus * (1 + Math.min(5, this.combo - 1) * 0.08));
      const count = this.achievements.length;
      this.gold += value;
      this.score += value;
      this.landed += 1;
      this.profile.earned += value;
      this.profile.landed += 1;
      if (edge) this.profile.edges += 1;
      if (this.achievements.length > count) this.events.push({ kind: 'achievement' });
    }
    this.events.push({ kind: 'land', x: ball.x, y: BOARD.bottom - 19, index, edge, value, combo: demo ? 0 : this.combo });
  }

  move(ball, dt, demo) {
    ball.life += dt;
    if (Math.floor(ball.life * 55) !== Math.floor((ball.life - dt) * 55)) {
      ball.trail.unshift({ x: ball.x, y: ball.y });
      if (ball.trail.length > 6) ball.trail.pop();
    }
    ball.vx = clamp(ball.vx + this.stage.draft * dt, -350, 350);
    ball.vy = Math.min(660, ball.vy + this.stage.gravity * (1 + this.ranks.gravity * 0.16) * dt);
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const left = BOARD.left + BOARD.radius;
    const right = BOARD.right - BOARD.radius;
    if (ball.x < left || ball.x > right) {
      ball.x = clamp(ball.x, left, right);
      ball.vx *= -0.65;
    }
    for (const peg of this.pegs) {
      const dy = ball.y - peg.y;
      const reach = BOARD.radius + peg.r;
      if (Math.abs(dy) >= reach) continue;
      const dx = ball.x - peg.x;
      const distance = Math.hypot(dx, dy);
      if (distance >= reach) continue;
      const nx = distance ? dx / distance : 0;
      const ny = distance ? dy / distance : -1;
      ball.x = peg.x + nx * (reach + 0.15);
      ball.y = peg.y + ny * (reach + 0.15);
      const impact = ball.vx * nx + ball.vy * ny;
      if (impact >= 0) continue;
      ball.vx -= 1.45 * impact * nx;
      ball.vy -= 1.45 * impact * ny;
      if (Math.abs(ball.vx) < 23) ball.vx += (this.random() < 0.5 ? -1 : 1) * 40;
      if (impact < -36) this.events.push({ kind: 'pin', x: peg.x, y: peg.y, row: peg.row, force: -impact, demo });
    }
    if (ball.life > 8) ball.y += 180 * dt;
    return ball.y >= BOARD.bottom || ball.life > 11;
  }

  step(dt) {
    const demo = this.phase === 'title';
    if (!demo && this.phase !== 'playing') return;
    this.time += dt;
    if (demo) {
      this.setAim(320 + Math.sin(this.time * 1.3 + 0.7) * 224);
      this.demoTimer -= dt;
      if (this.demoTimer <= 0) {
        this.demoTimer = 0.76;
        this.launch(this.aim, 1, true);
      }
    } else {
      this.tick += 1;
      this.cooldown -= dt;
      this.comboTimer -= dt;
      if (this.ranks.auto) {
        this.autoTimer -= dt;
        if (this.autoTimer <= 0 && this.balls.length < SIMULATION.maxBalls) {
          this.autoTimer = 2.1 / (1 + (this.ranks.auto - 1) * 0.36);
          this.launch(this.aim + (this.random() - 0.5) * 84, this.ranks.batch + 1);
        }
      }
    }
    this.balls = this.balls.filter(ball => {
      if (!this.move(ball, dt, demo)) return true;
      this.land(ball, demo);
      return false;
    });
    if (!demo && this.score >= this.stage.goal) {
      this.phase = 'victory';
      this.balls = [];
      this.events.push({ kind: 'victory' });
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
