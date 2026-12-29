'use strict';

class BubbleGame {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.prepare(0, 'ready');
  }

  prepare(stage, phase = 'playing') {
    this.stage = stage;
    this.phase = phase;
    this.score = this.popped = this.escaped = this.combo = this.bestCombo = this.shots = 0;
    this.elapsed = this.wave = 0;
    this.aim = 0;
    this.groups = [];
    this.shot = null;
    this.loaded = this.next = null;
    this.events.length = 0;
    if (phase === 'playing') {
      this.launchWave();
      this.refill();
    }
  }

  get level() { return STAGES[this.stage]; }

  launchWave() {
    const wave = this.wave++;
    this.level.waves[wave].forEach(([x, color, count], index) => {
      const bottom = Math.ceil(count / 2);
      const dots = Array.from({ length: count }, (_, i) => {
        const upper = i >= bottom;
        const size = upper ? count - bottom : bottom;
        return { x: ((upper ? i - bottom : i) - (size - 1) / 2) * 33, y: upper ? -29 : 0 };
      });
      this.groups.push({
        x, home: x, y: wave === 0 ? 395 + index % 2 * 31 : 650 + index % 2 * 20,
        drift: wave * 1.8 + index * 2.6, color, dots,
      });
    });
  }

  refill() {
    const active = [...this.groups].sort((a, b) => a.y - b.y).map(group => group.color);
    const upcoming = this.level.waves[this.wave]?.map(([, color]) => color) ?? [];
    const colors = active.length ? active : upcoming;
    if (!colors.includes(this.loaded)) this.loaded = colors[0] ?? null;
    if (!colors.includes(this.next) || this.next === this.loaded) {
      this.next = colors.find(color => color !== this.loaded) ?? this.loaded;
    }
  }

  aimAt(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.aim = clamp(Math.atan2(x - FIELD.launchX, Math.max(12, FIELD.launchY - y)),
        -FIELD.maxAim, FIELD.maxAim);
      return true;
    }
    return false;
  }

  projectile(angle = this.aim) {
    return {
      color: this.loaded, x: FIELD.launchX, y: FIELD.launchY,
      vx: Math.sin(angle), vy: -Math.cos(angle),
    };
  }

  moveShot(shot, distance) {
    const edge = FIELD.shotRadius;
    const left = FIELD.left + edge;
    const right = FIELD.right - edge;
    shot.x += shot.vx * distance;
    shot.y += shot.vy * distance;
    if (shot.x < left || shot.x > right) {
      shot.x = 2 * (shot.x < left ? left : right) - shot.x;
      shot.vx *= -1;
    }
    const contact = FIELD.radius + FIELD.shotRadius - 2;
    return this.groups.find(group => group.dots.some(dot =>
      (shot.x - group.x - dot.x) ** 2 + (shot.y - group.y - dot.y) ** 2 < contact ** 2));
  }

  guide() {
    const shot = this.projectile();
    const dots = [];
    for (let i = 1; i <= 132; i++) {
      const hit = this.moveShot(shot, 8);
      if (hit || shot.y < FIELD.ceiling) {
        return { dots, hit, x: shot.x, y: shot.y };
      }
      if (i % 3 === 0 && i > 3) dots.push([shot.x, shot.y]);
    }
    return { dots, hit: null };
  }

  shoot() {
    if (this.phase !== 'playing' || this.shot || !this.loaded) return false;
    this.shot = this.projectile();
    this.shots++;
    this.loaded = this.next;
    this.next = null;
    this.refill();
    this.events.push({ type: 'shoot' });
    return true;
  }

  resolve(group) {
    const shot = this.shot;
    this.shot = null;
    if (group && group.color === shot.color) {
      this.groups.splice(this.groups.indexOf(group), 1);
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      const points = group.dots.length * FIELD.points * Math.min(5, this.combo);
      this.score += points;
      this.popped += group.dots.length;
      this.events.push({ type: 'pop', group, points, combo: this.combo });
    } else {
      this.combo = 0;
      this.events.push({ type: 'miss', x: shot.x, y: shot.y, color: shot.color });
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    if (this.wave < this.level.waves.length && this.elapsed >= this.wave * this.level.interval) {
      this.launchWave();
    }
    for (const group of this.groups) {
      group.y -= this.level.speed * dt;
      group.x = group.home + Math.sin(this.elapsed * 1.5 + group.drift) * 12;
    }
    if (this.shot) {
      const steps = Math.ceil(FIELD.shotSpeed * dt / 8);
      for (let i = 0; i < steps && this.shot; i++) {
        const hit = this.moveShot(this.shot, FIELD.shotSpeed * dt / steps);
        if (hit || this.shot.y < FIELD.ceiling) this.resolve(hit);
      }
    }
    this.groups = this.groups.filter(group => {
      if (group.y > FIELD.escapeY) return true;
      this.escaped += group.dots.length;
      this.events.push({ type: 'escape', x: group.x, y: group.y, color: group.color });
      return false;
    });
    this.refill();
    if (this.popped >= this.level.goal) {
      this.phase = 'win';
      this.events.push({ type: 'win' });
    } else if (!this.groups.length && this.wave === this.level.waves.length) {
      this.phase = 'loss';
      this.events.push({ type: 'loss' });
    }
    if (this.phase !== 'playing') this.shot = null;
  }

  action(input) {
    const { type, x, y, level } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        this.prepare(Number.isInteger(level) ? clamp(level - 1, 0, STAGES.length - 1) : this.stage);
        return true;
      case 'restart':
        this.prepare(this.stage);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.stage >= STAGES.length - 1) return false;
        this.prepare(this.stage + 1);
        return true;
      case 'aim':
        return this.phase === 'playing' && this.aimAt(x, y);
      case 'shoot':
      case 'fire':
        if (this.phase !== 'playing' || this.shot) return false;
        if (x !== undefined || y !== undefined) {
          if (!this.aimAt(x, y)) return false;
        }
        return this.shoot();
      case 'swap':
        if (this.phase !== 'playing' || !this.next || this.loaded === this.next) return false;
        [this.loaded, this.next] = [this.next, this.loaded];
        this.events.push({ type: 'swap' });
        return true;
      case 'title':
        this.prepare(this.stage, 'ready');
        return true;
      default:
        return false;
    }
  }

  state() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: FIELD.launchX, z: FIELD.launchY } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.stage + 1, tick: this.tick, popped: this.popped,
      escaped: this.escaped, combo: this.combo, bestCombo: this.bestCombo,
      shots: this.shots, target: this.level.goal,
    };
  }
}

function bubbleSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new BubbleGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('stageDesign', 'All ten stages have valid clusters and attainable targets.', game =>
    STAGES.length === 10 && STAGES.every(stage =>
      stage.waves.flat().every(([x, color, count]) => x >= 80 && x <= 352 && COLORS[color] && count >= 2)
      && stage.waves.flat().reduce((sum, group) => sum + group[2], 0) >= stage.goal) && game.stage === 0);
  check('stateContract', 'The player is connected and the initial phase is ready.', game => {
    const state = game.state();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
  });
  check('activeClock', 'Playing advances the clock. Reading stats and pausing leave it frozen.', game => {
    game.action('start');
    game.step(0.02);
    game.action('pause');
    game.step(0.02);
    return game.stats().tick === 1 && game.stats().tick === 1 && game.action('resume');
  });
  check('matchingShot', 'A fired matching bubble clears a drifting cluster and scores points.', game => {
    game.action('start');
    const group = game.groups[0];
    game.action({ type: 'shoot', x: group.x, y: group.y - 10 });
    for (let i = 0; i < 75 && game.shot; i++) game.step(1 / 120);
    return game.popped === 3 && game.score === 300 && game.combo === 1;
  });
  check('swapAndMiss', 'A swapped, wrong-color shot leaves the cluster intact.', game => {
    game.action('start');
    game.action('swap');
    const group = game.groups[0];
    game.action({ type: 'shoot', x: group.x, y: group.y - 10 });
    for (let i = 0; i < 75 && game.shot; i++) game.step(1 / 120);
    return !game.shot && game.groups.includes(group) && game.popped === 0 && game.combo === 0;
  });
  check('wallBank', 'The trajectory reflects at the wall and keeps moving upward.', game => {
    const shot = { x: FIELD.right - FIELD.shotRadius - 1, y: 400, vx: 0.8, vy: -0.6 };
    game.moveShot(shot, 8);
    return shot.vx < 0 && shot.y < 400 && shot.x < FIELD.right - FIELD.shotRadius;
  });
  check('roundLifecycle', 'Targets win, stages advance, escaped waves lose, and restarting clears scores.', game => {
    game.action('start');
    game.popped = game.level.goal;
    game.step(0.01);
    if (game.state().result !== 'win' || !game.action('next_level') || game.stage !== 1) return false;
    for (let i = 0; i < 2000 && game.phase === 'playing'; i++) game.step(0.02);
    return game.state().result === 'loss' && game.escaped > 0 && game.action('restart')
      && game.phase === 'playing' && game.escaped === 0 && game.popped === 0;
  });
  return results;
}
