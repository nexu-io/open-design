import { DEPARTMENTS, FLOOR, LEVELS, RULES } from './config.js';

const approach = (value, target, distance) => value + Math.sign(target - value) * Math.min(Math.abs(target - value), distance);
const clampLevel = (index) => Number.isInteger(index) ? Math.max(0, Math.min(LEVELS.length - 1, index)) : 0;
const aislePoint = ({ x, z }) => ({ x: Math.sign(x) * 1.13, z });

function walk(actor, target, distance) {
  const dx = target.x - actor.x;
  const dz = target.z - actor.z;
  const length = Math.hypot(dx, dz);
  if (length > 0.001) actor.yaw = Math.atan2(dx, dz);
  const fraction = length ? Math.min(1, distance / length) : 1;
  actor.x += dx * fraction;
  actor.z += dz * fraction;
  actor.moving = fraction < 1;
  return fraction === 1;
}

export class Supermarket {
  constructor(level = 0) {
    this.reset(level, 'title');
  }

  reset(index = this.level, phase = 'playing') {
    this.level = clampLevel(index);
    this.shift = LEVELS[this.level];
    this.phase = phase;
    this.elapsed = this.tick = this.score = this.till = this.served = this.lost = this.combo = this.bestCombo = 0;
    this.wallet = this.shift.wallet;
    this.time = this.shift.time;
    this.spawnIn = 0.15;
    this.serial = this.staff = this.scan = this.stockClock = this.cashierClock = 0;
    this.lastSale = -Infinity;
    this.selected = 0;
    this.customers = [];
    this.queue = [];
    this.events = [];
    this.player = { ...FLOOR.receiving, yaw: Math.PI / 2, moving: false };
    this.playerTarget = FLOOR.receiving;
    this.shelves = DEPARTMENTS.map((_, id) => ({
      open: id < this.shift.open, stock: id < this.shift.open ? 5 : 0, cooldown: 0
    }));
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  action(input) {
    const { type, level, department } = typeof input === 'string' ? { type: input } : input ?? {};
    if (type === 'select_level' && this.phase === 'title') {
      this.reset(level, 'title');
      return true;
    }
    if (type === 'start' && this.phase === 'title') {
      this.reset(level ?? this.level);
      return true;
    }
    if (type === 'restart') {
      this.reset();
      return true;
    }
    if (type === 'title') {
      this.reset(this.level, 'title');
      return true;
    }
    if (type === 'next_level' && this.phase === 'victory' && this.level < LEVELS.length - 1) {
      this.reset(this.level + 1);
      return true;
    }
    if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;
    const id = department ?? this.selected;
    switch (type) {
      case 'restock': return this.restock(id);
      case 'unlock': return this.unlock(id);
      case 'shelf': return this.shelves[id]?.open ? this.restock(id) : this.unlock(id);
      case 'checkout':
      case 'ring': return this.ring();
      case 'collect': return this.collect();
      case 'hire': return this.hire();
      default: return false;
    }
  }

  restock(id, automated = false) {
    const shelf = this.shelves[id];
    if (!shelf?.open) return false;
    if (!automated) this.selected = id;
    if (shelf.stock >= RULES.capacity || shelf.cooldown > 0) return false;
    const amount = Math.min(RULES.delivery, RULES.capacity - shelf.stock);
    shelf.stock += amount;
    shelf.cooldown = RULES.stockCooldown;
    if (!automated) this.playerTarget = aislePoint(DEPARTMENTS[id]);
    this.emit('stock', { id, amount, automated });
    return true;
  }

  unlock(id) {
    const shelf = this.shelves[id];
    if (!shelf || shelf.open) return false;
    this.selected = id;
    const cost = DEPARTMENTS[id].cost;
    if (this.wallet < cost) {
      this.emit('short', { id, amount: cost - this.wallet });
      return false;
    }
    this.wallet -= cost;
    shelf.open = true;
    shelf.stock = 5;
    this.playerTarget = aislePoint(DEPARTMENTS[id]);
    this.emit('open', { id });
    return true;
  }

  ring(automated = false) {
    if (!this.queue.length || this.scan > 0) return false;
    const customer = this.queue.shift();
    this.combo = this.elapsed - this.lastSale <= RULES.comboWindow ? this.combo + 1 : 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.lastSale = this.elapsed;
    const amount = DEPARTMENTS[customer.department].price + Math.min(5, this.combo - 1) * 2;
    this.till += amount;
    this.served++;
    this.scan = RULES.scan;
    customer.state = 'leaving';
    if (!automated) this.playerTarget = { x: 2.7, z: 2.9 };
    this.emit('sale', { amount, combo: this.combo });
    return true;
  }

  collect() {
    if (!this.till) return false;
    const amount = this.till;
    this.till = 0;
    this.wallet += amount;
    this.score += amount;
    this.playerTarget = { x: 2.7, z: 2.9 };
    this.emit('collect', { amount });
    if (this.score >= this.shift.goal && this.openCount >= this.shift.expand) {
      this.phase = 'victory';
      this.emit('win');
    }
    return true;
  }

  hire() {
    const cost = RULES.staffCosts[this.staff];
    if (cost === undefined || this.wallet < cost) return false;
    this.wallet -= cost;
    this.staff++;
    this.stockClock = this.cashierClock = 0;
    this.playerTarget = FLOOR.receiving;
    this.emit('hire', { staff: this.staff });
    return true;
  }

  get openCount() {
    return this.shelves.filter((shelf) => shelf.open).length;
  }

  get rushing() {
    return this.elapsed >= this.shift.surge && this.elapsed < this.shift.surge + RULES.surgeDuration;
  }

  spawn() {
    const open = this.shelves.flatMap((shelf, id) => shelf.open ? [id] : []);
    const id = this.serial++;
    this.customers.push({
      id, ...FLOOR.entry, yaw: Math.PI, moving: true, department: open[id % open.length],
      patience: this.shift.patience, state: 'entering'
    });
  }

  updateCustomer(customer, dt) {
    const distance = dt * (2.8 + (customer.id % 3) * 0.22);
    const shelf = this.shelves[customer.department];
    const spot = aislePoint(DEPARTMENTS[customer.department]);
    switch (customer.state) {
      case 'entering':
        if (walk(customer, { x: 0, z: spot.z }, distance)) customer.state = 'shopping';
        break;
      case 'shopping':
        if (!walk(customer, spot, distance)) break;
        if (shelf.stock > 0) {
          shelf.stock--;
          customer.state = 'approaching';
        } else {
          customer.patience -= dt;
        }
        break;
      case 'approaching':
        if (walk(customer, { x: 0.65, z: FLOOR.queue.z }, distance)) {
          customer.state = 'queued';
          this.queue.push(customer);
        }
        break;
      case 'queued': {
        const position = this.queue.indexOf(customer);
        walk(customer, { x: FLOOR.queue.x - Math.min(position, 2) * 0.59, z: FLOOR.queue.z + Math.max(0, position - 2) * 0.36 }, distance);
        customer.patience -= dt;
        break;
      }
      case 'leaving':
        if (walk(customer, { x: -0.6, z: 4.7 }, distance)) customer.state = 'gone';
        break;
      default: break;
    }
    if (customer.patience <= 0 && customer.state !== 'leaving') {
      this.queue = this.queue.filter((entry) => entry !== customer);
      customer.state = 'leaving';
      this.lost++;
      this.combo = 0;
      this.lastSale = -Infinity;
      this.emit('lost', { x: customer.x, z: customer.z });
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.time = Math.max(0, this.shift.time - this.elapsed);
    this.scan = approach(this.scan, 0, dt);
    this.shelves.forEach((shelf) => { shelf.cooldown = approach(shelf.cooldown, 0, dt); });
    walk(this.player, this.playerTarget, dt * 5);

    if (this.staff > 0 && (this.stockClock -= dt) <= 0) {
      const id = this.shelves.findIndex((shelf) => shelf.open && shelf.stock <= 2);
      if (id >= 0 && this.restock(id, true)) this.stockClock = RULES.stockInterval;
    }
    if (this.staff > 1 && (this.cashierClock -= dt) <= 0 && this.ring(true)) {
      this.cashierClock = RULES.cashierInterval;
    }
    if ((this.spawnIn -= dt) <= 0 && this.customers.length < RULES.maxShoppers) {
      this.spawn();
      this.spawnIn = this.shift.pace * (this.rushing ? 0.57 : 1);
    }
    this.customers.forEach((customer) => this.updateCustomer(customer, dt));
    this.customers = this.customers.filter((customer) => customer.state !== 'gone');

    if (this.time === 0) {
      this.collect();
      if (this.phase === 'playing') {
        this.phase = 'gameover';
        this.emit('loss');
      }
    }
  }
}

export function selfTests() {
  const verify = (detail, test) => {
    try { return { pass: Boolean(test(new Supermarket())), detail }; }
    catch (error) { return { pass: false, detail: detail + ' — ' + error.message }; }
  };
  return {
    clock: verify('Only a running shift advances the simulation clock', (game) => {
      game.step(0.02);
      if (game.tick !== 0) return false;
      game.action('start');
      game.step(0.02);
      game.action('pause');
      game.step(0.02);
      game.action('resume');
      game.step(0.02);
      return game.tick === 2 && game.time < game.shift.time;
    }),
    stock: verify('Deliveries fill a shelf up to its capacity', (game) => {
      game.action('start');
      return game.action('restock') && !game.action('restock') && game.shelves[0].stock === RULES.capacity;
    }),
    expansion: verify('A new department opens only after paying its exact cost', (game) => {
      game.action('start');
      const action = { type: 'unlock', department: 1 };
      if (game.action(action)) return false;
      game.wallet = DEPARTMENTS[1].cost;
      return game.action(action) && game.wallet === 0 && game.openCount === 2;
    }),
    sale: verify('Shoppers take stock, then ringing and collecting transfer the sale once', (game) => {
      game.action('start');
      for (let i = 0; i < 150 && !game.queue.length; i++) game.step(0.03);
      return game.shelves[0].stock < 5 && game.action('ring') && game.till === DEPARTMENTS[0].price &&
        game.action('collect') && !game.action('collect') && game.score === DEPARTMENTS[0].price;
    }),
    staff: verify('The two hires handle low stock and checkout', (game) => {
      game.action('start');
      game.wallet = 200;
      if (!game.action('hire') || !game.action('hire')) return false;
      game.shelves[0].stock = 1;
      for (let i = 0; i < 150 && !game.till; i++) game.step(0.03);
      return game.shelves[0].stock > 1 && game.till > 0 && game.staff === 2;
    }),
    outcomes: verify('Meeting both goals wins and advances, while an empty shift expires', (game) => {
      game.action('start');
      game.till = game.shift.goal;
      if (!game.action('collect') || !game.action('next_level')) return false;
      if (game.level !== 1 || game.phase !== 'playing') return false;
      game.elapsed = game.shift.time;
      game.step(0.02);
      return game.phase === 'gameover' && game.action('restart') && game.score === 0 && game.tick === 0;
    })
  };
}
