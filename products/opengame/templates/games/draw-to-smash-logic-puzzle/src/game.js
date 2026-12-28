(() => {
  const app = window.DrawToSmash;
  const C = app.config;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const stageIndex = (n) => Number.isInteger(n) ? clamp(n, 0, C.levels.length - 1) : 0;

  function makeBody(points) {
    const samples = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const count = Math.ceil(distance(points[i - 1], points[i]) / C.sample);
      for (let j = 1; j <= count; j++) samples.push(mix(points[i - 1], points[i], j / count));
    }
    const center = samples.reduce((sum, p) => ({
      x: sum.x + p.x / samples.length, y: sum.y + p.y / samples.length
    }), { x: 0, y: 0 });
    const nodes = samples.map(p => ({ x: p.x - center.x, y: p.y - center.y }));
    const inertia = nodes.reduce((sum, p) => sum + (p.x ** 2 + p.y ** 2) / nodes.length, C.radius ** 2);
    return {
      ...center, vx: 0, vy: 0, angle: 0, spin: 0, inertia, nodes,
      line: points.map(p => ({ x: p.x - center.x, y: p.y - center.y }))
    };
  }

  function resolveRail(body, r, rail) {
    const dx = rail.b.x - rail.a.x;
    const dy = rail.b.y - rail.a.y;
    const length = Math.hypot(dx, dy);
    const tx = dx / length;
    const ty = dy / length;
    const x = body.x + r.x - rail.a.x;
    const y = body.y + r.y - rail.a.y;
    const along = x * tx + y * ty;
    const height = x * ty - y * tx;
    if (along < 0 || along > length || height > C.radius || height < -3) return 0;

    // Arcade rails catch descending ink on their top face and let it slide off the ends.
    const normalArm = -r.x * tx - r.y * ty;
    const normalSpeed = body.vx * ty - body.vy * tx + body.spin * normalArm;
    if (normalSpeed >= 0) return 0;
    const bounce = rail.type === 'spring' ? .71 : .03;
    const correction = C.radius - height;
    body.x += ty * correction * .8;
    body.y -= tx * correction * .8;
    const impulse = -(1 + bounce) * normalSpeed / (1 + normalArm ** 2 / body.inertia);
    body.vx += impulse * ty;
    body.vy -= impulse * tx;
    body.spin += impulse * normalArm / body.inertia;

    const tangentArm = r.x * ty - r.y * tx;
    const tangentSpeed = body.vx * tx + body.vy * ty + body.spin * tangentArm;
    const grip = { solid: .31, slick: .024, spring: .03 }[rail.type];
    const friction = clamp(-tangentSpeed / (1 + tangentArm ** 2 / body.inertia), -grip * impulse, grip * impulse);
    body.vx += friction * tx;
    body.vy += friction * ty;
    body.spin = clamp(body.spin + friction * tangentArm / body.inertia, -12, 12);
    if (rail.type === 'spring' && -normalSpeed > 175) body.vx += 57;
    return -normalSpeed;
  }

  class Game {
    constructor(emit = () => {}) {
      this.emit = emit;
      this.tick = 0;
      this.load(0, 'ready');
    }

    load(index, phase = 'playing', score = 0) {
      this.index = stageIndex(index);
      this.level = C.levels[this.index];
      this.eggs = this.level.eggs.map(egg => ({ ...egg, baseX: egg.x, broken: false }));
      this.phase = phase;
      this.score = score;
      this.baseScore = score;
      this.elapsed = 0;
      this.dropAge = 0;
      this.clearAge = 0;
      this.line = [];
      this.ink = 0;
      this.drawing = false;
      this.body = null;
      this.combo = 0;
      this.hint = false;
      this.emit('load');
    }

    restart() { this.load(this.index, 'playing', this.baseScore); }

    next() {
      if (this.phase !== 'win' || this.index + 1 >= C.levels.length) return false;
      this.load(this.index + 1, 'playing', this.score);
      return true;
    }

    point(p) {
      const z = C.drawZone;
      return { x: clamp(p.x, z.x, z.x + z.w), y: clamp(p.y, z.y, z.y + z.h) };
    }

    begin(p) {
      const z = C.drawZone;
      if (this.phase !== 'playing' || this.body || this.drawing || this.ink ||
          !Number.isFinite(p?.x) || !Number.isFinite(p?.y) ||
          p.x < z.x || p.x > z.x + z.w || p.y < z.y || p.y > z.y + z.h) return false;
      this.line = [this.point(p)];
      this.drawing = true;
      this.emit('ink');
      return true;
    }

    extend(p, minDistance = 3) {
      if (!this.drawing || this.phase !== 'playing' || !Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return;
      const end = this.point(p);
      const last = this.line.at(-1);
      const span = distance(last, end);
      const available = this.level.ink - this.ink;
      if (span < minDistance || !span || available <= .001) return;
      const used = Math.min(span, available);
      this.line.push(mix(last, end, used / span));
      this.ink += used;
    }

    cancel() {
      if (!this.drawing) return;
      this.drawing = false;
      this.line = [];
      this.ink = 0;
    }

    release() {
      if (!this.drawing || this.phase !== 'playing') return false;
      this.drawing = false;
      this.hint = false;
      this.body = makeBody(this.line);
      this.emit('drop');
      return true;
    }

    pause() {
      if (this.phase !== 'playing') return false;
      this.cancel();
      this.phase = 'paused';
      return true;
    }

    resume() {
      if (this.phase !== 'paused') return false;
      this.phase = 'playing';
      return true;
    }

    get remaining() { return this.eggs.length - this.combo; }

    advance(dt) {
      if (this.phase !== 'playing') return;
      this.tick++;
      this.elapsed += dt;
      for (const egg of this.eggs) {
        if (!egg.broken) egg.x = egg.baseX + Math.sin(this.elapsed * egg.speed) * egg.travel;
      }
      const body = this.body;
      if (!body) return;
      this.dropAge += dt;
      body.vy += C.gravity * dt;
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      body.angle += body.spin * dt;
      const cos = Math.cos(body.angle);
      const sin = Math.sin(body.angle);
      const offsets = body.nodes.map(p => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }));
      const impactLimit = C.minImpact ** 2;
      const contactLimit = (C.radius + C.eggRadius) ** 2;
      let strongest = 0;

      for (const offset of offsets) {
        const x = body.x + offset.x;
        const y = body.y + offset.y;
        const speed = (body.vx - body.spin * offset.y) ** 2 + (body.vy + body.spin * offset.x) ** 2;
        if (speed > impactLimit) {
          for (const egg of this.eggs) {
            if (egg.broken || (egg.x - x) ** 2 + ((egg.y - y) * .94) ** 2 >= contactLimit) continue;
            egg.broken = true;
            this.combo++;
            const points = this.combo * 100;
            this.score += points;
            this.emit('crack', { x: egg.x, y: egg.y, combo: this.combo, points, vx: body.vx });
          }
        }
      }
      for (const offset of offsets) {
        for (const rail of this.level.rails) strongest = Math.max(strongest, resolveRail(body, offset, rail));
      }
      if (strongest > 215) this.emit('thud', { x: body.x, y: body.y, strength: strongest });
      if (!this.remaining) {
        this.clearAge += dt;
        if (this.clearAge > .54) {
          this.phase = 'win';
          this.emit('win');
        }
      } else if (this.dropAge > C.dropTime || body.y > C.height + 180 || body.x < -260 || body.x > C.width + 260) {
        this.phase = 'loss';
        this.emit('loss');
      }
    }
  }

  app.Game = Game;
})();
