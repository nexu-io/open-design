import { STAGES, TABLE } from './config.js';

const { width, height, puckRadius, malletRadius, step } = TABLE;
const center = width / 2;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function body(x, y) {
  return { x, y, vx: 0, vy: 0 };
}

function move(mallet, x, y, speed) {
  const dx = x - mallet.x;
  const dy = y - mallet.y;
  const distance = Math.hypot(dx, dy);
  const fraction = distance ? Math.min(1, speed * step / distance) : 0;
  mallet.vx = dx * fraction / step;
  mallet.vy = dy * fraction / step;
  mallet.x += mallet.vx * step;
  mallet.y += mallet.vy * step;
}

export class HockeyGame {
  constructor() {
    this.level = 0;
    this.phase = 'title';
    this.reset();
  }

  get stage() { return STAGES[this.level]; }

  reset() {
    this.player = body(center, height - 91);
    this.rival = body(center, 91);
    this.puck = body(center, height / 2);
    this.aim = { x: this.player.x, y: this.player.y };
    this.cpuAim = { x: this.rival.x, y: this.rival.y };
    this.score = 0;
    this.rivalScore = 0;
    this.saves = 0;
    this.streak = 0;
    this.rally = 0;
    this.tick = 0;
    this.time = 0;
    this.accumulator = 0;
    this.serve = TABLE.serveDelay;
    this.serveSide = 1;
    this.rethink = 0;
    this.puckAnchor = { x: center, y: height / 2, age: 0 };
    this.lastHit = '';
    this.events = [];
    this.lastImpact = {};
  }

  choose(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false;
    this.level = index;
    this.phase = 'title';
    this.reset();
    return true;
  }

  start() {
    this.reset();
    this.phase = 'playing';
  }

