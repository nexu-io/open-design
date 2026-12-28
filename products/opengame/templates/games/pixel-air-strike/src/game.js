import { FIELD, PILOT, ENEMIES, STAGES } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const touches = (a, b, radius) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < radius ** 2;

export class Flight {
  phase = 'title';
  mode = 'campaign';
  index = 0;
  tick = 0;
  score = 0;
  lap = 0;
  player = null;
  events = [];
  enemies = [];
  shots = [];
  threats = [];
  stars = [];

  get stage() { return STAGES[this.index]; }
  get pressure() { return this.stage.pressure + Math.min(2.5, this.lap * .22); }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
    this.index = index;
    return true;
  }

  setMode(mode) {
    if (this.phase !== 'title' || !['campaign', 'endless'].includes(mode)) return false;
    this.mode = mode;
    return true;
  }

  start(carry = false) {
    const previous = this.player;
    if (!carry) {
      this.score = 0;
      this.lap = 0;
      this.destroyed = 0;
      this.maxCombo = 0;
    }
    this.phase = 'playing';
    this.player = {
      x: PILOT.x, y: PILOT.y, targetX: PILOT.x, targetY: PILOT.y, bank: 0,
      hull: carry ? Math.min(PILOT.hull, previous.hull + 1) : PILOT.hull,
      power: carry ? previous.power : 1, cooldown: 0, shield: 0,
    };
    this.enemies = [];
    this.shots = [];
    this.threats = [];
    this.stars = [];
    this.events = [{ type: 'stage' }];
    this.wave = 0;
    this.untilWave = 1.2;
    this.time = 0;
    this.combo = 0;
    this.comboTime = 0;
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    this.steer(this.player.x, this.player.y);
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.index === STAGES.length - 1) return false;
    this.index++;
    return this.start(true);
  }

  toTitle() {
    this.phase = 'title';
    this.events = [];
    this.player = null;
    return true;
  }

  steer(x, y) {
    if (!this.player || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.player.targetX = clamp(x, 15, FIELD.width - 15);
    this.player.targetY = clamp(y, 105, FIELD.height - 58);
    return true;
  }

  fire() {
    const p = this.player;
    if (this.phase !== 'playing' || p.cooldown > 0) return false;
    const patterns = [[0], [-.055, .055], [-.16, 0, .16], [-.24, -.08, .08, .24]];
    for (const angle of patterns[p.power - 1]) {
      this.shots.push({ x: p.x + angle * 34, y: p.y - 16, vx: angle * 435, vy: -435, power: p.power });
    }
    p.cooldown = .19 - p.power * .013;
    this.events.push({ type: 'fire', power: p.power });
    return true;
  }

  spawn([kind, formation, count]) {
    const stats = ENEMIES[kind];
    const spread = Math.min(56, 280 / count);
    for (let i = 0; i < count; i++) {
      const offset = i - (count - 1) / 2;
      const sweep = formation === 'left' ? 1 : formation === 'right' ? -1 : 0;
      const x = sweep ? 180 - 106 * sweep + offset * 15 : 180 + offset * spread;
      const y = -stats.radius - 12 - (sweep ? i * 25 : formation === 'v' ? Math.abs(offset) * 27 : 0);
      this.enemies.push({
        kind, x, y, originX: x, age: 0, sweep, offset,
        hp: stats.hull, radius: stats.radius, flash: 0, volley: 0,
        fireIn: stats.fire / this.pressure + i * .31,
      });
    }
  }

  enemyFire(enemy) {
    const p = this.player;
    const aim = Math.atan2(p.x - enemy.x, Math.max(18, p.y - enemy.y));
    const spread = enemy.kind === 'ace' ? [-.56, -.28, 0, .28, .56] : enemy.kind === 'tank' ? [-.23, 0, .23] : [0];
    const speed = 112 + this.pressure * 36;
    for (const offset of spread) {
      const angle = clamp(aim, -1.15, 1.15) + offset + (enemy.kind === 'ace' ? Math.sin(enemy.volley) * .16 : 0);
      this.threats.push({
        x: enemy.x, y: enemy.y + enemy.radius * .75, vx: Math.sin(angle) * speed, vy: Math.max(.32, Math.cos(angle)) * speed,
        heavy: enemy.kind === 'ace' || enemy.kind === 'tank',
      });
    }
    enemy.volley++;
    enemy.fireIn = ENEMIES[enemy.kind].fire / this.pressure;
  }

  moveEnemies(dt) {
    for (const e of this.enemies) {
      e.age += dt;
      e.flash = Math.max(0, e.flash - dt);
      e.y += ENEMIES[e.kind].speed * this.pressure * dt;
      if (e.kind === 'ace') e.y = Math.min(e.y, 154 + Math.sin(e.age * 1.5) * 19);
      const sway = Math.sin(e.age * (e.kind === 'dart' ? 2.6 : 1.3) + e.offset * .25);
      e.x = clamp(e.originX + (e.kind === 'ace' ? 111 : 20) * sway + e.sweep * Math.min(177, e.age * 34), e.radius + 7, FIELD.width - e.radius - 7);
      if (e.y > 78 && e.y < this.player.y - 34) {
        e.fireIn -= dt;
        if (e.fireIn <= 0) this.enemyFire(e);
      }
    }
  }

  destroy(enemy) {
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 2.2;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.destroyed++;
    const points = ENEMIES[enemy.kind].score * Math.min(5, 1 + Math.floor((this.combo - 1) / 3));
    this.score += points;
    this.events.push({ type: 'burst', x: enemy.x, y: enemy.y, kind: enemy.kind, points, combo: this.combo });
    if (this.destroyed % 4 === 0 || enemy.kind === 'tank' || enemy.kind === 'ace') {
      this.stars.push({ x: enemy.x, y: enemy.y, originX: enemy.x, age: 0 });
    }
  }

  damage() {
    const p = this.player;
    if (p.shield > 0) return;
    p.hull--;
    p.power = Math.max(1, p.power - 1);
    p.shield = 1.55;
    this.combo = 0;
    this.comboTime = 0;
    this.events.push({ type: 'hit', x: p.x, y: p.y });
    if (p.hull === 0) this.phase = 'gameover';
  }

  resolve(dt) {
    const p = this.player;
    for (const shot of this.shots) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      const target = this.enemies.find(e => e.hp > 0 && touches(shot, e, e.radius));
      if (!target) continue;
      shot.spent = true;
      target.hp--;
      target.flash = .075;
      if (!target.hp) this.destroy(target);
      else this.events.push({ type: 'spark', x: shot.x, y: shot.y });
    }
    for (const shot of this.threats) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      if (p.shield <= 0 && touches(p, shot, shot.heavy ? 13 : 11)) {
        shot.spent = true;
        this.damage();
      }
    }
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && p.shield <= 0 && touches(p, enemy, enemy.radius + 7)) {
        this.damage();
        if (enemy.kind !== 'ace') enemy.hp = 0;
      }
    }
    for (const star of this.stars) {
      star.age += dt;
      star.y += 70 * dt;
      star.x = clamp(star.originX + Math.sin(star.age * 3) * 13, 14, FIELD.width - 14);
      if (this.phase !== 'playing' || !touches(p, star, 24)) continue;
      star.spent = true;
      const full = p.power === PILOT.maxPower;
      p.power = Math.min(PILOT.maxPower, p.power + 1);
      const points = full ? 400 : 150;
      this.score += points;
      this.events.push({ type: 'pickup', x: star.x, y: star.y, points, full });
    }
    this.shots = this.shots.filter(s => !s.spent && s.y > -20 && s.x > -20 && s.x < FIELD.width + 20);
    this.threats = this.threats.filter(s => !s.spent && s.y < FIELD.height + 20 && s.x > -20 && s.x < FIELD.width + 20);
    this.stars = this.stars.filter(s => !s.spent && s.y < FIELD.height + 20);
    this.enemies = this.enemies.filter(e => e.hp > 0 && e.y < FIELD.height + e.radius + 8);
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.time += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    const p = this.player;
    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const travel = Math.min(1, PILOT.speed * dt / (Math.hypot(dx, dy) || 1));
    p.bank += (clamp(dx / 36, -1, 1) - p.bank) * Math.min(1, dt * 14);
    p.x += dx * travel;
    p.y += dy * travel;
    p.shield = Math.max(0, p.shield - dt);
    p.cooldown -= dt;
    this.fire();

    this.untilWave -= dt;
    if (this.untilWave <= 0 && this.wave < this.stage.waves.length) {
      const wave = this.stage.waves[this.wave++];
      this.spawn(wave);
      this.untilWave = wave[3] / this.pressure;
    }
    this.moveEnemies(dt);
    this.resolve(dt);
    if (this.phase !== 'playing' || this.wave < this.stage.waves.length || this.enemies.length || this.untilWave > 0 || this.stars.length) return;
    this.score += 500 + p.hull * 150;
    if (this.mode === 'endless') {
      this.index = (this.index + 1) % STAGES.length;
      if (this.index === 0) this.lap++;
      this.start(true);
    } else {
      this.phase = 'victory';
      this.events.push({ type: 'clear' });
    }
  }

  getState() {
    const phase = ({ title: 'ready', victory: 'win', gameover: 'loss' })[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player?.x ?? 0, z: this.player?.y ?? 0 } },
      phase,
      result: ['win', 'loss'].includes(phase) ? phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, wave: this.wave ?? 0,
      hull: this.player?.hull ?? PILOT.hull, power: this.player?.power ?? 1,
      destroyed: this.destroyed ?? 0, maxCombo: this.maxCombo ?? 0, lap: this.lap,
    };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test(new Flight())), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  return {
    phaseContract: check('Ready, play, pause and resume expose the public phases.', f =>
      f.getState().phase === 'ready' && f.start() && f.getState().phase === 'playing' &&
      f.pause() && f.getState().phase === 'paused' && f.resume() && f.getState().result === null),
    liveTick: check('Only playing updates change the tick. Reading stats and pausing leave it stable.', f => {
      f.start();
      f.update(.016);
      f.getStats();
      f.pause();
      f.update(.016);
      return f.getStats().tick === 1;
    }),
    steering: check('The fighter follows its target and stops inside the field.', f => {
      f.start();
      f.steer(-90, 900);
      for (let i = 0; i < 55; i++) f.update(.016);
      const pilot = f.getState().players['player-1'];
      return pilot.x === 15 && pilot.z === FIELD.height - 58;
    }),
    combat: check('A live shot destroys an enemy and awards score.', f => {
      f.start();
      f.spawn(['scout', 'center', 1]);
      const enemy = f.enemies[0];
      enemy.y = f.player.y - 23;
      f.update(.016);
      return f.getStats().destroyed === 1 && f.score === ENEMIES.scout.score;
    }),
    firepower: check('Collecting a star consumes it and increases shot count.', f => {
      f.start();
      f.stars.push({ x: f.player.x, originX: f.player.x, y: f.player.y, age: 0 });
      f.update(.016);
      f.player.cooldown = 0;
      f.shots = [];
      return f.stars.length === 0 && f.player.power === 2 && f.fire() && f.shots.length === 2;
    }),
    lossAndRestart: check('Losing the final hull ends the sortie. Restart gives a fresh fighter.', f => {
      f.start();
      for (let i = 0; i < PILOT.hull; i++) {
        f.player.shield = 0;
        f.damage();
      }
      return f.getState().result === 'loss' && f.start() && f.player.hull === PILOT.hull;
    }),
    stageFlow: check('Mission clear enables the next stage. Endless wraps into a harder lap.', f => {
      const finish = () => {
        f.wave = f.stage.waves.length;
        f.untilWave = 0;
        f.update(.016);
      };
      f.start();
      finish();
      if (f.getState().result !== 'win' || !f.nextLevel() || f.index !== 1) return false;
      f.toTitle();
      if (!f.select(STAGES.length - 1) || !f.setMode('endless')) return false;
      f.start();
      finish();
      return f.index === 0 && f.lap === 1 && f.getState().phase === 'playing';
    }),
  };
}
