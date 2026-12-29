import { RULES, STAGES } from './config.js';

export function buildCourse(index) {
  let distance = 0;
  const objects = [];
  const stage = STAGES[index];
  const roofs = stage.roofs.map(([length, gap, marks]) => {
    const start = distance;
    const end = start + length;
    for (const mark of marks.split(' ')) {
      const [offset, lane, kind] = mark.split('/');
      const x = Number(lane) * RULES.laneWidth;
      const z = start + Number(offset);
      objects.push({ x, z, origin: z, kind, active: true, launched: false });
    }
    distance = end + gap;
    return { start, end };
  });
  return { roofs, objects, finish: distance - 3 };
}

export class Run {
  constructor(index = 0) { this.reset(index); }

  reset(index = this.index, phase = 'title') {
    this.index = index;
    this.stage = STAGES[index];
    this.course = buildCourse(index);
    this.phase = phase;
    this.player = { x: 0, y: 0, z: 2, vy: 0, lane: 0, grounded: true, airUsed: false };
    this.roof = 0;
    this.coyote = RULES.coyoteTime;
    this.buffer = 0;
    this.dash = 0;
    this.dashWait = 0;
    this.throwWait = 0;
    this.stars = [];
    this.events = [];
    this.tick = 0;
    this.time = 0;
    this.bonus = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTime = 0;
    this.jade = 0;
    this.defeated = 0;
    this.reason = '';
  }

  get score() { return Math.floor(Math.max(0, this.player.z - 2) * 7) + this.bonus; }
  get progress() { return Math.min(1, (this.player.z - 2) / (this.course.finish - 2)); }

  event(type, extra = {}) {
    const { x, y, z } = this.player;
    this.events.push({ type, x, y, z, ...extra });
  }

  reward(type, base, extra) {
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 3.5;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const value = base * Math.min(5, this.combo);
    this.bonus += value;
    this.event(type, { value, ...extra });
  }

  jump() {
    const p = this.player;
    if (p.grounded || this.coyote > 0) {
      p.vy = RULES.jumpSpeed;
      this.coyote = 0;
    } else if (!p.airUsed && p.y > -1.6) {
      p.airUsed = true;
      p.vy = RULES.airJumpSpeed;
    } else {
      return;
    }
    p.grounded = false;
    this.buffer = 0;
    this.event(p.airUsed ? 'double' : 'jump');
  }

