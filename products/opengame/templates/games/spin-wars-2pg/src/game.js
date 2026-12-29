import { LEVELS, RULES } from './config.js';

const clamp = (value, max) => Math.min(max, Math.max(-max, value));
const spinner = (index) => ({
  index, x: 0, z: (index ? -1 : 1) * RULES.spawnDistance,
  vx: 0, vz: 0, dx: 0, dz: 0, angle: index, spin: RULES.maxSpin,
  cooldown: 0, burst: 0, edge: 0, hits: 0, combo: 0, comboLeft: 0,
});

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.select(0);
  }

  select(index) {
    this.index = ((index % LEVELS.length) + LEVELS.length) % LEVELS.length;
    this.level = LEVELS[this.index];
    this.phase = 'title';
    this.prepare();
  }

  prepare() {
    this.players = [spinner(0), spinner(1)];
    this.launch = RULES.launchTime;
    this.time = this.level.time;
    this.elapsed = 0;
    this.radius = this.level.radius;
    this.charge = 1.8;
    this.winner = null;
    this.reason = '';
    this.overtime = false;
    this.score = 0;
  }

  start() {
    this.prepare();
    this.phase = 'playing';
    this.emit({ type: 'launch' });
  }

  clearInput() {
    for (const player of this.players) {
      player.dx = 0;
      player.dz = 0;
    }
  }

  steer(index, x, z) {
    if (this.phase !== 'playing' || !this.players[index]) return false;
    const length = Math.max(1, Math.hypot(x, z));
    this.players[index].dx = x / length;
    this.players[index].dz = z / length;
    return true;
  }

  dash(index, x = 0, z = 0) {
    const player = this.players[index];
    if (this.phase !== 'playing' || this.launch > 0 || !player || player.cooldown > 0) return false;
    if (!x && !z) {
      const other = this.players[1 - index];
      x = other.x - player.x;
      z = other.z - player.z;
    }
    const length = Math.hypot(x, z) || 1;
    player.vx += x / length * RULES.boost;
    player.vz += z / length * RULES.boost;
    player.cooldown = RULES.boostCooldown;
    player.burst = 0.27;
    this.emit({ type: 'dash', player: index, x: player.x, z: player.z, vx: player.vx, vz: player.vz });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    if (this.launch > 0) {
      const prior = Math.ceil(this.launch - 1e-9);
      this.launch = Math.max(0, this.launch - dt);
      const next = Math.max(0, Math.ceil(this.launch - 1e-9));
      if (prior !== next) this.emit({ type: 'count', value: next });
      for (const player of this.players) player.angle += dt * 10;
      return;
    }

    this.elapsed += dt;
    this.time = Math.max(0, this.level.time - this.elapsed);
    this.radius = this.level.radius - this.level.shrink * Math.min(1, this.elapsed / this.level.time) ** 1.6;
    if (this.level.charge) this.charge = Math.max(0, this.charge - dt);

    for (const player of this.players) {
      this.move(player, dt);
      for (const bumper of this.level.bumpers) this.bounce(player, bumper);
    }
    if (this.level.charge && this.charge === 0) this.collectCharge();
    this.collide();
    if (this.players.some((player) => player.spin <= 0) || (!this.overtime && this.time === 0)) {
      const [cyan, ember] = this.players;
      if (Math.abs(cyan.spin - ember.spin) < 0.01) {
        this.overtime = true;
        for (const player of this.players) {
          const spawn = spinner(player.index);
          player.x = spawn.x;
          player.z = spawn.z;
          player.vx = player.vz = player.cooldown = player.burst = player.edge = 0;
          player.spin = 12;
        }
        this.emit({ type: 'overtime' });
      } else {
        this.winner = Number(ember.spin > cyan.spin);
        this.reason = this.time > 0 || this.overtime ? 'Last spinner standing' : 'Most spin at the buzzer';
        this.phase = this.winner === 0 ? 'victory' : 'gameover';
        if (this.winner === 0) this.score += 500;
        this.clearInput();
        const winner = this.players[this.winner];
        this.emit({ type: 'finish', player: this.winner, x: winner.x, z: winner.z });
      }
    }
  }

  collectCharge() {
    const [first, second] = this.players;
    const firstDistance = first.spin > 0 ? Math.hypot(first.x, first.z) : Infinity;
    const secondDistance = second.spin > 0 ? Math.hypot(second.x, second.z) : Infinity;
    if (Math.min(firstDistance, secondDistance) >= 27 || firstDistance === secondDistance) return;
    const player = firstDistance < secondDistance ? first : second;
    this.charge = this.level.charge;
    player.spin = Math.min(RULES.maxSpin, player.spin + 22);
    this.emit({ type: 'charge', x: 0, z: 0, player: player.index, label: '+22 SPIN' });
  }

  move(player, dt) {
    const { x, z } = player;
    const spin = Math.max(0, player.spin) / RULES.maxSpin;
    const distance = Math.hypot(x, z);
    const current = this.level.swirl / this.level.radius;
    const accel = RULES.acceleration * (0.76 + spin * 0.24);
    const drag = Math.exp(-RULES.drag * dt);
    player.vx = (player.vx + (player.dx * accel - z * current) * dt) * drag;
    player.vz = (player.vz + (player.dz * accel + x * current) * dt) * drag;
    const limit = RULES.speed + (player.burst > 0 ? RULES.boost : 0);
    const speed = Math.hypot(player.vx, player.vz);
    if (speed > limit) {
      player.vx *= limit / speed;
      player.vz *= limit / speed;
    }
    player.x += player.vx * dt;
    player.z += player.vz * dt;
    if (!this.overtime) player.spin -= dt * this.level.drain;
    player.angle += dt * (4 + spin * 17 + player.burst * 22);
    player.cooldown = Math.max(0, player.cooldown - dt);
    player.burst = Math.max(0, player.burst - dt);
    player.comboLeft = Math.max(0, player.comboLeft - dt);

    const rim = this.radius - RULES.radius * 0.64;
    const nextDistance = Math.hypot(player.x, player.z);
    if (nextDistance < rim - 8) player.edge = Math.max(0, player.edge - dt * 2.4);
    if (nextDistance <= rim) return;
    const nx = player.x / nextDistance;
    const nz = player.z / nextDistance;
    const outward = player.vx * nx + player.vz * nz;
    player.edge += dt;
    if (nextDistance > this.radius + 5 || outward > 310 || player.edge > 0.68) {
      player.spin = 0;
      this.emit({ type: 'ringout', x, z, player: player.index, label: 'RING OUT' });
      return;
    }
    player.x = nx * (rim - 0.1);
    player.z = nz * (rim - 0.1);
    if (outward < 0) return;
    player.vx -= nx * outward * 1.58;
    player.vz -= nz * outward * 1.58;
    player.spin -= outward * 0.045 + (distance > rim - 8 ? 0.6 : 0.2);
    if (outward > 28) this.emit({ type: 'rim', x, z, player: player.index });
  }

  bounce(player, [x, z, radius]) {
    const dx = player.x - x;
    const dz = player.z - z;
    const distance = Math.hypot(dx, dz);
    const gap = RULES.radius + radius;
    if (distance >= gap) return;
    const nx = distance ? dx / distance : 1;
    const nz = distance ? dz / distance : 0;
    player.x = x + nx * gap;
    player.z = z + nz * gap;
    const speed = player.vx * nx + player.vz * nz;
    if (speed >= 0) return;
    player.vx -= nx * speed * 1.78;
    player.vz -= nz * speed * 1.78;
    if (speed < -40) this.emit({ type: 'rim', x: x + nx * radius, z: z + nz * radius, player: player.index });
  }

  collide() {
    const [first, second] = this.players;
    const dx = second.x - first.x;
    const dz = second.z - first.z;
    const distance = Math.hypot(dx, dz);
    const width = RULES.radius * 2;
    if (distance >= width) return;
    const nx = distance ? dx / distance : 0;
    const nz = distance ? dz / distance : -1;
    const separation = (width - distance) / 2 + 0.01;
    first.x -= nx * separation;
    first.z -= nz * separation;
    second.x += nx * separation;
    second.z += nz * separation;
    const firstPower = first.vx * nx + first.vz * nz;
    const secondPower = -second.vx * nx - second.vz * nz;
    const approach = firstPower + secondPower;
    if (approach <= 0) return;
    const force = approach * (1 + RULES.rebound) / 2;
    first.vx -= nx * force;
    first.vz -= nz * force;
    second.vx += nx * force;
    second.vz += nz * force;
    if (approach < 30) return;
    const attacker = firstPower >= secondPower ? first : second;
    const defender = attacker === first ? second : first;
    const amount = Math.round(Math.min(32, 4 + approach * 0.057) * this.level.impact);
    const x = (first.x + second.x) / 2;
    const z = (first.z + second.z) / 2;
    if (Math.abs(firstPower - secondPower) < 18) {
      first.spin -= amount;
      second.spin -= amount;
      this.emit({ type: 'hit', player: attacker.index, x, z, force: approach, label: 'CLASH' });
      return;
    }
    defender.spin -= amount;
    attacker.spin -= amount * 0.2;
    attacker.hits += 1;
    attacker.combo = attacker.comboLeft > 0 ? attacker.combo + 1 : 1;
    attacker.comboLeft = RULES.comboTime;
    const points = amount * 5 * attacker.combo;
    if (attacker.index === 0) this.score += points;
    this.emit({
      type: 'hit', player: attacker.index, x, z,
      force: approach, label: attacker.combo > 1 ? `${attacker.combo}× COMBO` : `+${points}`,
    });
  }
}
