import { ENDLESS, RULES, STAGES } from './config.js';

export const stages = [...STAGES, ENDLESS];

export class Runner {
  constructor(stage = 0) {
    this.reset(stage, 'title');
  }

  reset(stage, phase = 'playing') {
    this.stage = stage;
    this.course = stages[stage];
    this.endless = this.course === ENDLESS;
    this.phase = phase;
    this.result = null;
    this.tick = 0;
    this.elapsed = 0;
    this.distance = 0;
    this.score = 0;
    this.treats = 0;
    this.combo = 0;
    this.lives = RULES.lives;
    this.lane = 0;
    this.x = 0;
    this.z = 0;
    this.jumpAge = null;
    this.recovery = 0;
    this.objects = [];
    this.events = [];
    this.row = 0;
    this.seed = 21791;
    this.nextRow = RULES.firstRow;
    this.finish = RULES.firstRow + (this.course.rows.length - 1) * this.course.gap + RULES.finishGap;
  }

  action(action) {
    switch (action) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset(this.stage);
        return true;
      case 'restart':
        this.reset(this.stage);
        return true;
      case 'next_level':
        this.reset(Math.min(this.stage + 1, stages.length - 1));
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
    }
    if (this.phase !== 'playing') return false;
    if (action === 'jump' && this.jumpAge === null) {
      this.jumpAge = 0;
      this.emit('jump');
      return true;
    }
    if (action === 'left' || action === 'right') {
      const lane = this.lane + (action === 'left' ? -1 : 1);
      if (lane < -1 || lane > 1) return false;
      this.lane = lane;
      this.emit('dodge');
      return true;
    }
    return false;
  }

  emit(type, data = {}) {
    this.events.push({ type, x: this.x, z: this.z, ...data });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  spawnRows() {
    while (this.nextRow <= this.distance + RULES.lookahead) {
      let pattern = this.course.rows[this.row];
      if (this.endless) {
        const band = Math.min(2, Math.floor(this.row / 9));
        const pool = ENDLESS.rows[band];
        this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
        pattern = this.row % 6 === 0 ? 'bbb' : pool[this.seed % pool.length];
      }
      if (!pattern) return;
      [...pattern].forEach((kind, index) => {
        if (kind !== '.') this.objects.push({ kind, lane: index - 1, at: this.nextRow, done: false });
      });
      this.row++;
      this.nextRow += this.course.gap;
    }
  }

  jumpHeight(age) {
    return age === null ? 0 : RULES.jumpHeight * Math.sin(Math.PI * Math.min(age / RULES.jumpTime, 1));
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.spawnRows();
    const speed = this.endless
      ? Math.min(ENDLESS.maxSpeed, ENDLESS.speed + this.distance * ENDLESS.acceleration)
      : this.course.speed;
    const previous = this.distance;
    const next = previous + dt * speed;
    const positionAt = (offset) => this.lane + (this.x - this.lane) * Math.exp(-offset * RULES.laneResponse);
    const age = this.jumpAge;
    let hitAt = null;

    for (const object of this.objects) {
      if (object.done || object.at > next) continue;
      object.done = true;
      const offset = Math.max(0, (object.at - previous) / speed);
      const x = positionAt(offset);
      const z = this.jumpHeight(age === null ? null : age + offset);
      if (Math.abs(x - object.lane) > (object.kind === 'b' ? .42 : .46)) continue;
      if (object.kind === 'b') {
        this.treats++;
        this.combo++;
        const bonus = RULES.treatPoints * Math.min(RULES.comboCap, this.combo);
        this.score += bonus;
        this.emit('treat', { x, z, bonus, combo: this.combo });
        object.collected = true;
      } else if (z >= RULES.clearance[object.kind]) {
        this.score += 35;
        this.emit('clear', { x, z, bonus: 35, kind: object.kind });
      } else if (this.recovery <= offset && hitAt === null) {
        this.lives--;
        this.combo = 0;
        hitAt = offset;
        this.emit('hit', { x, z, kind: object.kind });
        if (!this.lives) {
          this.end('loss');
          break;
        }
      }
    }

    const simulated = this.phase === 'gameover' ? hitAt : dt;
    this.distance = previous + simulated * speed;
    this.score += (this.distance - previous) * .13;
    this.x = positionAt(simulated);
    this.jumpAge = age !== null && age + simulated < RULES.jumpTime ? age + simulated : null;
    this.z = this.jumpHeight(this.jumpAge);
    this.recovery = hitAt === null ? Math.max(0, this.recovery - dt) : RULES.recovery - (simulated - hitAt);
    this.objects = this.objects.filter(object => !object.collected && object.at > this.distance - 105);
    if (this.phase === 'playing' && !this.endless && this.distance >= this.finish) this.end('win');
  }

  end(result) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
    this.emit(result);
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase,
      result: this.result,
    };
  }

  getStats() {
    return {
      score: Math.floor(this.score), level: this.stage + 1, tick: this.tick,
      treats: this.treats, combo: this.combo, lives: this.lives, distance: Math.floor(this.distance),
    };
  }
}
