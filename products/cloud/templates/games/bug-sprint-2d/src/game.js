import { RULES, STAGES, VIEW } from './config.js';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

export function buildStage(index) {
  let end = 0;
  const pickups = [], enemies = [], springs = [];
  const spec = STAGES[index];
  const platforms = spec.rows.map(([gap, width, y, features]) => {
    const x = end + gap;
    end = x + width;
    for (const [offset, kind, height = 52] of features) {
      const fx = x + offset;
      if (kind === 'trail') {
        for (let i = 0; i < 5; i++) {
          pickups.push({ x: fx + 34 * i, y: y - height - Math.sin(i * Math.PI / 4) * 24, taken: false });
        }
      } else if (kind === 'spring') {
        springs.push({ x: fx, y, pulse: 0 });
      } else {
        enemies.push({
          x: fx, y: kind === 'wasp' ? y - height : y - 18, baseX: fx, originY: y - height,
          range: Math.min(60, offset - 24, width - offset - 24), kind, facing: 1, down: false,
        });
      }
    }
    return { x, width, y };
  });
  return { spec, pickups, enemies, springs, platforms, finish: end - 110 };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = clamp(index, 0, STAGES.length - 1);
    this.course = buildStage(this.index);
    this.phase = phase;
    this.player = {
      x: 106, y: this.course.platforms[0].y, vy: 0, grounded: true, jumps: 2,
      coyote: 0, buffered: 0, dash: 0, cooldown: 0, invulnerable: 0,
    };
    this.events = [];
    this.camera = 0;
    this.time = 0;
    this.score = 0;
    this.dew = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.health = RULES.health;
  }

  emit(kind, x = this.player.x, y = this.player.y - 20, label) {
    this.events.push({ kind, x, y, label });
  }

  action(name) {
    if (name === 'start' && this.phase === 'title') this.load(this.index);
    else if (name === 'restart') this.load(this.index);
    else if (name === 'next_level' && this.phase === 'victory' && this.index < STAGES.length - 1) this.load(this.index + 1);
    else if (name === 'pause' && this.phase === 'playing') this.phase = 'paused';
    else if (name === 'resume' && this.phase === 'paused') this.phase = 'playing';
    else if (this.phase === 'playing') {
      const p = this.player;
      if (name === 'jump') p.buffered = RULES.jumpBuffer;
      if ((name === 'dash' || name === 'action') && p.cooldown <= 0) {
        p.dash = RULES.dashDuration;
        p.cooldown = RULES.dashCooldown;
        this.emit('dash', p.x, p.y - 20, 'BOOST');
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time += dt;
    const p = this.player;
    const { platforms, pickups, enemies, springs, finish, spec } = this.course;
    const wasGrounded = p.grounded;
    if (p.buffered > 0 && (p.grounded || p.jumps > 0)) {
      const fromGround = p.grounded || p.coyote > 0;
      p.vy = -(fromGround ? RULES.jump : RULES.airJump);
      p.jumps = fromGround ? 1 : p.jumps - 1;
      p.grounded = false;
      p.coyote = p.buffered = 0;
      this.emit(fromGround ? 'jump' : 'air', p.x, p.y, fromGround ? undefined : 'DOUBLE JUMP');
    }
    p.buffered = Math.max(0, p.buffered - dt);
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.cooldown = Math.max(0, p.cooldown - dt);
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;

    const fromX = p.x, fromY = p.y;
    const speed = spec.speed + (p.dash > 0 ? RULES.dashBonus : 0);
    p.x += speed * dt;
    p.vy += RULES.gravity * dt;
    p.y += p.vy * dt;
    p.grounded = false;

    if (p.vy >= 0) {
      for (const ledge of platforms) {
        if (fromY > ledge.y || p.y < ledge.y) continue;
        const crossing = ledge.y === fromY ? p.x : fromX + (p.x - fromX) * (ledge.y - fromY) / (p.y - fromY);
        if (crossing + 9 < ledge.x || crossing - 9 > ledge.x + ledge.width) continue;
        p.y = ledge.y;
        p.vy = 0;
        p.grounded = true;
        p.jumps = 2;
        p.coyote = RULES.coyoteTime;
        if (!wasGrounded) this.emit('land', p.x, p.y);
        break;
      }
    }
    if (!p.grounded && p.coyote > 0) {
      p.coyote = Math.max(0, p.coyote - dt);
      if (p.coyote === 0) p.jumps = Math.min(1, p.jumps);
    }

    for (const spring of springs) {
      spring.pulse = Math.max(0, spring.pulse - dt);
      if (p.grounded && p.y === spring.y && Math.abs(p.x - spring.x) <= 22) {
        spring.pulse = 0.36;
        p.vy = -RULES.bounce;
        p.grounded = false;
        p.coyote = 0;
        p.jumps = 1;
        this.emit('spring', spring.x, spring.y - 12, 'BOING!');
      }
    }

    for (const dew of pickups) {
      if (dew.taken || Math.hypot(dew.x - p.x, dew.y - (p.y - 21)) > 30) continue;
      dew.taken = true;
      this.dew++;
      this.combo++;
      this.comboTime = 1.15;
      const points = 50 * Math.min(this.combo, 5);
      this.score += points;
      this.emit('dew', dew.x, dew.y, this.combo > 1 ? '+' + points + '  ×' + this.combo : '+50');
    }

    for (const enemy of enemies) {
      const cycle = this.time * (enemy.kind === 'wasp' ? 3.4 : 2.5) + enemy.baseX * 0.014;
      enemy.x = enemy.baseX + Math.sin(cycle) * enemy.range;
      enemy.facing = Math.cos(cycle) < 0 ? -1 : 1;
      if (enemy.kind === 'wasp') enemy.y = enemy.originY + Math.cos(cycle * 1.4) * 14;
      if (enemy.down || Math.abs(p.x - enemy.x) > 32 || Math.abs(p.y - 20 - enemy.y) > 29) continue;
      const stomp = p.vy > 100 && fromY <= enemy.y - 4;
      if (p.dash > 0 || stomp) {
        enemy.down = true;
        this.score += 300;
        if (stomp) {
          p.vy = -420;
          p.jumps = Math.max(1, p.jumps);
        }
        this.emit('smash', enemy.x, enemy.y, '+300');
      } else if (p.invulnerable <= 0) {
        this.health--;
        p.invulnerable = 1.1;
        this.combo = this.comboTime = 0;
        this.emit('hit', p.x, p.y - 23, 'OUCH!');
      }
    }
    p.dash = Math.max(0, p.dash - dt);
    const cameraTarget = clamp(p.x - 312, 0, Math.max(0, finish + 455 - VIEW.width));
    this.camera += (cameraTarget - this.camera) * (1 - Math.exp(-8 * dt));

    if (p.y > VIEW.height + 130 || this.health === 0) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (p.x >= finish && p.y <= platforms.at(-1).y + 3) {
      this.phase = 'victory';
      this.score += 500 + this.health * 200;
      this.emit('win', p.x, p.y - 35, 'FINISH!');
    }
  }
}

export function selfTests() {
  const tests = {};
  function check(name, detail, test) {
    try { tests[name] = { pass: Boolean(test()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  }
  check('courseLayout', 'All ten courses compile with ordered platforms and a finish on the final platform.', () =>
    STAGES.length === 10 && STAGES.every((_, i) => {
      const c = buildStage(i);
      return c.platforms.every((p, j, list) => j === 0 || p.x > list[j - 1].x + list[j - 1].width) &&
        c.finish > c.platforms.at(-1).x && c.finish < c.platforms.at(-1).x + c.platforms.at(-1).width;
    }));
  check('liveTick', 'Only an active simulation step advances the tick.', () => {
    const g = new Game();
    g.step(1 / 60);
    g.action('start');
    g.step(1 / 60);
    g.action('pause');
    g.step(1 / 60);
    g.action('resume');
    g.step(1 / 60);
    return g.tick === 2;
  });
  check('doubleJump', 'Ground and air jumps consume both charges until landing.', () => {
    const g = new Game();
    g.action('start');
    g.action('jump');
    g.step(1 / 60);
    if (g.player.jumps !== 1 || g.player.vy >= 0) return false;
    g.action('jump');
    g.step(1 / 60);
    return g.player.jumps === 0 && g.player.vy < 0;
  });
  check('sprint', 'Sprint increases speed and cannot be reactivated during cooldown.', () => {
    const g = new Game();
    g.action('start');
    const start = g.player.x;
    g.action('dash');
    g.step(1 / 60);
    const cooldown = g.player.cooldown;
    g.action('dash');
    return g.player.x - start > g.course.spec.speed / 60 && g.player.cooldown === cooldown;
  });
  check('spring', 'Running across a spring launches the beetle upward.', () => {
    const g = new Game();
    g.action('start');
    const spring = g.course.springs[0];
    Object.assign(g.player, { x: spring.x - 4, y: spring.y });
    g.step(1 / 60);
    return g.player.vy === -RULES.bounce && spring.pulse > 0;
  });
  check('scoringAndPredators', 'Dew counts once and sprint defeats a predator.', () => {
    const g = new Game();
    g.action('start');
    const dew = g.course.pickups[0];
    Object.assign(g.player, { x: dew.x, y: dew.y + 21 });
    g.step(1 / 60);
    g.step(1 / 60);
    if (g.dew !== 1 || g.score !== 50) return false;
    const enemy = g.course.enemies[0];
    enemy.range = 0;
    Object.assign(g.player, { x: enemy.x - 7, y: enemy.y + 20, vy: 0 });
    g.action('dash');
    g.step(1 / 60);
    return enemy.down && g.score === 350 && g.health === RULES.health;
  });
  check('outcomes', 'Falls lose, restart clears the run, and a finish unlocks the next stage.', () => {
    const g = new Game();
    g.action('start');
    g.player.y = VIEW.height + 140;
    g.step(1 / 60);
    if (g.phase !== 'gameover') return false;
    g.action('restart');
    Object.assign(g.player, { x: g.course.finish - 2, y: g.course.platforms.at(-1).y });
    g.step(1 / 60);
    if (g.phase !== 'victory' || g.score <= 0) return false;
    g.action('next_level');
    return g.phase === 'playing' && g.index === 1 && g.score === 0 && g.health === RULES.health;
  });
  return tests;
}
