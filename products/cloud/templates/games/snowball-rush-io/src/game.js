import { LEVELS, PLAYER, RIVALS, TUNING, VIEW } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const TAU = Math.PI * 2;

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function rimFor(level) {
  return level.rim.map((size, index) => {
    const angle = index * TAU / VIEW.segments;
    return { x: Math.cos(angle) * level.rx * size, z: Math.sin(angle) * level.rz * size };
  });
}

// The visible ice lip and the collision boundary share the same polygon.
export function edgeRatio(x, z, rim) {
  let ratio = 0;
  const dx = x - VIEW.x;
  const dz = z - VIEW.z;
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i];
    const b = rim[(i + 1) % rim.length];
    ratio = Math.max(ratio, ((b.z - a.z) * dx - (b.x - a.x) * dz) / (a.x * b.z - a.z * b.x));
  }
  return ratio;
}

function actor(id, look, x, z, r) {
  return { id, look, x, z, r, vx: 0, vz: 0, facingX: 0, facingZ: -1, spin: 0,
    alive: true, stun: 0, cooldown: 0, credit: 0 };
}

export class SnowballGame {
  constructor(level = 0) {
    this.tick = 0;
    this.reset(level, 'title');
  }

  reset(index, phase = 'playing') {
    this.index = clamp(Math.trunc(index) || 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.rim = rimFor(this.level);
    this.phase = phase;
    this.result = null;
    this.time = 0;
    this.score = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.scale = 1;
    this.random = randomFrom(7151 + this.index * 103);
    this.events = [];
    this.shots = [];
    this.input = { x: 0, z: 0 };
    this.rocks = this.level.rocks.map(([x, z, r]) => ({ x: VIEW.x + x, z: VIEW.z + z, r }));
    this.player = actor('player-1', PLAYER, VIEW.x - 20, VIEW.z + 80, TUNING.launchRadius);
    this.actors = [this.player];
    for (let i = 0; i < this.level.rivals; i++) {
      const angle = Math.PI + i * Math.PI / (this.level.rivals - 1);
      this.actors.push(actor('rival-' + (i + 1), RIVALS[i],
        VIEW.x + Math.cos(angle) * this.level.rx * .61,
        VIEW.z + Math.sin(angle) * this.level.rz * .63 - 3,
        (this.index + i) * .45 + 13));
    }
    if (phase === 'title') {
      this.player.r = 31;
      this.actors.slice(1).forEach((rival, i) => { rival.r = 17 + i % 3 * 3; });
    }
    this.snow = Array.from({ length: this.level.snow }, () => this.newSnow());
  }

  newSnow() {
    let x;
    let z;
    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = this.random() * TAU;
      const radius = .9 * this.scale * Math.sqrt(this.random());
      x = VIEW.x + Math.cos(angle) * this.level.rx * radius;
      z = VIEW.z + Math.sin(angle) * this.level.rz * radius;
      if (edgeRatio(x, z, this.rim) < this.scale * .92 &&
        !this.rocks.some(rock => Math.hypot(x - rock.x, z - rock.z) < rock.r + 10)) break;
    }
    return { x, z, size: 2.5 + this.random() * 2.2, wait: 0 };
  }

  emit(type, body, detail = {}) {
    this.events.push({ type, x: body.x, z: body.z, color: body.look?.flair ?? PLAYER.flair, ...detail });
  }

  move(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const length = Math.max(1, Math.hypot(x, z));
    this.input = { x: x / length, z: z / length };
  }

  launch(body = this.player) {
    if (this.phase !== 'playing' || !body.alive || body.r < TUNING.launchRadius || body.cooldown > 0) return false;
    const direction = { x: body.facingX, z: body.facingZ };
    const radius = body.r;
    this.shots.push({
      owner: body, look: body.look, r: radius, spin: body.spin, hits: new Set(),
      x: body.x + direction.x * 7, z: body.z + direction.z * 7,
      vx: direction.x * TUNING.flightSpeed, vz: direction.z * TUNING.flightSpeed,
      life: TUNING.flightTime,
    });
    body.r = TUNING.baseRadius;
    body.cooldown = .45;
    this.emit('throw', body, { radius, player: body === this.player });
    return true;
  }

  steer(body, x, z, speed, dt) {
    const length = Math.hypot(x, z);
    const grip = Math.min(1, dt * TUNING.playerGrip) * (body.stun > 0 ? body === this.player ? .33 : .16 : 1);
    const drag = 1 - (body.r - TUNING.baseRadius) * .009;
    body.vx += (x * speed * drag - body.vx) * grip;
    body.vz += (z * speed * drag - body.vz) * grip;
    if (length > .12 && body.stun <= 0) {
      body.facingX = x / length;
      body.facingZ = z / length;
      body.r = Math.min(TUNING.maxRadius, body.r + Math.hypot(body.vx, body.vz) * TUNING.rollGrowth * dt * (body === this.player ? 1 : .7));
    }
  }

