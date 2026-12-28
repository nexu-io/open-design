import { LEVELS, PALETTES, RULES, VIEW } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const approach = (value, target, speed) => value + clamp(target - value, -speed, speed);
const within = (x, platform, margin = 0) => x >= platform.x + margin && x <= platform.x + platform.w - margin;

export function buildLevel(index) {
  const level = LEVELS[index];
  let start = 0;
  const terrain = [...level.pits, [level.length, 0]].map(([x, w]) => {
    const strip = { x: start, w: x - start, y: VIEW.floor, ground: true };
    start = x + w;
    return strip;
  });
  terrain.push(...level.ledges.map(([x, w, h]) => ({ x, w, y: VIEW.floor - h })));
  const enemies = level.enemies.map(([x, kind, height = 0], i) => {
    const base = VIEW.floor - height;
    const surface = terrain.find(p => p.y === base && within(x, p));
    const range = kind === 'hopper' ? 48 : 35;
    return { x, y: base, base, kind, hp: kind === 'grunt' ? 1 : 2,
      dir: -1, left: surface ? Math.max(x - range, surface.x + 12) : x,
      right: surface ? Math.min(x + range, surface.x + surface.w - 12) : x,
      offset: i * 1.17, cooldown: 0.45 + i % 3 * 0.3 };
  });
  const feathers = level.feathers.flatMap(([x, count, height]) => Array.from({ length: count }, (_, i) =>
    ({ x: x + i * 24, y: VIEW.floor - height - Math.sin(i / (count - 1) * Math.PI) * 20, taken: false })));
  return { ...level, terrain, enemies, feathers, colors: PALETTES[level.palette], exit: level.length - 83 };
}

