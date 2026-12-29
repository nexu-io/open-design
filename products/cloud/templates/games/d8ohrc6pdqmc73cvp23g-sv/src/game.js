import { WORLD, RULES, COLORS, STAGES, CATS, UPGRADES, EVOLUTIONS } from './config.js';

const { width, height } = WORLD;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const FOES = {
  puff: { hp: 19, speed: 43, radius: 12, damage: 10, xp: 1, color: '#ad87de' },
  runner: { hp: 13, speed: 73, radius: 10, damage: 11, xp: 1, color: '#ff987e' },
  shell: { hp: 47, speed: 32, radius: 16, damage: 16, xp: 2, color: '#71d7c4' },
  elite: { hp: 79, speed: 52, radius: 18, damage: 19, xp: 4, color: '#f58cdd' },
  boss: { hp: 460, speed: 59, radius: 31, damage: 24, xp: 10, color: '#ffc27a' },
};

export function normalizeProgress(value) {
  const unlocked = CATS.filter(cat => cat.cost === 0 || (Array.isArray(value?.unlocked) && value.unlocked.includes(cat.id))).map(cat => cat.id);
  const integer = number => Number.isFinite(number) ? Math.floor(clamp(number, 0, Number.MAX_SAFE_INTEGER)) : 0;
  return {
    fish: integer(value?.fish), best: integer(value?.best), cleared: Math.min(STAGES.length, integer(value?.cleared)),
    unlocked, cat: unlocked.includes(value?.cat) ? value.cat : 'miso', muted: value?.muted === true,
  };
}

export class Game {
  constructor(progress, save = () => {}, random = Math.random) {
    this.progress = normalizeProgress(progress);
    this.save = save;
    this.random = random;
    this.stageIndex = 0;
    this.tick = 0;
    this.phase = 'title';
    this.events = [];
  }

  get stage() { return STAGES[this.stageIndex]; }
  get cat() { return CATS.find(cat => cat.id === this.progress.cat); }
  get xpTarget() { return 4 + (this.level - 1) * 3; }

  setStage(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    this.stageIndex = index;
    return true;
  }

  selectCat(id) {
    if (this.phase !== 'title') return false;
    const cat = CATS.find(entry => entry.id === id);
    if (!cat) return false;
    if (!this.progress.unlocked.includes(id)) {
      if (this.progress.fish < cat.cost) return false;
      this.progress.fish -= cat.cost;
      this.progress.unlocked.push(id);
    }
    this.progress.cat = id;
    this.save(this.progress);
    return true;
  }

  start() {
    this.phase = 'playing';
    this.pauseReason = null;
    this.player = {
      x: width / 2, y: height / 2, hp: this.cat.hp, maxHp: this.cat.hp,
      face: 1, heading: { x: 1, y: 0 }, moving: false, invulnerable: 0, dash: 0, dashWait: 0,
    };
    this.foes = [];
    this.gems = [];
    this.shots = [];
    this.events = [];
    this.mods = { claw: 0, orbit: 0, pulse: 0, magnet: 0, speed: 0, [this.cat.weapon]: 1 };
    this.time = this.score = this.kills = this.combo = this.comboLeft = this.xp = this.reward = 0;
    this.level = 1;
    this.spawnWait = .45;
    this.fireWait = 0;
    this.pulseWait = .45;
    this.bossSpawned = false;
    this.offer = null;
    this.events.push({ type: 'start' });
  }

  title() {
    this.phase = 'title';
    this.pauseReason = null;
    this.player = null;
    this.events = [];
    this.time = this.score = this.kills = this.combo = this.xp = this.reward = 0;
    this.level = 1;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    this.pauseReason = 'manual';
    return true;
  }

  resume() {
    if (this.phase !== 'paused' || this.pauseReason !== 'manual') return false;
    this.phase = 'playing';
    this.pauseReason = null;
    return true;
  }

