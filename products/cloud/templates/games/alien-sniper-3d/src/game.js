import { MISSIONS, RULES } from './config.js';

export class Game {
  constructor() {
    this.state = 'title';
    this.index = 0;
    this.mode = 'campaign';
    this.score = 0;
    this.actors = [];
    this.resetCounters();
  }

  get mission() { return MISSIONS[this.index]; }
  get remaining() { return this.actors.filter(actor => actor.alien && actor.hp > 0).length; }
  get training() { return this.mode === 'training'; }

  resetCounters() {
    this.time = this.mission.time;
    this.ammo = this.mission.ammo;
    this.trust = RULES.trust;
    this.combo = 0;
    this.clock = 0;
    this.elapsed = 0;
    this.lastHit = -Infinity;
    this.cooldown = 0;
    this.slow = 0;
    this.scanner = false;
    this.shots = 0;
    this.hits = 0;
    this.headshots = 0;
    this.reason = '';
  }

  select(index) {
    if (this.state !== 'title' || !Number.isFinite(index)) return false;
    this.index = Math.max(0, Math.min(MISSIONS.length - 1, Math.trunc(index)));
    this.resetCounters();
    return true;
  }

  start(preserveScore = false) {
    if (!preserveScore) this.score = 0;
    this.resetCounters();
    const makeActors = (rows, alien, prefix) => rows.map(([x, z, pace], index) => ({
      id: prefix + index, alien, x, z, anchorX: x, anchorZ: z, pace,
      hp: 1, phase: .84 + index * 1.67 + (alien ? 0 : 2.22), direction: 1,
    }));
    this.actors = [
      ...makeActors(this.mission.aliens, true, 'a'),
      ...makeActors(this.mission.civilians, false, 'c'),
    ];
    if (this.mission.boss) {
      this.actors.push({ id: 'ufo', alien: true, boss: true, x: 0, z: -3.1, y: 3.2, hp: this.mission.boss.hp });
    }
    this.state = 'playing';
  }

  nextLevel() {
    if (this.state !== 'victory' || this.index >= MISSIONS.length - 1) return false;
    this.index++;
    this.start(true);
    return true;
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    return true;
  }

  toggleScanner() {
    if (this.state !== 'playing') return false;
    this.scanner = !this.scanner;
    return true;
  }

  update(dt) {
    if (this.state !== 'playing') return;
    this.clock += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.elapsed += dt * (this.slow > 0 ? RULES.slowMotionRate : 1);
    this.slow = Math.max(0, this.slow - dt);
    if (this.clock - this.lastHit > RULES.comboWindow) this.combo = 0;
    if (!this.training) {
      this.time = Math.max(0, this.time - dt);
      if (this.time === 0) this.fail('Time ran out');
    }
    for (const actor of this.actors) {
      if (actor.hp <= 0) continue;
      if (actor.boss) {
        const phase = this.elapsed * this.mission.boss.pace;
        actor.x = 3.05 * Math.sin(phase);
        actor.y = 3.15 + .46 * Math.sin(phase * 1.5);
        actor.z = -3.1 + .54 * Math.sin(phase * .8);
      } else if (actor.pace) {
        const phase = this.elapsed * actor.pace + actor.phase;
        actor.x = actor.anchorX + .82 * (Math.sin(phase) - .35 * Math.sin(actor.phase));
        actor.z = actor.anchorZ + .26 * Math.sin(phase * .8);
        actor.direction = Math.cos(phase) >= 0 ? 1 : -1;
      }
    }
  }

  fire(id, zone) {
    if (this.state !== 'playing' || this.cooldown > 0) return null;
    const actor = this.actors.find(candidate => candidate.id === id && candidate.hp > 0);
    this.shots++;
    this.cooldown = RULES.fireCooldown;
    if (!this.training) this.ammo--;
    let result;
    if (!actor || (actor.alien && !actor.boss && !this.scanner)) {
      this.combo = 0;
      result = { kind: actor ? 'shielded' : 'miss' };
    } else if (!actor.alien) {
      this.combo = 0;
      if (!this.training) this.trust--;
      this.score = Math.max(0, this.score - RULES.civilianPenalty);
      result = { kind: 'civilian' };
    } else {
      result = this.hit(actor, zone);
    }

    if (this.remaining === 0) this.state = 'victory';
    else if (this.trust === 0) this.fail('City trust depleted');
    else if (this.ammo === 0) this.fail('Plasma depleted');
    return result;
  }

