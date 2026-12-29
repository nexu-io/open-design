import { HEIGHT, WIDTH, heroes, palette, robots, rules, stages } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const overlaps = (a, b, radius) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < radius ** 2;
const live = item => !item.dead;

function mission(level, bank = 0) {
  const x = WIDTH / 2;
  const y = HEIGHT * .78;
  return {
    level, bank, score: bank, kills: 0, combo: 0, bestCombo: 0, comboTime: 0,
    time: 0, wave: 0, waveTime: -1.05, spawn: 0, cleared: 0,
    energy: rules.startingEnergy, armor: rules.armor, shield: 0, beam: 0, beamPulse: 0,
    hurt: 0, fire: 0, shake: 0, enemies: [], shots: [], threats: [], effects: [],
    player: { x, y, tx: x, ty: y }, schedule: scheduleFor(level, 0),
  };
}

const scheduleFor = (level, wave) => [...stages[level].waves[wave]].sort((a, b) => a[2] - b[2]);

function move(state, x, y) {
  state.player.tx = clamp(x, 63, WIDTH - 63);
  state.player.ty = clamp(y, 110, HEIGHT - 82);
}

function spawnEnemy(state, [kind, lane, , drift = 0]) {
  const stats = robots[kind];
  const hp = stats.hp + (kind === 'boss' ? state.level * 6 : Math.floor(state.level / 3));
  const x = lane * WIDTH;
  state.enemies.push({
    ...stats, hp, maxHp: hp, kind, x, origin: x, drift, y: -stats.radius,
    age: 0, fireIn: 1.65 + lane * .4, hit: 0,
  });
}

function signal(state, type, source = state.player, extra = {}) {
  state.effects.push({ type, x: source.x, y: source.y, color: source.color, ...extra });
}

function hit(state, enemy, damage) {
  if (enemy.dead) return;
  enemy.hp -= damage;
  enemy.hit = .09;
  if (enemy.hp > 0) {
    if (!state.beam) signal(state, 'spark', enemy);
    return;
  }
  enemy.dead = true;
  state.kills++;
  state.combo++;
  state.comboTime = rules.comboWindow;
  state.bestCombo = Math.max(state.bestCombo, state.combo);
  const multiplier = Math.min(5, 1 + Math.floor((state.combo - 1) / 3));
  const points = multiplier * enemy.points;
  state.score += points;
  state.energy = Math.min(100, state.energy + rules.energyPerKill);
  state.shake = Math.max(state.shake, enemy.kind === 'boss' ? 13 : 3);
  signal(state, 'break', enemy, { points, multiplier, size: enemy.radius });
}

function damageSquad(state, breach = false) {
  if (!breach && (state.shield > 0 || state.hurt > 0)) return;
  state.armor = Math.max(0, state.armor - 1);
  state.hurt = .85;
  state.combo = 0;
  state.shake = 10;
  signal(state, 'damage', state.player, { color: palette.danger, breach });
}

function fireSquad(state) {
  const p = state.player;
  for (const hero of heroes) {
    const x = p.x + hero.x;
    const y = p.y + hero.y - 20;
    let target;
    let best = Infinity;
    for (const enemy of state.enemies) {
      const gap = y - enemy.y;
      const dx = enemy.x - x;
      if (enemy.dead || gap < 0 || Math.abs(dx) > 72 + gap * .44) continue;
      const cost = gap + Math.abs(dx) * 2;
      if (cost < best) {
        best = cost;
        target = enemy;
      }
    }
    let angle = hero.x * .0025;
    if (target) {
      const frequency = target.kind === 'boss' ? .73 : 2;
      const travel = (y - target.y) / (rules.shotSpeed + target.speed);
      const intercept = clamp(target.origin + target.drift * Math.sin((target.age + travel) * frequency),
        target.radius, WIDTH - target.radius);
      angle = Math.atan2(intercept - x, Math.max(45, y - target.y - target.speed * travel));
    }
    state.shots.push({
      x, y, vx: Math.sin(angle) * rules.shotSpeed, vy: -Math.cos(angle) * rules.shotSpeed,
      color: hero.color, damage: hero.x === 0 ? 2 : 1,
    });
  }
  signal(state, 'plasma');
}

function fireEnemy(state, enemy) {
  const aim = Math.atan2(state.player.x - enemy.x, state.player.y - enemy.y);
  const spread = enemy.kind === 'boss' ? [-.48, -.24, 0, .24, .48] :
    enemy.kind === 'guard' || enemy.kind === 'ace' ? [-.22, 0, .22] : [0];
  const speed = 205 + state.level * 12;
  for (const offset of spread) {
    state.threats.push({
      x: enemy.x, y: enemy.y + enemy.radius * .35,
      vx: Math.sin(aim + offset) * speed, vy: Math.cos(aim + offset) * speed,
      color: enemy.color, radius: enemy.kind === 'boss' ? 9 : 6,
    });
  }
  signal(state, 'enemyFire', enemy);
}