  dash(move = this.player?.heading) {
    if (this.phase !== 'playing' || this.player.dashWait > 0) return false;
    const size = move ? Math.hypot(move.x, move.y) : 0;
    if (size > 0) this.player.heading = { x: move.x / size, y: move.y / size };
    this.player.dashDirection = this.player.heading;
    this.player.dash = RULES.dashTime;
    this.player.dashWait = RULES.dashCooldown;
    this.player.invulnerable = Math.max(this.player.invulnerable, RULES.dashTime + .08);
    this.events.push({ type: 'dash', x: this.player.x, y: this.player.y });
    return true;
  }

  spawn(kind, x, y) {
    if (x === undefined || y === undefined) {
      const side = Math.floor(this.random() * 4);
      const offset = this.random();
      x = side === 0 ? -26 : side === 1 ? width + 26 : 24 + offset * (width - 48);
      y = side === 2 ? -26 : side === 3 ? height + 26 : 115 + offset * (height - 218);
    }
    const base = FOES[kind];
    const hp = Math.round(base.hp * this.stage.health * (kind === 'boss' ? 1 : 1 + this.time / 155));
    const foe = { ...base, kind, x, y, hp, maxHp: hp, hit: 0, orbitHit: 0, seed: this.random() * 7, pushX: 0, pushY: 0 };
    this.foes.push(foe);
    return foe;
  }

  revolve() {
    const count = this.mods.orbit;
    if (!count) return [];
    return Array.from({ length: count === 4 ? 3 : Math.min(2, count) }, (_, i) => {
      const angle = this.time * (count === 4 ? 3.7 : 2.85) + i * Math.PI * 2 / (count === 4 ? 3 : Math.min(2, count));
      const range = 43 + 6 * count;
      return { x: this.player.x + Math.cos(angle) * range, y: this.player.y + Math.sin(angle) * range, r: 7 + count };
    });
  }

  hit(foe, damage, push = 0) {
    if (foe.hp <= 0) return;
    foe.hp -= damage;
    foe.hit = .105;
    if (push) {
      const gap = distance(foe, this.player) || 1;
      foe.pushX += (foe.x - this.player.x) / gap * push;
      foe.pushY += (foe.y - this.player.y) / gap * push;
    }
    if (foe.hp > 0) {
      if (this.events.length < 24) this.events.push({ type: 'hit', x: foe.x, y: foe.y, damage });
      return;
    }
    this.kills++;
    this.combo++;
    this.comboLeft = RULES.comboTime;
    const points = 10 * foe.xp + Math.min(this.combo - 1, 12) * 2;
    this.score += points;
    const gem = { x: clamp(foe.x, 14, width - 14), y: clamp(foe.y, 14, height - 14), xp: foe.xp };
    if (this.gems.length < RULES.maxGems) this.gems.push(gem);
    else this.gems.reduce((nearest, entry) => distance(entry, gem) < distance(nearest, gem) ? entry : nearest).xp += gem.xp;
    this.events.push({ type: foe.kind === 'boss' ? 'bossDown' : 'kill', x: foe.x, y: foe.y, color: foe.color, points, combo: this.combo });
    if (foe.kind === 'boss') this.finish(true);
  }

  finish(won) {
    if (this.phase !== 'playing') return;
    this.phase = won ? 'victory' : 'gameover';
    this.reward = Math.max(1, Math.floor(this.score / 130 + this.time / 10)) + (won ? 15 + this.stageIndex * 2 : 0);
    this.progress.fish += this.reward;
    this.progress.best = Math.max(this.progress.best, this.score);
    if (won) this.progress.cleared = Math.max(this.progress.cleared, this.stageIndex + 1);
    this.save(this.progress);
    this.events.push({ type: won ? 'win' : 'loss' });
  }