  aimAt(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.aim.x = clamp(x, malletRadius + 3, width - malletRadius - 3);
    this.aim.y = clamp(y, height / 2 + malletRadius + 1, height - malletRadius - 3);
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, .04);
    while (this.accumulator >= step && this.phase === 'playing') {
      this.accumulator -= step;
      this.tick++;
      this.time += step;
      this.simulate();
    }
  }

  steerRival() {
    const puck = this.puck;
    const stage = this.stage;
    this.rethink -= step;
    if (this.rethink <= 0) {
      this.rethink = stage.reaction;
      const error = Math.sin(this.time * 2.9 + this.level) * stage.error;
      let x = center + (puck.x - center) * .30 + error;
      let y = 65;
      if (!this.serve && puck.y < height / 2 + 28 && puck.vy < -140) {
        const advance = Math.max(0, (puck.y - y) / -puck.vy);
        const span = width - 2 * puckRadius;
        const travel = puck.x - puckRadius + puck.vx * Math.min(advance, .85);
        const wrap = ((travel % (span * 2)) + span * 2) % (span * 2);
        x = puckRadius + Math.min(wrap, span * 2 - wrap) + error;
      } else if (!this.serve && puck.y < stage.reach + 36 && puck.vy > -140) {
        x = puck.x + (puck.x - this.player.x) * .12 + error * .35;
        y = puck.y + 18;
      }
      this.cpuAim.x = clamp(x, malletRadius + 3, width - malletRadius - 3);
      this.cpuAim.y = clamp(y, malletRadius + 3, stage.reach);
    }
    move(this.rival, this.cpuAim.x, this.cpuAim.y, stage.speed);
  }

  simulate() {
    const puck = this.puck;
    move(this.player, this.aim.x, this.aim.y, TABLE.playerSpeed);
    this.steerRival();

    if (this.serve > 0) {
      this.serve = Math.max(0, this.serve - step);
      if (!this.serve) {
        puck.vx = (this.score + this.rivalScore) % 2 ? 81 : -81;
        puck.vy = 238 * this.serveSide;
        this.events.push({ type: 'serve', x: puck.x, y: puck.y });
      }
      return;
    }

    const drag = 1 - TABLE.drag * step;
    puck.vx *= drag;
    puck.vy *= drag;
    puck.x += puck.vx * step;
    puck.y += puck.vy * step;

    this.strike(this.player, 'player');
    this.strike(this.rival, 'rival');
    this.keepInBounds();
    if (this.serve || this.phase !== 'playing') return;

    const anchor = this.puckAnchor;
    if (Math.hypot(puck.x - anchor.x, puck.y - anchor.y) > 20) {
      this.puckAnchor = { x: puck.x, y: puck.y, age: 0 };
    } else {
      anchor.age += step;
      if (anchor.age > 1.65) this.faceoff(puck.y < height / 2 ? 1 : -1);
    }
  }

  impact(id, event) {
    if (this.time - (this.lastImpact[id] ?? -1) < .04) return;
    this.lastImpact[id] = this.time;
    this.events.push(event);
  }

  strike(mallet, side) {
    const puck = this.puck;
    const dx = puck.x - mallet.x;
    const dy = puck.y - mallet.y;
    const distance = Math.hypot(dx, dy);
    const radius = malletRadius + puckRadius;
    if (distance >= radius) return;
    const nx = distance > 0 ? dx / distance : 0;
    const ny = distance > 0 ? dy / distance : side === 'player' ? -1 : 1;
    puck.x = mallet.x + nx * (radius + .1);
    puck.y = mallet.y + ny * (radius + .1);
    const approach = (mallet.vx - puck.vx) * nx + (mallet.vy - puck.vy) * ny;
    if (approach <= 0) return;
    const impulse = Math.max(105, approach * 1.89);
    puck.vx += impulse * nx;
    puck.vy += impulse * ny;
    const speed = Math.hypot(puck.vx, puck.vy);
    if (speed > TABLE.maxPuckSpeed) {
      puck.vx *= TABLE.maxPuckSpeed / speed;
      puck.vy *= TABLE.maxPuckSpeed / speed;
    }
    if (side === 'player' && this.lastHit === 'rival' && ny < -.2 && mallet.y > height * .72) this.saves++;
    if (this.lastHit !== side) this.rally++;
    this.lastHit = side;
    this.impact(side, { type: 'hit', side, x: puck.x, y: puck.y, power: Math.min(1, speed / TABLE.maxPuckSpeed) });
  }

  keepInBounds() {
    const puck = this.puck;
    const inGoal = Math.abs(puck.x - center) < this.stage.goal / 2 - puckRadius;
    if (inGoal && (puck.y < -puckRadius || puck.y > height + puckRadius)) {
      this.goal(puck.y < 0 ? 'player' : 'rival');
      return;
    }
    this.reflect('x', 'vx', puckRadius, width - puckRadius);
    if (!inGoal) this.reflect('y', 'vy', puckRadius, height - puckRadius);
  }

  reflect(axis, velocity, min, max) {
    const puck = this.puck;
    const next = clamp(puck[axis], min, max);
    if (next === puck[axis]) return;
    const direction = next === min ? 1 : -1;
    puck[axis] = next;
    if (puck[velocity] * direction >= 0) return;
    this.impact('rail', { type: 'rail', x: puck.x, y: puck.y, power: Math.min(1, Math.abs(puck[velocity]) / TABLE.maxPuckSpeed) });
    puck[velocity] *= -TABLE.railBounce;
  }

  goal(side) {
    const isPlayer = side === 'player';
    if (isPlayer) this.score++;
    else this.rivalScore++;
    this.streak = isPlayer ? this.streak + 1 : 0;
    this.events.push({
      type: 'goal', side, x: this.puck.x, y: isPlayer ? 0 : height,
      streak: this.streak, rally: this.rally,
    });
    if (this.score >= this.stage.target || this.rivalScore >= this.stage.target) {
      this.phase = isPlayer ? 'victory' : 'gameover';
      return;
    }
    this.faceoff(isPlayer ? -1 : 1);
  }

  faceoff(side) {
    this.serveSide = side;
    this.puck = body(center, height / 2);
    this.serve = TABLE.serveDelay;
    this.puckAnchor = { x: center, y: height / 2, age: 0 };
    this.rally = 0;
    this.lastHit = '';
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    let pass = false;
    try { pass = Boolean(test(new HockeyGame())); }
    catch (error) { detail = String(error); }
    results[name] = { pass, detail };
  }

  check('stageProgression', 'Ten arenas escalate in speed and narrow the goal.', () =>
    STAGES.length === 10 && STAGES.slice(1).every((stage, i) =>
      stage.speed > STAGES[i].speed && stage.goal < STAGES[i].goal && stage.target >= STAGES[i].target));

  check('liveClock', 'Simulation steps advance only during play.', game => {
    game.update(.02);
    const ready = game.tick === 0;
    game.start();
    game.update(.02);
    const playing = game.tick;
    game.phase = 'paused';
    game.update(.02);
    return ready && playing > 0 && game.tick === playing;
  });

  check('playerBounds', 'Input moves the mallet and holds it inside the player half.', game => {
    game.start();
    game.aimAt(-500, 0);
    for (let i = 0; i < 15; i++) game.update(.03);
    return game.player.x === malletRadius + 3 && game.player.y === height / 2 + malletRadius + 1;
  });

  check('malletStrike', 'A moving mallet drives the puck away at a capped speed.', game => {
    game.start();
    Object.assign(game.player, { y: 410, vy: -850 });
    Object.assign(game.puck, { y: 380, vy: 180 });
    game.strike(game.player, 'player');
    return game.puck.vy < 0 && Math.hypot(game.puck.vx, game.puck.vy) <= TABLE.maxPuckSpeed
      && game.events[0]?.type === 'hit';
  });

  check('railAndPin', 'End rails reflect the puck, and a puck pinned in the corner restarts at center.', game => {
    game.start();
    Object.assign(game.puck, { x: 30, y: 3, vy: -430 });
    game.keepInBounds();
    const bounced = game.puck.y === puckRadius && game.puck.vy > 0;
    game.serve = 0;
    game.aimAt(width, height);
    game.update(.025);
    Object.assign(game.puck, { x: width - puckRadius, y: height - puckRadius, vx: 0, vy: 0 });
    for (let i = 0; i < 65; i++) game.update(.03);
    return bounced && game.serve > 0 && game.puck.x === center && game.score === 0 && game.rivalScore === 0;
  });

  check('goalsAndServe', 'Either end scores once and restarts play from the center.', game => {
    game.start();
    game.puck.y = -puckRadius - 1;
    game.keepInBounds();
    const served = game.puck.y === height / 2 && game.serve > 0;
    game.puck.y = height + puckRadius + 1;
    game.keepInBounds();
    return served && game.score === 1 && game.rivalScore === 1 && game.streak === 0;
  });

  check('matchResults', 'Both match outcomes resolve at the target and restart cleanly.', game => {
    game.start();
    game.score = game.stage.target - 1;
    game.goal('player');
    const won = game.phase === 'victory';
    game.start();
    game.rivalScore = game.stage.target - 1;
    game.goal('rival');
    const lost = game.phase === 'gameover';
    game.start();
    return won && lost && game.phase === 'playing' && game.score === 0 && game.rivalScore === 0;
  });

  return results;
}
