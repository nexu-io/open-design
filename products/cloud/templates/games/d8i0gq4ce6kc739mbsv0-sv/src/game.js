'use strict';

const SwordGame = (() => {
  const { arena, player: rules, levels } = SWORD;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function create() {
    return {
      phase: 'title', level: 1, chapter: 0, score: 0, combo: 0, chainTime: 0,
      tick: 0, time: 0, travel: 0, notice: 0, player: null,
      enemies: [], shots: [], events: [],
    };
  }

  function enter(state, level, hp) {
    state.phase = 'playing';
    state.level = level;
    state.notice = 1.8;
    state.combo = 0;
    state.chainTime = 0;
    state.travel = 0;
    state.player = { x: 72, z: 0, vz: 0, hp, face: 1, slash: 0, cooldown: 0, dash: 0, dashFace: 1, inv: 0, stroke: 0 };
    state.shots = [];
    const formation = [...levels[level - 1].wave].sort((a, b) => a[1] - b[1]);
    state.enemies = formation.map(([kind, home], index, wave) => {
      const type = SWORD.enemies[kind];
      const hp = type.hp + (kind === 'boss' ? (level - 5) * 3 : Math.floor(level / 7) * 4);
      const range = kind === 'boss' ? 46 : 35;
      const left = wave[index - 1]?.[1] ?? arena.edge - 36;
      const right = wave[index + 1]?.[1] ?? arena.width - arena.edge + 36;
      return {
        kind, type, x: home, hp, maxHp: hp, face: -1, direction: index % 2 ? 1 : -1,
        left: Math.max(arena.edge + 4, home - range, (left + home) / 2 + 10),
        right: Math.min(arena.width - arena.edge, home + range, (right + home) / 2 - 10),
        reload: 1.6 + index * .68, flash: 0, swing: -1, volley: 0,
      };
    });
    state.events = [{ kind: 'stage', boss: state.enemies.some(enemy => enemy.kind === 'boss') }];
  }

  function start(state, chapter = state.chapter) {
    state.chapter = clamp(Math.trunc(chapter) || 0, 0, SWORD.chapters.length - 1);
    state.score = 0;
    state.time = 0;
    enter(state, state.chapter * 3 + 1, rules.health);
  }

  function action(state, type, value) {
    const p = state.player;
    switch (type) {
      case 'start':
        if (state.phase !== 'title') return false;
        start(state, value);
        return true;
      case 'restart':
        start(state, state.chapter);
        return true;
      case 'home':
        state.phase = 'title';
        state.player = null;
        state.enemies = [];
        state.shots = [];
        state.events = [];
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'clear') return false;
        enter(state, state.level + 1, Math.min(rules.health, p.hp + rules.heal));
        return true;
      default:
        if (state.phase !== 'playing') return false;
    }
    if (type === 'move' && Number.isFinite(value)) {
      state.travel = clamp(value, -1, 1);
      return true;
    }
    if (type === 'jump' && p.z === 0) {
      p.vz = rules.jump;
      state.events.push({ kind: 'jump', x: p.x });
      return true;
    }
    if (type === 'dash' && p.dash <= 0 && p.inv <= .24) {
      p.face = Math.sign(value) || p.face;
      p.dashFace = p.face;
      p.dash = .20;
      p.inv = .39;
      state.events.push({ kind: 'dash', x: p.x, z: p.z, face: p.face });
      return true;
    }
    if (type === 'slash' && p.cooldown <= 0) {
      p.slash = .25;
      p.cooldown = .34;
      p.stroke++;
      state.events.push({ kind: 'slash', x: p.x, z: p.z, face: p.face, stroke: p.stroke });
      return true;
    }
    return false;
  }

  function strike(state, enemy, damage, reflected) {
    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.flash = .17;
    state.chainTime = 2.4;
    state.combo += 1;
    const points = (enemy.hp ? 12 : enemy.type.points) * Math.min(5, 1 + Math.floor((state.combo - 1) / 2));
    state.score += points;
    state.events.push({
      kind: enemy.hp ? 'hit' : 'defeat', x: enemy.x, z: enemy.type.radius,
      points, combo: state.combo, boss: enemy.kind === 'boss', reflected,
    });
  }

  function fire(state, enemy) {
    const regular = enemy.kind !== 'boss';
    const heights = regular ? [21] : (enemy.volley++ % 2 ? [33, 67] : [16, 43]);
    for (const height of heights) {
      state.shots.push({
        x: enemy.x + enemy.face * (regular ? 13 : 19), z: height,
        vx: (enemy.type.shot + state.level * 1.5 + height * .28) * enemy.face,
        enemy, power: regular ? 12 + Math.floor(state.level / 5) : 20,
        radius: regular ? 5 : 7, friendly: false,
      });
    }
    state.events.push({ kind: 'fire', x: enemy.x + enemy.face * 16, z: heights[0] });
  }

  function step(state, dt, input = {}) {
    if (state.phase !== 'playing' || dt <= 0) return;
    const p = state.player;
    state.tick += 1;
    state.time += dt;
    state.notice -= dt;
    state.chainTime -= dt;
    if (state.chainTime <= 0) state.combo = 0;

    const move = input.move ?? state.travel;
    if (move && p.dash <= 0) p.face = Math.sign(move);
    const wasGrounded = p.z === 0 && p.vz <= 0;
    const previousX = p.x;
    p.x = clamp(p.x + dt * (p.dash > 0 ? p.dashFace * rules.dash : move * rules.speed), arena.edge, arena.width - arena.edge);
    if (p.dash <= 0 && p.z < 27 && move) {
      const direction = Math.sign(move);
      for (const enemy of state.enemies) {
        const gap = 12 + enemy.type.radius * .74;
        const distance = (enemy.x - previousX) * direction;
        if (enemy.hp && distance >= 0 && (enemy.x - p.x) * direction < gap) {
          p.x = direction > 0 ? clamp(enemy.x - gap, previousX, p.x) : clamp(enemy.x + gap, p.x, previousX);
        }
      }
    }
    if (!wasGrounded) {
      p.z = Math.max(0, p.z + p.vz * dt);
      p.vz -= rules.gravity * dt;
      if (!p.z) {
        p.vz = 0;
        state.events.push({ kind: 'land', x: p.x });
      }
    }
    p.inv -= dt;
    p.dash -= dt;
    p.cooldown -= dt;
    const active = p.slash > .055;
    p.slash -= dt;

    for (const enemy of state.enemies) {
      if (!enemy.hp) continue;
      enemy.flash -= dt;
      if (active && enemy.swing !== p.stroke && p.z < enemy.type.radius * 2.4 &&
          (enemy.x - p.x) * p.face >= -12 && Math.abs(enemy.x - p.x) <= rules.slashRange + enemy.type.radius * .35) {
        enemy.swing = p.stroke;
        strike(state, enemy, rules.damage, false);
        if (!enemy.hp) continue;
      }

      enemy.reload -= dt;
      if (enemy.reload > enemy.type.tell) {
        const x = enemy.x + enemy.direction * enemy.type.speed * dt;
        const gap = 12 + enemy.type.radius * .74;
        const againstPlayer = p.z < 27 && (p.x - enemy.x) * enemy.direction >= 0 && Math.abs(x - p.x) < gap;
        enemy.x = againstPlayer ? enemy.x : clamp(x, enemy.left, enemy.right);
        if (x !== enemy.x) enemy.direction *= -1;
        enemy.face = Math.sign(p.x - enemy.x) || enemy.face;
      }
      if (enemy.reload <= 0) {
        fire(state, enemy);
        enemy.reload = enemy.type.reload - state.level * .014;
      }
    }

    state.shots = state.shots.filter(shot => {
      const oldX = shot.x;
      shot.x += shot.vx * dt;
      if (shot.x < -24 || shot.x > arena.width + 24) return false;
      const crossed = (x, r) => x >= Math.min(oldX, shot.x) - r && x <= Math.max(oldX, shot.x) + r;
      if (shot.friendly) {
        const targets = state.enemies.filter(enemy => enemy.hp && crossed(enemy.x, enemy.type.radius) && shot.z < enemy.type.radius * 2.45);
        const enemy = targets.reduce((first, candidate) => !first || Math.abs(candidate.x - oldX) < Math.abs(first.x - oldX) ? candidate : first, null);
        if (!enemy) return true;
        strike(state, enemy, 32, true);
        return false;
      }
      if (active && Math.abs(shot.z - p.z - 26) < 43 && crossed(p.x + p.face * 24, 35)) {
        shot.vx = p.face * Math.max(315, Math.abs(shot.vx) * 1.45);
        shot.friendly = true;
        state.score += 25;
        state.events.push({ kind: 'parry', x: shot.x, z: shot.z, points: 25 });
        return true;
      }
      if (p.inv <= 0 && crossed(p.x, 10 + shot.radius) && shot.z + shot.radius > p.z + 2 && shot.z - shot.radius < p.z + 53) {
        p.hp = Math.max(0, p.hp - shot.power);
        p.inv = .76;
        state.combo = 0;
        state.chainTime = 0;
        state.events.push({ kind: 'hurt', x: p.x, z: p.z + 35 });
        return false;
      }
      return true;
    });

    if (!p.hp) {
      state.phase = 'gameover';
      state.events.push({ kind: 'loss' });
    } else if (state.enemies.every(enemy => !enemy.hp)) {
      state.shots = [];
      state.score += 75 + state.level * 15;
      state.phase = state.level === levels.length ? 'victory' : 'clear';
      state.events.push({ kind: state.phase === 'victory' ? 'win' : 'clear', x: p.x, z: p.z + 50 });
    }
  }

  function publicState(state) {
    const phase = { title: 'ready', clear: 'paused', victory: 'win', gameover: 'loss' }[state.phase] ?? state.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: state.player?.x ?? 0, z: state.player?.z ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function selfTests() {
    const checks = {};
    function check(name, detail, run) {
      try { checks[name] = { pass: Boolean(run(create())), detail }; }
      catch (error) { checks[name] = { pass: false, detail: String(error) }; }
    }
    check('campaign', 'Ten chapters, thirty waves and six boss encounters.', () =>
      SWORD.chapters.length === 10 && levels.length === 30 && levels.every((level, i) =>
        level.wave.some(([kind]) => kind === 'boss') === ((i + 1) % 5 === 0)));
    check('bridge', 'Ready and playing expose a connected player. The clock freezes on pause.', state => {
      const ready = publicState(state);
      action(state, 'start', 3);
      step(state, 1 / 60);
      action(state, 'pause');
      step(state, 1 / 60);
      return ready.phase === 'ready' && ready.players[ready.selfId].connected &&
        state.tick === 1 && state.level === 10 && action(state, 'resume') && publicState(state).phase === 'playing';
    });
    check('slash', 'One sword swing hits an enemy once and awards points.', state => {
      start(state);
      state.player.x = state.enemies[0].x - 42;
      action(state, 'slash');
      step(state, .016);
      step(state, .016);
      return state.enemies[0].hp === 38 - rules.damage && state.combo === 1 && state.score > 0;
    });
    check('projectile', 'Patrol fire damages the player and can be turned by the sword.', state => {
      start(state);
      const [enemy] = state.enemies;
      enemy.reload = 0;
      step(state, .016);
      const [shot] = state.shots;
      if (!shot) return false;
      shot.x = state.player.x + 2;
      step(state, .016);
      if (state.player.hp >= rules.health) return false;
      state.shots.push({ x: state.player.x + 25, z: 25, vx: -170, radius: 5, power: 12 });
      action(state, 'slash');
      step(state, .016);
      return state.shots[0]?.friendly && state.shots[0].vx > 0;
    });
    check('movement', 'Jump lifts the player. Dash advances and protects the player.', state => {
      start(state);
      action(state, 'jump');
      action(state, 'dash', 1);
      step(state, .016);
      return state.player.z > 0 && state.player.x > 72 && state.player.inv > 0;
    });
    check('endings', 'A cleared wave unlocks the next level. Wave 30 wins and zero health loses.', state => {
      start(state, 9);
      for (let i = 28; i <= 30; i++) {
        for (const enemy of state.enemies) enemy.hp = 0;
        step(state, .016);
        if (i < 30 && !action(state, 'next_level')) return false;
      }
      const win = publicState(state).result === 'win';
      action(state, 'restart');
      state.player.hp = 0;
      step(state, .016);
      return win && publicState(state).result === 'loss';
    });
    return checks;
  }

  return { create, action, step, publicState, selfTests };
})();