export function createGame() {
  const game = { phase: 'title', levelIndex: 0, tick: 0, events: [] };
  const emit = (type, x, y, extra = {}) => game.events.push({ type, x, y, ...extra });

  game.load = (index, phase = 'playing', scores = { score: 0, feathers: 0, kills: 0 }) => {
    game.levelIndex = index;
    game.level = buildLevel(index);
    game.phase = phase;
    game.score = scores.score;
    game.feathers = scores.feathers;
    game.kills = scores.kills;
    game.stageStart = { score: scores.score, feathers: scores.feathers, kills: scores.kills };
    game.time = 0;
    game.camera = 0;
    game.combo = 0;
    game.comboLeft = 0;
    game.checkpoint = 72;
    game.events.length = 0;
    game.shots = [];
    game.player = { x: 72, y: VIEW.floor, vx: 0, vy: 0, dir: 1, health: RULES.health,
      grounded: true, grace: 0, buffer: 0, invulnerable: 0, cooldown: 0, recoil: 0 };
  };

  game.act = type => {
    switch (type) {
      case 'start':
        if (game.phase !== 'playing') game.load(game.levelIndex);
        break;
      case 'restart': game.load(game.levelIndex, 'playing', game.stageStart); break;
      case 'title': game.load(game.levelIndex, 'title'); break;
      case 'pause': if (game.phase === 'playing') game.phase = 'paused'; break;
      case 'resume': if (game.phase === 'paused') game.phase = 'playing'; break;
      case 'next_level':
        if (game.phase === 'victory' && game.levelIndex < LEVELS.length - 1) {
          game.load(game.levelIndex + 1, 'playing', game);
        }
        break;
      default: return false;
    }
    return true;
  };

  function damage(x, pit = false) {
    const p = game.player;
    if (p.invulnerable > 0 && !pit) return;
    p.health -= 1;
    p.invulnerable = 1.15;
    game.combo = 0;
    game.comboLeft = 0;
    emit('hurt', p.x, p.y - 24);
    if (p.health <= 0) {
      game.phase = 'gameover';
      emit('loss', p.x, p.y - 20);
    } else if (pit) {
      Object.assign(p, { x: game.checkpoint, y: VIEW.floor, vx: 0, vy: 0, grounded: true });
      game.camera = clamp(p.x - 120, 0, game.level.length - VIEW.width);
    } else {
      p.vx = p.x < x ? -195 : 195;
      p.vy = -275;
      p.grounded = false;
    }
  }

  function reward(type, x, y) {
    game.combo = game.comboLeft > 0 ? Math.min(8, game.combo + 1) : 1;
    game.comboLeft = RULES.comboTime;
    const value = (type === 'feather' ? 25 : 120) * game.combo;
    game.score += value;
    if (type === 'feather') game.feathers += 1;
    else game.kills += 1;
    emit(type, x, y, { value, combo: game.combo });
  }

  game.step = (dt, input = {}) => {
    if (game.phase !== 'playing' || !(dt > 0)) return;
    game.tick += 1;
    game.time += dt;
    const { player: p, level } = game;
    game.comboLeft = Math.max(0, game.comboLeft - dt);
    if (!game.comboLeft) game.combo = 0;
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.recoil = Math.max(0, p.recoil - dt * 6);
    p.grace = p.grounded ? 0.095 : Math.max(0, p.grace - dt);
    p.buffer = input.jump ? 0.13 : Math.max(0, p.buffer - dt);
    const direction = Number(Boolean(input.right)) - Number(Boolean(input.left));
    if (direction) p.dir = direction;
    p.vx = approach(p.vx, RULES.speed * direction, RULES.acceleration * dt);
    if (p.buffer && p.grace) {
      p.vy = -RULES.jump;
      p.buffer = 0;
      p.grace = 0;
      p.grounded = false;
      emit('jump', p.x, p.y);
    }

    if (input.fire && p.cooldown === 0) {
      p.cooldown = RULES.fireDelay;
      p.recoil = 1;
      game.shots.push({ x: p.x + p.dir * 34, y: p.y - 25, vx: p.dir * RULES.shotSpeed, vy: 0, life: 0.55 });
      emit('fire', p.x + p.dir * 40, p.y - 25, { dir: p.dir });
    }

    const oldY = p.y;
    const wasGrounded = p.grounded;
    p.x = clamp(p.x + p.vx * dt, 15, level.length - 15);
    p.vy += RULES.gravity * dt;
    p.y += p.vy * dt;
    p.grounded = false;
    if (p.vy >= 0) {
      const surfaces = level.terrain.filter(s => within(p.x, s) && oldY <= s.y && p.y >= s.y);
      const landing = surfaces.reduce((top, s) => !top || s.y < top.y ? s : top, null);
      if (landing) {
        p.y = landing.y;
        p.vy = 0;
        p.grounded = true;
        if (!wasGrounded) emit('land', p.x, p.y);
        if (landing.ground && within(p.x, landing, 34) &&
            !level.spikes.some(([x, w]) => p.x > x - 42 && p.x < x + w + 42)) {
          game.checkpoint = p.x;
        }
      }
    }
    if (p.y > VIEW.height + 15) {
      damage(p.x, true);
      return;
    }

    for (const [x, w] of level.spikes) {
      if (p.x + 10 > x && p.x - 10 < x + w && p.y > VIEW.floor - 17) damage(x + w / 2);
    }
    if (game.phase !== 'playing') return;

    for (const enemy of level.enemies) {
      if (enemy.hp <= 0 || Math.abs(p.x - enemy.x) > 460) continue;
      if (enemy.kind === 'sentry') {
        enemy.dir = p.x < enemy.x ? -1 : 1;
        enemy.cooldown -= dt;
        if (enemy.cooldown <= 0 && Math.abs(p.x - enemy.x) < 290 && Math.abs(p.y - enemy.y) < 145) {
          enemy.cooldown = Math.max(0.85, 1.6 - game.levelIndex * 0.06);
          const angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
          game.shots.push({ x: enemy.x + Math.cos(angle) * 20, y: enemy.y - 23,
            vx: Math.cos(angle) * 206, vy: Math.sin(angle) * 206, life: 2, hostile: true });
          emit('enemyFire', enemy.x, enemy.y - 23);
        }
      } else {
        enemy.x += enemy.dir * (enemy.kind === 'hopper' ? 65 : 40) * dt;
        if (enemy.x < enemy.left || enemy.x > enemy.right) {
          enemy.x = clamp(enemy.x, enemy.left, enemy.right);
          enemy.dir *= -1;
        }
        if (enemy.kind === 'hopper') enemy.y = enemy.base - Math.max(0, Math.sin(game.time * 4 + enemy.offset)) * 35;
      }
      if (Math.abs(p.x - enemy.x) < 27 && p.y > enemy.y - 32 && p.y - 43 < enemy.y) damage(enemy.x);
    }
    if (game.phase !== 'playing') return;

    for (const shot of game.shots) {
      shot.life -= dt;
      if (shot.life <= 0) continue;
      const oldX = shot.x;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      if (shot.hostile) {
        if (Math.abs(shot.x - p.x) < 18 && shot.y < p.y && shot.y > p.y - 43) {
          shot.life = 0;
          damage(oldX);
        }
        continue;
      }
      const enemy = level.enemies.find(e => e.hp > 0 && shot.y >= e.y - 38 && shot.y <= e.y + 2 &&
        Math.min(oldX, shot.x) <= e.x + 18 && Math.max(oldX, shot.x) >= e.x - 18);
      if (enemy) {
        shot.life = 0;
        enemy.hp -= 1;
        enemy.flash = game.time + 0.1;
        if (enemy.hp === 0) reward('kill', enemy.x, enemy.y - 19);
        else emit('hit', shot.x, shot.y);
      }
    }
    game.shots = game.shots.filter(s => s.life > 0);
    if (game.phase !== 'playing') return;

    for (const feather of level.feathers) {
      if (!feather.taken && Math.abs(p.x - feather.x) < 22 && Math.abs(p.y - 24 - feather.y) < 27) {
        feather.taken = true;
        reward('feather', feather.x, feather.y);
      }
    }
    const follow = clamp(p.x - 126, 0, level.length - VIEW.width);
    game.camera += (follow - game.camera) * (1 - Math.exp(-dt * 8));
    if (p.x >= level.exit && p.y <= VIEW.floor + 2) {
      game.phase = 'victory';
      game.score += 500 + 100 * p.health;
      emit('win', level.exit, VIEW.floor - 44);
    }
  };

  game.load(0, 'title');
  return game;
}

