import { FIELD, PLAYER, COLORS, ENEMIES, STAGES, UPGRADES } from './config.js';

export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const steer = (unit, x, z, speed, dt) => {
  const length = Math.hypot(x, z) || 1;
  unit.x = clamp(unit.x + x / length * speed * dt, FIELD.left, FIELD.right);
  unit.z = clamp(unit.z + z / length * speed * dt, FIELD.top, FIELD.bottom);
};

export function createGame(onSound = () => {}) {
  const state = {
    phase: 'title', level: 0, tick: 0, score: 0, kills: 0, combo: 0, bestCombo: 0,
    player: null, enemies: [], shots: [], effects: [], wave: 0, time: 0, shake: 0
  };

  let checkpoint;

  function emit(kind, unit, color, data = {}) {
    state.effects.push({ kind, x: unit.x, z: unit.z, color, age: 0, facing: unit.facing, ...data });
  }

  function deploy() {
    const level = STAGES[state.level];
    state.enemies = level.waves[state.wave].map(([type, x, z], index) => {
      const spec = ENEMIES[type];
      const hp = Math.round(spec.hp * (1 + state.level * .105));
      return { type, spec, x, z, hp, maxHp: hp, facing: x < 195 ? 1 : -1,
        rest: .65 + index * .31, windup: 0, attack: 0, flash: 0, moving: false };
    });
    state.banner = 1.45;
    onSound('deploy');
  }

  function start(level = state.level, carry = false) {
    const previous = state.player;
    const maxHp = carry ? previous.maxHp : PLAYER.hp;
    Object.assign(state, {
      level: Number.isFinite(level) ? clamp(Math.trunc(level), 0, STAGES.length - 1) : state.level,
      phase: 'playing', wave: 0, time: 0, shake: 0, score: carry ? state.score : 0,
      kills: carry ? state.kills : 0, combo: 0, comboTime: 0,
      bestCombo: carry ? state.bestCombo : 0, shots: [], effects: [], intermission: 0,
      stormClock: 3.8, storm: null, upgrade: null,
      player: { x: 195, z: 562, facing: 1, hp: maxHp, maxHp, energy: 0, chain: 0,
        damage: carry ? previous.damage : 1, punch: 0, pose: 0, missiles: 0, guard: false,
        flash: 0, moving: false }
    });
    checkpoint = { hp: maxHp, maxHp, damage: state.player.damage, score: state.score,
      kills: state.kills, bestCombo: state.bestCombo };
    deploy();
  }

  function restart(level) {
    if (level !== undefined || !checkpoint) {
      start(level);
      return;
    }
    const saved = checkpoint;
    start();
    const { hp, maxHp, damage, score, kills, bestCombo } = saved;
    Object.assign(state.player, { hp, maxHp, damage });
    Object.assign(state, { score, kills, bestCombo });
    checkpoint = saved;
  }

  function chooseUpgrade(choice) {
    if (state.phase !== 'victory' || state.upgrade || !Object.hasOwn(UPGRADES, choice)) return false;
    state.upgrade = choice;
    if (choice === 'armor') {
      state.player.maxHp += 32;
      state.player.hp += 32;
    } else {
      state.player.damage += .2;
    }
    onSound('charge');
    return true;
  }

  function hitEnemy(enemy, damage, impactColor) {
    if (enemy.hp <= 0) return;
    const { player } = state;
    enemy.hp = Math.max(0, enemy.hp - Math.round(damage * player.damage));
    enemy.flash = .18;
    state.combo++;
    state.bestCombo = Math.max(state.combo, state.bestCombo);
    state.comboTime = PLAYER.comboWindow;
    player.energy = Math.min(100, player.energy + (enemy.hp ? 9 : 18));
    const points = (enemy.hp ? 25 : 150) + Math.min(state.combo, 10) * 5;
    state.score += points;
    emit('burst', enemy, impactColor, { size: enemy.hp ? 1 : 1.75 });
    emit('text', enemy, COLORS.gold, { text: enemy.hp ? '+' + points : 'KO  +' + points });
    state.shake = Math.max(state.shake, enemy.hp ? 3 : 8);
    onSound(enemy.hp ? 'impact' : 'explode');
    if (!enemy.hp) state.kills++;
  }

  function hitPlayer(amount) {
    const player = state.player;
    const damage = player.guard ? Math.ceil(amount * .18) : amount;
    player.hp = Math.max(0, player.hp - damage);
    player.flash = .2;
    player.energy = Math.min(100, player.energy + (player.guard ? 14 : 5));
    emit('burst', player, player.guard ? COLORS.player : COLORS.danger, { size: player.guard ? .65 : 1.15 });
    emit('text', player, player.guard ? COLORS.player : COLORS.danger, { text: player.guard ? 'BLOCK  −' + damage : '−' + damage });
    state.shake = player.guard ? 2 : 7;
    onSound(player.guard ? 'block' : 'hurt');
    if (!player.hp) {
      state.phase = 'gameover';
      onSound('loss');
    }
  }

  function fireMissile(enemy, index, count) {
    const { player } = state;
    state.shots.push({ x: player.x + (index - (count - 1) / 2) * 18, z: player.z - 17,
      vx: (index - (count - 1) / 2) * 230, vz: -170, enemy, life: 1.6, delay: index * .09, color: COLORS.gold });
  }

  function attack(name) {
    if (state.phase !== 'playing') return false;
    const { player, enemies } = state;
    if (player.guard) return false;
    const targets = enemies.filter(enemy => enemy.hp > 0).sort((a, b) => distance(player, a) - distance(player, b));
    const target = targets[0];
    if (name === 'punch' && player.punch <= 0) {
      if (target) {
        player.facing = target.x < player.x ? -1 : 1;
        const range = distance(player, target);
        if (range > 54 && range < 146) steer(player, target.x - player.x, target.z - player.z, Math.min(39, range - 48), 1);
      }
      player.chain = state.comboTime > 0 ? player.chain % 3 + 1 : 1;
      player.punch = player.chain === 3 ? .44 : .29;
      player.pose = .24;
      emit('slash', player, COLORS.player, { heavy: player.chain === 3 });
      onSound('punch');
      for (const enemy of targets) {
        if (distance(player, enemy) < 78 && (enemy === target || player.chain === 3))
          hitEnemy(enemy, [0, 25, 29, 42][player.chain], COLORS.player);
      }
      return true;
    }
    if (name === 'missile' && player.missiles <= 0 && target) {
      player.missiles = PLAYER.missileCooldown;
      for (let i = 0; i < 3; i++) fireMissile(targets[i % targets.length], i, 3);
      onSound('missile');
      return true;
    }
    if (name === 'ultimate' && player.energy >= 100 && target) {
      player.energy = 0;
      for (const enemy of targets) hitEnemy(enemy, 84, COLORS.gold);
      player.energy = 0;
      emit('nova', player, COLORS.player);
      state.shake = 12;
      onSound('ultimate');
      return true;
    }
    return false;
  }

  function updateEnemy(enemy, dt) {
    if (enemy.hp <= 0) return;
    const { player } = state;
    const range = distance(enemy, player);
    const { spec, type } = enemy;
    enemy.facing = player.x < enemy.x ? -1 : 1;
    enemy.attack = Math.max(0, enemy.attack - dt);
    enemy.flash = Math.max(0, enemy.flash - dt);
    enemy.moving = false;
    if (enemy.windup > 0) {
      enemy.windup -= dt;
      if (enemy.windup > 0) return;
      enemy.attack = .25;
      enemy.rest = spec.rest;
      if (enemy.ranged) {
        const angle = Math.atan2(enemy.aimZ - enemy.z, enemy.aimX - enemy.x);
        const spread = type === 'warden' ? [-.23, 0, .23] : [0];
        for (const offset of spread) {
          state.shots.push({ x: enemy.x, z: enemy.z - 4, vx: Math.cos(angle + offset) * 255,
            vz: Math.sin(angle + offset) * 255, life: 1.6, color: spec.color, damage: spec.damage });
        }
        onSound('enemyFire');
      } else {
        emit('slash', enemy, spec.color, { heavy: type !== 'raider' });
        if (range < spec.reach + 11) hitPlayer(spec.damage);
      }
      return;
    }
    enemy.rest -= dt;
    if (range < spec.reach && enemy.rest <= 0) {
      enemy.windup = spec.tell;
      enemy.ranged = type === 'gunner' || (type === 'warden' && range > 80);
      enemy.aimX = player.x;
      enemy.aimZ = player.z;
      return;
    }
    const minimum = type === 'gunner' ? 99 : 33;
    if (range > spec.reach * .85 || range < minimum) {
      const direction = range < minimum ? -1 : 1;
      steer(enemy, (player.x - enemy.x) * direction, (player.z - enemy.z) * direction, spec.speed, dt);
      enemy.moving = true;
    }
  }

  function updateShots(dt) {
    const { player, enemies } = state;
    for (const shot of state.shots) {
      if (shot.delay > 0) {
        shot.delay -= dt;
        continue;
      }
      shot.life -= dt;
      if (shot.damage) {
        shot.x += shot.vx * dt;
        shot.z += shot.vz * dt;
        if (distance(shot, player) < 18) {
          shot.life = 0;
          hitPlayer(shot.damage);
          if (state.phase !== 'playing') break;
        }
        continue;
      }
      if (shot.enemy.hp <= 0) shot.enemy = enemies.find(enemy => enemy.hp > 0) ?? shot.enemy;
      const angle = Math.atan2(shot.enemy.z - shot.z, shot.enemy.x - shot.x);
      shot.vx += (Math.cos(angle) * 360 - shot.vx) * dt * 8;
      shot.vz += (Math.sin(angle) * 360 - shot.vz) * dt * 8;
      shot.x += shot.vx * dt;
      shot.z += shot.vz * dt;
      if (distance(shot, shot.enemy) < 19) {
        shot.life = 0;
        hitEnemy(shot.enemy, 23, COLORS.gold);
      }
    }
    state.shots = state.shots.filter(shot => shot.life > 0);
  }

  function updateStorm(dt) {
    const interval = STAGES[state.level].storm;
    if (!interval) return;
    state.stormClock -= dt;
    if (!state.storm && state.stormClock <= 0) {
      state.storm = { x: state.player.x, z: state.player.z, time: 1.05 };
    }
    if (state.storm) {
      state.storm.time -= dt;
      if (state.storm.time <= 0) {
        emit('shock', state.storm, COLORS.danger);
        if (distance(state.player, state.storm) < 63) hitPlayer(24);
        state.storm = null;
        state.stormClock = interval;
      }
    }
  }

  function step(dt, input = {}) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.shake = Math.max(0, state.shake - dt * 25);
    state.banner = Math.max(0, state.banner - dt);
    state.comboTime = Math.max(0, state.comboTime - dt);
    if (!state.comboTime) state.combo = 0;
    for (const effect of state.effects) effect.age += dt;
    state.effects = state.effects.filter(effect => effect.age < .85);

    const { player } = state;
    player.guard = !!input.guard;
    player.punch -= dt;
    player.pose = Math.max(0, player.pose - dt);
    player.missiles = Math.max(0, player.missiles - dt);
    player.flash = Math.max(0, player.flash - dt);
    const x = input.x || 0;
    const z = input.z || 0;
    const movement = Math.min(1, Math.hypot(x, z));
    player.moving = movement > .1;
    if (player.moving) {
      if (Math.abs(x) > .13) player.facing = x < 0 ? -1 : 1;
      steer(player, x, z, PLAYER.speed * movement * (player.guard ? PLAYER.guardSpeed : 1), dt);
    }
    if (input.punch) attack('punch');
    if (input.missile) attack('missile');
    if (input.ultimate) attack('ultimate');

    for (const enemy of state.enemies) {
      updateEnemy(enemy, dt);
      if (state.phase !== 'playing') return;
    }
    for (let i = 0; i < state.enemies.length; i++) {
      const a = state.enemies[i];
      if (a.hp <= 0) continue;
      for (const b of state.enemies.slice(i + 1)) {
        if (b.hp <= 0 || distance(a, b) >= 39) continue;
        steer(a, a.x - b.x || -1, a.z - b.z, 36, dt);
        steer(b, b.x - a.x || 1, b.z - a.z, 36, dt);
      }
    }
    updateShots(dt);
    if (state.phase !== 'playing') return;
    updateStorm(dt);
    if (state.phase !== 'playing') return;

    if (state.enemies.some(enemy => enemy.hp > 0)) return;
    state.intermission += dt;
    if (state.intermission < .82) return;
    state.intermission = 0;
    state.shots = [];
    state.wave++;
    if (state.wave >= STAGES[state.level].waves.length) {
      state.phase = 'victory';
      state.score += 300 + state.level * 75 + player.hp * 2;
      onSound('win');
    } else {
      player.hp = Math.min(player.maxHp, player.hp + 12);
      deploy();
    }
  }

  function action(name, value) {
    switch (name) {
      case 'start': start(value); return true;
      case 'restart': restart(value); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || state.level >= STAGES.length - 1) return false;
        start(state.level + 1, true);
        return true;
      case 'upgrade': return chooseUpgrade(value);
      case 'title':
        state.phase = 'title';
        state.player = null;
        state.enemies = [];
        state.shots = [];
        state.effects = [];
        return true;
      default: return attack(name);
    }
  }

  return { state, step, action };
}
