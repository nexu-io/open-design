import { DIRECTIONS, LOT, ROAD, RULES, VIEW } from './config.js';
import { box, clamp, label, line } from './draw.js';
import { occupiedCells } from './game.js';
import { drawPlaza } from './plaza.js';
import { carPose, drawCar } from './vehicles.js';

const TURN_RADIUS = 26;
const TURN_LENGTH = TURN_RADIUS * Math.PI / 2;
const IMPACT = .13;
const BUMP_END = .42;

function exitFlight(car, pose, heading) {
  const direction = DIRECTIONS[heading];
  const side = DIRECTIONS[(heading + 1) % 4];
  const axis = direction.x ? 'x' : 'y';
  const straight = Math.abs(ROAD[direction.name] - pose[axis]) - TURN_RADIUS;
  const outbound = (side.x > 0 ? VIEW.width - pose.x : side.x < 0 ? pose.x :
    side.y > 0 ? VIEW.height - pose.y : pose.y) + pose.cell * car.length / 2 - TURN_RADIUS + 6;
  const distance = straight + TURN_LENGTH + outbound;
  return { car, pose, direction, side, straight, distance, age: 0, duration: .53 + distance / 1530 };
}

function flightPose(flight) {
  const { pose, direction, side, straight, distance, age, duration } = flight;
  const t = clamp(age / duration);
  const step = distance * t * (.13 + .87 * t);
  const angle = Math.min(Math.PI / 2, Math.max(0, (step - straight) / TURN_RADIUS));
  const forward = Math.min(step, straight) + TURN_RADIUS * Math.sin(angle);
  const lateral = TURN_RADIUS * (1 - Math.cos(angle)) + Math.max(0, step - straight - TURN_LENGTH);
  return {
    ...pose,
    x: pose.x + direction.x * forward + side.x * lateral,
    y: pose.y + direction.y * forward + side.y * lateral,
    angle: pose.angle + angle,
  };
}

function bumpPose(pose, bump) {
  const { age, nudge, direction, distance } = bump;
  const hit = age - IMPACT;
  if (nudge && hit < 0) return {};
  const recoil = clamp(hit / (BUMP_END - IMPACT));
  const strength = nudge ? Math.sin(Math.PI * recoil) * (1 - recoil) :
    hit < 0 ? (age / IMPACT) ** 2 : (1 - recoil) ** 2 * Math.cos(recoil * Math.PI);
  const offset = strength * distance;
  pose.x += direction.x * offset;
  pose.y += direction.y * offset;
  const squash = nudge ? strength * .12 : .145 * (1 - clamp(Math.abs(hit) / .105));
  return { squash, brake: 1 - recoil };
}

function drawDust(ctx, effect) {
  for (let i = 0; i < 9; i++) {
    const age = effect.age - i * .018;
    if (age < 0 || age > .45) continue;
    const { x, y, direction } = effect;
    const spread = (i % 2 ? 1 : -1) * (5 + i * 1.4 + 14 * age);
    const drag = 15 + i * 2 + 58 * age;
    const radius = 2.5 + age * (12 + i % 3) + i % 2;
    ctx.globalAlpha = (1 - age / .45) * .56;
    box(ctx, x - direction.x * drag - direction.y * spread - radius,
      y - direction.y * drag + direction.x * spread - radius,
      radius * 2, radius * 2, radius, '#fff2d6');
  }
  ctx.globalAlpha = 1;
}

