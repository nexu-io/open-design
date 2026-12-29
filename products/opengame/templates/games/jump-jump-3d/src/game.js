import { JUMP, LEVELS, makeCourse } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distanceAt = power => JUMP.minDistance + power * (JUMP.maxDistance - JUMP.minDistance);
export const powerAt = distance => (distance - JUMP.minDistance) / (JUMP.maxDistance - JUMP.minDistance);

export class JumpGame {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = clamp(Number.isFinite(level) ? Math.trunc(level) : this.level ?? 0, 0, LEVELS.length - 1);
    this.pads = makeCourse(this.level);
    this.player = { x: 0, y: 0, z: 0, yaw: 0 };
    this.phase = phase;
    this.motion = 'idle';
    this.index = this.score = this.combo = this.bestCombo = this.perfects = this.power = this.elapsed = 0;
    this.events = [];
    this.aimAtNext();
    return true;
  }

  aimAtNext() {
    const next = this.pads[this.index + 1];
    if (next) this.player.yaw = Math.atan2(next.x - this.player.x, next.z - this.player.z);
  }

  get targetPower() {
    const next = this.pads[this.index + 1];
    return next ? clamp(powerAt(Math.hypot(next.x - this.player.x, next.z - this.player.z)), 0, 1) : 0;
  }

  act(action) {
    const { type, level } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start': return this.reset(level);
      case 'restart': return this.reset();
      case 'next_level': return this.level + 1 < LEVELS.length && this.reset(this.level + 1);
      case 'select_level': return this.phase === 'title' && this.reset(level, 'title');
      case 'title': return this.reset(this.level, 'title');
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.act('cancel_charge');
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'charge':
        if (this.phase !== 'playing' || this.motion !== 'idle') return false;
        this.motion = 'charging';
        this.power = 0;
        this.events.push({ type: 'charge' });
        return true;
      case 'cancel_charge':
        if (this.motion !== 'charging') return false;
        this.motion = 'idle';
        this.power = 0;
        this.events.push({ type: 'cancel' });
        return true;
      case 'jump':
      case 'release':
        if (this.phase !== 'playing' || this.motion !== 'charging') return false;
        this.launch();
        return true;
      default: return false;
    }
  }

  launch() {
    const { x, y, z, yaw } = this.player;
    const distance = distanceAt(this.power);
    this.flight = {
      x, y, z, dx: Math.sin(yaw) * distance, dz: Math.cos(yaw) * distance,
      toY: this.pads[this.index + 1].y, time: 0,
      duration: JUMP.shortFlight + (JUMP.longFlight - JUMP.shortFlight) * this.power,
      height: JUMP.arcHeight + .85 * this.power,
    };
    this.motion = 'airborne';
    this.events.push({ type: 'launch', power: this.power, x, y, z });
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    if (this.motion === 'charging') this.power = clamp(this.power + dt / JUMP.chargeTime, 0, 1);
    if (this.motion === 'airborne') this.advanceFlight(dt);
    else if (this.motion === 'falling') this.advanceFall(dt);
  }

  advanceFlight(dt) {
    const flight = this.flight;
    const progress = Math.min((flight.time += dt) / flight.duration, 1);
    this.player.x = flight.x + flight.dx * progress;
    this.player.z = flight.z + flight.dz * progress;
    this.player.y = flight.y + (flight.toY - flight.y) * progress + 4 * flight.height * progress * (1 - progress);
    if (progress === 1) this.resolveLanding();
  }

  resolveLanding() {
    const pad = this.pads[this.index + 1];
    const dx = this.player.x - pad.x;
    const dz = this.player.z - pad.z;
    if (Math.max(Math.abs(dx), Math.abs(dz)) > pad.size / 2) {
      this.motion = 'falling';
      this.fall = { ...this.player, time: 0 };
      this.events.push({ type: 'miss', ...this.player });
      return;
    }

    const perfect = Math.hypot(dx, dz) <= pad.size * LEVELS[this.level].precision / 2;
    this.combo = perfect ? this.combo + 1 : 0;
    this.perfects += Number(perfect);
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const multiplier = perfect ? Math.min(this.combo + 1, JUMP.comboLimit) : 1;
    const points = JUMP.landingPoints * multiplier;
    this.score += points;
    this.index++;
    this.motion = 'idle';
    this.power = 0;
    this.events.push({ type: 'land', ...this.player, perfect, points, multiplier });
    if (this.index === this.pads.length - 1) {
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
    } else {
      this.aimAtNext();
    }
  }

  advanceFall(dt) {
    const t = Math.min(this.fall.time += dt, JUMP.fallTime);
    this.player.y = this.fall.y - t * (2 + 9 * t);
    this.player.x = this.fall.x + this.flight.dx * .48 * t;
    this.player.z = this.fall.z + this.flight.dz * .48 * t;
    if (t === JUMP.fallTime) {
      this.phase = 'gameover';
      this.events.push({ type: 'gameover' });
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player.x, z: this.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, combo: this.combo,
      bestCombo: this.bestCombo, perfects: this.perfects, landings: this.index,
      goal: this.pads.length - 1, power: this.power, elapsed: this.elapsed,
    };
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, verify) => {
    try {
      results[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const jump = (game, power = game.targetPower) => {
    game.act('charge');
    game.step(power * JUMP.chargeTime);
    game.act('release');
    for (let frame = 0; frame < 120 && ['airborne', 'falling'].includes(game.motion); frame++) {
      if (game.phase !== 'playing') break;
      game.step(1 / 60);
    }
  };

  check('ready bridge', 'Starts ready with a connected player and read-only statistics.', () => {
    const game = new JumpGame();
    const state = game.getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected &&
      game.getStats().tick === 0 && game.getStats().tick === 0 && !game.act('charge');
  });

  check('bounded charge', 'A held charge caps at full power and can be canceled.', () => {
    const game = new JumpGame();
    game.act('start');
    game.act('charge');
    game.step(3);
    return game.power === 1 && game.act('cancel_charge') && game.power === 0 && game.motion === 'idle';
  });

  check('center combo', 'Two center landings award double then triple points.', () => {
    const game = new JumpGame();
    game.act('start');
    jump(game);
    jump(game);
    return game.index === 2 && game.score === 500 && game.combo === 2 && game.perfects === 2;
  });

  check('edge recovery', 'A safe edge landing resets the combo and the next jump aims from that spot.', () => {
    const game = new JumpGame();
    game.act('start');
    jump(game);
    jump(game, game.targetPower + powerAt(1.55));
    const recovered = game.index === 2 && game.combo === 0 && game.score === 300;
    jump(game);
    return recovered && game.combo === 1 && game.index === 3;
  });

  check('miss and retry', 'An undershot jump falls out and a retry restores the launch pad.', () => {
    const game = new JumpGame();
    game.act('start');
    jump(game, 0);
    const lost = game.getState().result === 'loss' && game.player.y < 0;
    return lost && game.act('restart') && game.player.z === 0 && game.getState().phase === 'playing';
  });

  check('pause and resume', 'Pausing cancels held input and freezes the live tick.', () => {
    const game = new JumpGame();
    game.act('start');
    game.act('charge');
    game.step(.1);
    game.act('pause');
    game.step(.2);
    const frozen = game.tick === 1 && game.motion === 'idle' && game.getState().phase === 'paused';
    game.act('resume');
    game.step(.1);
    return frozen && game.tick === 2;
  });

  check('all stages', 'Every authored course is reachable and completes with a win.', () => {
    const game = new JumpGame();
    game.act('start');
    for (let level = 0; level < LEVELS.length; level++) {
      for (let pad = 1; pad < game.pads.length; pad++) jump(game);
      if (game.getState().result !== 'win' || game.perfects !== game.pads.length - 1) return false;
      if (level + 1 < LEVELS.length && !game.act('next_level')) return false;
    }
    return !game.act('next_level');
  });
  return results;
}
