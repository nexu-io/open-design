import { LEVELS, RIDE, clamp } from './config.js';

export function groundAt(level, x) {
  const { segments } = level;
  const part = segments.find(s => x < s.x + s.width) ?? segments.at(-1);
  const t = clamp((x - part.x) / part.width, 0, 1);
  const ease = part.gap ? t : t * t * (3 - 2 * t);
  return {
    y: part.y + part.rise * ease,
    slope: part.gap ? 0 : part.rise * 6 * t * (1 - t) / part.width,
    solid: !part.gap,
  };
}

function supportAt(level, x) {
  const front = groundAt(level, x + RIDE.axle / 2);
  const rear = groundAt(level, x - RIDE.axle / 2);
  const center = groundAt(level, x);
  if (rear.solid && front.solid && center.solid) {
    return { y: (front.y + rear.y) / 2 - RIDE.wheel, angle: Math.atan2(front.y - rear.y, RIDE.axle) };
  }
  const contact = rear.solid ? rear : front;
  if (!contact.solid) return null;
  const offset = rear.solid ? 1 : -1;
  return { y: contact.y + contact.slope * offset * RIDE.axle / 2 - RIDE.wheel, angle: Math.atan(contact.slope) };
}

export function createRide() {
  let level = LEVELS[0];
  let state;
  const events = [];

  function reset(index = level.index, phase = 'playing') {
    level = LEVELS[clamp(index, 0, LEVELS.length - 1)];
    state = {
      phase, x: RIDE.start, y: -RIDE.wheel, speed: RIDE.coastSpeed, vy: 0, angle: 0,
      grounded: true, pedal: false, lean: 0, tick: 0, time: 0, distance: 0,
      spin: 0, airtime: 0, score: 0, combo: 0, comboTime: 0, coins: new Set(),
    };
    events.length = 0;
  }

  function award(points, label) {
    state.combo++;
    state.comboTime = 2.5;
    const earned = points * Math.min(5, state.combo);
    state.score += earned;
    events.push({ kind: label, value: earned, combo: state.combo, x: state.x, y: state.y - 37 });
  }

  function hop() {
    if (!state.grounded) return false;
    state.grounded = false;
    state.vy = -RIDE.hopSpeed;
    state.airtime = 0;
    events.push({ kind: 'hop', x: state.x, y: state.y });
    return true;
  }

  function act(action) {
    const { type, value } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'select_level':
        if (state.phase !== 'title' || !Number.isInteger(value) || !LEVELS[value]) return false;
        reset(value, 'title');
        return true;
      case 'start':
        if (state.phase !== 'title') return false;
        reset();
        return true;
      case 'restart': reset(); return true;
      case 'title': reset(level.index, 'title'); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        state.pedal = false;
        state.lean = 0;
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'victory' || level.index === LEVELS.length - 1) return false;
        reset(level.index + 1);
        return true;
    }
    if (state.phase !== 'playing') return false;
    switch (type) {
      case 'pedal': state.pedal = value !== false; return true;
      case 'lean':
        if (!Number.isFinite(value)) return false;
        state.lean = clamp(value, -1, 1);
        return true;
      case 'hop': return hop();
      default: return false;
    }
  }

  function finish(phase) {
    state.phase = phase;
    if (phase === 'victory') state.score += 500;
    events.push({ kind: phase, x: state.x, y: state.y });
  }

  function integrate(dt) {
    const s = state;
    const previousY = s.y;
    const before = supportAt(level, s.x);
    s.time += dt;
    s.comboTime = Math.max(0, s.comboTime - dt);
    if (!s.comboTime) s.combo = 0;
    const resistance = (s.speed - RIDE.coastSpeed) * 1.12;
    const slopeForce = s.grounded ? (before?.angle ?? 0) * 205 : 0;
    s.speed = clamp(s.speed + ((s.pedal ? RIDE.pedal : 0) + slopeForce - resistance) * dt, 108, RIDE.topSpeed);
    const travel = s.speed * dt;
    s.x += travel;
    s.distance += travel;
    s.spin += travel / RIDE.wheel;
    const support = supportAt(level, s.x);
    const airborne = !s.grounded || !support;
    if (airborne) {
      if (s.grounded) {
        s.grounded = false;
        s.vy = Math.sin(before?.angle ?? 0) * s.speed - 94;
        s.airtime = 0;
        events.push({ kind: 'hop', x: s.x, y: s.y });
      }
      s.airtime += dt;
      s.vy += RIDE.gravity * dt;
      s.y += s.vy * dt;
      const landing = supportAt(level, s.x + s.speed * .24);
      const target = (landing?.angle ?? .08) + s.lean * 1.46;
      s.angle += (target - s.angle) * Math.min(1, dt * 4.8);
      if (support && s.vy > 0 && s.y >= support.y) {
        if (previousY > support.y + 20 || Math.abs(s.angle - support.angle) > RIDE.crashAngle) {
          finish('gameover');
          return;
        }
        s.grounded = true;
        if (s.airtime >= .33) award(s.airtime > .65 ? 160 : 80, 'airtime');
        events.push({ kind: 'land', x: s.x, y: support.y, force: s.vy });
      }
    }
    if (s.grounded) {
      s.y = support.y;
      s.vy = 0;
      s.angle += (support.angle + s.lean * .25 - s.angle) * Math.min(1, dt * 16);
    }
    if (s.y > groundAt(level, s.x).y + RIDE.gapDepth) {
      finish('gameover');
      return;
    }
    level.coins.forEach((coin, index) => {
      if (!s.coins.has(index) && Math.hypot(coin.x - s.x, coin.y - s.y + 22) < 34) {
        s.coins.add(index);
        award(50, 'coin');
      }
    });
    if (s.x >= level.finish) finish('victory');
  }

  function step(dt) {
    if (state.phase !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;
    const duration = Math.min(dt, .05);
    const slices = Math.ceil(duration / RIDE.maxStep);
    state.tick++;
    for (let i = 0; i < slices && state.phase === 'playing'; i++) integrate(duration / slices);
  }

  reset(0, 'title');
  return { act, step, events, get state() { return state; }, get level() { return level; } };
}

