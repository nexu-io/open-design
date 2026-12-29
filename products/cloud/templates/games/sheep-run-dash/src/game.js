import { LEVELS, OBSTACLES, PHYSICS, VIEW } from './config.js';

export function buildTrail(level) {
  let distance = 0;
  const hazards = [];
  const pickups = [];
  for (const [gap, obstacle, route] of level.beats) {
    distance += gap;
    hazards.push({ ...OBSTACLES[obstacle], x: distance, cleared: false });
    const pattern = {
      g: [[-160, 23], [-124, 23], [-88, 30]],
      a: [[-72, 52], [-36, 81], [0, 92]],
      d: [[-100, 71], [-50, 126], [4, 156], [54, 115]],
    };
    for (const [offset, z] of pattern[route]) {
      pickups.push({ x: distance + offset, z, taken: false });
    }
  }
  return { hazards, pickups, finish: distance + 310 };
}

export class Dash {
  constructor() {
    this.tick = 0;
    this.reset(0, 'ready');
  }

  reset(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    Object.assign(this, buildTrail(this.level));
    this.phase = phase;
    this.x = 0;
    this.z = 0;
    this.vz = 0;
    this.airTime = 0;
    this.jumps = 0;
    this.score = 0;
    this.clovers = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.events = [];
  }

  jump() {
    if (this.phase !== 'playing' || this.jumps >= 2 || (this.jumps && this.airTime < PHYSICS.airDelay)) return false;
    this.vz = this.jumps ? PHYSICS.airSpeed : PHYSICS.jumpSpeed;
    this.jumps += 1;
    this.airTime = 0;
    this.events.push({ type: 'jump', air: this.jumps === 2, z: this.z });
    return true;
  }

  hazardX(hazard) {
    const arrival = hazard.x / this.level.speed;
    return hazard.x + Math.max(-52, Math.min(52, (arrival - this.elapsed) * hazard.rate));
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.elapsed += dt;
    this.x = Math.min(this.finish, this.x + this.level.speed * dt);
    if (this.jumps) {
      this.airTime += dt;
      this.vz -= PHYSICS.gravity * dt;
      this.z += this.vz * dt;
      if (this.z <= 0 && this.vz <= 0) {
        this.z = this.vz = this.jumps = 0;
        this.events.push({ type: 'land' });
      }
    }

    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;

    for (const hazard of this.hazards) {
      if (hazard.cleared) continue;
      const delta = this.hazardX(hazard) - this.x;
      const reach = hazard.width / 2 + PHYSICS.bodyHalf;
      if (Math.abs(delta) < reach && this.z < hazard.height - 5) {
        this.phase = 'loss';
        this.events.push({ type: 'hit', kind: hazard.kind, z: this.z });
        return;
      }
      if (delta <= -reach) {
        hazard.cleared = true;
        this.score += PHYSICS.clearPoints;
      }
    }

    for (const clover of this.pickups) {
      if (clover.taken || Math.abs(clover.x - this.x) > 24 || Math.abs(clover.z - (this.z + 23)) > 26) continue;
      clover.taken = true;
      this.clovers += 1;
      this.combo += 1;
      this.comboTime = PHYSICS.comboWindow;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = PHYSICS.cloverPoints * Math.min(4, Math.ceil(this.combo / 3));
      this.score += points;
      this.events.push({ type: 'clover', x: VIEW.runnerX + clover.x - this.x, z: clover.z, points, combo: this.combo });
    }

    if (this.x >= this.finish) {
      this.phase = 'win';
      this.score += PHYSICS.finishPoints;
      this.events.push({ type: 'finish', z: this.z });
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const fresh = (index = 0) => {
    const dash = new Dash();
    dash.reset(index);
    return dash;
  };
  const step = (dash, count) => {
    for (let i = 0; i < count; i += 1) dash.advance(PHYSICS.step);
  };
  check('trailDesign', 'Ten distinct, faster trails with hazards and pickups inside their finish lines.', () =>
    LEVELS.length === 10 && new Set(LEVELS.map(level => level.name)).size === 10 &&
    LEVELS.every((level, index) => {
      const { hazards, pickups, finish } = buildTrail(level);
      return (!index || level.speed > LEVELS[index - 1].speed) && hazards.length >= 7 &&
        pickups.every(item => item.x > 0 && item.x < finish);
    }));
  check('doubleJump', 'Two jumps clear the high rail; landing restores the jump count.', () => {
    const dash = fresh();
    const first = dash.jump();
    step(dash, 40);
    const second = dash.jump();
    step(dash, 34);
    const high = dash.z > OBSTACLES.t.height && !dash.jump();
    step(dash, 78);
    return first && second && high && dash.z === 0 && dash.jump();
  });
  check('cloverPickup', 'A clover scores and increments the combo exactly once.', () => {
    const dash = fresh();
    dash.pickups = [{ x: 5, z: 23, taken: false }];
    step(dash, 8);
    return dash.clovers === 1 && dash.score === PHYSICS.cloverPoints && dash.combo === 1;
  });
  check('obstacleCollision', 'A grounded fence collision ends the run.', () => {
    const dash = fresh();
    step(dash, 320);
    return dash.phase === 'loss' && dash.events.at(-1).type === 'hit';
  });
  check('finishBonus', 'The finish awards its bonus once and freezes the run.', () => {
    const dash = fresh();
    dash.x = dash.finish - 1;
    dash.hazards = [];
    dash.pickups = [];
    step(dash, 8);
    return dash.phase === 'win' && dash.score === PHYSICS.finishPoints && dash.tick === 1;
  });
  check('pauseAndReset', 'Paused runs freeze position and ticks; reset clears the score and run state.', () => {
    const dash = fresh();
    step(dash, 8);
    const { x, tick } = dash;
    dash.phase = 'paused';
    step(dash, 20);
    const frozen = dash.x === x && dash.tick === tick && !dash.jump();
    dash.score = 100;
    dash.reset(3, 'ready');
    return frozen && dash.index === 3 && dash.x === 0 && dash.score === 0 && dash.phase === 'ready';
  });
  return checks;
}