  offerUpgrade() {
    const available = UPGRADES.filter(item => item.id === 'heal' || this.mods[item.id] < item.descriptions.length);
    const evolution = available.find(item => EVOLUTIONS[item.id] && this.mods[item.id] === 3);
    const choices = evolution ? [available.splice(available.indexOf(evolution), 1)[0]] : [];
    while (choices.length < 3 && available.length) {
      choices.push(available.splice(Math.floor(this.random() * available.length), 1)[0]);
    }
    this.offer = choices;
    this.phase = 'paused';
    this.pauseReason = 'upgrade';
    this.events.push({ type: 'level', x: this.player.x, y: this.player.y });
  }

  takeUpgrade(id) {
    if (this.phase !== 'paused' || this.pauseReason !== 'upgrade' || !this.offer.some(item => item.id === id)) return false;
    if (id === 'heal') this.player.hp = Math.min(this.player.maxHp, this.player.hp + Math.ceil(this.player.maxHp * .38));
    else this.mods[id]++;
    const evolved = this.mods[id] === 4 && EVOLUTIONS[id];
    this.events.push({ type: evolved ? 'evolve' : 'pick', x: this.player.x, y: this.player.y, name: evolved });
    this.offer = null;
    this.pauseReason = null;
    this.phase = 'playing';
    return true;
  }

  movePlayer(dt, move) {
    const p = this.player;
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.dashWait = Math.max(0, p.dashWait - dt);
    const length = Math.hypot(move.x, move.y);
    if (length > .05) p.heading = { x: move.x / length, y: move.y / length };
    const dashing = p.dash > 0;
    const velocity = dashing ? p.dashDirection : move;
    const speed = dashing ? RULES.dashSpeed : RULES.playerSpeed * this.cat.speed * (1 + this.mods.speed * .09) / Math.max(1, length);
    p.dash = Math.max(0, p.dash - dt);
    p.moving = dashing || length > .05;
    if (Math.abs(velocity.x) > .05) p.face = Math.sign(velocity.x);
    p.x = clamp(p.x + velocity.x * speed * dt, 15, width - 15);
    p.y = clamp(p.y + velocity.y * speed * dt, 15, height - 15);
  }

  spawnWave(dt) {
    if (!this.bossSpawned && this.time >= this.stage.time) {
      this.bossSpawned = true;
      const y = this.player.y < height / 2 ? height + 26 : -26;
      this.spawn('boss', width / 2, y);
      this.events.push({ type: 'boss', x: width / 2, y: height * .30, name: this.stage.boss });
    }
    this.spawnWait -= dt;
    if (this.spawnWait > 0 || this.foes.length >= RULES.maxFoes) return;
    const progress = Math.min(1, this.time / this.stage.time);
    this.spawnWait = this.stage.rate * (this.bossSpawned ? 1.35 : 1 - progress * .36);
    const roll = this.random();
    const kind = roll < this.stage.elite + progress * .08 ? 'elite'
      : roll < this.stage.elite + progress * .35 ? 'shell'
      : roll > .72 - progress * .14 ? 'runner' : 'puff';
    this.spawn(kind);
    if (!this.bossSpawned && progress > .35 && this.foes.length < RULES.maxFoes && this.random() < progress * .65) this.spawn(progress > .7 ? 'runner' : 'puff');
  }

  updateFoes(dt) {
    const p = this.player;
    for (const foe of this.foes) {
      foe.hit = Math.max(0, foe.hit - dt);
      foe.orbitHit = Math.max(0, foe.orbitHit - dt);
      const gap = distance(foe, p) || 1;
      const speed = foe.speed * this.stage.speed * (1 + .13 * Math.sin(this.time * 5 + foe.seed));
      foe.x += ((p.x - foe.x) / gap * speed + foe.pushX) * dt;
      foe.y += ((p.y - foe.y) / gap * speed + foe.pushY) * dt;
      foe.pushX *= 1 - dt * 7;
      foe.pushY *= 1 - dt * 7;
      if (gap > foe.radius + 11 || p.invulnerable > 0) continue;
      p.hp = Math.max(0, p.hp - foe.damage);
      p.invulnerable = .47;
      this.combo = 0;
      this.events.push({ type: 'hurt', x: p.x, y: p.y });
      if (!p.hp) {
        this.finish(false);
        return;
      }
    }
  }