  steerRival(body, index, dt, live) {
    let target = this.player;
    let priority = Math.hypot(target.x - body.x, target.z - body.z) * (index === 1 ? .5 : .92);
    for (const candidate of live) {
      if (candidate === body || candidate === this.player) continue;
      const distance = Math.hypot(candidate.x - body.x, candidate.z - body.z);
      if (distance < priority) {
        target = candidate;
        priority = distance;
      }
    }
    const distance = Math.hypot(target.x - body.x, target.z - body.z);
    const angle = Math.atan2(target.z - body.z, target.x - body.x);
    const sizeTactic = body.r < target.r - 3 ? .94 : .27;
    const weave = Math.sin(this.time * 1.4 + index * 2.3) * sizeTactic;
    const edge = edgeRatio(body.x, body.z, this.rim) / this.scale;
    let x = Math.cos(angle + weave);
    let z = Math.sin(angle + weave);
    if (edge > .72) {
      const pull = (edge - .72) * 4;
      x -= (body.x - VIEW.x) / this.level.rx * pull;
      z -= (body.z - VIEW.z) / this.level.rz * pull;
    }
    const length = Math.max(1, Math.hypot(x, z));
    this.steer(body, x / length, z / length, this.level.speed, dt);
    if (this.index >= 2 && edge < .75 && distance > 85 && distance < 156 &&
      body.r > 21 && body.stun <= 0 && Math.abs(weave) < .23 &&
      Math.sin(this.time * 1.65 + index * 1.89) > .95) this.launch(body);
  }

  hit(a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const distance = Math.hypot(dx, dz);
    const reach = (a.r + b.r) * .79;
    if (distance >= reach) return;
    const nx = distance ? dx / distance : 1;
    const nz = distance ? dz / distance : 0;
    const intent = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    const aShare = b.r / (a.r + b.r);
    const bShare = 1 - aShare;
    a.x -= nx * (reach - distance) * aShare;
    a.z -= nz * (reach - distance) * aShare;
    b.x += nx * (reach - distance) * bShare;
    b.z += nz * (reach - distance) * bShare;
    if (intent < 13) return;
    const force = 35 + intent * 1.32;
    const aArmor = a === this.player ? .8 : 1;
    const bArmor = b === this.player ? .8 : 1;
    a.vx -= nx * force * aShare * aArmor;
    a.vz -= nz * force * aShare * aArmor;
    b.vx += nx * force * bShare * bArmor;
    b.vz += nz * force * bShare * bArmor;
    a.stun = Math.max(a.stun, aShare * .56);
    b.stun = Math.max(b.stun, bShare * .56);
    if (a === this.player) b.credit = Math.max(b.credit, 2.2);
    if (b === this.player) a.credit = Math.max(a.credit, 2.2);
    this.emit('hit', b, { strength: Math.min(1, force / 175), player: a === this.player || b === this.player });
  }

  rockBounce(body, rock) {
    const dx = body.x - rock.x;
    const dz = body.z - rock.z;
    const distance = Math.hypot(dx, dz);
    const reach = body.r * .72 + rock.r;
    if (distance >= reach) return false;
    const nx = distance ? dx / distance : 1;
    const nz = distance ? dz / distance : 0;
    body.x = rock.x + nx * reach;
    body.z = rock.z + nz * reach;
    const approach = body.vx * nx + body.vz * nz;
    if (approach < 0) {
      body.vx -= approach * nx * 1.45;
      body.vz -= approach * nz * 1.45;
      if (approach < -37) this.emit('hit', body, { strength: .3, player: body === this.player });
    }
    return true;
  }

  stepShots(dt, live) {
    for (const shot of this.shots) {
      shot.life -= dt;
      shot.x += shot.vx * dt;
      shot.z += shot.vz * dt;
      shot.spin += dt * 7;
      if (this.rocks.some(rock => this.rockBounce(shot, rock))) {
        shot.life = 0;
        continue;
      }
      for (const body of live) {
        if (body === shot.owner || shot.hits.has(body) || shot.life <= 0) continue;
        if (Math.hypot(shot.x - body.x, shot.z - body.z) > (shot.r + body.r) * .79) continue;
        shot.hits.add(body);
        const force = (140 + shot.r * 7 - body.r * 2) * (shot.owner === this.player ? 1.16 : .72);
        const speed = Math.hypot(shot.vx, shot.vz);
        body.vx += shot.vx / speed * force;
        body.vz += shot.vz / speed * force;
        body.stun = body === this.player ? .49 : .76;
        if (shot.owner === this.player) body.credit = 3;
        this.emit('hit', body, { strength: 1, player: shot.owner === this.player || body === this.player });
        shot.vx *= .72;
        shot.vz *= .72;
        shot.r *= .76;
        if (shot.r < 11) {
          shot.life = 0;
          this.emit('powder', shot);
        }
      }
      if (edgeRatio(shot.x, shot.z, this.rim) > this.scale + .045) {
        shot.life = 0;
        this.emit('powder', shot);
      }
    }
    this.shots = this.shots.filter(shot => shot.life > 0);
  }