function drawImpact(ctx, effect) {
  const age = effect.age - IMPACT;
  if (age < 0 || age > .36) return;
  const { x, y, direction } = effect;
  ctx.globalAlpha = 1 - age / .36;
  for (let i = 0; i < 12; i++) {
    const vx = Math.cos(i * 2.4) * (38 + i * 5);
    const vy = Math.sin(i * 2.4) * (38 + i * 5);
    line(ctx, x + vx * age, y + vy * age, x + vx * (age + .057),
      y + vy * (age + .057), i % 2 ? '#ffe38e' : '#ffab51', 2);
  }
  const heading = direction.angle - Math.PI / 2;
  for (let ring = 0; ring < 3; ring++) {
    const radius = 5 + ring * 7 + age * 47;
    ctx.beginPath();
    ctx.arc(x, y, radius, heading - .71, heading + .71);
    ctx.strokeStyle = ring % 2 ? '#ffc74d' : '#fff6cd';
    ctx.lineWidth = 1.9;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawPopup(ctx, popup, reduced) {
  const age = popup.age - popup.delay;
  if (age < 0) return;
  const width = popup.bonus ? 103 : popup.text === 'HONK!' ? 62 : 54;
  const x = Math.max(width / 2 + 8, Math.min(VIEW.width - width / 2 - 8, popup.x));
  const y = popup.y - (reduced ? 0 : 23 * clamp(age / .65));
  ctx.globalAlpha = 1 - clamp((age - .48) / .22);
  box(ctx, x - width / 2, y - 13, width, 26, 9, '#152d3b');
  label(ctx, popup.text, popup.bonus ? x - 23 : x, y, 14, '#ffe37a', 950);
  if (popup.bonus) label(ctx, popup.bonus, x + 20, y, 10, '#fbfff2');
  ctx.globalAlpha = 1;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.backdrop = new Image();
    this.backdrop.addEventListener('load', () => { this.dirty = true; });
    this.backdrop.src = './assets/bg.jpg';
    this.reset();
  }

  reset() {
    this.flights = [];
    this.bumps = new Map();
    this.particles = [];
    this.popups = [];
    this.highlight = null;
    this.dirty = true;
  }

  fit() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 3);
    const width = Math.max(1, Math.round(bounds.width * density));
    const height = Math.max(1, Math.round(bounds.height * density));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.dirty = true;
    }
  }

  hit(x, y, game) {
    const cell = LOT.size / game.layout.size;
    const column = Math.floor((x - LOT.x) / cell);
    const row = Math.floor((y - LOT.y) / cell);
    return game.cars.find(car => occupiedCells(car).some(cell => cell.x === column && cell.y === row));
  }

  hint(car) {
    this.highlight = { id: car.id, age: 0 };
    this.dirty = true;
  }

  departureTime() {
    return Math.max(0, ...this.flights.map(flight => flight.duration - flight.age));
  }

  react(event, size) {
    const pose = carPose(event.car, size);
    const heading = (event.car.direction + (event.reverse ? 2 : 0)) % 4;
    const direction = DIRECTIONS[heading];
    this.highlight = null;
    this.bumps.delete(event.car.id);
    this.dirty = true;
    if (event.type === 'exit') {
      const flight = exitFlight(event.car, pose, heading);
      if (!this.reduced) {
        this.flights.push(flight);
        this.particles.push({ ...pose, direction, age: 0, type: 'dust' });
      }
      this.popups.push({
        x: pose.x, y: pose.y - 13, age: 0, delay: 0,
        text: `+${RULES.scorePerCar}`,
        bonus: event.combo > 1 ? `×${event.combo}  +${event.points - RULES.scorePerCar}` : '',
      });
      return this.reduced ? .01 : flight.duration;
    }

    const distance = (event.lane.distance - .79) * pose.cell;
    const contact = (event.car.length / 2 - .095) * pose.cell + distance;
    const impact = { x: pose.x + direction.x * contact, y: pose.y + direction.y * contact };
    if (!this.reduced) {
      this.bumps.set(event.car.id, { age: 0, distance, direction });
      this.bumps.set(event.lane.blocker, { age: 0, nudge: true, distance: pose.cell * .24, direction });
      this.particles.push({ ...impact, direction, age: 0, type: 'impact' });
    }
    this.popups.push({ ...impact, y: impact.y - 16, age: 0, delay: this.reduced ? 0 : IMPACT, text: 'HONK!' });
    return this.reduced ? .01 : BUMP_END;
  }

  render(game, dt) {
    const effects = [...this.flights, ...this.bumps.values(), ...this.particles, ...this.popups];
    if (this.highlight) effects.push(this.highlight);
    if (!this.dirty && (!dt || !effects.length)) return;
    this.dirty = false;
    for (const effect of effects) effect.age += dt;
    this.flights = this.flights.filter(effect => effect.age < effect.duration);
    this.particles = this.particles.filter(effect => effect.age < .61);
    this.popups = this.popups.filter(effect => effect.age < effect.delay + .7);
    for (const [id, effect] of this.bumps) if (effect.age >= BUMP_END) this.bumps.delete(id);
    if (this.highlight?.age >= 3) this.highlight = null;

    const { ctx, canvas } = this;
    ctx.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
    drawPlaza(ctx, this.backdrop, game.layout.size);
    for (const effect of this.particles) if (effect.type === 'dust') drawDust(ctx, effect);

    for (const car of game.cars) {
      const pose = carPose(car, game.layout.size);
      const bump = this.bumps.get(car.id);
      const deformation = bump ? bumpPose(pose, bump) : {};
      const highlight = this.highlight?.id === car.id
        ? this.reduced ? 1 : .56 + .43 * Math.sin(this.highlight.age * 9)
        : 0;
      drawCar(ctx, car, pose, { ...deformation, highlight });
    }

    for (const flight of this.flights) {
      drawCar(ctx, flight.car, flightPose(flight), { flash: 1 - clamp(flight.age / .23) });
    }
    for (const effect of this.particles) if (effect.type === 'impact') drawImpact(ctx, effect);
    for (const popup of this.popups) drawPopup(ctx, popup, this.reduced);
  }
}
