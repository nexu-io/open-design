import { BRUSHES, LEVELS, PAGE, PALETTE } from './config.js';

const INK_TARGET = .39;
const CELL_NEIGHBORS = 4;

export class DoodleGame {
  constructor(geometry) {
    this.geometry = geometry;
    this.level = 0;
    this.tick = 0;
    this.effect = () => {};
    this.open('title');
  }

  get sheet() { return LEVELS[this.level]; }
  get readyToFinish() { return this.colored >= this.sheet.goal; }
  get score() {
    return this.regions.reduce((total, region) => total + Math.round(region.count / region.cells.length * 50 || 0), this.colored * 100);
  }

  open(phase) {
    this.phase = phase;
    this.color = this.sheet.accent;
    this.tool = 'brush';
    this.player = null;
    this.history = [];
    this.stroke = null;
    this.colored = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.layout = this.geometry(this.level);
    this.regions = this.layout.samples.map(cells => ({ cells, painted: new Uint8Array(cells.length), count: 0 }));
    this.paperVersion = (this.paperVersion ?? 0) + 1;
  }

  choose(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    this.open('title');
    return true;
  }

  frame(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
  }

  selectColor(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !PALETTE[index]) return false;
    this.color = index;
    if (this.tool === 'eraser') this.tool = 'brush';
    return true;
  }

  selectTool(tool) {
    if (this.phase !== 'playing' || !Object.hasOwn(BRUSHES, tool)) return false;
    this.tool = tool;
    return true;
  }

  locate(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.max(0, Math.min(PAGE.width, x)), y: Math.max(0, Math.min(PAGE.height, y)) };
  }

  begin(x, y) {
    if (this.phase !== 'playing' || this.stroke) return false;
    const point = this.locate(x, y);
    if (!point) return false;
    this.player = point;
    const stroke = { tool: this.tool, color: this.color, dabs: [], tail: point, filled: new Set() };
    this.stroke = stroke;
    this.dab(stroke, point);
    return true;
  }

  drag(x, y) {
    const point = this.locate(x, y);
    const stroke = this.stroke;
    if (this.phase !== 'playing' || !stroke || !point) return false;
    this.player = point;
    const dx = point.x - stroke.tail.x;
    const dy = point.y - stroke.tail.y;
    const distance = Math.hypot(dx, dy);
    const spacing = stroke.tool === 'stamp' ? 26 : 5;
    const steps = Math.floor(distance / spacing);
    if (steps === 0) return true;
    const origin = stroke.tail;
    for (let i = 1; i <= steps; i++) {
      const t = i * spacing / distance;
      this.dab(stroke, { x: origin.x + dx * t, y: origin.y + dy * t });
    }
    stroke.tail = { x: origin.x + dx * steps * spacing / distance, y: origin.y + dy * steps * spacing / distance };
    return true;
  }

  end() {
    if (!this.stroke) return false;
    if (this.stroke.dabs.length) this.history.push(this.stroke);
    this.stroke = null;
    return true;
  }

  dab(stroke, point) {
    const id = this.layout.hit(point.x, point.y);
    if (stroke.tool === 'fill') {
      if (id < 0 || stroke.filled.has(id)) return;
      stroke.filled.add(id);
    }
    const dab = { ...point, id };
    stroke.dabs.push(dab);
    const before = this.colored;
    this.cover(stroke, dab);
    if (this.colored > before) {
      this.combo++;
      this.comboTime = 2.1;
      this.effect('color', { ...point, color: stroke.color, combo: this.combo });
    } else if (stroke.dabs.length === 1 || stroke.dabs.length % 8 === 0) {
      this.effect('dab', { ...point, color: stroke.color, tool: stroke.tool });
    }
  }

  cover(stroke, dab) {
    const region = this.regions[dab.id];
    if (!region) return;
    const target = Math.max(1, Math.ceil(region.cells.length * INK_TARGET));
    const before = region.count >= target;
    if (stroke.tool === 'fill') {
      region.painted.fill(1);
      region.count = region.cells.length;
    } else {
      const radius = BRUSHES[stroke.tool] - (stroke.tool === 'stamp' ? 3 : CELL_NEIGHBORS);
      const value = stroke.tool === 'eraser' ? 0 : 1;
      region.cells.forEach(({ x, y }, i) => {
        if (region.painted[i] !== value && (x - dab.x) ** 2 + (y - dab.y) ** 2 <= radius * radius) {
          region.count += value - region.painted[i];
          region.painted[i] = value;
        }
      });
    }
    this.colored += Number(region.count >= target) - Number(before);
  }

  undo() {
    if (this.phase !== 'playing') return false;
    this.end();
    if (!this.history.pop()) return false;
    this.regions.forEach(region => {
      region.painted.fill(0);
      region.count = 0;
    });
    this.colored = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.history.forEach(stroke => stroke.dabs.forEach(dab => this.cover(stroke, dab)));
    this.paperVersion++;
    return true;
  }

  action(name, data = {}) {
    switch (name) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.open('playing');
        return true;
      case 'restart':
        this.open('playing');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.end();
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.level++;
        this.open('playing');
        return true;
      case 'finish':
        if (this.phase !== 'playing' || !this.readyToFinish) return false;
        this.end();
        this.phase = 'victory';
        this.effect('finish', { x: PAGE.width / 2, y: PAGE.height * .45, color: this.color });
        return true;
      case 'title':
        this.open('title');
        return true;
      case 'select_level': return this.choose(data.level);
      case 'select_color': return this.selectColor(data.color);
      case 'select_tool': return this.selectTool(data.tool);
      case 'paint_start': return this.begin(data.x, data.y);
      case 'paint_move': return this.drag(data.x, data.y);
      case 'paint_end': return this.end();
      case 'paint': {
        if (!this.begin(data.x, data.y)) return false;
        return this.end();
      }
      case 'undo': return this.undo();
      default: return false;
    }
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player?.x ?? 0, z: this.player?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, colored: this.colored, goal: this.sheet.goal, combo: this.combo };
  }
}