  fire(dt) {
    const p = this.player;
    const { claw, pulse } = this.mods;
    this.fireWait -= dt;
    if (claw && this.fireWait <= 0 && this.foes.length) {
      const target = this.foes.reduce((best, foe) => distance(foe, p) < distance(best, p) ? foe : best);
      const angle = Math.atan2(target.y - p.y, target.x - p.x);
      const offsets = claw === 4 ? [-.23, 0, .23] : claw === 3 ? [-.09, .09] : [0];
      for (const offset of offsets) this.shots.push({
        x: p.x, y: p.y - 3, vx: Math.cos(angle + offset) * 430, vy: Math.sin(angle + offset) * 430,
        life: 1.1, power: 19 + claw * 5, pierce: claw >= 3 ? claw - 1 : 1, struck: new Set(), evolved: claw === 4,
      });
      this.fireWait = [0, .55, .46, .40, .30][claw];
      this.events.push({ type: 'shot' });
    }
    for (const shot of this.shots) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      for (const foe of this.foes) {
        if (shot.pierce <= 0 || this.phase !== 'playing') break;
        if (foe.hp <= 0 || shot.struck.has(foe) || distance(foe, shot) > foe.radius + 6) continue;
        shot.struck.add(foe);
        shot.pierce--;
        this.hit(foe, shot.power, 52);
      }
    }
    this.shots = this.shots.filter(shot => shot.pierce > 0 && shot.life > 0 && shot.x > -40 && shot.x < width + 40 && shot.y > -40 && shot.y < height + 40);
    this.pulseWait -= dt;
    const bursting = pulse > 0 && this.pulseWait <= 0;
    const radius = 48 + pulse * 17;
    if (bursting && this.phase === 'playing') {
      this.pulseWait = 1.9 - pulse * .24;
      this.events.push({ type: 'pulse', x: p.x, y: p.y, radius, color: pulse === 4 ? COLORS.gold : COLORS.pink });
    }
    const bells = this.revolve();
    for (const foe of this.foes) {
      if (this.phase !== 'playing') break;
      if (bursting && distance(foe, p) < radius + foe.radius) this.hit(foe, 13 + pulse * 8, 135);
      if (!foe.orbitHit && bells.some(bell => distance(foe, bell) < foe.radius + bell.r)) {
        foe.orbitHit = .26;
        this.hit(foe, 10 + this.mods.orbit * 7, 80);
      }
    }
  }

  collect(dt) {
    const p = this.player;
    const range = [42, 59, 72, 84][this.mods.magnet];
    let picked = 0;
    this.gems = this.gems.filter(gem => {
      const gap = distance(gem, p);
      if (gap < 16) {
        this.xp += gem.xp;
        picked += gem.xp;
        return false;
      }
      if (gap < range) {
        const pull = Math.min(gap, dt * (180 + 4 * (range - gap)));
        gem.x += (p.x - gem.x) / gap * pull;
        gem.y += (p.y - gem.y) / gap * pull;
      }
      return true;
    });
    if (picked) this.events.push({ type: 'gem', x: p.x, y: p.y, amount: picked });
    if (this.xp >= this.xpTarget) {
      this.xp -= this.xpTarget;
      this.level++;
      this.offerUpgrade();
    }
  }

  step(dt, move = { x: 0, y: 0 }) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxDt);
    this.tick++;
    this.time += dt;
    this.comboLeft -= dt;
    if (this.comboLeft <= 0) this.combo = 0;
    this.movePlayer(dt, move);
    this.spawnWave(dt);
    this.updateFoes(dt);
    if (this.phase !== 'playing') return;
    this.fire(dt);
    this.foes = this.foes.filter(foe => foe.hp > 0);
    if (this.phase === 'playing') this.collect(dt);
  }
}