  action(type) {
    if (this.phase !== 'playing') return false;
    const p = this.player;
    switch (type) {
      case 'jump':
        this.buffer = RULES.jumpBuffer;
        this.jump();
        return true;
      case 'left':
      case 'right':
        p.lane = Math.max(-1, Math.min(1, p.lane + (type === 'left' ? -1 : 1)));
        return true;
      case 'dash':
        if (this.dashWait > 0) return false;
        this.dash = RULES.dashTime;
        this.dashWait = RULES.dashCooldown;
        if (!p.grounded) p.vy = Math.max(p.vy, 0.5);
        this.event('dash');
        return true;
      case 'throw':
        if (this.throwWait > 0) return false;
        this.throwWait = RULES.throwCooldown;
        this.stars.push({ x: p.x, y: p.y + 0.9, z: p.z + 0.75, age: 0 });
        this.event('throw');
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    const p = this.player;
    const previousZ = p.z;
    this.tick++;
    this.time += dt;
    this.dash = Math.max(0, this.dash - dt);
    this.dashWait = Math.max(0, this.dashWait - dt);
    this.throwWait = Math.max(0, this.throwWait - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;

    p.x += (p.lane * RULES.laneWidth - p.x) * Math.min(1, dt * 16);
    p.z += (this.stage.speed + (this.dash > 0 ? RULES.dashBoost : 0)) * dt;
    const roof = this.course.roofs.findIndex(({ start, end }) => p.z >= start && p.z <= end);
    if (p.grounded && roof === -1) p.grounded = false;
    this.coyote = p.grounded ? RULES.coyoteTime : Math.max(0, this.coyote - dt);

    if (!p.grounded) {
      const previousY = p.y;
      p.vy -= RULES.gravity * dt * (this.dash > 0 ? 0.35 : 1);
      p.y += p.vy * dt;
      if (roof !== -1 && p.vy <= 0 && previousY >= 0 && p.y <= 0) {
        p.y = p.vy = 0;
        p.grounded = true;
        p.airUsed = false;
        if (roof > this.roof) this.reward('vault', 80);
        else this.event('land');
        this.roof = roof;
      }
    }
    if (this.buffer > 0) {
      this.buffer = Math.max(0, this.buffer - dt);
      if (p.grounded && this.buffer > 0) this.jump();
    }
    if (p.y < RULES.fallLimit) {
      this.end('gameover', 'You missed the landing.');
      return;
    }

    this.updateObjects(dt, previousZ);
    if (this.phase === 'playing' && p.z >= this.course.finish) {
      this.bonus += 500;
      this.end('victory', 'The rooftops are yours.');
    }
  }

  updateObjects(dt, previousZ) {
    const p = this.player;
    const objects = this.course.objects;
    for (const object of objects) {
      if (!object.active || object.origin - p.z > 40) continue;
      if (object.kind === 'b' && !object.launched && object.z - p.z < 8.2) {
        object.launched = true;
        this.event('warning', { x: object.x, y: 0.55, z: object.z });
      }
      object.previousZ = object.z;
      if (object.kind === 'b' && object.launched) object.z -= 7 * dt;
    }
    for (const star of this.stars) {
      const start = star.z;
      star.z += RULES.starSpeed * dt;
      star.age += dt;
      for (const object of objects) {
        if (!object.active || !['n', 'b'].includes(object.kind)) continue;
        const height = object.kind === 'b' ? 0.6 : 0.9;
        if (Math.abs(star.x - object.x) > 0.62 || Math.abs(star.y - height) > 0.64) continue;
        if (start <= (object.previousZ ?? object.z) + 0.65 && star.z >= object.z - 0.65) {
          object.active = false;
          star.age = 2;
          this.defeated++;
          this.reward('hit', 120, { x: object.x, y: height, z: object.z });
          break;
        }
      }
    }
    this.stars = this.stars.filter(star => star.age < 0.85);
    for (const object of objects) {
      if (!object.active || Math.abs(object.x - p.x) > 0.64) continue;
      if (p.z < object.z - 0.62 || previousZ > (object.previousZ ?? object.z) + 0.62) continue;
      if (object.kind === 'j') {
        if (p.y < -0.42 || p.y > 1.48) continue;
        object.active = false;
        this.jade++;
        this.reward('jade', 50, { x: object.x, y: 0.86, z: object.z });
      } else if (p.y >= -0.55 && p.y < (object.kind === 'n' ? 1.22 : 0.72)) {
        if (this.dash > 0 && object.kind !== 's') {
          object.active = false;
          this.reward('dodge', 90, { x: object.x, y: 0.62, z: object.z });
        } else {
          this.end('gameover', object.kind === 's' ? 'The roof spikes caught you.' : 'A rooftop ambush stopped the run.');
          break;
        }
      }
    }
  }

  end(phase, reason) {
    this.phase = phase;
    this.reason = reason;
    this.event(phase);
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: detail + ' · ' + error.message }; }
  };
  const start = () => {
    const run = new Run();
    run.reset(0, 'playing');
    return run;
  };
  return {
    courses: check('Ten escalating courses have connected roof order and a finish on the last roof.', () =>
      STAGES.length === 10 && STAGES.every((stage, index) => {
        const { roofs, objects, finish } = buildCourse(index);
        return (!index || stage.speed > STAGES[index - 1].speed) &&
          roofs.every((roof, i) => roof.start < roof.end && (!i || roof.start > roofs[i - 1].end)) &&
          objects.every(item => roofs.some(roof => item.z > roof.start && item.z < roof.end)) &&
          finish > roofs.at(-1).start && finish < roofs.at(-1).end;
      })),
    jumping: check('A ground jump and one air jump are allowed before landing.', () => {
      const run = start();
      run.action('jump');
      run.step(1 / 60);
      run.action('jump');
      const velocity = run.player.vy;
      run.action('jump');
      return run.player.airUsed && velocity === RULES.airJumpSpeed &&
        run.events.map(event => event.type).join(',') === 'jump,double';
    }),
    movement: check('Dodging clamps lanes, dashing gains distance, and its cooldown blocks a repeat.', () => {
      const run = start();
      run.action('left');
      run.action('left');
      run.action('dash');
      const locked = !run.action('dash');
      run.step(1 / 60);
      return locked && run.player.lane === -1 && run.player.x < 0 &&
        run.player.z > 2 + run.stage.speed / 60;
    }),
    projectiles: check('A shuriken clears a sentry and updates score.', () => {
      const run = start();
      const sentry = { x: 0, z: 6, origin: 6, kind: 'n', active: true };
      run.course.objects = [sentry];
      run.action('throw');
      for (let i = 0; i < 12; i++) run.step(1 / 60);
      return !sentry.active && run.defeated === 1 && run.bonus === 120;
    }),
    combo: check('Successive actions multiply bonus points until the combo expires.', () => {
      const run = start();
      run.reward('jade', 50);
      run.reward('vault', 80);
      return run.combo === 2 && run.bestCombo === 2 && run.bonus === 210;
    }),
    terminal: check('A fall loses and the final gate wins.', () => {
      const lost = start();
      lost.player.y = -5;
      lost.player.grounded = false;
      lost.step(1 / 60);
      const won = start();
      won.player.z = won.course.finish - 0.02;
      won.step(1 / 60);
      return lost.phase === 'gameover' && won.phase === 'victory';
    }),
    clock: check('Only playing steps advance the tick and restart clears the run.', () => {
      const run = start();
      run.step(1 / 60);
      run.phase = 'paused';
      run.step(1 / 60);
      const count = run.tick;
      run.reset();
      return count === 1 && run.tick === 0 && run.phase === 'title' && run.score === 0;
    }),
  };
}
