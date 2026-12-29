import { ENEMIES, FIELD, LEVELS, PLAYER, WEAPONS } from './config.js';

const TAU = Math.PI * 2;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const pad = n => String(n).padStart(2, '0');
export const clock = seconds => `${pad(Math.floor(seconds / 60))}:${pad(Math.floor(seconds % 60))}`;

export function createGame(random = Math.random) {
  const events = [];
  const state = { phase: 'title', level: 0, tick: 0, score: 0, time: 0, kills: 0, combo: 0,
    streak: 0, spawnIn: 0, supplyIn: 0, wave: 0, player: null, enemies: [], shots: [], drops: [] };
  const emit = (kind, x, y, extra = {}) => events.push({ kind, x, y, ...extra });

  function reset(phase, level, player) {
    Object.assign(state, { phase, level: clamp(level, 0, LEVELS.length - 1), score: 0,
      time: 0, kills: 0, combo: 0, streak: 0, spawnIn: .25, supplyIn: 6, wave: 0,
      player, enemies: [], shots: [], drops: [] });
    events.length = 0;
  }

  function begin(level = state.level) {
    const player = { x: 640, y: 390, angle: -Math.PI / 2, hp: PLAYER.health, shield: 0,
      reload: .18, burst: 0, weapon: 'flare', charge: 0, target: null, moving: false };
    reset('playing', level, player);
    emit('start', player.x, player.y);
  }

  function choose(level) {
    if (state.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    state.level = level;
    return true;
  }

  function spawn() {
    const level = LEVELS[state.level];
    const pressure = level.time ? state.time / level.time : state.time / (60 + state.time);
    const side = Math.floor(random() * 4);
    const across = .14 + random() * .72;
    const count = Math.min(6, level.pack + Math.floor(pressure * 2));
    for (let i = 0; i < count && state.enemies.length < 110; i++) {
      const edge = (side + (i >= 2 ? 2 : 0)) % 4;
      const u = clamp(across + (i % 2) * .081, .07, .93);
      const x = edge % 2 ? (edge === 1 ? FIELD.right : FIELD.left) : FIELD.left + u * (FIELD.right - FIELD.left);
      const y = edge % 2 ? FIELD.top + u * (FIELD.bottom - FIELD.top) : (edge === 0 ? FIELD.top : FIELD.bottom);
      const type = level.mix[(state.wave + i) % level.mix.length];
      const model = ENEMIES[type];
      state.enemies.push({ x, y, type, hp: model.health, age: -i * .13, seed: random() * TAU,
        angle: 0, hit: 0, pace: 1 + pressure * .43, knock: 0 });
      emit('rift', x, y, { color: model.color });
    }
    state.wave++;
    state.spawnIn = Math.max(.42, level.interval * (1 - pressure * .43));
  }

  function supply() {
    if (state.drops.length >= 4) return;
    const player = state.player;
    const type = player.hp <= 2 ? 'heal' : state.wave % 2 === 0 ? 'scatter' : 'lance';
    const x = player.x < 640 ? 710 + random() * 345 : 225 + random() * 345;
    const y = 213 + random() * 332;
    state.drops.push({ x, y, type, life: 13 });
    emit('rift', x, y, { color: '#a2f4dc' });
  }

  function damage(enemy, amount) {
    enemy.hp -= amount;
    enemy.hit = .12;
    const model = ENEMIES[enemy.type];
    emit('impact', enemy.x, enemy.y, { color: model.color });
    if (enemy.hp > 0) return;
    state.kills++;
    state.combo++;
    state.streak = 2.6;
    const points = model.points * Math.min(5, 1 + Math.floor(state.combo / 4));
    state.score += points;
    emit('kill', enemy.x, enemy.y, { color: model.color, points, combo: state.combo });
    if (state.kills % 11 === 0 && state.drops.length < 4) {
      state.drops.push({ x: enemy.x, y: enemy.y, type: 'heal', life: 10 });
    }
  }

  function burst() {
    const player = state.player;
    if (state.phase !== 'playing' || player.burst > 0) return false;
    player.burst = PLAYER.burstTime;
    player.shield = Math.max(player.shield, .36);
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || distance(player, enemy) > PLAYER.burstRange) continue;
      enemy.knock = .32;
      damage(enemy, 4);
    }
    emit('burst', player.x, player.y);
    return true;
  }

  function action(type, data = {}) {
    switch (type) {
      case 'start': if (state.phase === 'title') { begin(); return true; } return false;
      case 'restart': begin(); return true;
      case 'title': reset('title', state.level, null); return true;
      case 'pause': if (state.phase === 'playing') { state.player.target = null; state.phase = 'paused'; return true; } return false;
      case 'resume': if (state.phase === 'paused') { state.phase = 'playing'; return true; } return false;
      case 'next_level': if (state.phase === 'victory') { begin(state.level + 1); return true; } return false;
      case 'select_level': return choose(data.level);
      case 'burst': return burst();
      case 'move':
        if (state.phase !== 'playing' || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return false;
        state.player.target = { x: clamp(data.x, FIELD.left, FIELD.right), y: clamp(data.y, FIELD.top, FIELD.bottom) };
        return true;
      default: return false;
    }
  }

  function updatePlayer(dt, input) {
    const player = state.player;
    player.shield = Math.max(0, player.shield - dt);
    player.burst = Math.max(0, player.burst - dt);
    player.reload -= dt;
    player.charge = Math.max(0, player.charge - dt);
    if (!player.charge) player.weapon = 'flare';
    let { x = 0, y = 0 } = input;
    if (x || y) player.target = null;
    if (player.target) {
      x = (player.target.x - player.x) / (PLAYER.speed * dt);
      y = (player.target.y - player.y) / (PLAYER.speed * dt);
      if (Math.hypot(x, y) <= 1) player.target = null;
    }
    const length = Math.max(1, Math.hypot(x, y));
    player.x = clamp(player.x + x / length * PLAYER.speed * dt, FIELD.left, FIELD.right);
    player.y = clamp(player.y + y / length * PLAYER.speed * dt, FIELD.top, FIELD.bottom);
    player.moving = Boolean(x || y);
    let target;
    let nearest = 485;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.age < 0) continue;
      const gap = distance(player, enemy);
      if (gap < nearest) { nearest = gap; target = enemy; }
    }
    if (target) player.angle = Math.atan2(target.y - player.y, target.x - player.x);
    else if (player.moving) player.angle = Math.atan2(y, x);
    if (!target || player.reload > 0) return;
    const weapon = WEAPONS[player.weapon];
    player.reload = weapon.interval;
    for (let i = 0; i < weapon.count; i++) {
      const angle = player.angle + (i - (weapon.count - 1) / 2) * weapon.spread;
      const vx = Math.cos(angle), vy = Math.sin(angle);
      state.shots.push({ x: player.x + vx * 17, y: player.y + vy * 17, vx, vy, life: .61,
        color: weapon.color, damage: weapon.damage });
    }
    emit('fire', player.x, player.y, { angle: player.angle, weapon: player.weapon, color: weapon.color });
  }

  function updateEnemies(dt) {
    const player = state.player;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.age += dt;
      if (enemy.age < 0) continue;
      enemy.hit = Math.max(0, enemy.hit - dt);
      enemy.knock = Math.max(0, enemy.knock - dt);
      const model = ENEMIES[enemy.type];
      const angle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      const weave = enemy.type === 'wraith' ? Math.sin(enemy.age * 3.4 + enemy.seed) * .66 : 0;
      const lunge = enemy.type === 'vampire' ? .73 + Math.pow(Math.max(0, Math.sin(enemy.age * 3 + enemy.seed)), 4) * .94 : 1;
      const speed = enemy.knock ? -240 : model.speed * enemy.pace * lunge;
      enemy.angle = angle;
      enemy.x = clamp(enemy.x + Math.cos(angle + weave) * speed * dt, FIELD.left - 12, FIELD.right + 12);
      enemy.y = clamp(enemy.y + Math.sin(angle + weave) * speed * dt, FIELD.top - 12, FIELD.bottom + 12);
      if (player.shield <= 0 && distance(player, enemy) < model.radius + PLAYER.radius - 4) {
        player.hp--;
        player.shield = 1.05;
        enemy.knock = .41;
        state.combo = 0;
        emit('hurt', player.x, player.y);
      }
    }
    // A little separation keeps packs readable without slowing their pursuit.
    const enemies = state.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const a = enemies[i];
      if (a.hp <= 0 || a.age < 0) continue;
      for (let j = i + 1; j < enemies.length; j++) {
        const b = enemies[j];
        const reach = (ENEMIES[a.type].radius + ENEMIES[b.type].radius) * .65;
        const dx = b.x - a.x, dy = b.y - a.y;
        if (b.hp <= 0 || b.age < 0 || Math.abs(dx) >= reach || Math.abs(dy) >= reach) continue;
        const gap = Math.hypot(dx, dy);
        if (gap >= reach) continue;
        const push = (reach - gap) * dt * 5;
        const x = gap ? dx / gap * push : push;
        const y = gap ? dy / gap * push : 0;
        a.x -= x; a.y -= y;
        b.x += x; b.y += y;
      }
    }
  }

  function updateShots(dt) {
    for (const shot of state.shots) {
      const step = 810 * dt;
      shot.life -= dt;
      if (shot.life <= 0) continue;
      let target;
      let first = step + 1;
      // Sweep the shot segment so low frame rates cannot cause tunneling.
      for (const enemy of state.enemies) {
        if (enemy.hp <= 0 || enemy.age < 0) continue;
        const dx = enemy.x - shot.x, dy = enemy.y - shot.y;
        const along = clamp(dx * shot.vx + dy * shot.vy, 0, step);
        if (along < first && Math.hypot(dx - along * shot.vx, dy - along * shot.vy) < ENEMIES[enemy.type].radius + 4) {
          first = along;
          target = enemy;
        }
      }
      if (target) { damage(target, shot.damage); shot.life = 0; }
      else { shot.x += shot.vx * step; shot.y += shot.vy * step; }
    }
  }

  function updateDrops(dt) {
    const player = state.player;
    for (const drop of state.drops) {
      drop.life -= dt;
      if (drop.life <= 0 || distance(player, drop) > 29) continue;
      if (drop.type === 'heal') player.hp = Math.min(PLAYER.health, player.hp + 1);
      else { player.weapon = drop.type; player.charge = 14; }
      drop.life = 0;
      emit('pickup', player.x, player.y, { label: drop.type === 'heal' ? '+1 HEALTH' : WEAPONS[drop.type].name.toUpperCase() });
    }
  }

  function step(dt, input = {}) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.streak -= dt;
    if (state.streak <= 0) state.combo = 0;
    state.spawnIn -= dt;
    state.supplyIn -= dt;
    if (state.spawnIn <= 0) spawn();
    if (state.supplyIn <= 0) { supply(); state.supplyIn = 8.5; }
    updatePlayer(dt, input);
    updateShots(dt);
    updateEnemies(dt);
    updateDrops(dt);
    state.enemies = state.enemies.filter(enemy => enemy.hp > 0);
    state.shots = state.shots.filter(shot => shot.life > 0);
    state.drops = state.drops.filter(drop => drop.life > 0);
    const level = LEVELS[state.level];
    if (!state.player.hp || (level.time && state.time >= level.time)) {
      state.phase = state.player.hp ? 'victory' : 'gameover';
      emit(state.phase, state.player.x, state.player.y);
    }
  }

  return { state, action, step, drain: () => events.splice(0) };
}
