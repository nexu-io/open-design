import { RULES, STAGES } from './config.js';

export const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
export const moveToward = (from, to, step) => from + clamp(to - from, -step, step);

export function createCourse(index) {
  const stage = STAGES[index];
  const first = { x: 0, baseX: 0, z: 0, y: 0, width: 5.4, depth: 5.2, id: 0 };
  const platforms = [first];
  const coins = [];
  const enemies = [];

  function addIsland(x, gap, width, depth, y, feature) {
    const previous = platforms.at(-1);
    const id = platforms.length;
    const z = previous.z - (previous.depth + depth) / 2 - gap;
    platforms.push({
      id, x, baseX: x, z, y, width, depth, feature,
      sway: ['sway', 'patrol', 'lift'].includes(feature) ? 0.65 + index * 0.075 : 0,
      spring: feature === 'spring' || feature === 'lift',
    });
    if (feature === 'guard' || feature === 'patrol') {
      enemies.push({ platform: id, x, z: z - 0.6, phase: id * 1.6, alive: true });
    }
    if (feature === 'gate') return;
    for (let j = -1; j <= 1; j++) {
      coins.push({ platform: id, offset: j * 0.28, z: z - j * 1.05, y: y + 0.73, taken: false });
    }
    coins.push({
      platform: id, offset: (previous.baseX - x) * 0.42,
      z: z + depth / 2 + Math.min(0.7, gap * 0.16),
      y: y + 0.95, taken: false,
    });
  }

  for (const row of stage.route) addIsland(...row);
  addIsland(0, 3.45 + index * 0.06, 5.2, 4.7, platforms.at(-1).y + 0.08, 'gate');
  return { platforms, coins, enemies, gate: platforms.at(-1) };
}

export class Game {
  constructor(index = 0) {
    this.reset(index, 'title');
  }

  reset(index = this.level, phase = 'playing') {
    this.level = index;
    this.phase = phase;
    Object.assign(this, createCourse(index));
    this.player = { x: 0, y: 0, z: 0.95, vy: 0, vx: 0, platform: 0 };
    this.clock = 0;
    this.tick = 0;
    this.score = 0;
    this.collected = 0;
    this.stomps = 0;
    this.hearts = RULES.hearts;
    this.checkpoint = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.invincible = 0;
    this.recover = 0;
    this.jumpBuffer = 0;
    this.events = [];
  }

  get progress() {
    return this.phase === 'victory' ? 1 : clamp((0.95 - this.player.z) / (0.95 - this.gate.z), 0, 1);
  }

  emit(type, value = 0, point = this.player) {
    this.events.push({ type, value, x: point.x, y: point.y, z: point.z });
  }

  requestJump() {
    if (this.phase === 'playing') this.jumpBuffer = 0.16;
  }

  launch(platform) {
    this.player.platform = null;
    this.player.vy = platform.spring ? RULES.springSpeed : RULES.jumpSpeed;
    this.jumpBuffer = 0;
    this.emit(platform.spring ? 'spring' : 'jump');
  }

  hurt() {
    const player = this.player;
    this.hearts--;
    this.combo = 0;
    this.comboTime = 0;
    this.emit('hurt');
    if (this.hearts === 0) {
      this.phase = 'gameover';
      this.emit('lose');
      return;
    }
    const island = this.platforms[this.checkpoint];
    Object.assign(player, { x: island.x, y: island.y, z: island.z + island.depth * 0.3, vy: 0, vx: 0, platform: island.id });
    this.recover = 0.36;
    this.invincible = 1.3;
  }

  step(dt, steering = {}) {
    if (this.phase !== 'playing') return;
    this.tick++;
    for (let remaining = dt; remaining > 0 && this.phase === 'playing'; remaining -= RULES.maxStep) {
      this.integrate(Math.min(remaining, RULES.maxStep), steering);
    }
  }

  integrate(dt, { axis = 0, target = null }) {
    const player = this.player;
    const previousGround = this.platforms[player.platform];
    this.clock += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    this.invincible = Math.max(0, this.invincible - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    for (const island of this.platforms) {
      const x = island.baseX + island.sway * Math.sin(this.clock * (1.65 + this.level * 0.12) + island.id * 1.36);
      if (island.sway && previousGround === island) player.x += x - island.x;
      if (island.sway) island.x = x;
    }
    for (const enemy of this.enemies) {
      const island = this.platforms[enemy.platform];
      enemy.x = island.x + Math.sin(this.clock * (2.5 + this.level * 0.19) + enemy.phase) * (island.width * 0.31);
    }
    if (this.recover > 0) {
      this.recover -= dt;
      return;
    }

    const velocity = target === null ? clamp(axis, -1, 1) * RULES.steerSpeed
      : clamp((target - player.x) * 10, -RULES.steerSpeed, RULES.steerSpeed);
    player.vx = moveToward(player.vx, velocity, 48 * dt);
    player.x = clamp(player.x + player.vx * dt, -RULES.steerLimit, RULES.steerLimit);
    const previousY = player.y;
    player.z -= RULES.runSpeed * dt;
    if (previousGround) {
      if (Math.abs(player.x - previousGround.x) > previousGround.width / 2 + 0.15) {
        player.platform = null;
      } else if (this.jumpBuffer > 0 || player.z <= previousGround.z - previousGround.depth / 2 + RULES.edgeBuffer) {
        this.launch(previousGround);
      }
    }
    if (player.platform === null) {
      player.vy -= RULES.gravity * dt;
      player.y += player.vy * dt;
    }

    for (const enemy of this.enemies) {
      if (!enemy.alive || this.invincible > 0 || Math.hypot(enemy.x - player.x, (enemy.z - player.z) * 1.12) > 0.82) continue;
      const floor = this.platforms[enemy.platform].y;
      if (player.y > floor + 0.95 || player.y < floor - 0.25) continue;
      if (player.vy < -0.8 && previousY > floor + 0.62) {
        enemy.alive = false;
        player.vy = RULES.jumpSpeed * 0.64;
        player.y = Math.max(player.y, floor + 0.7);
        this.stomps++;
        this.score += RULES.stompScore;
        this.emit('stomp', RULES.stompScore);
      } else {
        this.hurt();
        return;
      }
    }

    if (player.platform === null && player.vy < 0) {
      const landed = this.platforms.find(island => previousY >= island.y && player.y <= island.y
        && Math.abs(player.x - island.x) < island.width / 2 + 0.12
        && Math.abs(player.z - island.z) < island.depth / 2 + 0.1);
      if (landed) {
        Object.assign(player, { platform: landed.id, y: landed.y, vy: 0 });
        this.checkpoint = Math.max(this.checkpoint, landed.id);
        this.emit('land');
      }
    }
    if (player.y < -3.8) {
      this.hurt();
      return;
    }

    for (const coin of this.coins) {
      if (coin.taken) continue;
      const x = this.platforms[coin.platform].x + coin.offset;
      if (Math.hypot(x - player.x, coin.y - player.y - 0.56, coin.z - player.z) > 0.87) continue;
      coin.taken = true;
      this.collected++;
      this.combo++;
      this.comboTime = RULES.comboWindow;
      const points = RULES.coinScore * Math.min(5, this.combo);
      this.score += points;
      this.emit('coin', points, { x, y: coin.y, z: coin.z });
    }
    if (player.platform === this.gate.id && player.z <= this.gate.z && Math.abs(player.x - this.gate.x) < 1.25) {
      this.score += RULES.clearScore * this.hearts;
      this.phase = 'victory';
      this.emit('win');
    }
  }
}
