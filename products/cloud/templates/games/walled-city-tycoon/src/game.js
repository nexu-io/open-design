import { ECONOMY as rules, LEVELS, SHOPS } from './config.js';

export class Courtyard {
  constructor() {
    this.phase = 'ready';
    this.setup(0);
  }

  setup(level) {
    this.level = level;
    this.chapter = LEVELS[level];
    this.cash = this.chapter.cash;
    this.time = this.chapter.seconds;
    this.floors = this.chapter.open;
    this.score = 0;
    this.upgrades = 0;
    this.hires = 0;
    this.tick = 0;
    this.selected = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.lastRoom = -1;
    this.rentClock = 0;
    this.rooms = SHOPS.map((_, index) => ({ rank: 1, staff: false, rent: index < 2 ? 12 : 0 }));
    this.events = [];
    this.notice = this.chapter.intro;
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.setup(level);
    this.phase = 'playing';
    return true;
  }

  select(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || index < 0 || index >= this.floors * 2) return false;
    this.selected = index;
    return true;
  }

  income(index) {
    const room = this.rooms[index];
    return SHOPS[index].base + (room.rank - 1) * 5 + (room.staff ? 5 : 0);
  }

  costs() {
    const room = this.rooms[this.selected];
    return {
      upgrade: rules.upgrade[room.rank - 1],
      hire: room.staff ? undefined : rules.hire,
      expand: rules.expand[this.floors - 1],
    };
  }

  emit(kind, amount = 0, combo = 0) {
    this.events.push({ kind, amount, combo, room: this.selected, floors: this.floors });
  }

  say(message) {
    this.notice = message;
  }

  collect() {
    const room = this.rooms[this.selected];
    if (!room.rent) return false;
    this.combo = this.comboTime > 0 && this.lastRoom !== this.selected ? Math.min(4, this.combo + 1) : 1;
    this.lastRoom = this.selected;
    this.comboTime = rules.comboWindow;
    const amount = room.rent + (this.combo - 1) * 4;
    room.rent = 0;
    this.cash += amount;
    this.score += amount;
    this.emit('collect', amount, this.combo);
    return true;
  }

  invest(kind) {
    const price = this.costs()[kind];
    if (price === undefined || this.cash < price) return false;
    this.cash -= price;
    const room = this.rooms[this.selected];
    const shop = SHOPS[this.selected];
    if (kind === 'upgrade') {
      room.rank += 1;
      this.upgrades += 1;
      this.say(`${shop.name} is now level ${room.rank} and earning more rent.`);
    } else if (kind === 'hire') {
      room.staff = true;
      this.hires += 1;
      this.say(shop.quip);
    } else {
      this.selected = this.floors * 2;
      this.floors += 1;
      this.say(`Floor ${this.floors} is open. Two new tenants move in.`);
    }
    this.emit(kind);
    return true;
  }

  checkWin() {
    const level = this.chapter;
    return this.score >= level.target && this.floors >= level.floors &&
      this.upgrades >= level.upgrades && this.hires >= level.hires;
  }

  action(input) {
    const { type, level, room } = typeof input === 'string' ? { type: input } : input ?? {};
    if (type === 'start') return this.start(level);
    if (type === 'restart') return this.start();
    if (type === 'next_level' && this.phase === 'win') return this.start(this.level + 1);
    if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;
    if (room !== undefined && !this.select(room)) return false;
    let accepted = false;
    if (type === 'select') return room !== undefined;
    if (type === 'collect') accepted = this.collect();
    if (type === 'upgrade' || type === 'hire' || type === 'expand') accepted = this.invest(type);
    if (accepted && this.checkWin()) this.phase = 'win';
    return accepted;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.time = Math.max(0, this.time - dt);
    this.rentClock += dt;
    while (this.rentClock >= rules.rentEvery) {
      this.rentClock -= rules.rentEvery;
      for (let i = 0; i < this.floors * 2; i += 1) {
        const income = this.income(i);
        this.rooms[i].rent = Math.min(this.rooms[i].rent + income, income * rules.rentCap);
      }
    }
    if (this.time === 0) this.phase = 'loss';
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, cash: this.cash,
      floors: this.floors, upgrades: this.upgrades, hires: this.hires, time: Math.ceil(this.time),
    };
  }
}
