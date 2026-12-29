import { BASE_PROFILE, FIELD, SHOT, SKINS, STAGES, UPGRADES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const HOME = { x: FIELD.launchX, y: FIELD.launchY };

export function cleanProfile(saved) {
  const clean = { ...BASE_PROFILE, owned: [0], upgrades: { ...BASE_PROFILE.upgrades }, records: {} };
  if (!saved || typeof saved !== 'object') return clean;
  if (Number.isSafeInteger(saved.coins)) clean.coins = Math.max(0, saved.coins);
  if (Array.isArray(saved.owned)) clean.owned = [...new Set([0, ...saved.owned.filter(id => Number.isInteger(id) && SKINS[id])])];
  if (clean.owned.includes(saved.selected)) clean.selected = saved.selected;
  for (const { id, costs } of UPGRADES) {
    if (Number.isInteger(saved.upgrades?.[id])) clean.upgrades[id] = clamp(saved.upgrades[id], 0, costs.length);
  }
  STAGES.forEach((_, index) => {
    const record = saved.records?.[index];
    if (Number.isSafeInteger(record?.score) && [1, 2, 3].includes(record.stars)) {
      clean.records[index] = { score: Math.max(0, record.score), stars: record.stars };
    }
  });
  return clean;
}

function advance(ray, distance) {
  ray.x += ray.dx * distance;
  ray.y += ray.dy * distance;
  let bank = false;
  if (ray.x < FIELD.left || ray.x > FIELD.right) {
    const rail = ray.x < FIELD.left ? FIELD.left : FIELD.right;
    ray.x = 2 * rail - ray.x;
    ray.dx *= -1;
    bank = true;
  }
  if (ray.y < FIELD.ceiling) {
    ray.y = 2 * FIELD.ceiling - ray.y;
    ray.dy *= -1;
    bank = true;
  }
  return bank;
}

export class PrismGame {
  constructor(saved, emit = () => {}, persist = () => {}) {
    this.profile = cleanProfile(saved);
    this.emit = emit;
    this.persist = persist;
    this.level = 0;
    this.mode = 'challenge';
    this.phase = 'title';
    this.tick = 0;
    this.resetRound();
  }

  get stage() { return STAGES[this.level]; }
  get skin() { return SKINS[this.profile.selected]; }
  get sweetWidth() { return SHOT.sweetWidth + this.profile.upgrades.focus * .034; }
  get ideal() { return Math.abs(this.power - SHOT.sweetCenter) <= this.sweetWidth / 2; }
  get remaining() { return this.targets.length - this.cleared; }

  resetRound() {
    this.age = 0;
    this.angle = 0;
    this.power = 0;
    this.chargeTime = 0;
    this.charging = false;
    this.ball = null;
    this.score = 0;
    this.earned = 0;
    this.shots = this.stage.shots + this.profile.upgrades.reserve;
    this.fired = 0;
    this.cleared = 0;
    this.bestChain = 0;
    this.perfects = 0;
    this.stars = 0;
    this.targets = this.stage.gems.map(({ x, y, ...gem }, index) => ({
      ...gem, x, y, originX: x, originY: y, hp: gem.armor, index,
    }));
  }

  begin() {
    this.resetRound();
    this.phase = 'playing';
    this.emit('start');
    return true;
  }

  setAim(data) {
    if (Number.isFinite(data.angle)) {
      this.angle = clamp(data.angle, -SHOT.aimLimit, SHOT.aimLimit);
    } else if (Number.isFinite(data.x) && Number.isFinite(data.y)) {
      if (Math.hypot(data.x - HOME.x, data.y - HOME.y) > 16) {
        this.angle = clamp(Math.atan2(data.x - HOME.x, Math.max(18, HOME.y - data.y)), -SHOT.aimLimit, SHOT.aimLimit);
      }
    }
  }

  cancel() {
    this.charging = false;
    this.chargeTime = 0;
    this.power = 0;
  }

  release() {
    const perfect = this.ideal;
    const power = this.power;
    this.cancel();
    this.fired++;
    if (this.mode === 'challenge') this.shots--;
    if (perfect) this.perfects++;
    this.ball = {
      ...HOME, dx: Math.sin(this.angle), dy: -Math.cos(this.angle), perfect,
      range: SHOT.minRange + power * (SHOT.maxRange - SHOT.minRange),
      chain: 0, contacts: new Set(),
    };
    this.emit('fire', { ...HOME, perfect, power });
    return true;
  }

  guide() {
    const ray = { ...HOME, dx: Math.sin(this.angle), dy: -Math.cos(this.angle) };
    const max = this.charging ? SHOT.minRange + this.power * (SHOT.maxRange - SHOT.minRange) : 620;
    const points = [];
    for (let d = 16; d <= max; d += 16) {
      advance(ray, 16);
      if (ray.y > HOME.y + 13) break;
      points.push({ x: ray.x, y: ray.y });
    }
    return points;
  }

  reward(amount) {
    if (this.mode !== 'challenge') return;
    this.earned += amount;
    this.profile.coins += amount;
    this.persist(this.profile);
  }

  strike(target, ball) {
    ball.contacts.add(target.index);
    target.hp = Math.max(0, target.hp - (ball.perfect ? 2 : 1));
    if (target.hp) {
      this.emit('crack', target);
      return;
    }
    this.cleared++;
    this.bestChain = Math.max(this.bestChain, ++ball.chain);
    const points = 100 + (ball.chain - 1) * 50 + (ball.perfect ? 50 : 0);
    this.score += points;
    this.reward(3 + this.profile.upgrades.dividend + (ball.perfect ? 1 : 0));
    this.emit('hit', { ...target, chain: ball.chain, points, perfect: ball.perfect });
    if (!this.remaining) this.finish(true);
  }

  finish(won) {
    this.ball = null;
    this.phase = won ? 'victory' : 'gameover';
    if (won) {
      this.stars = this.mode === 'practice' ? 0 : this.shots >= 2 && this.perfects >= 2 ? 3 : this.shots >= 1 ? 2 : 1;
      if (this.mode === 'challenge') {
        const previous = this.profile.records[this.level];
        this.profile.records[this.level] = {
          score: Math.max(this.score, previous?.score ?? 0),
          stars: Math.max(this.stars, previous?.stars ?? 0),
        };
        this.reward(12 + this.level * 2 + this.stars * 3);
      }
    }
    this.emit(won ? 'victory' : 'loss', HOME);
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.age += dt;
    for (const target of this.targets) {
      const offset = target.index * 1.82;
      const tempo = 1.08 + this.level * .11;
      target.x = target.originX + Math.sin(this.age * tempo + offset) * target.drift;
      target.y = target.originY + Math.sin(this.age * tempo * 1.37 + offset) * target.bob;
    }
    if (this.charging) {
      this.chargeTime += dt;
      this.power = 1 - Math.abs(1 - (this.chargeTime / SHOT.rise) % 2);
    }
    const ball = this.ball;
    if (!ball) return;
    let travel = Math.min(dt * SHOT.speed, ball.range);
    while (travel > 0 && this.ball) {
      const stride = Math.min(travel, 6);
      travel -= stride;
      ball.range = Math.max(0, ball.range - stride);
      if (advance(ball, stride)) this.emit('bank', ball);
      for (const target of this.targets) {
        if (!this.ball) break;
        if (target.hp && !ball.contacts.has(target.index) &&
            Math.hypot(target.x - ball.x, target.y - ball.y) <= target.radius + SHOT.radius) this.strike(target, ball);
      }
      if (this.ball && (ball.range <= .001 || ball.y > HOME.y + 20)) {
        this.ball = null;
        if (!ball.chain) this.emit('miss', ball);
        if (!this.shots && this.mode === 'challenge') this.finish(false);
      }
    }
  }

  equip(id) {
    const item = Number.isInteger(id) && SKINS[id];
    if (!item) return false;
    if (!this.profile.owned.includes(id)) {
      if (this.profile.coins < item.cost) return false;
      this.profile.coins -= item.cost;
      this.profile.owned.push(id);
    }
    this.profile.selected = id;
    this.persist(this.profile);
    this.emit('equip');
    return true;
  }

  upgrade(id) {
    const item = UPGRADES.find(entry => entry.id === id);
    if (!item) return false;
    const cost = item.costs[this.profile.upgrades[id]];
    if (cost === undefined || this.profile.coins < cost) return false;
    this.profile.coins -= cost;
    this.profile.upgrades[id]++;
    this.persist(this.profile);
    this.emit('equip');
    return true;
  }

  action(input) {
    const data = typeof input === 'string' ? { action: input } : input ?? {};
    switch (data.action ?? data.type) {
      case 'start':
      case 'restart': return this.begin();
      case 'menu':
        this.phase = 'title';
        this.resetRound();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.level++;
        return this.begin();
      case 'stage':
        if (this.phase !== 'title' || !Number.isInteger(data.level) || !STAGES[data.level]) return false;
        this.level = data.level;
        this.resetRound();
        return true;
      case 'mode':
        if (this.phase !== 'title' || !['challenge', 'practice'].includes(data.mode)) return false;
        this.mode = data.mode;
        return true;
      case 'skin': return this.phase === 'title' && this.equip(data.id);
      case 'upgrade': return this.phase === 'title' && this.upgrade(data.id);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.cancel();
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'cancel':
        this.cancel();
        return true;
      case 'aim':
      case 'charge':
        if (this.phase !== 'playing' || this.ball) return false;
        this.setAim(data);
        if ((data.action ?? data.type) === 'charge' && !this.charging) {
          this.charging = true;
          this.emit('charge');
        }
        return true;
      case 'release':
      case 'shoot':
        return this.phase === 'playing' && this.charging && this.release();
      default: return false;
    }
  }

  state() {
    const { x, y } = this.ball ?? HOME;
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z: y } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  stats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, shots: this.shots,
      coins: this.profile.coins, fired: this.fired, crystals: this.cleared,
      remaining: this.remaining, perfects: this.perfects, bestChain: this.bestChain, earned: this.earned };
  }
}
