import { BOARD_RADIUS, LINK_RULES, SANDBOX, STAGES, TOOLS } from './config.js';

export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const freshCounts = () => Object.fromEntries(Object.keys(TOOLS).map(type => [type, 0]));
const validStage = index => Number.isInteger(index) && index >= 0 && index < STAGES.length;

export class Galaxy {
  constructor() {
    this.setup(0, 'mission', 'ready');
  }

  setup(index, mode, phase = 'playing') {
    this.index = validStage(index) ? index : 0;
    this.mode = mode === 'sandbox' ? 'sandbox' : 'mission';
    this.phase = phase;
    this.stage = this.mode === 'sandbox' ? SANDBOX : STAGES[this.index];
    this.objects = [];
    this.counts = freshCounts();
    this.ids = 0;
    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.links = 0;
    this.selected = 'star';
    this.cursor = { x: 0, z: 0 };
  }

  select(type) {
    if (Object.hasOwn(TOOLS, type)) this.selected = type;
    return this.selected;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
  }

  anchorFor(object) {
    const rule = LINK_RULES[object.type];
    if (!rule) return null;
    let best = null;
    let closest = rule.range;
    for (const other of this.objects) {
      if (other.type !== rule.anchor) continue;
      const gap = distance(object, other);
      if (gap <= closest) {
        best = other;
        closest = gap;
      }
    }
    return best;
  }

  validate(type, x, z) {
    if (!Object.hasOwn(TOOLS, type) || !Number.isFinite(x) || !Number.isFinite(z)) return 'Choose a point on the map.';
    if (Math.hypot(x, z) > BOARD_RADIUS) return 'Beyond the chart. Place inside the outer ring.';
    if (this.objects.some(object => distance({ x, z }, object) < (TOOLS[type].size + TOOLS[object.type].size) * 0.8 + 0.35)) {
      return 'Too close. Leave a little room between bodies.';
    }
    if (this.objects.length >= this.stage.budget) return 'Map full. Undo a placement to make room.';
    return '';
  }

  rebuild() {
    this.counts = freshCounts();
    this.links = 0;
    this.score = 0;
    for (const object of this.objects) {
      this.counts[object.type]++;
      const anchor = this.anchorFor(object);
      object.anchor = anchor?.id ?? null;
      this.links += Number(Boolean(anchor));
      this.score += TOOLS[object.type].points + (anchor ? LINK_RULES[object.type].points : 0);
    }
  }

  place(x, z, type = this.selected) {
    if (this.phase !== 'playing') return null;
    const error = this.validate(type, x, z);
    if (error) return { error };
    const previousScore = this.score;
    const previousLinks = this.links;
    const object = { id: ++this.ids, type, x, z, born: this.time, anchor: null };
    this.objects.push(object);
    this.cursor = { x, z };
    this.rebuild();
    if (this.mode === 'mission') {
      const complete = Object.entries(this.stage.goals).every(([kind, count]) => this.counts[kind] >= count);
      if (complete && this.links >= this.stage.links) this.phase = 'win';
      else if (this.objects.length >= this.stage.budget) this.phase = 'loss';
    }
    return { object, points: this.score - previousScore, linked: this.links - previousLinks };
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.objects.length) return false;
    this.objects.pop();
    this.phase = 'playing';
    const last = this.objects.at(-1);
    this.cursor = last ? { x: last.x, z: last.z } : { x: 0, z: 0 };
    this.rebuild();
    return true;
  }

  state() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, ...this.cursor } },
      phase: this.phase,
      result: ['win', 'loss'].includes(this.phase) ? this.phase : null,
    };
  }

  stats() {
    return { score: this.score, level: this.index + 1, tick: this.tick, links: this.links,
      objects: this.objects.length, remaining: this.stage.budget - this.objects.length, elapsed: this.time };
  }
}

export function runSelfTests() {
  const checks = {
    'Initial bridge state': () => {
      const game = new Galaxy();
      const state = game.state();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    },
    'Ticks only advance while playing': () => {
      const game = new Galaxy();
      game.advance(1);
      game.setup(0, 'mission');
      game.advance(0.01);
      game.phase = 'paused';
      game.advance(1);
      return game.stats().tick === 1 && game.stats().elapsed === 0.01 && game.stats().tick === 1;
    },
    'Placement bounds and spacing': () => {
      const game = new Galaxy();
      game.setup(0, 'mission');
      return Boolean(game.place(0, 0).object && game.place(0, 0).error && game.place(30, 0).error)
        && game.objects.length === 1;
    },
    'Linking works in either placement order': () => {
      const game = new Galaxy();
      game.setup(0, 'sandbox');
      game.place(6, 0, 'human');
      game.place(4, 0, 'planet');
      game.place(0, 0, 'star');
      return game.links === 2 && game.objects[0].anchor === 2 && game.objects[1].anchor === 3 && game.score === 375;
    },
    'Stage clears and reports a win': () => {
      const game = new Galaxy();
      game.setup(0, 'mission');
      game.place(0, 0, 'star');
      game.place(-4, 0, 'planet');
      game.place(4, 0, 'planet');
      return game.state().result === 'win' && game.phase === 'win' && game.links === 2;
    },
    'Exhausted supply and undo recovery': () => {
      const game = new Galaxy();
      game.setup(0, 'mission');
      for (let i = 0; i < 5; i++) game.place(i * 3 - 6, 0, 'asteroid');
      return game.state().result === 'loss' && game.undo() && game.phase === 'playing' && game.score === 200;
    },
    'All ten missions have attainable budgets': () => STAGES.length === 10 && STAGES.every(stage => {
      const required = Object.values(stage.goals).reduce((sum, count) => sum + count, 0);
      const linkable = Object.keys(LINK_RULES).reduce((sum, type) => sum + (stage.goals[type] ?? 0), 0);
      return required <= stage.budget && stage.links <= linkable;
    }),
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
