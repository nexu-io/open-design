import { BUILDINGS, NIGHTS, ROOMS, STAGES, WORLD, clamp, price } from './config.js';

const HOME = { x: WORLD.hall, y: 494 };
const GHOST_HOME = { x: WORLD.hall, y: 24 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const roomAt = (x, y) => ROOMS.find(room => (
  x > room.x && x < room.x + room.w && y > room.y && y < room.y + room.h
));
const approach = room => ({ x: room.door.x + (room.left ? 14 : -14), y: room.door.y });
const step = (body, at, speed, dt) => {
  const gap = distance(body, at);
  const ratio = gap > 0 ? Math.min(1, speed * dt / gap) : 1;
  body.x += (at.x - body.x) * ratio;
  body.y += (at.y - body.y) * ratio;
  return ratio === 1;
};

export class Game {
  constructor() {
    this.level = 0;
    this.status = 'title';
    this.events = [];
  }

  start(level = this.level) {
    this.level = clamp(level, 0, NIGHTS.length - 1);
    this.night = NIGHTS[this.level];
    this.status = 'playing';
    this.phase = 'search';
    this.elapsed = 0;
    this.remaining = WORLD.searchTime;
    this.coins = WORLD.coins;
    this.earned = 0;
    this.damage = 0;
    this.builds = 0;
    this.player = { ...HOME, room: -1, path: [], goal: -1 };
    this.rooms = ROOMS.map(room => ({
      ...room, owner: '', hp: 110, maxHp: 110, doorLevel: 1, tiles: room.tiles.map(tile => ({ ...tile })),
    }));
    this.bots = [0.8, 2.5, 4.4, 6.3].map((delay, index) => ({
      x: WORLD.hall, y: 518 + index * 7, delay, room: -1, path: [], settled: false,
    }));
    this.ghost = {
      ...GHOST_HOME, hp: this.night.hp, maxHp: this.night.hp,
      target: -1, strike: 0.75, siege: 0, slow: 0, hit: 0, retreat: 0, route: 0, visits: 0,
    };
    this.preferred = 'turret';
    this.selected = null;
    this.coinClock = 0;
    this.result = '';
    this.events.length = 0;
    this.emit('start');
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }
  drain() { return this.events.splice(0); }
  pause() { if (this.status === 'playing') this.status = 'paused'; }
  resume() { if (this.status === 'paused') this.status = 'playing'; }
  get room() { return this.rooms?.[this.player.room]; }

  pathTo(body, target, destination) {
    const origin = roomAt(body.x, body.y);
    if (origin?.id === target?.id) return [destination];
    const path = [];
    if (origin) path.push(origin.door, { x: WORLD.hall, y: origin.door.y });
    if (target) path.push({ x: WORLD.hall, y: target.door.y }, target.door);
    path.push(destination);
    return path;
  }

  moveTo(x, y) {
    if (this.status !== 'playing' || this.room || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const room = roomAt(x, y);
    if (room && this.rooms[room.id].owner) return false;
    const target = room && Math.abs(x - room.bed.x) < 34 && Math.abs(y - room.bed.y) < 37;
    const destination = target ? room.bed : room ? {
      x: clamp(x, room.x + 9, room.x + room.w - 9),
      y: clamp(y, room.y + 9, room.y + room.h - 9),
    } : { x: clamp(x, 164, 226), y: clamp(y, 20, 540) };
    this.player.goal = target ? room.id : -1;
    this.player.path = this.pathTo(this.player, room, destination);
    return true;
  }

  enterRoom(id) {
    const room = ROOMS[id];
    return room ? this.moveTo(room.bed.x, room.bed.y) : false;
  }

  claim(id) {
    const room = this.rooms[id];
    if (room.owner) return false;
    room.owner = 'player';
    this.player.room = id;
    this.player.path.length = 0;
    Object.assign(this.player, room.bed);
    this.emit('claim', room.bed);
    return true;
  }

  select(type) {
    if (this.status !== 'playing' || !this.room || !Object.hasOwn(BUILDINGS, type)) return false;
    if (type !== 'door') this.preferred = type;
    this.selected = type === 'door' ? { tile: -1, type } : null;
    return true;
  }

  itemAt(tile) {
    if (tile === -1) return { type: 'door', level: this.room.doorLevel };
    const item = this.room.tiles[tile];
    return item?.type ? item : { type: this.preferred, level: 0 };
  }

  interact(x, y) {
    if (this.status !== 'playing') return false;
    if (!this.room) return this.moveTo(x, y);
    if (distance(this.room.door, { x, y }) < 24) {
      this.selected = { tile: -1, type: 'door' };
      return true;
    }
    const tile = this.room.tiles.findIndex(position => distance(position, { x, y }) < 20);
    if (tile < 0) return false;
    if (this.room.tiles[tile].type) {
      this.selected = { tile, type: this.room.tiles[tile].type };
      return true;
    }
    return this.construct(tile);
  }

  construct(tile, requested) {
    if (this.status !== 'playing' || !this.room || !Number.isInteger(tile) || tile < -1 || tile >= this.room.tiles.length) return false;
    const item = this.itemAt(tile);
    const type = requested ?? item.type;
    if (!Object.hasOwn(BUILDINGS, type) || (tile === -1) !== (type === 'door') || (item.level && item.type !== type)) return false;
    const level = item.level;
    const data = BUILDINGS[type];
    const cost = price(type, level);
    this.selected = { tile, type };
    if (level >= data.max || this.coins < cost) {
      this.emit('denied', { message: level >= data.max ? 'Fully upgraded' : `Need ${Math.ceil(cost - this.coins)} more coins` });
      return false;
    }
    this.coins -= cost;
    this.builds++;
    if (tile === -1) {
      this.room.doorLevel++;
      this.room.maxHp += 67;
      this.room.hp = Math.min(this.room.maxHp, this.room.hp + 92);
    } else {
      Object.assign(this.room.tiles[tile], { type, level: level + 1, cooldown: 0 });
    }
    this.emit('build', { ...(tile === -1 ? this.room.door : this.room.tiles[tile]), building: type, level: level + 1 });
    return true;
  }

  get income() {
    return this.room ? 6 + this.room.tiles.reduce((sum, tile) => sum + (tile.type === 'generator' ? tile.level * 3 : 0), 0) : 0;
  }

  update(dt) {
    if (this.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.elapsed += dt;
    this.updateStudents(dt);
    this.coinClock += dt;
    if (this.coinClock >= 1) {
      this.coinClock -= 1;
      if (this.income) {
        this.coins += this.income;
        this.earned += this.income;
        this.emit('coin', { ...this.room.bed, value: this.income });
      }
    }
    if (this.phase === 'search') {
      this.remaining = Math.max(0, WORLD.searchTime - this.elapsed);
      if (this.remaining > 0) return;
      this.phase = 'siege';
      this.emit('alarm');
    }
    const siegeTime = this.elapsed - WORLD.searchTime;
    this.remaining = Math.max(0, this.night.seconds - siegeTime);
    const stage = STAGES[this.stageIndex];
    this.updateDefenses(dt);
    if (this.ghost.hp <= 0) return this.finish('victory', 'Ghost banished');
    this.updateGhost(dt, stage);
    if (!this.room && siegeTime >= 7) return this.finish('gameover', 'Caught in the hall');
    if (this.room?.hp <= 0) return this.finish('gameover', 'Door breached');
    if (this.remaining === 0) this.finish('victory', 'You made it to dawn');
  }

  updateStudents(dt) {
    const player = this.player;
    if (player.path.length && step(player, player.path[0], 250, dt)) {
      player.path.shift();
      if (!player.path.length && player.goal >= 0) this.claim(player.goal);
    }
    for (const [index, bot] of this.bots.entries()) {
      if (bot.settled || this.elapsed < bot.delay) continue;
      if (bot.room < 0) {
        const order = STAGES[this.night.stages[0]].route;
        const id = order[(index + 2) % order.length];
        const room = [this.rooms[id], ...this.rooms].find(candidate => !candidate.owner && candidate.id !== player.goal && roomAt(player.x, player.y)?.id !== candidate.id);
        if (!room) continue;
        room.owner = 'bot';
        bot.room = room.id;
        bot.path = this.pathTo(bot, room, room.bed);
      }
      if (step(bot, bot.path[0], 135, dt)) {
        bot.path.shift();
        if (!bot.path.length) bot.settled = true;
      }
    }
  }

  updateDefenses(dt) {
    const room = this.room;
    if (!room) return;
    const ghost = this.ghost;
    for (const tile of room.tiles) {
      if (!tile.type) continue;
      tile.cooldown = Math.max(0, tile.cooldown - dt);
      if (tile.type === 'repair') room.hp = Math.min(room.maxHp, room.hp + 4 * tile.level * dt);
      if (tile.cooldown > 0) continue;
      if (tile.type === 'freeze' && ghost.target === room.id && distance(ghost, room.door) < 44) {
        ghost.slow = Math.max(ghost.slow, 1.55 + tile.level * 0.55);
        tile.cooldown = 7 - tile.level;
        this.emit('freeze', { x: ghost.x, y: ghost.y });
      }
      if (tile.type === 'turret' && ghost.hp > 0 && distance(tile, ghost) < 118 + tile.level * 11) {
        const damage = 6 + tile.level * 5;
        this.damage += Math.min(ghost.hp, damage);
        ghost.hp = Math.max(0, ghost.hp - damage);
        ghost.hit = 0.12;
        tile.cooldown = 0.82 - tile.level * 0.12;
        this.emit('shot', { from: tile, x: ghost.x, y: ghost.y });
      }
    }
  }

  updateGhost(dt, stage) {
    const ghost = this.ghost;
    ghost.hit = Math.max(0, ghost.hit - dt);
    ghost.slow = Math.max(0, ghost.slow - dt);
    const speed = this.night.speed * (ghost.slow > 0 ? 0.48 : 1);
    if (ghost.retreat > 0) {
      ghost.retreat = Math.max(0, ghost.retreat - dt);
      step(ghost, GHOST_HOME, speed, dt);
      return;
    }
    if (ghost.target < 0) {
      const available = stage.route.filter(id => this.rooms[id].owner && this.rooms[id].hp > 0 && id !== this.player.room);
      const targetPlayer = this.room && (!available.length || ghost.visits % 2 === 1);
      ghost.target = targetPlayer ? this.player.room : (available[ghost.route++ % available.length] ?? -1);
      ghost.visits++;
      ghost.siege = 0;
      ghost.strike = 0.85;
    }
    const room = this.rooms[ghost.target];
    if (!room) {
      step(ghost, { x: WORLD.hall, y: this.player.y }, speed, dt);
      return;
    }
    if (Math.abs(ghost.y - room.door.y) > 1) {
      if (!step(ghost, { x: WORLD.hall, y: room.door.y }, speed, dt)) return;
    }
    if (!step(ghost, approach(room), speed, dt)) return;
    ghost.siege += dt;
    ghost.strike -= dt * (ghost.slow > 0 ? 0.3 : 1);
    if (ghost.strike <= 0) {
      room.hp = Math.max(0, room.hp - this.night.damage * (room.owner === 'bot' ? 0.8 : 1));
      ghost.strike = stage.strike;
      this.emit('strike', { ...room.door, player: room.owner === 'player', breached: room.hp === 0 });
    }
    if (ghost.siege >= stage.siege || room.hp <= 0) {
      ghost.target = -1;
      ghost.retreat = 1.3;
      if (room.hp <= 0 && room.owner === 'bot') room.owner = 'lost';
    }
  }

  finish(status, reason) {
    this.status = status;
    this.result = reason;
    this.emit(status);
  }

  stats() {
    return {
      level: this.level + 1, score: (this.earned ?? 0) + (this.damage ?? 0) + (this.status === 'victory' ? 300 : 0),
      coins: this.coins ?? 0, time: Math.ceil(this.remaining ?? WORLD.searchTime),
      doorHp: Math.ceil(this.room?.hp ?? 0), ghostHp: this.ghost?.hp ?? NIGHTS[this.level].hp,
      builds: this.builds ?? 0, room: (this.player?.room ?? -1) + 1, income: this.income,
      stage: this.stageIndex + 1,
    };
  }

  get stageIndex() {
    const night = NIGHTS[this.level];
    const afterMidnight = this.elapsed >= WORLD.searchTime + night.seconds / 2;
    const enraged = this.ghost?.hp < night.hp * 0.48;
    return night.stages[afterMidnight || enraged ? 1 : 0];
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  const tick = (test, seconds) => {
    for (let i = 0; i < Math.ceil(seconds * 60); i++) {
      test.update(1 / 60);
      test.drain();
    }
  };
  const setup = (room = 4) => {
    const test = new Game();
    test.start();
    test.enterRoom(room);
    tick(test, 2.5);
    return test;
  };
  check('exploration', 'A routed student claims a bed, earns coins, and keeps a room distinct from the bots.', () => {
    const test = setup();
    return test.room?.id === 4 && test.coins > WORLD.coins && test.income === 6 && test.rooms.some(room => room.owner === 'bot');
  });
  check('upgrade', 'An upgrade charges the listed price, increases capacity, and restores a damaged door.', () => {
    const test = setup();
    test.room.hp = 20;
    const before = test.coins;
    return test.construct(-1) && test.room.doorLevel === 2 && test.room.hp > 20
      && test.room.maxHp === 177 && test.coins === before - price('door', 1);
  });
  check('economy', 'A generator raises income and unaffordable construction leaves the tile vacant.', () => {
    const test = setup();
    return test.construct(0, 'generator') && test.income === 9
      && !test.construct(1, 'turret') && !test.room.tiles[1].type;
  });
  check('combat', 'Turrets damage the ghost, repair restores armor, and a freeze trap applies a slowdown.', () => {
    const test = setup();
    test.coins = 250;
    test.construct(0, 'turret');
    test.construct(1, 'repair');
    test.construct(2, 'freeze');
    tick(test, 13);
    Object.assign(test.ghost, test.room.door, { target: test.room.id, strike: 1 });
    test.room.hp = 80;
    test.update(1 / 60);
    return test.damage > 0 && test.room.hp > 80 && test.ghost.slow > 0;
  });
  check('pause', 'Pause holds the timer and resume advances it again.', () => {
    const test = setup();
    const time = test.elapsed;
    test.pause();
    tick(test, 1);
    if (test.elapsed !== time) return false;
    test.resume();
    tick(test, 1);
    return test.elapsed > time && test.status === 'playing';
  });
  check('outcomes', 'A dawn survivor wins, a breached room loses, and a banished ghost wins.', () => {
    const dawn = setup();
    dawn.elapsed = WORLD.searchTime + dawn.night.seconds;
    dawn.update(1 / 60);
    const breach = setup();
    breach.elapsed = WORLD.searchTime;
    breach.room.hp = 0;
    breach.update(1 / 60);
    const banish = setup();
    banish.elapsed = WORLD.searchTime;
    banish.ghost.hp = 0;
    banish.update(1 / 60);
    return dawn.status === 'victory' && breach.status === 'gameover' && banish.status === 'victory';
  });
  check('night progression', 'All six nights advance through distinct patrols and the final night has the strongest ghost.', () => {
    const test = new Game();
    return NIGHTS.every((night, index) => {
      test.start(index);
      const first = test.stats().stage;
      test.elapsed = WORLD.searchTime + night.seconds / 2;
      return first === index * 2 + 1 && test.stats().stage === first + 1
        && (index === 0 || night.hp > NIGHTS[index - 1].hp);
    });
  });
  return checks;
}