  hit(actor, zone) {
    this.hits++;
    actor.hp--;
    if (actor.hp > 0) return { kind: 'bossHit', hp: actor.hp };

    const headshot = zone === 'head' && !actor.boss;
    if (headshot) this.headshots++;
    this.combo = this.clock - this.lastHit <= RULES.comboWindow ? this.combo + 1 : 1;
    const multiplier = Math.min(this.combo, RULES.comboCap);
    this.lastHit = this.clock;
    const points = (actor.boss ? RULES.boss : headshot ? RULES.headshot : RULES.stun) * multiplier;
    this.score += points;
    if (headshot || this.combo >= 2 || actor.boss) this.slow = RULES.slowMotionDuration;
    return { kind: actor.boss ? 'bossDown' : headshot ? 'headshot' : 'stun', points, multiplier };
  }

  fail(reason) {
    this.reason = reason;
    this.state = 'gameover';
  }

  stats() {
    return {
      level: this.index + 1,
      score: this.score,
      remaining: this.remaining,
      ammo: this.ammo,
      trust: this.trust,
      time: Math.ceil(this.time),
      combo: this.combo,
      shots: this.shots,
      hits: this.hits,
      headshots: this.headshots,
      scanner: Number(this.scanner),
      training: Number(this.training),
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('mission_flow', 'Start, pause, resume and restart reset the mission correctly.', game => {
    game.start();
    if (!game.pause() || game.fire('a0', 'head') !== null || !game.resume()) return false;
    game.fire(null);
    game.start();
    return game.state === 'playing' && game.ammo === game.mission.ammo && game.shots === 0;
  });
  check('scanner_lock', 'Disguises deflect plasma until the scanner reveals them.', game => {
    game.start();
    const shielded = game.fire('a0', 'head').kind === 'shielded';
    game.toggleScanner();
    game.update(.3);
    return shielded && game.fire('a0', 'head').kind === 'headshot' && game.headshots === 1 && game.slow > 0;
  });
  check('streak_scoring', 'Successive hits multiply score and unlock the next mission.', game => {
    game.start();
    game.toggleScanner();
    game.fire('a0', 'head');
    game.update(.3);
    const second = game.fire('a1', 'body');
    return second.multiplier === 2 && game.state === 'victory' && game.nextLevel() &&
      game.index === 1 && game.score === RULES.headshot + 2 * RULES.stun;
  });
  check('civilian_safety', 'Civilian hits reduce trust and end a campaign when trust runs out.', game => {
    game.start();
    for (let i = 0; i < RULES.trust; i++) {
      game.fire('c0', 'body');
      game.update(.3);
    }
    return game.state === 'gameover' && game.trust === 0;
  });
  check('boss_patrol', 'The UFO moves, survives partial damage and clears only after its final hit.', game => {
    game.select(4);
    game.start();
    const boss = game.actors.find(actor => actor.boss);
    game.update(.3);
    const damage = game.fire(boss.id, 'body');
    game.update(.3);
    return boss.x !== 0 && damage.hp === 1 && game.fire(boss.id, 'body').kind === 'bossDown' && game.remaining === 3;
  });
  check('training', 'Training preserves ammo, time and trust during practice.', game => {
    game.mode = 'training';
    game.start();
    for (let i = 0; i < game.mission.ammo + 1; i++) {
      game.fire('c0', 'body');
      game.update(.3);
    }
    return game.ammo === game.mission.ammo && game.time === game.mission.time &&
      game.trust === RULES.trust && game.state === 'playing';
  });
  check('sector_roster', 'All ten authored stages load with a distinct name and valid actor coordinates.', game => {
    if (MISSIONS.length !== 10 || new Set(MISSIONS.map(mission => mission.name)).size !== 10) return false;
    return MISSIONS.every((mission, index) => {
      game.state = 'title';
      game.select(index);
      game.start();
      return game.remaining >= 2 && mission.ammo > game.remaining &&
        game.actors.every(actor => Number.isFinite(actor.x) && Number.isFinite(actor.z));
    });
  });
  return checks;
}
