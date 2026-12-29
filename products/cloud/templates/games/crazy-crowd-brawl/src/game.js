import { ARENA, RULES, STAGES, blockRadius } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const squad = (id, x, z, count) => ({ id, x, z, count, gained: 0, vx: 0, vz: 0, heading: 0, cooldown: 0, hop: 0 });
const radius = team => 0.8 + Math.sqrt(team.count) * 0.22;

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.player = squad('player', 0, 9.8, this.stage.crew);
    this.rivals = this.stage.rivals.map(([x, z, count], index) => squad(index, x, z, count));
    this.packs = this.stage.packs.map(([x, z, count], id) => ({ id, x, z, count }));
    this.events = [];
    this.tick = 0;
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.recruited = 0;
    this.defeated = 0;
    this.input = { x: 0, z: 0 };
  }

  steer(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const length = Math.max(1, Math.hypot(x, z));
    this.input = { x: x / length, z: z / length };
    return true;
  }

  move(team, x, z, speed, dt) {
    const easing = 1 - Math.exp(-10 * dt);
    team.vx += (x * speed - team.vx) * easing;
    team.vz += (z * speed - team.vz) * easing;
    if (Math.hypot(team.vx, team.vz) > 0.25) team.heading = Math.atan2(team.vx, team.vz);
    team.x += team.vx * dt;
    team.z += team.vz * dt;
    for (const [bx, bz, kind] of this.stage.blocks) {
      const dx = team.x - bx;
      const dz = team.z - bz;
      const distance = Math.hypot(dx, dz);
      const clearance = blockRadius(kind) + 0.45;
      if (distance >= clearance) continue;
      team.x = bx + (distance ? dx / distance : 1) * clearance;
      team.z = bz + (distance ? dz / distance : 0) * clearance;
    }
    team.x = clamp(team.x, 0.7 - ARENA.x, ARENA.x - 0.7);
    team.z = clamp(team.z, 0.7 - ARENA.z, ARENA.z - 0.7);
    team.cooldown = Math.max(0, team.cooldown - dt);
    team.hop = Math.max(0, team.hop - dt * 2.4);
  }

  rivalDirection(team) {
    const playerDistance = gap(team, this.player);
    const nearest = team.gained < RULES.rivalRecruitLimit ? this.packs.reduce((best, pack) =>
      this.availableToRival(pack) && (!best || gap(team, pack) < gap(team, best)) ? pack : best, null) : null;
    const patrol = { x: Math.sin(this.elapsed * 0.48 + team.id * 2.4) * 8,
      z: Math.cos(this.elapsed * 0.43 + team.id * 2.4) * 9 };
    const opening = this.elapsed < RULES.openingSeconds - this.level * 0.09;
    const pursues = !opening && team.count >= this.player.count && (playerDistance < 9 || !nearest);
    const flees = team.count + 2 < this.player.count && playerDistance < 4 && this.rivals.length > 1;
    const target = pursues || flees ? this.player : nearest || (this.rivals.length === 1 ? this.player : patrol);
    const sign = flees ? -1 : 1;
    let x = (target.x - team.x) * sign;
    let z = (target.z - team.z) * sign;
    const length = Math.max(1, Math.hypot(x, z));
    x /= length;
    z /= length;
    for (const [bx, bz, kind] of this.stage.blocks) {
      const aheadX = team.x + x * 2 - bx;
      const aheadZ = team.z + z * 2 - bz;
      if (Math.hypot(aheadX, aheadZ) > blockRadius(kind) + 0.7) continue;
      const side = x * aheadZ - z * aheadX < -0.1 ? -1 : 1;
      [x, z] = [x * 0.3 - z * side * 0.95, z * 0.3 + x * side * 0.95];
    }
    return { x, z };
  }

  availableToRival(pack) {
    return pack.count && (pack.z < 4 || this.elapsed >= RULES.homeRecruitDelay);
  }

  recruit(team) {
    const player = team === this.player;
    if (!player && this.elapsed < RULES.rivalRecruitDelay) return;
    for (const pack of this.packs) {
      const reach = RULES.recruitRadius + radius(team) * (player ? 0.78 : 0.42);
      if (!pack.count || gap(pack, team) > reach) continue;
      if (!player && !this.availableToRival(pack)) continue;
      const budget = player ? RULES.crowdLimit - team.count : RULES.rivalRecruitLimit - team.gained;
      const amount = Math.min(pack.count, budget);
      if (!amount) continue;
      team.count += amount;
      team.gained += amount;
      pack.count -= amount;
      team.hop = 0.65;
      if (!player) continue;
      this.recruited += amount;
      this.score += amount * RULES.recruitScore;
      this.events.push({ type: 'recruit', x: pack.x, z: pack.z, text: `+${amount} CREW` });
    }
  }

  clash(rival) {
    const player = this.player;
    const distance = gap(player, rival);
    if (player.cooldown || rival.cooldown || distance > radius(player) + radius(rival)) return;
    const x = distance ? (rival.x - player.x) / distance : 1;
    const z = distance ? (rival.z - player.z) / distance : 0;
    const impact = { x: (player.x + rival.x) / 2, z: (player.z + rival.z) / 2 };
    const difference = player.count - rival.count;
    const damage = Math.max(1, Math.ceil(Math.min(player.count, rival.count) * 0.29));
    player.count = Math.max(0, player.count - (difference > 0 ? Math.floor(damage / 3) : damage + Number(difference < 0)));
    rival.count = Math.max(0, rival.count - (difference < 0 ? Math.floor(damage / 3) : damage + Number(difference > 0)));
    for (const [team, sign] of [[player, -1], [rival, 1]]) {
      team.cooldown = RULES.clashCooldown;
      team.hop = 1;
      team.vx = x * sign * 19;
      team.vz = z * sign * 19;
    }
    let label = difference > 0 ? 'BAM!' : difference < 0 ? 'OUTNUMBERED!' : 'DEAD HEAT!';
    if (!rival.count && player.count) {
      this.defeated++;
      this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
      this.comboTime = RULES.comboWindow;
      this.score += RULES.clashScore * this.combo;
      player.count = Math.min(RULES.crowdLimit, player.count + 3);
      label = this.combo > 1 ? `×${this.combo} COMBO!` : 'SQUAD DOWN!';
    }
    this.events.push({ ...impact, type: difference >= 0 ? 'clash' : 'hit', text: label,
      color: rival.id, dx: x, dz: z, fly: Math.min(6, damage) });
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.move(this.player, this.input.x, this.input.z, RULES.playerSpeed, dt);
    this.recruit(this.player);
    for (const rival of this.rivals) {
      const { x, z } = this.rivalDirection(rival);
      this.move(rival, x, z, this.stage.speed, dt);
      this.recruit(rival);
      this.clash(rival);
      if (!this.player.count) break;
    }
    this.rivals = this.rivals.filter(team => team.count > 0);
    if (!this.player.count) this.phase = 'gameover';
    else if (!this.rivals.length) {
      this.phase = 'victory';
      this.score += 250 + this.player.count * 10;
    }
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new Game();
  game.load(0);
  game.steer(3, 4);
  game.step(1 / 60);
  const moved = game.tick === 1 && game.player.x > 0 && Math.hypot(game.input.x, game.input.z) <= 1;
  game.phase = 'paused';
  game.step(1 / 60);
  const paused = moved && game.tick === 1;
  game.load(0);
  Object.assign(game.player, { x: game.packs[0].x, z: game.packs[0].z });
  game.step(1 / 60);
  const recruited = game.recruited === 5 && game.packs[0].count === 0 && game.score === 125;
  game.load(0);
  game.player.count = 15;
  game.rivals = [squad(0, 0, 9, 1)];
  game.step(1 / 60);
  const won = game.phase === 'victory' && game.defeated === 1 && game.events[0]?.type === 'clash';
  game.load(STAGES.length - 1);
  game.player.count = 1;
  game.rivals = [squad(0, 0, 9, 12)];
  game.step(1 / 60);
  const lost = game.phase === 'gameover' && game.player.count === 0;
  game.load(0);
  const block = game.stage.blocks[0];
  Object.assign(game.player, { x: block[0], z: block[1] });
  game.move(game.player, 0, 0, 0, 1 / 60);
  return {
    stages: check(STAGES.length === 10 && STAGES.every(stage => stage.packs.length && stage.rivals.length),
      'Ten distinct stages have neutral recruits and rivals'),
    steeringAndPause: check(paused, 'Normalized steering moves the crew and a paused simulation keeps its tick'),
    recruitment: check(recruited, 'Recruiting a neutral group grows the crew and scores points'),
    knockoutAndWin: check(won, 'A larger crew knocks out the last rival and wins'),
    outnumberedLoss: check(lost, 'Losing the last fighter ends the round'),
    propCollision: check(game.player.x > block[0] + blockRadius(block[2]), 'Traffic props push crews outside their footprint'),
  };
}
