import { FLOOR, LEVELS, RULES, STATIONS, UPGRADES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const hasReached = (player, key) => {
  const { x, z, radius } = STATIONS[key];
  return Math.hypot(player.x - x, player.z - z) <= radius;
};

export class Bistro {
  constructor(level = 0) {
    this.select(level);
  }

  select(index) {
    this.levelIndex = clamp(Number.isInteger(index) ? index : 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.levelIndex];
    this.phase = 'title';
    this.reset();
  }

  reset() {
    this.player = { x: -.1, z: 2.5, angle: Math.PI, moving: false };
    this.tick = 0;
    this.elapsed = 0;
    this.score = 0;
    this.wallet = 0;
    this.till = 0;
    this.collected = 0;
    this.carry = 0;
    this.stock = 4;
    this.cooking = 0;
    this.flipped = false;
    this.served = 0;
    this.missed = 0;
    this.upgraded = 0;
    this.combo = 0;
    this.lastServe = -Infinity;
    this.arrivals = 0;
    this.nextArrival = 1.25;
    this.serviceCooldown = 0;
    this.upgradeHold = 0;
    this.staffClock = 0;
    this.staffCarry = 0;
    this.customers = [];
    this.events = [];
    this.reason = '';
    this.addCustomer();
  }

  start() {
    this.reset();
    this.phase = 'playing';
  }

  addCustomer() {
    const id = this.arrivals++;
    this.customers.push({
      id, left: this.level.sizes[id % this.level.sizes.length], patience: this.level.patience,
    });
  }

  emit(type, station, label = '', customer = null) {
    this.events.push({ type, station, label, customer });
  }

  flip() {
    if (!hasReached(this.player, 'grill') || this.flipped || this.cooking < .45) return false;
    this.flipped = true;
    this.cooking += .32;
    this.emit('flip', 'grill', 'SIZZLE!');
    return true;
  }

  pickup() {
    const amount = Math.min(this.stock, RULES.carry - this.carry);
    if (!hasReached(this.player, 'grill') || !amount) return false;
    this.stock -= amount;
    this.carry += amount;
    this.emit('pickup', 'grill', '+' + amount + ' BURGERS');
    return true;
  }

  serve(staff = false) {
    const customer = this.customers[0];
    const inventory = staff ? 'staffCarry' : 'carry';
    if (!customer || !this[inventory] || this.serviceCooldown > 0 || (!staff && !hasReached(this.player, 'serve'))) return false;
    this[inventory]--;
    customer.left--;
    this.serviceCooldown = this.upgraded >= 2 ? .19 : .31;
    this.till += RULES.price;
    this.score += 25;
    if (customer.left > 0) {
      this.emit('hand', 'serve');
      return true;
    }
    this.customers.shift();
    this.served++;
    this.combo = this.elapsed - this.lastServe <= RULES.comboWindow ? this.combo + 1 : 1;
    this.lastServe = this.elapsed;
    const tip = Math.min(this.combo - 1, 5) * 2 + (this.upgraded >= 3 ? 4 : 0);
    this.till += tip;
    this.score += 50 + tip * 5;
    this.emit('serve', 'serve', this.combo > 1 ? this.combo + '× COMBO' : 'ORDER UP!', customer.id);
    return true;
  }

  collect() {
    if (!this.till || !hasReached(this.player, 'cash')) return false;
    this.wallet += this.till;
    this.collected += this.till;
    this.emit('cash', 'cash', '+$' + this.till);
    this.till = 0;
    return true;
  }

  upgrade() {
    const item = UPGRADES[this.upgraded];
    if (!item || this.wallet < item.cost || !hasReached(this.player, 'upgrade')) return false;
    this.wallet -= item.cost;
    this.upgraded++;
    this.upgradeHold = 0;
    this.emit('upgrade', 'upgrade', item.title.toUpperCase());
    return true;
  }

  update(dt, input) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    const speed = RULES.speed * dt;
    this.player.moving = Math.hypot(input.x, input.z) > .05;
    if (this.player.moving) {
      this.player.x = clamp(this.player.x + input.x * speed, -FLOOR.x, FLOOR.x);
      this.player.z = clamp(this.player.z + input.z * speed, FLOOR.minZ, FLOOR.maxZ);
      this.player.angle = Math.atan2(input.x, input.z);
    }

    const limit = RULES.stock + (this.upgraded >= 2 ? 3 : 0);
    if (this.stock < limit) {
      this.cooking += dt * (this.upgraded >= 2 ? 1.3 : 1);
      if (this.cooking >= RULES.cook) {
        this.stock++;
        this.cooking -= RULES.cook;
        this.flipped = false;
      }
    }

    if (hasReached(this.player, 'grill')) {
      if (this.cooking >= .84) this.flip();
      this.pickup();
    }
    this.serviceCooldown -= dt;
    if (this.upgraded) {
      this.staffClock += dt;
      if (this.staffClock < 1.05 && this.staffCarry < 2 && this.stock > 0) {
        this.staffCarry++;
        this.stock--;
      }
      if (this.staffClock > 2.7 && this.staffClock < 4.1) this.serve(true);
      if (this.staffClock >= 5.6) this.staffClock -= 5.6;
    }
    this.serve();
    this.collect();

    const canUpgrade = UPGRADES[this.upgraded]?.cost <= this.wallet && hasReached(this.player, 'upgrade');
    this.upgradeHold = canUpgrade ? this.upgradeHold + dt : 0;
    if (this.upgradeHold >= .65) this.upgrade();

    this.nextArrival -= dt;
    const capacity = RULES.queue + (this.upgraded >= 3 ? 1 : 0);
    if (this.nextArrival <= 0 && this.customers.length < capacity) {
      this.addCustomer();
      this.nextArrival = this.level.interval;
    }
    // The lead order starts its patience clock at the counter.
    const first = this.customers[0];
    if (first) {
      first.patience -= dt;
      if (first.patience <= 0) {
        this.customers.shift();
        this.missed++;
        this.combo = 0;
        this.lastServe = -Infinity;
        this.emit('miss', 'serve', 'WALKOUT', first.id);
      }
    }

    if (this.served >= this.level.orders && this.collected > 0 && this.till === 0 && this.upgraded >= this.level.upgrades) {
      this.score += Math.ceil(Math.max(0, this.level.seconds - this.elapsed)) * 4;
      this.phase = 'victory';
    } else if (this.elapsed >= this.level.seconds || this.missed >= this.level.misses) {
      this.reason = this.missed >= this.level.misses ? 'Too many orders walked out.' : 'The shift clock ran out.';
      this.phase = 'gameover';
    }
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: detail + ': ' + error.message }; }
  };
  const open = (index = 0) => {
    const game = new Bistro(index);
    game.start();
    return game;
  };
  const at = (game, station) => Object.assign(game.player, { x: STATIONS[station].x, z: STATIONS[station].z });
  const still = { x: 0, z: 0 };
  return {
    stages: check('Ten stages escalate from a soft opening to a full house.', () =>
      LEVELS.length === 10 && LEVELS.every((level, index) => !index || level.orders > LEVELS[index - 1].orders)),
    movement: check('The live step moves the chef, clamps the floor and counts exactly one tick.', () => {
      const game = open();
      game.player.x = FLOOR.x - .01;
      game.update(.03, { x: 1, z: 0 });
      return game.player.x === FLOOR.x && game.tick === 1;
    }),
    cooking: check('A flip advances cooking and pickup transfers burgers without losing stock.', () => {
      const game = open();
      const blocked = !game.pickup();
      at(game, 'grill');
      game.cooking = .65;
      return blocked && game.flip() && !game.flip() && game.pickup() && game.carry === 4 && game.stock === 0;
    }),
    order: check('Serving and collecting move the payment from the till into the wallet.', () => {
      const game = open();
      at(game, 'serve');
      game.carry = 1;
      const served = game.serve();
      at(game, 'cash');
      return served && game.served === 1 && game.collect() && game.wallet === RULES.price && game.till === 0;
    }),
    expansion: check('Staff cost cash and can take stock and complete an order.', () => {
      const game = open(3);
      at(game, 'upgrade');
      game.wallet = UPGRADES[0].cost;
      for (let frame = 0; frame < 115; frame++) game.update(.025, still);
      game.staffClock = 3;
      game.update(.025, still);
      return game.upgraded === 1 && game.wallet === 0 && game.served === 1;
    }),
    pause: check('Paused and ready states keep the simulation clock and tick frozen.', () => {
      const game = new Bistro();
      game.update(.03, still);
      const idle = game.tick === 0;
      game.start();
      game.update(.03, still);
      game.phase = 'paused';
      game.update(.03, still);
      return idle && game.tick === 1 && game.elapsed === .03;
    }),
    outcomes: check('Cash-out completes the goal, while an unfinished timed-out shift is a loss.', () => {
      const game = open();
      game.served = game.level.orders;
      game.till = 12;
      game.update(.03, still);
      const waiting = game.phase === 'playing';
      at(game, 'cash');
      game.update(.03, still);
      const win = game.phase === 'victory';
      game.start();
      game.elapsed = game.level.seconds;
      game.update(.03, still);
      return waiting && win && game.phase === 'gameover';
    }),
  };
}
