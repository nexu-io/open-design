import { WORLD, RULES, PALETTE, ENEMIES, LOOT, UPGRADES, STAGES, MODES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const xpTarget = level => 10 + (level - 1) * 7;

export function createGame(random = Math.random) {
  const state = { phase: 'title', stage: 0, mode: 'trial', tick: 0 };
  let serial = 0;

  function reset(stage = 0, mode = 'trial', carry) {
    const player = {
      x: WORLD.width / 2, y: (WORLD.top + WORLD.bottom) / 2 + 31, angle: -Math.PI / 2,
      hp: RULES.health, maxHealth: RULES.health, speed: RULES.speed, damage: RULES.attackDamage,
      range: RULES.attackRange, arc: RULES.attackArc, attackRate: 1, dashRate: 1, echo: 0,
      cooldown: 0, dashCooldown: 0, dash: 0, invincible: 0, fury: 0, ward: 0, walk: 0,
    };
    if (carry) {
      for (const stat of ['maxHealth', 'speed', 'damage', 'range', 'arc', 'attackRate', 'dashRate', 'echo']) {
        player[stat] = carry.player[stat];
      }
      player.hp = Math.min(player.maxHealth, carry.player.hp + 30);
    }
    serial = 0;
    Object.assign(state, {
      phase: 'playing', stage, mode, player, enemies: [], shots: [], loot: [], events: [],
      move: { x: 0, y: 0 }, queue: [], wave: 0, between: .8, spawning: 0, elapsed: 0,
      score: carry?.score ?? 0, kills: 0, combo: 0, bestCombo: carry?.bestCombo ?? 0,
      comboTimer: 0, level: carry?.level ?? 1, xp: carry?.xp ?? 0, upgrades: [], reason: '',
    });
    emit('start');
  }

  function emit(type, data = {}) {
    state.events.push({ type, ...data });
  }

  function movement(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const scale = Math.max(1, Math.hypot(x, y));
    state.move.x = x / scale;
    state.move.y = y / scale;
    return true;
  }

  function finish(phase) {
    state.phase = phase;
    movement(0, 0);
    emit(phase);
  }

  function offerUpgrade() {
    const options = Object.keys(UPGRADES);
    state.upgrades = Array.from({ length: 3 }, () => options.splice(Math.floor(random() * options.length), 1)[0]);
    state.phase = 'paused';
    state.reason = 'upgrade';
    movement(0, 0);
    emit('levelup');
  }

  function rewardXP(amount) {
    state.xp += amount;
    if (state.phase === 'playing' && state.xp >= xpTarget(state.level)) offerUpgrade();
  }

  function upgrade(choice) {
    if (state.phase !== 'paused' || state.reason !== 'upgrade' || !state.upgrades.includes(choice)) return false;
    UPGRADES[choice].apply(state.player);
    state.xp -= xpTarget(state.level);
    state.level++;
    state.upgrades = [];
    state.phase = 'playing';
    state.reason = '';
    emit('upgrade');
    if (state.xp >= xpTarget(state.level)) offerUpgrade();
    return true;
  }

  function defeat(enemy) {
    enemy.dead = true;
    state.kills++;
    state.combo++;
    state.comboTimer = RULES.comboTime;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const points = Math.round(ENEMIES[enemy.type].score * (1 + (Math.min(10, state.combo) - 1) * .12));
    state.score += points;
    emit('kill', { x: enemy.x, y: enemy.y, points, combo: state.combo, color: ENEMIES[enemy.type].trim });
    const drop = state.kills % 5 === 0 ? 'mend' : state.kills % 7 === 0 ? 'ward' : state.kills % 3 === 0 ? 'ember' : '';
    if (drop) state.loot.push({ type: drop, x: enemy.x, y: enemy.y, life: RULES.pickupLife });
    rewardXP(ENEMIES[enemy.type].xp);
  }

  function strike(enemy, damage, direction) {
    if (enemy.dead) return;
    enemy.hp -= damage;
    enemy.flash = .15;
    enemy.kx += Math.cos(direction) * 200;
    enemy.ky += Math.sin(direction) * 200;
    emit('hit', { x: enemy.x, y: enemy.y, direction, damage });
    if (enemy.hp <= 0) defeat(enemy);
  }

  function swing(target) {
    const p = state.player;
    if (p.cooldown > 0) return false;
    if (target && Number.isFinite(target.x) && Number.isFinite(target.y) && distance(p, target) > 5) {
      p.angle = Math.atan2(target.y - p.y, target.x - p.x);
    } else {
      const nearest = state.enemies.filter(enemy => !enemy.dead)
        .reduce((best, enemy) => !best || distance(p, enemy) < distance(p, best) ? enemy : best, null);
      if (nearest && distance(p, nearest) < p.range + nearest.radius + 24) {
        p.angle = Math.atan2(nearest.y - p.y, nearest.x - p.x);
      }
    }
    p.cooldown = RULES.attackCooldown / p.attackRate;
    const range = p.range + (p.fury > 0 ? 13 : 0);
    emit('swing', { x: p.x, y: p.y, angle: p.angle, range, arc: p.arc, fury: p.fury > 0 });
    for (const enemy of state.enemies) {
      const direction = Math.atan2(enemy.y - p.y, enemy.x - p.x);
      const near = distance(p, enemy);
      if (near <= range + enemy.radius && (near < enemy.radius + 13 || Math.abs(angleDiff(direction, p.angle)) <= p.arc)) {
        strike(enemy, p.damage * (p.fury > 0 ? 1.45 : 1), direction);
      }
    }
    if (p.echo) {
      state.shots.push({ x: p.x, y: p.y, angle: p.angle, speed: 355, life: .7,
        damage: p.damage * (.58 + p.echo * .22), hostile: false });
    }
    state.enemies = state.enemies.filter(enemy => !enemy.dead);
    return true;
  }

  function dash() {
    const p = state.player;
    if (p.dashCooldown > 0) return false;
    if (Math.hypot(state.move.x, state.move.y) > .1) p.angle = Math.atan2(state.move.y, state.move.x);
    p.dashAngle = p.angle;
    p.dashHits = new Set();
    p.dash = RULES.dashDuration;
    p.dashCooldown = RULES.dashCooldown / p.dashRate;
    emit('dash', { x: p.x, y: p.y, angle: p.angle });
    return true;
  }

  function action(name, data = {}) {
    data ??= {};
    const p = state.phase;
    if (name === 'start' || name === 'restart') {
      const stage = Number.isInteger(data.stage) ? clamp(data.stage, 0, STAGES.length - 1) : state.stage;
      const mode = Object.hasOwn(MODES, data.mode) ? data.mode : state.mode;
      reset(stage, mode);
      return true;
    }
    if (name === 'next_level' && p === 'victory' && state.stage + 1 < STAGES.length) {
      reset(state.stage + 1, state.mode, { ...state });
      return true;
    }
    if (name === 'title') {
      finish('title');
      return true;
    }
    if (name === 'upgrade') return upgrade(data.choice);
    if (name === 'resume' && p === 'paused' && state.reason === 'pause') {
      state.phase = 'playing';
      state.reason = '';
      return true;
    }
    if (p !== 'playing') return false;
    if (name === 'pause') {
      state.reason = 'pause';
      finish('paused');
      return true;
    }
    if (name === 'move') return movement(data.x, data.y ?? data.z);
    if (name === 'swing' || name === 'attack' || name === 'tap') return swing(data);
    if (name === 'dash') return dash();
    return false;
  }

  function spawn(type, flank) {
    const stage = STAGES[state.stage];
    const edge = stage.routes[(flank + state.wave - 1) % stage.routes.length];
    const lane = .17 + random() * .66;
    const x = edge === 'west' ? WORLD.left - 14 : edge === 'east' ? WORLD.right + 14
      : WORLD.left + (WORLD.right - WORLD.left) * lane;
    const y = edge === 'north' ? WORLD.top - 14 : edge === 'south' ? WORLD.bottom + 14
      : WORLD.top + (WORLD.bottom - WORLD.top) * lane;
    const spec = ENEMIES[type];
    const hp = Math.round(spec.health * (1 + state.stage * .035) * MODES[state.mode].healthScale);
    state.enemies.push({ id: ++serial, type, hp, maxHealth: hp, x, y, radius: spec.radius,
      angle: 0, attackAngle: 0, kx: 0, ky: 0, flash: 0, tell: 0, cooldown: .55 + random() * .9, walk: 0 });
    emit('spawn', { x, y, color: spec.trim });
  }

  function hurt(amount) {
    const p = state.player;
    if (p.invincible > 0 || p.dash > 0 || state.phase !== 'playing') return;
    p.invincible = .68;
    if (p.ward > 0) {
      p.ward = 0;
      emit('pickup', { x: p.x, y: p.y, label: 'BLOCKED', color: PALETTE.ice });
      return;
    }
    p.hp = Math.max(0, p.hp - amount);
    state.combo = 0;
    emit('hurt', { x: p.x, y: p.y });
    if (!p.hp) finish('gameover');
  }

  function advanceWave(dt) {
    const stage = STAGES[state.stage];
    if (state.queue.length && state.enemies.length < RULES.maxEnemies) {
      state.spawning -= dt;
      if (state.spawning <= 0) {
        const unit = state.queue.shift();
        spawn(unit.type, unit.flank);
        state.spawning = stage.cadence;
      }
      return;
    }
    if (state.queue.length || state.enemies.length) return;
    if (state.wave === stage.waves.length) {
      state.between += dt;
      if (state.between > .85) finish('victory');
      return;
    }
    state.between -= dt;
    if (state.between > 0) return;
    state.wave++;
    state.queue = [...stage.waves[state.wave - 1]];
    state.spawning = .4;
    state.between = state.wave === stage.waves.length ? 0 : RULES.waveBreak;
    emit('wave', { wave: state.wave });
  }

  function stepPlayer(dt) {
    const p = state.player;
    for (const timer of ['cooldown', 'dashCooldown', 'invincible', 'fury', 'ward']) p[timer] = Math.max(0, p[timer] - dt);
    const dashing = p.dash > 0;
    const velocity = dashing
      ? { x: Math.cos(p.dashAngle), y: Math.sin(p.dashAngle) }
      : state.move;
    const speed = dashing ? RULES.dashSpeed : p.speed;
    const stride = Math.hypot(velocity.x, velocity.y);
    if (!dashing && stride > .1 && p.cooldown <= RULES.attackCooldown / p.attackRate - .15) {
      p.angle = Math.atan2(velocity.y, velocity.x);
    }
    p.walk += stride * dt * (dashing ? 24 : 13);
    p.x = clamp(p.x + velocity.x * speed * dt, WORLD.left, WORLD.right);
    p.y = clamp(p.y + velocity.y * speed * dt, WORLD.top, WORLD.bottom);
    if (dashing) {
      p.dash = Math.max(0, p.dash - dt);
      for (const enemy of state.enemies) {
        if (!p.dashHits.has(enemy.id) && distance(p, enemy) < enemy.radius + 20) {
          p.dashHits.add(enemy.id);
          strike(enemy, p.damage * .65, p.dashAngle);
        }
      }
    }
  }

  function stepEnemies(dt) {
    const p = state.player;
    for (const enemy of state.enemies) {
      if (enemy.dead || state.phase !== 'playing') continue;
      const spec = ENEMIES[enemy.type];
      const gap = distance(p, enemy);
      const ranged = enemy.type === 'slinger';
      enemy.angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.cooldown -= dt;
      if (enemy.tell > 0) {
        enemy.tell -= dt;
        if (enemy.tell <= 0) {
          enemy.cooldown = ranged ? 1.9 : 1.05;
          if (ranged) {
            state.shots.push({ x: enemy.x, y: enemy.y, angle: enemy.attackAngle, speed: 175, life: 2.5,
              damage: spec.damage, hostile: true });
            emit('shot', { x: enemy.x, y: enemy.y });
          } else if (gap < spec.radius + (enemy.type === 'chief' ? 59 : 34) &&
              Math.abs(angleDiff(enemy.angle, enemy.attackAngle)) < 1.25) {
            hurt(spec.damage);
          }
        }
      } else if (enemy.cooldown <= 0 && gap < (ranged ? 205 : spec.radius + 24)) {
        enemy.tell = enemy.type === 'chief' ? .72 : ranged ? .48 : .36;
        enemy.attackAngle = enemy.angle;
      } else {
        const preferred = ranged ? 129 : spec.radius + 14;
        const direction = gap > preferred ? 1 : ranged && gap < 83 ? -.68 : 0;
        const pace = spec.speed * MODES[state.mode].speedScale;
        enemy.x += Math.cos(enemy.angle) * pace * dt * direction;
        enemy.y += Math.sin(enemy.angle) * pace * dt * direction;
        enemy.walk += Math.abs(direction) * dt * 10;
      }
      for (const other of state.enemies) {
        if (other.id >= enemy.id || other.dead) continue;
        const overlap = (enemy.radius + other.radius) * .77 - distance(enemy, other);
        if (overlap <= 0) continue;
        const apart = Math.atan2(enemy.y - other.y, enemy.x - other.x);
        const x = Math.cos(apart) * overlap * .28;
        const y = Math.sin(apart) * overlap * .28;
        enemy.x += x;
        enemy.y += y;
        other.x -= x;
        other.y -= y;
      }
      enemy.x = clamp(enemy.x + enemy.kx * dt, WORLD.left - 15, WORLD.right + 15);
      enemy.y = clamp(enemy.y + enemy.ky * dt, WORLD.top - 15, WORLD.bottom + 15);
      enemy.kx *= Math.exp(-9 * dt);
      enemy.ky *= Math.exp(-9 * dt);
    }
  }

  function stepShots(dt) {
    const p = state.player;
    for (const shot of state.shots) {
      shot.life -= dt;
      shot.x += Math.cos(shot.angle) * shot.speed * dt;
      shot.y += Math.sin(shot.angle) * shot.speed * dt;
      if (shot.hostile && distance(shot, p) < 16) {
        hurt(shot.damage);
        shot.life = 0;
      } else if (!shot.hostile) {
        const target = state.enemies.find(enemy => !enemy.dead && distance(shot, enemy) < enemy.radius + 10);
        if (target) {
          strike(target, shot.damage, shot.angle);
          shot.life = 0;
        }
      }
      if (state.phase !== 'playing') break;
    }
    state.shots = state.shots.filter(shot => shot.life > 0 && shot.x > 0 && shot.x < WORLD.width
      && shot.y > WORLD.top - 30 && shot.y < WORLD.bottom + 30);
  }

  function stepLoot(dt) {
    const p = state.player;
    for (const item of state.loot) {
      item.life -= dt;
      const gap = distance(item, p);
      if (gap < 62 && gap > 17) {
        const pull = Math.min(gap - 16, dt * 125) / gap;
        item.x += (p.x - item.x) * pull;
        item.y += (p.y - item.y) * pull;
      }
      if (gap > 21 || item.life <= 0) continue;
      item.life = 0;
      if (item.type === 'mend') p.hp = Math.min(p.maxHealth, p.hp + 25);
      if (item.type === 'ember') p.fury = 7;
      if (item.type === 'ward') p.ward = 12;
      emit('pickup', { x: p.x, y: p.y, ...LOOT[item.type] });
    }
    state.loot = state.loot.filter(item => item.life > 0);
  }

  function step(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.elapsed += dt;
    state.comboTimer = Math.max(0, state.comboTimer - dt);
    if (!state.comboTimer) state.combo = 0;
    stepPlayer(dt);
    if (state.phase === 'playing') stepEnemies(dt);
    if (state.phase === 'playing') stepShots(dt);
    if (state.phase === 'playing') stepLoot(dt);
    state.enemies = state.enemies.filter(enemy => !enemy.dead);
    if (state.phase === 'playing') advanceWave(dt);
  }

  reset();
  state.phase = 'title';
  state.events = [];
  return { state, action, step, xpTarget, drainEvents: () => state.events.splice(0) };
}
