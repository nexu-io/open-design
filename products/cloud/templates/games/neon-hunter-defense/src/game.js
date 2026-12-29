import { ENEMIES, FIELD, MODS, PALETTE, STAGES, TREE, TUNING, UNIT } from './config.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (x, y) => Math.hypot(x - FIELD.x, y - FIELD.y);
const integer = (value, min, max) => clamp(Number.isSafeInteger(value) ? value : min, min, max);

export function normalizeProfile(data) {
  return {
    shards: integer(data?.shards, 0, 999999),
    unlocked: integer(data?.unlocked, 0, STAGES.length - 1),
    best: integer(data?.best, 0, 999999999),
    ranks: Object.fromEntries(TREE.map(node => [node.id, integer(data?.ranks?.[node.id], 0, node.cap)])),
  };
}

export function createGame(saved, onSave = () => {}, emit = () => {}) {
  const profile = normalizeProfile(saved);
  let tick = 0;
  const game = { profile, selected: 0, phase: 'title', draft: null };

  function reset() {
    Object.assign(game, {
      wave: 0, cursor: 0, spawnIn: TUNING.waveLead, elapsed: 0,
      hp: TUNING.integrity + profile.ranks.hull, maxHp: TUNING.integrity + profile.ranks.hull,
      score: 0, earned: 0, kills: 0, combo: 0, comboIn: 0,
      heading: -Math.PI / 2, firing: false, tapped: false, fireIn: 0,
      mods: { focus: 0, spread: 0, tempo: 0 }, draft: null, enemies: [], shots: [],
    });
  }

  function select(index) {
    if (game.phase !== 'title' || !Number.isInteger(index) || index < 0 || index > profile.unlocked) return false;
    game.selected = index;
    return true;
  }

  function start() {
    reset();
    game.phase = 'playing';
    emit('wave');
    return true;
  }

  function title() {
    reset();
    game.phase = 'title';
    return true;
  }

  function stopFire() {
    game.firing = game.tapped = false;
  }

  function pause() {
    if (game.phase !== 'playing') return false;
    game.phase = 'paused';
    stopFire();
    return true;
  }

  function resume() {
    if (game.phase !== 'paused' || game.draft) return false;
    game.phase = 'playing';
    return true;
  }

  function next() {
    if (game.phase !== 'victory' || game.selected >= STAGES.length - 1) return false;
    game.selected += 1;
    return start();
  }

  function aim(x, z) {
    if (game.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    if (distance(x, z) > 1) game.heading = Math.atan2(z - FIELD.y, x - FIELD.x);
    return true;
  }

  function shoot(x, z) {
    if (!aim(x, z)) return false;
    game.tapped = true;
    game.fireIn = Math.min(game.fireIn, TUNING.tapInterval);
    return true;
  }

  function hold(x, z) {
    if (!shoot(x, z)) return false;
    game.firing = true;
    return true;
  }

  function buy(id) {
    const node = TREE.find(item => item.id === id);
    if (!node || game.phase !== 'title') return false;
    const rank = profile.ranks[id];
    const cost = node.cost * (rank + 1);
    if (rank >= node.cap || profile.shards < cost || (node.requires && !profile.ranks[node.requires])) return false;
    profile.shards -= cost;
    profile.ranks[id] += 1;
    game.hp = game.maxHp = TUNING.integrity + profile.ranks.hull;
    onSave(profile);
    emit('upgrade');
    return true;
  }

  function choose(id) {
    if (!game.draft?.some(mod => mod.id === id)) return false;
    if (id === 'repair') game.hp = Math.min(game.maxHp, game.hp + 3);
    else game.mods[id] += 1;
    game.draft = null;
    game.wave += 1;
    game.cursor = 0;
    game.spawnIn = TUNING.waveLead;
    game.phase = 'playing';
    emit('upgrade');
    emit('wave');
    return true;
  }

  function fire() {
    const power = 1 + profile.ranks.force + game.mods.focus;
    const rays = [0];
    for (let i = 1; i <= game.mods.spread; i += 1) rays.push(-i * .17, i * .17);
    for (const offset of rays) {
      const angle = game.heading + offset;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      game.shots.push({
        x: FIELD.x + dx * 37, y: FIELD.y + dy * 37, angle,
        dx, dy, power, pierce: game.mods.focus, hit: new Set(),
        color: offset ? PALETTE.violet : PALETTE.mint,
      });
    }
    game.fireIn = TUNING.fireInterval * (1 - .09 * profile.ranks.drive) * .72 ** game.mods.tempo;
    game.tapped = false;
    emit('fire', { angle: game.heading });
  }

  function spawn(code, stage) {
    const kind = UNIT[code], unit = ENEMIES[kind];
    const bearing = stage.bearings[(game.cursor + game.wave * 2) % stage.bearings.length];
    const angle = (bearing + 11 * game.wave) * Math.PI / 180;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = Math.min((FIELD.x + 27) / Math.abs(dx), (FIELD.height / 2 + 28) / Math.abs(dy));
    const armor = Math.floor(game.selected / 4) + (kind === 'warden' ? game.selected : 0);
    const hp = unit.hp + armor;
    game.enemies.push({
      ...unit, hp, maxHp: hp, kind, angle, seed: game.cursor * 1.75 + game.wave,
      x: FIELD.x + dx * reach, y: FIELD.y + dy * reach,
      speed: unit.speed * stage.speed, spin: game.cursor * .7, flash: 0,
    });
  }

  function hit(shot, enemy) {
    shot.hit.add(enemy);
    enemy.flash = .095;
    enemy.hp -= shot.power;
    if (enemy.hp > 0) {
      emit('hit', { x: enemy.x, y: enemy.y, color: enemy.color });
      return;
    }
    game.combo = game.comboIn > 0 ? game.combo + 1 : 1;
    game.comboIn = TUNING.comboTime;
    game.kills += 1;
    const points = enemy.points * Math.min(5, game.combo);
    game.score += points;
    const reward = Math.min(enemy.shards, 999999 - profile.shards);
    game.earned += reward;
    profile.shards += reward;
    profile.best = Math.max(profile.best, game.score);
    onSave(profile);
    emit('destroy', { ...enemy, points, combo: game.combo });
  }

  function advanceShots(dt) {
    for (const shot of game.shots) {
      const travel = TUNING.pulseSpeed * dt;
      const contacts = [];
      for (const enemy of game.enemies) {
        if (enemy.hp <= 0 || shot.hit.has(enemy)) continue;
        const x = enemy.x - shot.x, y = enemy.y - shot.y;
        const along = x * shot.dx + y * shot.dy;
        const nearest = clamp(along, 0, travel);
        if (Math.hypot(x - nearest * shot.dx, y - nearest * shot.dy) <= enemy.radius + 4) {
          contacts.push({ enemy, along });
        }
      }
      contacts.sort((a, b) => a.along - b.along);
      for (const { enemy } of contacts) {
        hit(shot, enemy);
        if (--shot.pierce < 0) break;
      }
      shot.x += shot.dx * travel;
      shot.y += shot.dy * travel;
    }
    game.shots = game.shots.filter(shot => shot.pierce >= 0 && shot.x > -35 && shot.y > -35 &&
      shot.x < FIELD.width + 35 && shot.y < FIELD.height + 35);
  }

  function end(phase) {
    game.phase = phase;
    stopFire();
    if (phase === 'victory') {
      profile.unlocked = Math.min(STAGES.length - 1, Math.max(profile.unlocked, game.selected + 1));
      onSave(profile);
    }
    emit(phase);
  }

  function step(dt) {
    if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, TUNING.maxFrame);
    tick += 1;
    game.elapsed += dt;
    game.comboIn -= dt;
    if (game.comboIn <= 0) game.combo = 0;

    game.fireIn = Math.max(0, game.fireIn - dt);
    if ((game.tapped || game.firing) && game.fireIn === 0) fire();

    const stage = STAGES[game.selected];
    const wave = stage.waves[game.wave];
    game.spawnIn -= dt;
    if (game.cursor < wave.length && game.spawnIn <= 0) {
      spawn(wave[game.cursor], stage);
      game.cursor += 1;
      game.spawnIn += stage.cadence / (1 + game.wave * .14);
    }

    advanceShots(dt);
    for (const enemy of game.enemies) {
      if (enemy.hp <= 0) continue;
      const bearing = Math.atan2(FIELD.y - enemy.y, FIELD.x - enemy.x);
      const drift = enemy.kind === 'scout' ? Math.sin(game.elapsed * 5 + enemy.seed) * .31 : 0;
      enemy.angle = bearing + drift;
      enemy.x += Math.cos(enemy.angle) * enemy.speed * dt;
      enemy.y += Math.sin(enemy.angle) * enemy.speed * dt;
      enemy.spin += dt * .64;
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (distance(enemy.x, enemy.y) <= FIELD.radius + enemy.radius * .72) {
        enemy.hp = 0;
        game.hp = Math.max(0, game.hp - enemy.damage);
        game.comboIn = game.combo = 0;
        emit('breach', enemy);
        if (!game.hp) {
          end('gameover');
          break;
        }
      }
    }
    game.enemies = game.enemies.filter(enemy => enemy.hp > 0);

    if (game.phase !== 'playing' || game.cursor < wave.length || game.enemies.length) return;
    if (game.wave === stage.waves.length - 1) {
      end('victory');
      return;
    }
    game.draft = [0, 1, 2].map(offset => MODS[(offset + game.wave + game.selected) % MODS.length]);
    game.phase = 'paused';
    stopFire();
    emit('clear');
  }

  function getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: FIELD.x, z: FIELD.y } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      tick, score: game.score, level: game.selected + 1, wave: game.wave + 1,
      integrity: game.hp, shards: profile.shards, earned: game.earned, kills: game.kills,
      combo: game.combo, best: profile.best, unlocked: profile.unlocked + 1,
    };
  }

  reset();
  return Object.assign(game, { select, start, title, stopFire, pause, resume, next, aim, shoot, hold, buy, choose, step, getState, getStats });
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }

  check('bridgeState', 'The core is connected and starts in ready.', () => {
    const { phase, result, selfId, players } = createGame().getState();
    return phase === 'ready' && result === null && players[selfId].connected && players[selfId].x === FIELD.x;
  });
  check('liveTick', 'Only active steps advance the tick; reads and pause leave it alone.', () => {
    const game = createGame();
    game.step(.02);
    if (game.getStats().tick !== 0) return false;
    game.start();
    game.step(.02);
    game.pause();
    game.step(.02);
    return game.getStats().tick === 1 && game.getStats().tick === 1 && game.resume();
  });
  check('pulseCollision', 'A swept pulse destroys a scout and banks score and a shard.', () => {
    const game = createGame();
    game.start();
    game.enemies.push({ ...ENEMIES.scout, x: FIELD.x + 70, y: FIELD.y, hp: 1 });
    if (!game.aim(FIELD.x - 200, FIELD.y) || !game.shoot(FIELD.x + 200, FIELD.y)) return false;
    game.step(.04);
    return game.kills === 1 && game.score === ENEMIES.scout.points && game.profile.shards === 1;
  });
  check('coreBreach', 'A final impact takes the core to zero and ends the run.', () => {
    const game = createGame();
    game.start();
    game.hp = 1;
    game.enemies.push({ ...ENEMIES.rock, kind: 'rock', x: FIELD.x + 65, y: FIELD.y, spin: 0, flash: 0 });
    game.step(.02);
    return game.hp === 0 && game.getState().result === 'loss';
  });
  check('waveDraft', 'Clearing a wave offers three mods and applying one resumes play.', () => {
    const game = createGame();
    game.start();
    game.cursor = STAGES[0].waves[0].length;
    game.step(.02);
    return game.getState().phase === 'paused' && game.draft.length === 3 && game.choose('focus') &&
      game.mods.focus === 1 && game.wave === 1 && game.getState().phase === 'playing';
  });
  check('stageUnlock', 'Victory unlocks exactly the next sector and supports advancing.', () => {
    const game = createGame();
    if (game.select(1)) return false;
    game.start();
    game.wave = 2;
    game.cursor = STAGES[0].waves[2].length;
    game.step(.02);
    return game.getState().result === 'win' && game.profile.unlocked === 1 && game.next() && game.selected === 1;
  });
  check('permanentTree', 'Purchases enforce dependencies and persist earned ranks.', () => {
    let saved;
    const game = createGame({ shards: 30 }, profile => { saved = JSON.stringify(profile); });
    return !game.buy('drive') && game.buy('hull') && game.buy('drive') &&
      createGame(JSON.parse(saved)).profile.ranks.drive === 1 && game.profile.shards === 10;
  });
  return checks;
}
