import { BOARD, STAGES, TROOPS, RETINUE, MODES, UPGRADES } from './config.js';

const idAt = (c, r) => r * BOARD.cols + c;
const valid = (c, r) => c >= 0 && c < BOARD.cols && r >= 0 && r < BOARD.rows;
const at = (unit, c, r) => unit.c === c && unit.r === r;
const adjacent = (c, r) => {
  const side = (r & 1) ? 1 : -1;
  return [[c-1,r],[c+1,r],[c,r-1],[c+side,r-1],[c,r+1],[c+side,r+1]].filter(([x,y]) => valid(x,y));
};
export function range(a, b) {
  const q = a.c - Math.floor(a.r / 2) - b.c + Math.floor(b.r / 2);
  const r = a.r - b.r;
  return (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
}

export class Game {
  constructor(stage = 0, mode = 'standard') {
    this.mode = Object.hasOwn(MODES, mode) ? mode : 'standard';
    this.tick = 0;
    this.start(stage, true);
    this.phase = 'title';
  }

  start(stage = this.stage, fresh = false) {
    this.stage = Number.isInteger(stage) ? Math.max(0, Math.min(STAGES.length - 1, stage)) : 0;
    if (fresh) {
      this.upgrades = { arms: 0, armor: 0, recruit: 0 };
      this.score = 0;
    }
    this.stageScore = this.score;
    this.round = 1;
    this.combo = 0;
    this.chosen = null;
    this.phase = 'playing';
    this.turn = 'deploy';
    this.events = [];
    this.targeting = 'attack';
    this.units = [...RETINUE.slice(0, 3 + this.upgrades.recruit).map((entry, i) => this.makeUnit(entry, i, true)),
      ...this.level.foes.map((entry, i) => this.makeUnit(entry, i, false))];
    this.selected = this.units[0].id;
    this.message = 'Select a troop card, then tap a blue hex to place it.';
    return true;
  }

  get level() { return STAGES[this.stage]; }
  get active() { return this.units.find(u => u.id === this.selected && u.hp > 0); }
  living(ally) { return this.units.filter(u => u.ally === ally && u.hp > 0); }
  occupant(c, r) { return this.units.find(u => u.hp > 0 && at(u, c, r)); }
  rock(c, r) { return this.level.rocks.some(([x,y]) => x === c && y === r); }
  ward(c, r) { return this.level.wards.some(([x,y]) => x === c && y === r); }

  makeUnit([type, c, r], i, ally) {
    const { hp, power, range: reach, move } = TROOPS[type];
    const tier = Math.floor(this.stage / 2);
    const veteran = this.mode === 'veteran' ? 1 : 0;
    const max = ally ? hp + 12 * this.upgrades.armor + tier * 9 : hp + tier * 3 + veteran * 8;
    return { id: (ally ? 'a' : 'e') + i, type, ally, c, r, hp: max, max, reach, move,
      power: ally ? power + 5 * this.upgrades.arms + tier * 3 : power + tier + veteran * 3,
      moved: false, acted: false, cooldown: 0, guard: false };
  }

  reachable(unit, limit = unit.move) {
    const visited = new Set([idAt(unit.c, unit.r)]);
    const open = [{ c: unit.c, r: unit.r, depth: 0, previous: null }];
    const cells = [];
    for (const cell of open) {
      const { c, r, depth } = cell;
      if (depth === limit) continue;
      for (const [x,y] of adjacent(c,r)) {
        const id = idAt(x,y);
        if (visited.has(id)) continue;
        visited.add(id);
        const blocked = this.rock(x,y) || this.occupant(x,y);
        const next = { c: x, r: y, depth: depth + 1, previous: cell };
        if (!blocked) cells.push(next);
        if (!blocked || unit.type === 'griffin') open.push(next);
      }
    }
    return cells;
  }

  moveUnit(unit, c, r) {
    const from = { c: unit.c, r: unit.r };
    Object.assign(unit, { c, r, moved: true });
    this.events.push({ kind: 'move', unit, from });
  }

  begin() {
    if (this.phase !== 'playing' || this.turn !== 'deploy') return false;
    this.turn = 'player';
    this.message = 'Move through highlighted hexes. Tap a foe in range to strike.';
    this.events.push({ kind: 'horn' });
    return true;
  }

  chooseSkill() {
    const unit = this.active;
    if (this.phase !== 'playing' || this.turn !== 'player' || !unit || unit.acted || unit.cooldown) return false;
    if (unit.type === 'paladin') {
      unit.hp = Math.min(unit.max, unit.hp + 20);
      unit.guard = true;
      Object.assign(unit, { acted: true, cooldown: 3 });
      this.targeting = 'attack';
      this.events.push({ kind: 'guard', unit, label: 'GUARDED' });
      this.message = 'Radiant Guard restores health and halves damage this round.';
      return true;
    }
    this.targeting = this.targeting === 'skill' ? 'attack' : 'skill';
    this.message = this.targeting === 'skill' ? TROOPS[unit.type].tip : 'Tap a foe in range to strike.';
    return true;
  }

  tap(c, r) {
    if (!Number.isInteger(c) || !Number.isInteger(r) || !valid(c,r) || this.phase !== 'playing' || this.turn === 'enemy') return false;
    const unit = this.active;
    const target = this.occupant(c,r);
    if (this.turn === 'deploy') {
      if (unit && c < 3 && !this.rock(c,r)) {
        if (target && target !== unit) Object.assign(target, { c: unit.c, r: unit.r });
        if (target !== unit) this.moveUnit(unit,c,r);
        unit.moved = false;
        this.message = 'Formation set. Choose another troop or begin the battle.';
        return true;
      }
      return false;
    }
    if (target?.ally) return this.select(target.id);
    if (!unit) return false;
    if (target) {
      if (!this.canAttack(unit, target)) {
        this.message = unit.acted ? 'This troop has acted. Select another troop or end the turn.' : 'Target out of reach. Move closer or choose another target.';
        return false;
      }
      return this.attack(unit, target, this.targeting === 'skill');
    }
    if (!unit.moved && this.reachable(unit).some(cell => at(cell,c,r))) {
      this.moveUnit(unit,c,r);
      this.message = unit.acted ? 'Position secured. Select another troop or end the turn.' : 'Tap a foe in range, or use your troop’s skill.';
      return true;
    }
    return false;
  }

  select(id) {
    const unit = this.living(true).find(u => u.id === id);
    if (this.phase !== 'playing' || this.turn === 'enemy' || !unit) return false;
    this.selected = id;
    this.targeting = 'attack';
    return true;
  }

  landing(unit, target) {
    return adjacent(target.c, target.r).map(([c,r]) => ({c,r}))
      .filter(({c,r}) => !this.rock(c,r) && (!this.occupant(c,r) || at(unit,c,r)))
      .sort((a,b) => range(unit,a) - range(unit,b))[0];
  }

  canAttack(unit, target) {
    if (unit.acted) return false;
    if (this.targeting !== 'skill') return range(unit,target) <= unit.reach;
    return !unit.cooldown && range(unit,target) <= 4 && (unit.type !== 'griffin' || Boolean(this.landing(unit,target)));
  }

  attack(unit, target, skill = false) {
    const distance = range(unit,target);
    const flank = this.living(unit.ally).some(u => u !== unit && range(u,target) === 1 && range(u,unit) > 1);
    if (skill && unit.type === 'griffin') {
      const cell = this.landing(unit,target);
      this.moveUnit(unit,cell.c,cell.r);
    }
    unit.acted = true;
    if (skill) unit.cooldown = 3;
    this.targeting = 'attack';
    this.damage(unit,target,unit.power + (skill ? 13 : 0) + (flank ? 7 : 0), skill ? 'spell' : distance > 1 ? 'bolt' : 'hit', flank);
    if (skill && unit.type === 'mage') {
      for (const neighbor of this.living(false)) {
        if (neighbor !== target && range(neighbor,target) === 1) this.damage(unit,neighbor,Math.ceil(unit.power / 2),'splash',false);
      }
    }
    if (unit.ally) this.message = flank ? 'Flanked! Attacks from two sides deal bonus damage.' : 'Order carried out. Choose your next troop or end the turn.';
    this.checkOutcome();
    return true;
  }

  damage(unit, target, value, kind, flank) {
    const damage = Math.max(1, Math.round(value * (target.guard ? .5 : 1) * (this.ward(target.c,target.r) ? .8 : 1)));
    target.hp = Math.max(0,target.hp - damage);
    this.events.push({ kind, unit: target, from: { c: unit.c, r: unit.r }, label: flank ? 'FLANK +' + damage : '−' + damage });
    if (!target.hp) {
      if (unit.ally) {
        this.combo++;
        this.score += 100 + (this.combo - 1) * 25;
      }
      this.events.push({ kind: 'fall', unit: target, label: unit.ally && this.combo > 1 ? this.combo + '× COMBO' : '' });
    }
  }

  checkOutcome() {
    if (!this.living(false).length) {
      this.phase = 'victory';
      this.score += 150 + Math.max(0, 8 - this.round) * 30;
      this.events.push({ kind: 'victory' });
    } else if (!this.living(true).length) {
      this.phase = 'gameover';
      this.events.push({ kind: 'defeat' });
    }
  }

  endTurn() {
    if (this.phase !== 'playing' || this.turn !== 'player') return false;
    this.turn = 'enemy';
    this.targeting = 'attack';
    this.queue = this.living(false).slice();
    this.delay = .35;
    this.message = 'The Ash Legion is moving.';
    return true;
  }

  enemyAct(unit) {
    const targets = this.living(true);
    const threatened = (cell) => targets.filter(target => range(cell,target) <= unit.reach).sort((a,b) => a.hp - b.hp)[0];
    if (!threatened(unit)) {
      const routes = this.reachable(unit,BOARD.cols * BOARD.rows).filter(cell => threatened(cell));
      routes.sort((a,b) => a.depth - b.depth || Number(this.ward(b.c,b.r)) - Number(this.ward(a.c,a.r)));
      let destination = routes[0];
      if (destination) {
        while (destination.depth > unit.move) destination = destination.previous;
        this.moveUnit(unit,destination.c,destination.r);
      }
    }
    const target = threatened(unit);
    if (target) this.attack(unit,target);
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.turn !== 'enemy') return;
    this.delay -= dt;
    if (this.delay > 0) return;
    const unit = this.queue.shift();
    if (unit) {
      this.enemyAct(unit);
      this.delay = .52;
      return;
    }
    for (const troop of this.living(true)) {
      Object.assign(troop, { moved: false, acted: false, guard: false, cooldown: Math.max(0, troop.cooldown - 1) });
    }
    this.round++;
    this.combo = 0;
    this.turn = 'player';
    if (!this.active) this.selected = this.living(true)[0].id;
    this.message = 'Your legion is ready. Wards reduce incoming damage.';
    this.events.push({ kind: 'round' });
  }

  upgrade(name) {
    if (this.phase !== 'victory' || this.stage === STAGES.length - 1 || this.chosen || !Object.hasOwn(UPGRADES,name) || (name === 'recruit' && this.upgrades.recruit)) return false;
    this.upgrades[name]++;
    this.chosen = name;
    return true;
  }

  action(input) {
    const data = typeof input === 'string' ? { type: input } : input;
    switch (data?.type) {
      case 'start':
        if (this.phase !== 'title') return false;
        return this.start(this.stage, true);
      case 'restart':
        if (this.chosen) this.upgrades[this.chosen]--;
        this.score = this.stageScore;
        return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stage >= STAGES.length - 1) return false;
        return this.start(this.stage + 1);
      case 'deploy': return this.begin();
      case 'select': return this.select(data.id);
      case 'tap': return this.tap(data.c, data.r);
      case 'skill': return this.chooseSkill();
      case 'end_turn': return this.endTurn();
      case 'upgrade': return this.upgrade(data.name);
      case 'stage':
        if (this.phase !== 'title' || !Number.isInteger(data.stage) || data.stage < 0 || data.stage >= STAGES.length) return false;
        this.start(data.stage,true);
        this.phase = 'title';
        return true;
      case 'mode':
        if (this.phase !== 'title' || !Object.hasOwn(MODES,data.mode)) return false;
        this.mode = data.mode;
        return this.action({type:'stage', stage:this.stage});
      case 'title':
        this.start(this.stage,true);
        this.phase = 'title';
        return true;
      default: return false;
    }
  }
}