export function runSelfTests() {
  const ride = createRide();
  const checks = {};
  function check(name, pass, detail) { checks[name] = { pass: Boolean(pass), detail }; }
  check('ready', ride.state.phase === 'title' && ride.state.tick === 0 && LEVELS.length === 10,
    'A fresh ride starts at the stage selector.');
  ride.act('start');
  ride.act('pedal');
  const origin = ride.state.x;
  for (let i = 0; i < 30; i++) ride.step(1 / 60);
  check('pedal', ride.state.x > origin + 100 && ride.state.speed > RIDE.coastSpeed && ride.state.tick === 30,
    'Pedaling moves the live rider and advances one tick per step.');
  ride.act('pause');
  ride.step(1 / 60);
  check('pause', ride.state.tick === 30 && ride.act('resume') && !ride.state.pedal,
    'Pause freezes simulation and clears held input.');
  ride.act('restart');
  ride.act('hop');
  ride.act({ type: 'lean', value: -1 });
  for (let i = 0; i < 10; i++) ride.step(1 / 60);
  check('air_control', !ride.state.grounded && ride.state.y < -45 && ride.state.angle < -.3,
    'Hop lifts the bike and lean rotates it in flight.');
  for (let i = 0; i < 90 && ride.state.phase === 'playing'; i++) ride.step(1 / 60);
  check('crash', ride.state.phase === 'gameover' && ride.act('restart') && ride.state.tick === 0,
    'A steep landing crashes, and retry opens a fresh run.');
  ride.act('pedal');
  for (let i = 0; i < 600 && ride.state.phase === 'playing'; i++) ride.step(1 / 60);
  check('finish', ride.state.phase === 'victory' && ride.state.score > 500,
    'Finishing banks points from pickups and the finish bonus.');
  check('advance', ride.act('next_level') && ride.level.index === 1 && ride.state.score === 0,
    'Next stage resets run stats and changes the course.');
  return checks;
}
