import { CLUBS, LEVELS, RIVALS, SHOTS, SWING, WORLD } from './config.js';

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const mix = (a, b, amount) => a + (b - a) * amount;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const angleTo = (a, b) => Math.atan2(b.z - a.z, b.x - a.x);
export const ellipse = (x, z, cx, cz, rx, rz) => ((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2;
const point = (x, z) => ({ x, z });
const MAX_CLUB = CLUBS.length - 1;

export function landBounds(hole, x) {
  const { route } = hole;
  const [firstX, firstZ, firstWidth] = route[0];
  const [lastX, lastZ, lastWidth] = route.at(-1);
  if (x < firstX || x > lastX) {
    const first = x < firstX;
    const center = first ? firstZ : lastZ;
    const width = first ? firstWidth : lastWidth;
    const cap = Math.abs(x - (first ? firstX : lastX)) / 57;
    return { center, width: cap < 1 ? width * Math.sqrt(1 - cap ** 2) : 0 };
  }
  const next = route.findIndex(node => node[0] >= x);
  if (next === 0) return { center: firstZ, width: firstWidth };
  const [ax, az, aw] = route[next - 1];
  const [bx, bz, bw] = route[next];
  const t = (x - ax) / (bx - ax);
  const smooth = t * t * (3 - 2 * t);
  return { center: mix(az, bz, smooth), width: mix(aw, bw, smooth) };
}

export function terrain(hole, x, z) {
  const { center, width } = landBounds(hole, x);
  if (!width || Math.abs(z - center) >= width ||
      hole.inlets.some(([ix, w, slant]) => Math.abs(x - ix - (z - 400) * slant) < w / 2)) return 'water';
  if (ellipse(x, z, hole.pin.x - 12, hole.pin.z, 66, 43) < 1) return 'green';
  if (hole.bunkers.some(bunker => ellipse(x, z, ...bunker) < 1)) return 'sand';
  if (Math.abs(z - center) > width * .78) return 'rough';
  return 'fairway';
}

export function shotPlan(hole, ball, angle, club, style, power, clean = true) {
  const putt = club.loft === 0;
  const lie = terrain(hole, ball.x, ball.z);
  const lieFactor = putt ? (lie === 'green' || lie === 'fairway' ? 1 : .7)
    : lie === 'sand' ? (club === CLUBS[3] ? .85 : .56) : lie === 'rough' ? .82 : 1;
  const strength = clamp(power, .055, 1);
  const range = club.range * strength * lieFactor * (putt ? 1 : style.range) * (clean ? 1 : .94);
  const carry = range * (1 - club.roll);
  const drift = putt ? 0 : Math.min(1, strength * club.loft / 78);
  const bend = putt ? 0 : style.bend * range * .16;
  return {
    ball, angle, range, carry, drift, bend, wind: hole.wind, putt,
    height: club.loft * (putt ? 0 : style.loft) * (.52 + strength * .48),
    flight: putt ? 0 : .58 + strength * .65,
    roll: putt ? .43 + strength * .68 : .45,
  };
}

export function shotPoint(plan, time) {
  const { ball, angle, range, carry, drift, bend, wind, height, flight, roll } = plan;
  const air = flight > 0 && time < flight;
  const t = flight ? clamp(time / flight, 0, 1) : 0;
  const r = clamp((time - flight) / roll, 0, 1);
  const along = air ? carry * t : carry + (range - carry) * (1 - (1 - r) ** 2);
  const cross = bend * (t ** 2 - .30 * Math.sin(t * Math.PI));
  return {
    x: ball.x + Math.cos(angle) * along - Math.sin(angle) * cross + wind[0] * drift * t ** 2,
    z: ball.z + Math.sin(angle) * along + Math.cos(angle) * cross + wind[1] * drift * t ** 2,
    h: air ? Math.sin(t * Math.PI) * height : 0,
  };
}

export function medal(strokes, par) {
  const relative = strokes - par;
  if (strokes === 1) return 'Hole in one';
  if (relative <= -2) return 'Eagle';
  if (relative === -1) return 'Birdie';
  if (relative === 0) return 'Par';
  if (relative === 1) return 'Bogey';
  if (relative === 2) return 'Double bogey';
  return '+' + relative;
}

function nearCup(a, b, pin, radius) {
  const x = b.x - a.x;
  const z = b.z - a.z;
  const fraction = clamp(((pin.x - a.x) * x + (pin.z - a.z) * z) / (x * x + z * z || 1), 0, 1);
  return Math.hypot(a.x + fraction * x - pin.x, a.z + fraction * z - pin.z) <= radius;
}

export class GolfGame {
  phase = 'title';
  mode = 'tour';
  selected = 0;
  tick = 0;
  events = [];
  preview = false;
  score = 0;
  card = [];

  constructor() { this.load(0); }

  get hole() { return LEVELS[this.level]; }
  get lie() { return terrain(this.hole, this.ball.x, this.ball.z); }
  get gold() { return this.guidePower; }
  get charging() { return this.meter !== null; }
  get canSwing() { return this.phase === 'playing' && !this.motion && !this.complete; }

  load(index) {
    this.level = index;
    this.ball = { ...this.hole.tee, h: 0 };
    this.strokes = 0;
    this.cleanStreak = 0;
    this.penalties = 0;
    this.motion = null;
    this.complete = false;
    this.preview = false;
    this.meter = null;
    this.rivalTime = 0;
    this.hint = '';
    this.events.length = 0;
    this.setGuide();
    this.angle = this.guideAngle;
  }

  choose(index) {
    if (this.phase !== 'title' || !Number.isFinite(index)) return false;
    this.selected = clamp(Math.trunc(index), 0, LEVELS.length - 1);
    if (this.selected !== 0) this.mode = 'practice';
    this.load(this.selected);
    return true;
  }

  start() {
    this.events.length = 0;
    this.card = [];
    this.score = 0;
    this.tick = 0;
    this.load(this.mode === 'tour' ? 0 : this.selected);
    this.phase = 'playing';
    this.emit('tee');
    return true;
  }

  setGuide() {
    const { ball, hole } = this;
    const toPin = distance(ball, hole.pin);
    const puttFactor = this.lie === 'rough' || this.lie === 'sand' ? .7 : 1;
    this.style = 0;
    if (toPin <= 114 * puttFactor) {
      this.club = MAX_CLUB;
      this.guideAngle = angleTo(ball, hole.pin);
      this.guidePower = clamp(toPin / (CLUBS[MAX_CLUB].range * puttFactor), .055, .97);
      return;
    }

    // Pick a safe landing area close to the pin with the smallest practical club.
    const target = { x: hole.pin.x - Math.sign(hole.pin.x - ball.x) * 25, z: hole.pin.z };
    const angle = angleTo(ball, target);
    let best = { cost: Infinity, angle, power: .76, club: 0 };
    for (let club = 0; club < MAX_CLUB; club++) {
      for (const offset of [0, -.12, .12, -.25, .25, -.41, .41, -.60, .60, -.85, .85]) {
        for (const power of [.76, .65, .89, .52, .97, .38]) {
          const aim = angle + offset;
          const plan = shotPlan(hole, ball, aim, CLUBS[club], SHOTS[0], power);
          const landing = shotPoint(plan, plan.flight);
          const end = shotPoint(plan, plan.flight + plan.roll);
          const landingLie = terrain(hole, landing.x, landing.z);
          const endLie = terrain(hole, end.x, end.z);
          if (landingLie === 'water' || endLie === 'water') continue;
          const penalty = endLie === 'sand' ? 55 : endLie === 'rough' ? 40 : 0;
          const cost = distance(end, target) + penalty + Math.abs(power - .76) * 75 + club * -.8;
          if (cost < best.cost) best = { cost, angle: aim, power, club };
        }
      }
    }
    this.club = best.club;
    this.guideAngle = best.angle;
    this.guidePower = best.power;
  }

  plan(power = this.gold, clean = true) {
    return shotPlan(this.hole, this.ball, this.angle, CLUBS[this.club], SHOTS[this.style], power, clean);
  }

  setClub(delta) {
    if (!this.canSwing || this.charging) return false;
    this.club = (this.club + Math.sign(delta) + CLUBS.length) % CLUBS.length;
    const max = shotPlan(this.hole, this.ball, this.angle, CLUBS[this.club], SHOTS[0], 1).range;
    this.guidePower = this.club === MAX_CLUB ? clamp(distance(this.ball, this.hole.pin) / max, .055, .97) : .76;
    this.emit('select');
    return true;
  }

  emit(type, detail = {}) { this.events.push({ type, ...detail }); }

  charge() {
    if (!this.canSwing || this.charging) return false;
    this.meter = 0;
    this.meterTime = 0;
    this.emit('charge');
    return true;
  }

  swing(power = this.meter) {
    if (!this.canSwing || !Number.isFinite(power)) return false;
    const clean = Math.abs(power - this.gold) <= SWING.goldWidth;
    this.meter = null;
    this.strokes++;
    this.rivalTime = 0;
    this.cleanStreak = clean ? this.cleanStreak + 1 : 0;
    this.motion = { plan: this.plan(power, clean), elapsed: 0, landed: false };
    this.emit('swing', { ...this.ball, clean, streak: this.cleanStreak, power, putt: this.motion.plan.putt });
    return true;
  }

  finish(pickedUp = false) {
    this.motion = null;
    this.complete = true;
    const strokes = this.strokes;
    this.card.push({ level: this.level, strokes, pickedUp });
    this.score = this.card.reduce((sum, row) => sum + row.strokes - LEVELS[row.level].par, 0);
    this.emit('hole', { ...this.hole.pin, text: pickedUp ? 'Picked up' : medal(strokes, this.hole.par), pickedUp });
  }

  advance() {
    if (this.phase !== 'playing' || !this.complete) return false;
    if (this.mode === 'tour' && this.level < LEVELS.length - 1) {
      this.load(this.level + 1);
      this.emit('tee');
      return true;
    }
    const rivalBest = Math.min(...RIVALS.map((_, i) => this.rivalScore(i)));
    const won = this.mode === 'practice' ? this.score <= 0 : this.score <= rivalBest;
    this.phase = won ? 'victory' : 'gameover';
    this.emit(won ? 'victory' : 'result');
    return true;
  }

  rivalScore(index) {
    return this.card.reduce((sum, row) => sum + RIVALS[index].strokes[row.level] - LEVELS[row.level].par, 0);
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.rivalTime += dt;
    if (this.charging) {
      this.meterTime += dt;
      const cycle = this.meterTime % (SWING.rise + SWING.fall);
      this.meter = cycle <= SWING.rise ? cycle / SWING.rise : 1 - (cycle - SWING.rise) / SWING.fall;
    }
    if (!this.motion) return;

    const motion = this.motion;
    if (motion.drop !== undefined) {
      motion.drop -= dt;
      if (motion.drop <= 0) {
        this.ball = { ...motion.plan.ball, h: 0 };
        this.settle('Penalty drop · hit again');
      }
      return;
    }

    const { plan } = motion;
    motion.elapsed += dt;
    const next = shotPoint(plan, motion.elapsed);
    if (motion.elapsed >= plan.flight) {
      const landing = !motion.landed && !plan.putt ? shotPoint(plan, plan.flight) : next;
      const lie = terrain(this.hole, landing.x, landing.z);
      if (lie === 'water') {
        this.ball = { ...landing, h: 0 };
        this.strokes++;
        this.penalties++;
        this.cleanStreak = 0;
        motion.drop = .82;
        this.hint = 'Water hazard · +1 stroke';
        this.emit('splash', this.ball);
        return;
      }
      if (!motion.landed && !plan.putt) this.emit('land', { ...landing, lie });
      motion.landed = true;
      const slow = motion.elapsed - plan.flight >= plan.roll * .76;
      if ((plan.putt || slow) && nearCup(this.ball, next, this.hole.pin, plan.putt ? 8 : 5)) {
        this.ball = { ...this.hole.pin, h: 0 };
        this.finish();
        return;
      }
      if (motion.elapsed >= plan.flight + plan.roll || (!plan.putt && lie === 'sand')) {
        this.ball = { ...landing, h: 0 };
        this.settle(lie === 'sand' ? 'Bunker · use a wedge' : '');
        return;
      }
    }
    this.ball = next;
  }

  settle(hint) {
    this.motion = null;
    if (this.strokes >= this.hole.par + SWING.maxOverPar) {
      this.finish(true);
      return;
    }
    this.setGuide();
    this.angle = this.guideAngle;
    this.hint = hint;
  }

  action(input) {
    const data = typeof input === 'string' ? { action: input } : input ?? {};
    const { action } = data;
    if (action === 'stage') return this.choose(data.level - 1);
    if (action === 'mode' && this.phase === 'title' && ['tour', 'practice'].includes(data.mode)) {
      this.mode = data.mode;
      if (data.mode === 'tour') this.choose(0);
      return true;
    }
    if ((action === 'start' && this.phase === 'title') || action === 'restart') return this.start();
    if (action === 'menu') {
      this.phase = 'title';
      this.load(this.selected);
      return true;
    }
    if (action === 'next_level') return this.advance();
    if (action === 'pause' && this.phase === 'playing') {
      this.meter = null;
      this.preview = false;
      this.phase = 'paused';
      return true;
    }
    if (action === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (action === 'preview' && this.phase === 'playing') {
      this.preview = data.active === undefined ? !this.preview : Boolean(data.active);
      return true;
    }
    if (!this.canSwing) return false;
    if (action === 'aim') {
      if (Number.isFinite(data.angle)) this.angle = data.angle % (2 * Math.PI);
      else if (Number.isFinite(data.x) && Number.isFinite(data.z)) this.angle = angleTo(this.ball, data);
      else return false;
      return true;
    }
    if (action === 'club_next' || action === 'club_prev') return this.setClub(action === 'club_next' ? 1 : -1);
    if (action === 'shot_type' && !this.charging && this.club !== MAX_CLUB) {
      this.style = (this.style + 1) % SHOTS.length;
      this.emit('select');
      return true;
    }
    if (action === 'charge' || action === 'swing_start') return this.charge();
    if (action === 'cancel_swing') { this.meter = null; return true; }
    if (action === 'release' || action === 'swing_release') return this.swing();
    if (action === 'swing' || action === 'shoot') return this.swing(data.power ?? this.meter ?? this.gold);
    return false;
  }
}
