import { RULES, STAGES } from './config.js';

export const SELF = 'player-1';
const cap = (n, min, max) => Math.max(min, Math.min(n, max));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const directions = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export class Battle {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.index = index;
    this.stage = STAGES[index];
    this.sites = this.stage.sites.map(([x, y, owner, troops, type], id) =>
      ({ id, x, y, owner, troops, type, links: [] }));
    for (const [a, b] of this.stage.roads) {
      this.sites[a].links.push(b);
      this.sites[b].links.push(a);
    }
    this.phase = phase;
    this.squads = [];
    this.events = [];
    this.selected = null;
    this.focus = null;
    this.force = 0;
    this.elapsed = 0;
    this.aiClock = this.stage.ai[1];
    this.score = 0;
    this.captures = 0;
    this.orders = 0;
    this.combo = 0;
    this.lastCapture = -Infinity;
    return true;
  }

  emit(type, fields = {}) {
    this.events.push({ type, ...fields });
  }

  launch(from, to, fraction = RULES.forces[this.force], owner = 'player') {
    const source = this.sites[from];
    const target = this.sites[to];
    if (this.phase !== 'playing' || source?.owner !== owner || !target || !source.links.includes(to)) return false;
    if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) return false;
    const troops = Math.min(Math.floor(source.troops) - RULES.reserve, Math.floor(source.troops * fraction));
    if (troops < 1) return false;
    source.troops -= troops;
    this.squads.push({ from, to, troops, owner, progress: 0, duration: distance(source, target) / RULES.marchSpeed });
    if (owner === 'player') this.orders++;
    this.emit('launch', { site: source, owner, troops });
    return true;
  }

  choose(id) {
    const site = this.sites[id];
    if (this.phase !== 'playing' || !site) return false;
    this.focus = id;
    if (id === this.selected) {
      this.selected = null;
      return true;
    }
    if (this.selected !== null && this.launch(this.selected, id)) return true;
    if (site.owner === 'player') {
      this.selected = id;
      this.emit('select', { site });
      return true;
    }
    this.emit(this.selected === null ? 'selectSource' : 'invalid', { site });
    return false;
  }

  move(direction) {
    if (this.phase !== 'playing' || !Object.hasOwn(directions, direction)) return false;
    const vector = directions[direction];
    const origin = this.sites[this.focus ?? this.selected];
    if (!origin) {
      this.focus = this.sites.find(site => site.owner === 'player')?.id ?? null;
      return this.focus !== null;
    }
    const candidates = this.selected === null || origin.id !== this.selected
      ? this.sites : origin.links.map(id => this.sites[id]);
    const [dx, dy] = vector;
    let best = Infinity;
    let next = origin.id;
    for (const site of candidates) {
      const x = site.x - origin.x;
      const y = site.y - origin.y;
      const forward = x * dx + y * dy;
      if (forward <= 0) continue;
      const cost = Math.hypot(x, y) + 1.7 * Math.abs(x * dy - y * dx);
      if (cost < best) {
        next = site.id;
        best = cost;
      }
    }
    this.focus = next;
    return next !== origin.id;
  }

  land(squad) {
    const site = this.sites[squad.to];
    if (site.owner === squad.owner) {
      site.troops = Math.min(RULES.garrisonCap, site.troops + squad.troops);
      this.emit('reinforce', { site, owner: squad.owner, troops: squad.troops });
      return;
    }
    const guard = Math.floor(site.troops) + (site.troops >= 1 ? RULES.sites[site.type].armor : 0);
    if (squad.troops <= guard) {
      site.troops = Math.max(0, site.troops - squad.troops);
      this.emit('clash', { site, owner: squad.owner, troops: squad.troops });
      return;
    }
    site.owner = squad.owner;
    site.troops = squad.troops - guard;
    if (squad.owner === 'player') {
      this.combo = this.elapsed - this.lastCapture <= RULES.chainSeconds ? this.combo + 1 : 1;
      this.lastCapture = this.elapsed;
      this.captures++;
      const points = RULES.captureScore + 35 * (this.combo - 1);
      this.score += points;
      this.emit('capture', { site, owner: squad.owner, points, combo: this.combo });
    } else {
      if (this.selected === site.id) this.selected = null;
      this.emit('capture', { site, owner: squad.owner });
    }
  }

  enemyTurn() {
    const fraction = this.stage.ai[2];
    let best = null;
    let rating = -Infinity;
    for (const source of this.sites) {
      if (source.owner !== 'enemy' || source.troops < 10) continue;
      for (const id of source.links) {
        const target = this.sites[id];
        const sameSide = target.owner === 'enemy';
        const underThreat = target.links.some(link => this.sites[link].owner === 'player');
        const alreadyMarching = this.squads.some(squad => squad.owner === 'enemy' && squad.to === id);
        if (alreadyMarching || (sameSide && (!underThreat || source.troops < target.troops + 10))) continue;
        const advantage = Math.floor(source.troops * fraction) - target.troops - RULES.sites[target.type].armor;
        if (!sameSide && advantage < (target.owner === 'neutral' ? 1 : -5)) continue;
        const value = (sameSide ? 3 : 15 + 0.55 * advantage) + (target.owner === 'player' ? 6 : 0)
          - distance(source, target) / 100 - (source.links.some(link => this.sites[link].owner === 'player') ? 5 : 0);
        if (value > rating) {
          best = [source.id, id];
          rating = value;
        }
      }
    }
    if (best) this.launch(...best, fraction, 'enemy');
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    for (const site of this.sites) {
      if (site.owner !== 'neutral') {
        site.troops = Math.min(RULES.garrisonCap, site.troops + RULES.sites[site.type].growth * RULES.growth[site.owner] * dt);
      }
    }
    let arrived = false;
    for (const squad of this.squads) {
      squad.progress += dt / squad.duration;
      if (squad.progress >= 1) {
        this.land(squad);
        arrived = true;
      }
    }
    if (arrived) {
      this.squads = this.squads.filter(squad => squad.progress < 1);
      const alive = owner => this.sites.some(site => site.owner === owner) || this.squads.some(squad => squad.owner === owner);
      if (!alive('player')) this.finish('gameover');
      else if (!alive('enemy')) this.finish('victory');
    }
    if (this.phase === 'playing' && (this.aiClock -= dt) <= 0) {
      this.enemyTurn();
      this.aiClock += this.stage.ai[0];
    }
  }

  finish(phase) {
    this.phase = phase;
    if (phase === 'victory') this.score += RULES.victoryScore + Math.max(0, 240 - Math.floor(this.elapsed) * 2);
    this.emit(phase);
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const site = this.sites[this.selected ?? this.focus];
    return {
      selfId: SELF,
      players: { [SELF]: { connected: true, x: site?.x ?? 0, z: site?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score,
      level: this.index + 1,
      tick: this.tick,
      elapsed: Math.floor(this.elapsed),
      captures: this.captures,
      orders: this.orders,
      combo: this.elapsed - this.lastCapture <= RULES.chainSeconds ? this.combo : 0,
      forts: this.sites.filter(site => site.owner === 'player').length,
      enemies: this.sites.filter(site => site.owner === 'enemy').length,
      inTransit: this.squads.filter(squad => squad.owner === 'player').length,
    };
  }

  action(input) {
    const { type, level, from, to, fraction, site, direction, value } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start': return this.phase === 'title' && this.load(level === undefined ? this.index : level - 1);
      case 'restart': return this.load(this.index);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return (this.phase === 'victory' || this.phase === 'title') && this.load(this.index + 1, this.phase === 'title' ? 'title' : 'playing');
      case 'select_level': return this.phase === 'title' && this.load(level - 1, 'title');
      case 'title': return this.load(this.index, 'title');
      case 'select': return this.choose(site);
      case 'deploy': return this.launch(from ?? this.selected, to ?? this.focus, fraction);
      case 'swipe':
        if (this.phase !== 'playing' || this.sites[from]?.owner !== 'player' || from === to) return false;
        this.selected = from;
        return this.choose(to);
      case 'move': return this.move(direction);
      case 'confirm': return this.choose(this.focus);
      case 'force':
        if (this.phase !== 'playing') return false;
        this.force = value === undefined ? (this.force + 1) % RULES.forces.length
          : cap(Math.trunc(value) || 0, 0, RULES.forces.length - 1);
        return true;
      default: return false;
    }
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch { return { pass: false, detail }; }
  };
  const fresh = () => {
    const battle = new Battle();
    battle.action('start');
    return battle;
  };
  return {
    campaign: check('Ten unique maps have valid, connected roads and both armies.', () =>
      STAGES.length === 10 && new Set(STAGES.map(stage => JSON.stringify(stage.roads))).size === STAGES.length &&
      STAGES.every((_, index) => {
        const battle = new Battle();
        battle.load(index);
        const queue = new Set([0]);
        for (const id of queue) for (const next of battle.sites[id].links) queue.add(next);
        return queue.size === battle.sites.length && battle.stats().forts > 0 && battle.stats().enemies > 0;
      })),
    deployment: check('Orders preserve a reserve and reject enemy sources and unlinked targets.', () => {
      const battle = fresh();
      return !battle.launch(0, 5) && !battle.launch(4, 1) && battle.launch(0, 1, 1) &&
        battle.squads[0].troops === 31 && battle.sites[0].troops === 1;
    }),
    capture: check('A real march captures an outpost and awards points on arrival.', () => {
      const battle = fresh();
      battle.launch(0, 1);
      for (let frame = 0; frame < 120; frame++) battle.step(1 / 60);
      return battle.sites[1].owner === 'player' && battle.stats().score === RULES.captureScore && battle.stats().captures === 1;
    }),
    defenses: check('Bastion armor holds off an equal-sized attacker and allied squads reinforce.', () => {
      const battle = fresh();
      battle.land({ to: 3, owner: 'player', troops: 15 });
      battle.land({ to: 0, owner: 'player', troops: 7 });
      return battle.sites[3].owner === 'neutral' && battle.sites[3].troops === 0 && battle.sites[0].troops === 39;
    }),
    simulation: check('Reads are pure, pause freezes simulation, and resume restores live ticking.', () => {
      const battle = fresh();
      battle.step(0.02);
      battle.action('pause');
      battle.step(0.02);
      const frozen = battle.stats().tick === 1 && battle.stats().tick === 1 && battle.state().phase === 'paused';
      battle.action('resume');
      battle.step(0.02);
      return frozen && battle.stats().tick === 2;
    }),
    enemy: check('The rival commander can deploy on a legal road.', () => {
      const battle = fresh();
      battle.enemyTurn();
      const [squad] = battle.squads;
      return squad?.owner === 'enemy' && battle.sites[squad.from].links.includes(squad.to);
    }),
    outcomes: check('Final arrivals resolve victory and defeat, and campaign progression loads the following map.', () => {
      const resolve = owner => {
        const battle = fresh();
        const loser = owner === 'player' ? 'enemy' : 'player';
        const field = battle.sites.filter(site => site.owner === loser);
        for (const site of field.slice(1)) site.owner = 'neutral';
        battle.squads.push({ to: field[0].id, troops: 99, owner, progress: 0.99, duration: 1 });
        battle.step(0.02);
        return battle;
      };
      const win = resolve('player');
      return win.state().result === 'win' && resolve('enemy').state().result === 'loss' &&
        win.action('next_level') && win.stats().level === 2;
    }),
  };
}