export function selfTests(geometry) {
  const checks = {
    'Ready state': game => game.state().phase === 'ready' && game.state().players['player-1'].x === 0,
    'Ten playable sheets': () => LEVELS.every((sheet, index) =>
      geometry(index).samples.filter(cells => cells.length).length >= sheet.goal),
    'Brush and live position': game => {
      game.action('start');
      game.begin(20, 20);
      game.drag(50, 20);
      game.end();
      return game.history[0].dabs.length > 2 && game.state().players['player-1'].x === 50;
    },
    'Fill and undo': game => {
      game.action('start');
      game.selectTool('fill');
      const point = game.regions[0].cells[0];
      game.action('paint', point);
      const scored = game.colored === 1 && game.score > 0;
      return scored && game.undo() && game.score === 0 && game.history.length === 0;
    },
    'Eraser and undo': game => {
      game.action('start');
      const point = game.regions[0].cells[0];
      game.action('paint', point);
      const score = game.score;
      game.selectTool('eraser');
      game.action('paint', point);
      return score > game.score && game.undo() && game.score === score;
    },
    'Live ticks and pause': game => {
      game.frame(.016);
      game.action('start');
      game.frame(.016);
      game.action('pause');
      game.frame(.016);
      const stable = game.stats().tick === 1 && game.stats().tick === 1 && game.state().phase === 'paused';
      game.action('resume');
      game.frame(.016);
      return stable && game.stats().tick === 2;
    },
    'Finish and advance': game => {
      game.action('start');
      const earlyFinish = game.action('finish');
      game.selectTool('fill');
      game.regions.slice(0, game.sheet.goal).forEach(region => game.action('paint', region.cells[0]));
      const won = game.action('finish') && game.state().result === 'win';
      return !earlyFinish && won && game.action('next_level') && game.stats().level === 2 && game.score === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check(new DoodleGame(geometry)));
      return [name, { pass, detail: pass ? 'Passed' : 'Expected outcome was not reached' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