  stepSnow(dt, live) {
    for (let i = 0; i < this.snow.length; i++) {
      const flake = this.snow[i];
      if (flake.wait > 0) {
        flake.wait -= dt;
        if (flake.wait <= 0) this.snow[i] = this.newSnow();
        continue;
      }
      if (edgeRatio(flake.x, flake.z, this.rim) > this.scale * .98) {
        this.snow[i] = this.newSnow();
        continue;
      }
      for (const body of live) {
        if (body.r >= TUNING.maxRadius || Math.hypot(body.x - flake.x, body.z - flake.z) > body.r * .74 + flake.size) continue;
        flake.wait = TUNING.respawnTime + this.random();
        body.r = Math.min(TUNING.maxRadius, body.r + TUNING.pickupGrowth);
        const player = body === this.player;
        if (player) this.score += 10;
        this.emit('snow', flake, { player, points: player ? 10 : 0 });
        break;
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, TUNING.maxStep);
    this.tick++;
    this.time += dt;
    const closing = clamp((this.time - this.level.seconds + 19) / 19, 0, 1);
    this.scale = 1 - (1 - this.level.shrink) * closing;
    if (this.comboTime > 0) this.comboTime -= dt;
    const live = this.actors.filter(body => body.alive);
    live.forEach(body => {
      body.stun = Math.max(0, body.stun - dt);
      body.credit = Math.max(0, body.credit - dt);
      body.cooldown = Math.max(0, body.cooldown - dt);
      if (body === this.player) this.steer(body, this.input.x, this.input.z, TUNING.playerSpeed, dt);
      else this.steerRival(body, this.actors.indexOf(body), dt, live);
      body.x += body.vx * dt;
      body.z += body.vz * dt;
      body.spin += Math.hypot(body.vx, body.vz) / body.r * dt * (body.vx < 0 ? -1 : 1);
      for (const rock of this.rocks) this.rockBounce(body, rock);
    });
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) this.hit(live[i], live[j]);
    }
    this.stepShots(dt, live);
    this.stepSnow(dt, live);
    for (const body of live) {
      if (edgeRatio(body.x, body.z, this.rim) <= this.scale + .017) continue;
      body.alive = false;
      let points = 0;
      if (body !== this.player && body.credit > 0) {
        this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
        this.comboTime = 3.6;
        points = this.combo * 150;
        this.score += points;
      }
      this.emit('fall', body, { player: body === this.player, points, combo: this.combo });
    }
    if (!this.player.alive || (this.time >= this.level.seconds && this.rivals > 0)) this.finish('loss');
    else if (this.rivals === 0) {
      this.score += Math.max(0, Math.ceil(this.level.seconds - this.time)) * 5;
      this.finish('win');
    }
  }

  finish(result) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
    this.emit(result, this.player, { player: true });
  }

  get rivals() {
    return this.actors.filter(body => body !== this.player && body.alive).length;
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, exercise) {
    try {
      checks[name] = { pass: Boolean(exercise()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  check('movement', 'Steering advances position and grows the rolling snowball.', () => {
    const game = new SnowballGame();
    game.reset(0);
    const { x, r } = game.player;
    game.move(1, 0);
    for (let i = 0; i < 20; i++) game.step(1 / 60);
    return game.player.x > x + 10 && game.player.r > r && game.tick === 20;
  });
  check('launch', 'A charged throw travels forward and spends the snowball.', () => {
    const game = new SnowballGame();
    game.reset(0);
    game.player.r = 27;
    game.player.facingX = 1;
    game.player.facingZ = 0;
    const fired = game.launch();
    game.step(1 / 60);
    return fired && game.shots[0].x > game.player.x + 10 && game.player.r === TUNING.baseRadius;
  });
  check('ringOut', 'A rival beyond the visible rim counts as a scored knockout.', () => {
    const game = new SnowballGame();
    game.reset(0);
    const rival = game.actors[1];
    rival.x = VIEW.x - game.level.rx - 12;
    rival.z = VIEW.z;
    rival.credit = 2;
    game.step(1 / 60);
    return !rival.alive && game.rivals === 2 && game.score >= 150;
  });
  check('roundOutcome', 'The last rival falling wins, and leaving the rink loses.', () => {
    const game = new SnowballGame();
    game.reset(0);
    game.actors.slice(1).forEach(rival => { rival.x = 0; });
    game.step(1 / 60);
    if (game.phase !== 'victory' || game.result !== 'win') return false;
    game.reset(0);
    game.player.x = 0;
    game.step(1 / 60);
    return game.phase === 'gameover' && game.result === 'loss';
  });
  check('pausedTick', 'Title and pause leave the simulation tick and clock unchanged.', () => {
    const game = new SnowballGame();
    game.step(1 / 60);
    if (game.tick !== 0) return false;
    game.reset(0);
    game.step(1 / 60);
    const time = game.time;
    game.phase = 'paused';
    game.step(1 / 60);
    return game.tick === 1 && game.time === time;
  });
  check('arenas', 'Ten arenas have valid collision outlines and reset match progress.', () => {
    const game = new SnowballGame();
    return LEVELS.length === 10 && LEVELS.every((level, index) => {
      game.score = 500;
      game.reset(index);
      return game.level === level && game.rivals === level.rivals && !game.score &&
        game.actors.every(body => edgeRatio(body.x, body.z, game.rim) < 1);
    });
  });
  return checks;
}