function advanceEnemies(state, dt) {
  state.waveTime += dt;
  while (state.schedule[state.spawn]?.[2] <= state.waveTime) {
    spawnEnemy(state, state.schedule[state.spawn++]);
  }
  for (const enemy of state.enemies) {
    if (enemy.dead) continue;
    enemy.age += dt;
    enemy.hit = Math.max(0, enemy.hit - dt);
    enemy.y += enemy.speed * (1 + state.level * .032) * dt;
    // The siege chassis stays on screen until defeated.
    if (enemy.kind === 'boss') {
      enemy.y = Math.min(enemy.y, 168 + Math.sin(enemy.age * 1.35) * 21);
    }
    enemy.x = clamp(enemy.origin + enemy.drift * Math.sin(enemy.age * (enemy.kind === 'boss' ? .73 : 2)),
      enemy.radius, WIDTH - enemy.radius);
    enemy.fireIn -= dt;
    if (enemy.fire && enemy.fireIn <= 0 && enemy.y > 10) {
      fireEnemy(state, enemy);
      enemy.fireIn = enemy.fire / (1 + .063 * state.level);
    }
    if (enemy.y > HEIGHT + enemy.radius) {
      enemy.dead = true;
      damageSquad(state, true);
    } else if (overlaps(enemy, state.player, enemy.radius + 19)) {
      if (state.shield > 0) hit(state, enemy, 8);
      else if (state.hurt <= 0) {
        damageSquad(state);
        if (enemy.kind !== 'boss') enemy.dead = true;
      }
    }
  }
}

function advanceProjectiles(state, dt) {
  for (const shot of state.shots) {
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;
    for (const enemy of state.enemies) {
      if (enemy.dead || !overlaps(shot, enemy, enemy.radius + 5)) continue;
      hit(state, enemy, shot.damage);
      shot.dead = true;
      break;
    }
  }
  for (const shot of state.threats) {
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;
    if (state.shield > 0 && overlaps(shot, state.player, 77 + shot.radius)) {
      shot.dead = true;
      signal(state, 'spark', shot);
    } else if (overlaps(shot, state.player, 18 + shot.radius)) {
      shot.dead = true;
      damageSquad(state);
    }
  }
  const inField = shot => live(shot) && shot.x > -30 && shot.x < WIDTH + 30 && shot.y > -30 && shot.y < HEIGHT + 30;
  state.shots = state.shots.filter(inField);
  state.threats = state.threats.filter(inField);
}

function ultimate(state) {
  if (state.energy < 100 || state.shield > 0) return false;
  state.energy = 0;
  state.shield = rules.shieldTime;
  state.beam = rules.beamTime;
  state.beamPulse = 0;
  state.shake = 13;
  for (const threat of state.threats) signal(state, 'spark', threat);
  state.threats.length = 0;
  for (const enemy of state.enemies) hit(state, enemy, 7);
  signal(state, 'ultimate', state.player, { color: palette.cyan });
  return true;
}

export function getWaveFraction(state) {
  return state.cleared / state.schedule.length;
}