export function runSelfTests() {
  const probe = (detail, check) => {
    try { return { pass: Boolean(check(createGame())), detail }; }
    catch (error) { return { pass: false, detail: String(error) }; }
  };
  const dt = 1 / 60;
  return {
    stages: probe('Ten distinct stages have traversable gaps and an exit on solid ground.', () =>
      LEVELS.length === 10 && new Set(LEVELS.map(s => s.name)).size === 10 && LEVELS.every((_, i) => {
        const level = buildLevel(i);
        return level.pits.every(([, w]) => w < RULES.speed * (2 * RULES.jump / RULES.gravity) - 20) &&
          level.terrain.some(s => s.ground && within(level.exit, s));
      })),
    controls: probe('Move, jump, and fire produce live simulation changes.', g => {
      g.act('start');
      for (let i = 0; i < 12; i++) g.step(dt, { right: true, jump: i === 0, fire: true });
      return g.player.x > 100 && g.player.y < VIEW.floor - 55 && g.shots.length > 0;
    }),
    combat: probe('A blaster hit defeats a grunt and awards points.', g => {
      g.act('start');
      const grunt = g.level.enemies.find(e => e.kind === 'grunt');
      g.player.x = grunt.x - 100;
      for (let i = 0; i < 12; i++) g.step(dt, { fire: true });
      return grunt.hp === 0 && g.score > 0 && g.kills === 1;
    }),
    collection: probe('Golden feathers can only be scored once.', g => {
      g.act('start');
      g.player.x = g.level.feathers[0].x;
      g.step(dt);
      const score = g.score;
      g.step(dt);
      return g.feathers === 1 && score === 25 && g.score === score;
    }),
    pause: probe('A paused stage freezes simulation ticks until resumed.', g => {
      g.act('start');
      g.step(dt);
      g.act('pause');
      g.step(dt);
      const frozen = g.tick === 1 && g.phase === 'paused';
      g.act('resume');
      g.step(dt);
      return frozen && g.tick === 2;
    }),
    progression: probe('Exit completion, next stage, and restart preserve earned campaign score.', g => {
      g.act('start');
      g.player.x = g.level.exit;
      g.step(dt);
      const won = g.phase === 'victory';
      g.act('next_level');
      const score = g.score;
      g.score += 25;
      g.act('restart');
      return won && g.phase === 'playing' && g.levelIndex === 1 && score === 800 && g.score === score;
    }),
    loss: probe('A fall costs a heart and the final fall ends the run.', g => {
      g.act('start');
      g.player.y = VIEW.height + 30;
      g.step(dt);
      const recovered = g.player.x === g.checkpoint && g.player.health === RULES.health - 1;
      g.player.health = 1;
      g.player.y = VIEW.height + 30;
      g.step(dt);
      return recovered && g.phase === 'gameover';
    }),
  };
}
