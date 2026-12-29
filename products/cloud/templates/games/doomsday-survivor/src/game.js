import { ENEMIES, FIELD, RECOVERY, RULES, STAGES, UPGRADES, xpNeeded } from './config.js';

const types = { w: 'walker', r: 'runner', b: 'brute' };
const edges = ['north', 'east', 'south', 'west'];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const point = (x, z) => ({ x, z });

export function createGame(random = Math.random) {
  const s = { phase: 'title', stage: 0, tick: 0, player: null, events: [] };

  function emit(type, entity = s.player, extra = {}) {
    s.events.push({ type, x: entity?.x ?? 0, z: entity?.z ?? 0, ...extra });
  }

  function selectStage(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    s.stage = index;
    return true;
  }

  function start() {
    Object.assign(s, {
      phase: 'playing', tick: 0, player: {
        x: FIELD.width / 2, z: FIELD.height * .56, angle: -Math.PI / 2,
        hp: RULES.health, maxHp: RULES.health, invulnerable: 0, walk: 0
      },
      elapsed: 0, spawnClock: 0, fireClock: 0, enemies: [], bullets: [], drops: [],
      score: 0, kills: 0, combo: 0, comboTime: 0, level: 1, xp: 0, bombs: 1,
      ranks: {}, magnet: 0, choices: [], pauseReason: '', wave: -1, boss: null,
      events: [], group: 0
    });
    emit('start');
    return true;
  }

  function spawn(type, edge) {
    const stats = ENEMIES[type];
    const scaledLife = Math.round(stats.life * (1 + s.stage * .07));
    const horizontal = FIELD.inset + random() * (FIELD.width - FIELD.inset * 2);
    const vertical = FIELD.ceiling + random() * (FIELD.floor - FIELD.ceiling);
    const positions = {
      north: point(horizontal, 108), east: point(FIELD.width + 17, vertical),
      south: point(horizontal, FIELD.height - 18), west: point(-17, vertical)
    };
    const enemy = {
      ...positions[edge], type, stats, hp: scaledLife, maxHp: scaledLife, angle: 0,
      walk: random() * 6, flash: 0, orbitCooldown: 0, rush: 4
    };
    s.enemies.push(enemy);
    return enemy;
  }

  function spawnWave(dt) {
    const stage = STAGES[s.stage];
    if (s.elapsed >= stage.seconds && !s.boss) {
      if (s.enemies.length >= RULES.enemyLimit) s.enemies.shift();
      s.boss = spawn('boss', 'north');
      emit('boss', s.boss, { text: stage.boss.toUpperCase() + ' INBOUND' });
    }
    if (s.boss) return;

    let wave = s.wave;
    while (stage.waves[wave + 1]?.[0] <= s.elapsed) wave += 1;
    const [, interval, pattern, squad] = stage.waves[wave];
    if (wave !== s.wave) {
      s.wave = wave;
      s.spawnClock = 0;
      emit('wave', s.player, { text: ['CONTACT', 'HORDE APPROACHING', 'FINAL SWARM'][wave] });
    }
    s.spawnClock -= dt;
    if (s.spawnClock > 0) return;
    s.spawnClock += interval;
    s.group += 1;
    for (let i = 0; i < squad.length && s.enemies.length < RULES.enemyLimit; i += 1) {
      const edge = pattern === 'ring' ? edges[(s.group + i) % 4]
        : pattern === 'cross' ? edges[(s.group + i) % 2 ? 3 : 1] : pattern;
      spawn(types[squad[i]], edge);
    }
  }

  function kill(enemy) {
    s.kills += 1;
    s.combo = s.comboTime > 0 ? s.combo + 1 : 1;
    s.comboTime = RULES.comboWindow;
    const points = enemy.stats.score * Math.min(4, 1 + Math.floor(s.combo / 4));
    s.score += points;
    emit('kill', enemy, { points, combo: s.combo, enemy: enemy.type });
    if (s.drops.length >= RULES.pickupLimit) s.drops.shift();
    s.drops.push({ x: enemy.x, z: enemy.z, kind: 'xp', value: enemy.stats.xp });
    const supply = s.kills % 29 === 0 ? 'bomb' : s.kills % 19 === 0 ? 'magnet'
      : s.kills % 13 === 0 ? 'health' : null;
    if (supply) s.drops.push({ x: enemy.x + 12, z: enemy.z + 5, kind: supply });
  }

  function hit(enemy, amount) {
    if (enemy.hp <= 0) return false;
    enemy.hp -= amount;
    enemy.flash = .10;
    if (enemy.hp <= 0) kill(enemy);
    else emit('hit', enemy);
    return true;
  }

  function fire(dt) {
    s.fireClock = Math.max(0, s.fireClock - dt);
    let nearest;
    let best = 375;
    for (const enemy of s.enemies) {
      if (enemy.hp <= 0) continue;
      const range = distance(s.player, enemy);
      if (range >= best) continue;
      best = range;
      nearest = enemy;
    }
    if (!nearest) return;
    const p = s.player;
    const angle = Math.atan2(nearest.z - p.z, nearest.x - p.x);
    p.angle = angle;
    if (s.fireClock > 0) return;

    const spread = s.ranks.spread || 0;
    const angles = spread ? [angle, angle - .20, angle + .20] : [angle];
    for (const heading of angles) {
      const vx = Math.cos(heading);
      const vz = Math.sin(heading);
      s.bullets.push({
        x: p.x + vx * 17, z: p.z + vz * 17, vx, vz,
        life: .75, hits: spread === 2 ? 2 : 1, struck: new Set()
      });
    }
    s.fireClock = RULES.fireInterval * .78 ** (s.ranks.tempo || 0);
    emit('fire', p, { angle });
  }

  function moveBullets(dt) {
    const reach = RULES.bulletSpeed * dt;
    const damage = RULES.damage + (s.ranks.power || 0) * 9;
    for (const bullet of s.bullets) {
      bullet.life -= dt;
      const targets = [];
      for (const enemy of s.enemies) {
        if (enemy.hp <= 0 || bullet.struck.has(enemy)) continue;
        const x = enemy.x - bullet.x;
        const z = enemy.z - bullet.z;
        const along = clamp(x * bullet.vx + z * bullet.vz, 0, reach);
        if (Math.hypot(x - bullet.vx * along, z - bullet.vz * along) < enemy.stats.radius + 3) {
          targets.push({ enemy, along });
        }
      }
      targets.sort((a, b) => a.along - b.along);
      for (const { enemy } of targets) {
        if (!hit(enemy, damage)) continue;
        bullet.struck.add(enemy);
        bullet.hits -= 1;
        if (!bullet.hits) break;
      }
      bullet.x += bullet.vx * reach;
      bullet.z += bullet.vz * reach;
    }
    s.bullets = s.bullets.filter(bullet => bullet.life > 0 && bullet.hits > 0);
  }

  function drones() {
    const count = s.ranks.orbit || 0;
    return Array.from({ length: count }, (_, index) => {
      const angle = s.elapsed * 3 + index * Math.PI * 2 / count;
      return point(s.player.x + Math.cos(angle) * 49, s.player.z + Math.sin(angle) * 49);
    });
  }

  function moveEnemies(dt) {
    const p = s.player;
    const orbit = drones();
    for (let i = 0; i < s.enemies.length; i += 1) {
      const enemy = s.enemies[i];
      if (enemy.hp <= 0) continue;
      const { stats } = enemy;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.orbitCooldown -= dt;
      if (enemy.orbitCooldown <= 0 && orbit.some(drone => distance(drone, enemy) < stats.radius + 11)) {
        hit(enemy, 20);
        enemy.orbitCooldown = .27;
        if (enemy.hp <= 0) continue;
      }
      const range = distance(p, enemy);
      const angle = Math.atan2(p.z - enemy.z, p.x - enemy.x);
      enemy.angle = angle;
      if (enemy.type === 'boss') {
        enemy.rush = enemy.rush > 0 ? enemy.rush - dt : 5.2;
        if (enemy.rush <= 0) emit('rush', enemy);
      }
      const rush = enemy.type === 'boss' && enemy.rush > 3.9 && enemy.rush < 4.65;
      const step = stats.speed * (1 + s.stage * .026) * (rush ? 2.9 : 1) * dt;
      enemy.x += Math.cos(angle) * step;
      enemy.z += Math.sin(angle) * step;
      enemy.walk += step * .13;

      for (let j = 0; j < i; j += 1) {
        const other = s.enemies[j];
        if (other.hp <= 0) continue;
        const x = enemy.x - other.x;
        const z = enemy.z - other.z;
        const minimum = (stats.radius + other.stats.radius) * .77;
        const gap = Math.hypot(x, z);
        if (gap >= minimum) continue;
        const push = Math.min(82 * dt, (minimum - gap) * .5);
        const nx = gap > .001 ? x / gap : 1;
        const nz = gap > .001 ? z / gap : 0;
        enemy.x += nx * push;
        enemy.z += nz * push;
        other.x -= nx * push;
        other.z -= nz * push;
      }

      if (range < stats.radius + 10 && p.invulnerable <= 0) {
        p.hp = Math.max(0, p.hp - stats.damage);
        p.invulnerable = .66;
        emit('hurt', p, { amount: stats.damage });
      }
    }
  }

  function collect(dt) {
    const p = s.player;
    const range = RULES.pickupRadius + (s.ranks.magnet || 0) * 23;
    for (const drop of s.drops) {
      const gap = distance(p, drop);
      if (gap > 12 && (gap <= range || s.magnet > 0 || drop.pulling)) {
        const step = Math.min(gap, dt * (235 + Math.min(gap, 350)));
        drop.x += (p.x - drop.x) * step / gap;
        drop.z += (p.z - drop.z) * step / gap;
        drop.pulling = true;
      }
      if (distance(p, drop) > 12) continue;
      drop.collected = true;
      if (drop.kind === 'xp') s.xp += drop.value;
      if (drop.kind === 'health') p.hp = Math.min(p.maxHp, p.hp + 18);
      if (drop.kind === 'bomb') s.bombs += 1;
      if (drop.kind === 'magnet') s.magnet = RULES.magnetDuration;
      emit('pickup', p, { kind: drop.kind });
    }
    s.drops = s.drops.filter(drop => !drop.collected);
  }

  function maybeUpgrade() {
    const needed = xpNeeded(s.level);
    if (s.xp < needed) return;
    s.xp -= needed;
    s.level += 1;
    const available = UPGRADES.filter(upgrade => (s.ranks[upgrade.id] || 0) < upgrade.max);
    s.choices = [];
    while (s.choices.length < 3 && available.length) {
      s.choices.push(available.splice(Math.floor(random() * available.length), 1)[0]);
    }
    if (s.choices.length < 3) s.choices.push(RECOVERY);
    s.pauseReason = 'upgrade';
    s.phase = 'paused';
    emit('upgrade');
  }

  function choose(id) {
    if (s.phase !== 'paused' || s.pauseReason !== 'upgrade' || !s.choices.some(option => option.id === id)) return false;
    s.ranks[id] = (s.ranks[id] || 0) + 1;
    const p = s.player;
    if (id === 'armor') {
      p.maxHp += 20;
      p.hp = Math.min(p.maxHp, p.hp + 30);
    }
    if (id === 'recover') {
      p.hp = Math.min(p.maxHp, p.hp + 35);
      s.bombs += 1;
    }
    if (id === 'magnet') s.magnet = RULES.magnetDuration;
    if (id === 'bomb') s.bombs += 2;
    s.choices = [];
    s.pauseReason = '';
    s.phase = 'playing';
    emit('chosen');
    maybeUpgrade();
    return true;
  }

  function bomb() {
    if (s.phase !== 'playing' || !s.bombs) return false;
    s.bombs -= 1;
    emit('bomb', s.player, { radius: RULES.bombRadius });
    for (const enemy of s.enemies) {
      if (distance(enemy, s.player) <= RULES.bombRadius) {
        hit(enemy, RULES.bombDamage + (s.ranks.bomb || 0) * 30);
      }
    }
    return true;
  }

  function update(dt, input = { x: 0, z: 0 }) {
    if (s.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    s.tick += 1;
    s.elapsed += dt;
    s.comboTime = Math.max(0, s.comboTime - dt);
    s.magnet = Math.max(0, s.magnet - dt);
    const p = s.player;
    p.invulnerable -= dt;
    const length = Math.hypot(input.x, input.z);
    if (length > 0) {
      const speed = RULES.speed * (1 + (s.ranks.boots || 0) * .14) * dt;
      p.x = clamp(p.x + input.x * speed / Math.max(1, length), FIELD.inset, FIELD.width - FIELD.inset);
      p.z = clamp(p.z + input.z * speed / Math.max(1, length), FIELD.ceiling, FIELD.floor);
      p.walk += speed * Math.min(1, length) * .12;
      p.angle = Math.atan2(input.z, input.x);
    }
    spawnWave(dt);
    fire(dt);
    moveBullets(dt);
    moveEnemies(dt);
    collect(dt);
    s.enemies = s.enemies.filter(enemy => enemy.hp > 0);
    if (!p.hp || (s.boss && s.boss.hp <= 0)) {
      s.phase = p.hp ? 'victory' : 'gameover';
      emit(p.hp ? 'win' : 'loss');
      return;
    }
    maybeUpgrade();
  }

  function action(value) {
    const command = typeof value === 'string' ? value : value?.type ?? value?.action;
    switch (command) {
      case 'start': return s.phase === 'title' && start();
      case 'restart': return start();
      case 'stage': return s.phase === 'title' && selectStage(value.index);
      case 'next_level':
        if (!selectStage(s.stage + 1)) return false;
        return s.phase === 'title' || start();
      case 'pause':
        if (s.phase !== 'playing') return false;
        s.phase = 'paused';
        s.pauseReason = 'manual';
        return true;
      case 'resume':
        if (s.phase !== 'paused' || s.pauseReason !== 'manual') return false;
        s.pauseReason = '';
        s.phase = 'playing';
        return true;
      case 'title':
        Object.assign(s, { phase: 'title', player: null, events: [], tick: 0, score: 0,
          kills: 0, level: 1, elapsed: 0, xp: 0, bombs: 0 });
        return true;
      case 'bomb': return bomb();
      case 'upgrade': return choose(value.id);
      default: return false;
    }
  }

  return { state: s, update, action, drones, drainEvents: () => s.events.splice(0) };
}

export function runSelfTests() {
  const tests = {
    initial_state(game) {
      return game.state.phase === 'title' && game.state.tick === 0 && !game.state.player;
    },
    live_tick_and_movement(game) {
      game.action('start');
      const x = game.state.player.x;
      game.update(1 / 60, point(1, 0));
      return game.state.tick === 1 && game.state.player.x > x;
    },
    pause_and_resume(game) {
      game.action('start');
      game.action('pause');
      game.update(1 / 60);
      return game.state.tick === 0 && game.action('resume') && game.state.phase === 'playing';
    },
    automatic_fire(game) {
      game.action('start');
      for (let i = 0; i < 120; i += 1) game.update(1 / 60);
      return game.state.kills > 0 && game.state.score > 0;
    },
    pulse_and_magnet(game) {
      game.action('start');
      const s = game.state;
      s.magnet = RULES.magnetDuration;
      s.drops.push({ x: s.player.x + 100, z: s.player.z, kind: 'xp', value: 2 });
      game.update(.02);
      return game.action('bomb') && !game.action('bomb') && s.drops[0].x < s.player.x + 100;
    },
    upgrade_selection(game) {
      game.action('start');
      game.state.xp = xpNeeded(1);
      game.update(.02);
      const s = game.state;
      const selected = s.choices[0]?.id;
      return s.phase === 'paused' && game.action({ type: 'upgrade', id: selected })
        && s.ranks[selected] === 1 && s.level === 2;
    },
    stage_and_victory(game) {
      game.action('next_level');
      game.action('start');
      const s = game.state;
      s.elapsed = STAGES[s.stage].seconds;
      game.update(.02);
      s.boss.hp = 0;
      game.update(.02);
      return s.stage === 1 && s.phase === 'victory' && game.action('next_level')
        && s.stage === 2 && s.phase === 'playing';
    }
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    try {
      const pass = Boolean(test(createGame(() => .5)));
      return [name, { pass, detail: pass ? 'Verified on an isolated run.' : 'Expected state was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error.message) }];
    }
  }));
}