export function createGame() {
  let state = mission(0);
  let phase = 'title';
  let result = null;
  const reset = (level, bank = 0) => {
    state = mission(level, bank);
    phase = 'playing';
    result = null;
    signal(state, 'deploy');
    return true;
  };
  const finish = won => {
    phase = won ? 'victory' : 'gameover';
    result = won ? 'win' : 'loss';
    signal(state, result);
  };

  function step(dt) {
    if (phase !== 'playing' || dt <= 0) return;
    state.time += dt;
    state.energy = Math.min(100, state.energy + dt * rules.energyPerSecond);
    state.shield = Math.max(0, state.shield - dt);
    state.beam = Math.max(0, state.beam - dt);
    state.hurt = Math.max(0, state.hurt - dt);
    state.shake = Math.max(0, state.shake - dt * 34);
    state.comboTime -= dt;
    if (state.comboTime <= 0) state.combo = 0;

    const p = state.player;
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const fraction = Math.min(1, rules.moveSpeed * dt / (Math.hypot(dx, dy) || 1));
    p.x += dx * fraction;
    p.y += dy * fraction;

    advanceEnemies(state, dt);
    state.fire -= dt;
    if (state.fire <= 0) {
      fireSquad(state);
      state.fire += rules.fireInterval;
    }
    state.beamPulse -= dt;
    if (state.beam > 0 && state.beamPulse <= 0) {
      for (const enemy of state.enemies) {
        if (enemy.y < p.y && Math.abs(enemy.x - p.x) < enemy.radius + 55) hit(state, enemy, 8);
      }
      state.beamPulse = .12;
    }
    advanceProjectiles(state, dt);
    state.enemies = state.enemies.filter(live);
    state.cleared = state.spawn - state.enemies.length;
    if (state.armor <= 0) {
      finish(false);
    } else if (state.cleared === state.schedule.length) {
      if (state.wave === stages[state.level].waves.length - 1) {
        finish(true);
      } else {
        state.wave++;
        state.waveTime = -1.55;
        state.spawn = state.cleared = 0;
        state.schedule = scheduleFor(state.level, state.wave);
        signal(state, 'wave');
      }
    }
  }

  function sendAction(action) {
    const command = typeof action === 'string' ? { type: action } : action;
    switch (command?.type) {
      case 'start': {
        const level = command.level ?? state.level + 1;
        return phase === 'title' && Number.isInteger(level) && level >= 1 && level <= stages.length && reset(level - 1);
      }
      case 'restart': return reset(state.level, state.bank);
      case 'next_level': return phase === 'victory' && state.level < stages.length - 1 && reset(state.level + 1, state.score);
      case 'pause':
        if (phase !== 'playing') return false;
        phase = 'paused';
        return true;
      case 'resume':
        if (phase !== 'paused') return false;
        phase = 'playing';
        return true;
      case 'menu':
        state = mission(state.level);
        phase = 'title';
        result = null;
        return true;
      case 'move':
        if (phase !== 'playing' || !Number.isFinite(command.x) || !Number.isFinite(command.z)) return false;
        move(state, command.x, command.z);
        return true;
      case 'ultimate': return phase === 'playing' && ultimate(state);
      default: return false;
    }
  }

  function getState() {
    const visiblePhase = { title: 'ready', victory: 'win', gameover: 'loss' }[phase] ?? phase;
    const { x, y } = state.player;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z: y } }, phase: visiblePhase, result };
  }

  return { get data() { return state; }, getState, sendAction, step };
}

export function runSelfTests() {
  const expect = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = createGame();
  const initial = game.getState();
  const started = game.sendAction({ type: 'start', level: 3 });
  const deploy = started && game.getState().phase === 'playing' && game.data.level === 2;
  game.sendAction({ type: 'move', x: -500, z: 900 });
  game.step(1 / 60);
  const moved = game.data.player.tx === 63 && game.data.player.ty === HEIGHT - 82 && game.data.player.x < 640;
  const paused = game.sendAction('pause');
  const time = game.data.time;
  game.step(1 / 60);
  const frozen = paused && game.data.time === time && game.getState().phase === 'paused' && game.sendAction('resume');
  const volley = game.data.shots.length === heroes.length;
  const rejected = !game.sendAction('ultimate');
  game.data.energy = 100;
  spawnEnemy(game.data, ['guard', .5, 0]);
  game.data.threats.push({ x: 640, y: 310 });
  const fired = game.sendAction('ultimate');
  const powered = rejected && fired && game.data.energy === 0 && game.data.shield > 0 &&
    game.data.threats.length === 0 && game.data.enemies[0].hp < game.data.enemies[0].maxHp;
  game.data.wave = stages[game.data.level].waves.length - 1;
  game.data.spawn = game.data.schedule.length;
  game.data.enemies.length = 0;
  game.data.score = 900;
  game.step(1 / 60);
  const advanced = game.getState().result === 'win' && game.sendAction('next_level') &&
    game.data.level === 3 && game.data.score === 900;
  game.data.armor = 0;
  game.step(1 / 60);
  const retried = game.getState().phase === 'loss' && game.getState().result === 'loss' &&
    game.sendAction('restart') && game.getState().result === null && game.data.armor === rules.armor;
  return {
    'Ready and deploy': expect(initial.phase === 'ready' && initial.players[initial.selfId].connected && deploy, 'A fresh squad deploys into the selected mission.'),
    'Bounded movement': expect(moved, 'The squad moves toward a clamped destination.'),
    'Pause and resume': expect(frozen, 'Pause freezes simulation time until resume.'),
    'Plasma volley': expect(volley, 'All three heroes fire on the live simulation step.'),
    'Ultimate charge and effect': expect(powered, 'A full charge raises shields, clears threats, and damages robots.'),
    'Mission progression': expect(advanced, 'Victory unlocks the next mission and carries score forward.'),
    'Defeat and restart': expect(retried, 'Defeat registers a loss and restart restores squad armor.'),
  };
}