export function runSelfTests() {
  const result = {};
  const check = (name, detail, test) => {
    try { result[name] = { pass: Boolean(test()), detail }; }
    catch (error) { result[name] = { pass: false, detail: error.message }; }
  };
  check('stage rosters', 'Ten unique battlefields have valid, unblocked formations.', () => {
    const game = new Game();
    return STAGES.length === 10 && new Set(STAGES.map(stage => stage.name)).size === 10 &&
      STAGES.every((_,i) => {
        game.start(i,true);
        const cells = game.units.map(u => idAt(u.c,u.r));
        return new Set(cells).size === cells.length && game.units.every(u => valid(u.c,u.r) && !game.rock(u.c,u.r));
      });
  });
  check('formation swap', 'Troops swap inside deployment; the far side is rejected.', () => {
    const game = new Game();
    game.action('start');
    return game.tap(2,4) && at(game.units[1],1,2) && !game.tap(5,2);
  });
  check('hex movement', 'Movement respects range, occupied cells and impassable terrain.', () => {
    const game = new Game();
    const unit = game.active;
    const cells = game.reachable(unit);
    return cells.length > 0 && cells.every(cell => range(unit,cell) <= unit.move && !game.rock(cell.c,cell.r) && !game.occupant(cell.c,cell.r));
  });
  check('skill cooldown', 'Guard restores 20 health, grants protection and uses the action once.', () => {
    const game = new Game();
    game.action('start'); game.begin();
    const unit = game.active;
    unit.hp -= 25;
    return game.chooseSkill() && unit.hp === unit.max - 5 && unit.guard && unit.cooldown === 3 && !game.chooseSkill();
  });
  check('turn and tick', 'A pause freezes simulation; enemy orders finish and return control.', () => {
    const game = new Game();
    game.update(.05);
    game.action('start'); game.begin(); game.endTurn(); game.action('pause'); game.update(.05);
    if (game.tick !== 0) return false;
    game.action('resume');
    for (let i = 0; i < 60; i++) game.update(.05);
    return game.tick === 60 && game.turn === 'player' && game.round === 2;
  });
  check('campaign rewards', 'Victory grants score and one upgrade, which carries forward.', () => {
    const game = new Game();
    game.action('start');
    for (const unit of game.living(false)) unit.hp = 0;
    game.checkOutcome();
    return game.phase === 'victory' && game.score > 0 && game.upgrade('recruit') && !game.upgrade('arms') &&
      game.action('next_level') && game.stage === 1 && game.living(true).length === 4;
  });
  check('defeat recovery', 'A defeated legion can retry the same stage with a full roster.', () => {
    const game = new Game(2);
    game.action('start');
    for (const unit of game.living(true)) unit.hp = 0;
    game.checkOutcome();
    return game.phase === 'gameover' && game.action('restart') && game.stage === 2 && game.living(true).every(u => u.hp === u.max);
  });
  return result;
}
