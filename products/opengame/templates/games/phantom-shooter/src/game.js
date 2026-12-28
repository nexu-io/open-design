'use strict';

const PhantomGame = (() => {
  const { arena, levels, radius, bounces, comboBonus, width, height } = PHANTOM_CONFIG;
  const epsilon = 0.01;

  function intersectBox(x, y, dx, dy, box) {
    let near = -Infinity;
    let far = Infinity;
    let axis = '';
    for (const [position, direction, min, max, name] of [
      [x, dx, box.x, box.x + box.w, 'x'],
      [y, dy, box.y, box.y + box.h, 'y']
    ]) {
      if (Math.abs(direction) < 1e-8) {
        if (position < min || position > max) return null;
        continue;
      }
      const a = (min - position) / direction;
      const b = (max - position) / direction;
      if (Math.min(a, b) > near) {
        near = Math.min(a, b);
        axis = name;
      }
      far = Math.min(far, Math.max(a, b));
    }
    return near > epsilon && near <= far ? { distance: near, axis } : null;
  }

  function intersectTarget(x, y, dx, dy, target) {
    const ox = target.x - x;
    const oy = target.y - y;
    const projection = ox * dx + oy * dy;
    const offsetSquared = ox * ox + oy * oy - projection * projection;
    if (offsetSquared > radius * radius) return Infinity;
    const distance = projection - Math.sqrt(radius * radius - offsetSquared);
    return distance > epsilon ? distance : Infinity;
  }

  class Game {
    constructor() {
      this.phase = 'title';
      this.level = 0;
      this.tick = 0;
      this.prepare();
    }

    get stage() { return levels[this.level]; }
    get remaining() { return this.targets.filter(target => target.hp > 0).length; }

    prepare() {
      this.time = 0;
      this.cooldown = 0;
      this.score = 0;
      this.shots = 0;
      this.hits = 0;
      this.bestCombo = 0;
      this.ammo = this.stage.ammo;
      this.origin = { x: this.stage.origin, y: arena.bottom };
      this.targets = this.stage.targets.map((data, index) => ({
        ...data, home: data.x, index, hp: data.shield ? 2 : 1
      }));
      this.aim = null;
      this.events = [];
    }

    select(level) {
      if (!Number.isInteger(level) || level < 0 || level >= levels.length) return false;
      this.level = level;
      this.prepare();
      this.phase = 'title';
      return true;
    }

    start() {
      this.prepare();
      this.phase = 'playing';
      this.events.push({ type: 'start' });
      return true;
    }

    update(dt) {
      if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      this.tick++;
      this.time += dt;
      this.cooldown = Math.max(0, this.cooldown - dt);
      for (const target of this.targets) {
        if (target.hp > 0) target.x = target.home + target.travel * Math.sin(this.time * (1.3 + target.index * 0.16));
      }
    }

    setAim(x, y) {
      if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
      this.aim = { x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(arena.bottom - 12, y)) };
      return true;
    }

    trace(point) {
      let { x, y } = this.origin;
      const angle = Math.atan2(point.y - y, point.x - x);
      let dx = Math.cos(angle);
      let dy = Math.sin(angle);
      const segments = [];
      const contacts = [];
      const visited = new Set();
      let banks = 0;

      while (banks <= bounces) {
        const horizontal = dx > 0 ? (arena.right - x) / dx : (arena.left - x) / dx;
        const vertical = ((dy < 0 ? arena.top : arena.bottom) - y) / dy;
        const wallDistance = Math.abs(dx) < 1e-8 ? Infinity : horizontal;
        const edgeDistance = Math.abs(dy) < 1e-8 ? Infinity : vertical;
        const side = wallDistance < edgeDistance;
        let end = { distance: Math.min(wallDistance, edgeDistance), axis: side ? 'x' : 'y', mirror: side };
        for (const box of this.stage.covers) {
          const hit = intersectBox(x, y, dx, dy, box);
          if (hit && hit.distance < end.distance) end = { ...hit, mirror: box.mirror, cover: true };
        }

        const hits = this.targets
          .filter(target => target.hp && !visited.has(target.index))
          .map(target => ({ target, distance: intersectTarget(x, y, dx, dy, target) }))
          .filter(hit => hit.distance < end.distance)
          .sort((a, b) => a.distance - b.distance);
        for (const { target, distance } of hits) {
          const armor = target.hp > 1 && banks === 0;
          const marked = { x: x + dx * distance, y: y + dy * distance };
          contacts.push({ target, armor, banks, ...marked });
          visited.add(target.index);
          if (armor) {
            end = { distance };
            break;
          }
        }

        const to = { x: x + dx * end.distance, y: y + dy * end.distance };
        const ricochet = end.mirror && banks < bounces;
        segments.push({ from: { x, y }, to, ricochet, cover: end.cover });
        if (!ricochet) break;
        if (end.axis === 'x') dx = -dx;
        else dy = -dy;
        x = to.x + dx * epsilon;
        y = to.y + dy * epsilon;
        banks++;
      }

      return { segments, contacts };
    }

    fire() {
      if (!this.aim || this.phase !== 'playing' || this.cooldown > 0) {
        this.aim = null;
        return false;
      }
      const path = this.trace(this.aim);
      this.aim = null;
      this.shots++;
      this.ammo--;
      this.cooldown = 0.14;
      this.events.push({ type: 'shot', path });
      let combo = 0;
      if (path.contacts.length) this.hits++;
      for (const { target, armor, banks, x, y } of path.contacts) {
        target.hp = armor ? 1 : 0;
        if (!armor) combo++;
        const points = armor ? 40 : 100 + banks * 45 + Math.max(0, combo - 1) * comboBonus;
        this.score += points;
        this.events.push({ type: armor ? 'armor' : 'hit', x, y, points, banks, combo });
      }
      this.bestCombo = Math.max(this.bestCombo, combo);

      if (!this.remaining) {
        this.score += this.ammo * 25;
        this.phase = 'victory';
        this.events.push({ type: 'victory' });
      } else if (!this.ammo) {
        this.phase = 'gameover';
        this.events.push({ type: 'gameover' });
      }
      return true;
    }

    dispatch(name, data = {}) {
      switch (name) {
        case 'start': return this.phase === 'title' && this.start();
        case 'restart': return this.start();
        case 'select_level': return this.select(data.level - 1);
        case 'title': return this.select(this.level);
        case 'pause':
          if (this.phase !== 'playing') return false;
          this.phase = 'paused';
          this.aim = null;
          return true;
        case 'resume':
          if (this.phase !== 'paused') return false;
          this.phase = 'playing';
          return true;
        case 'next_level':
          if (this.phase !== 'victory' || this.level + 1 >= levels.length) return false;
          this.level++;
          return this.start();
        case 'aim': return this.setAim(data.x, data.y);
        case 'release':
        case 'fire':
          if (data.x !== undefined || data.y !== undefined) {
            if (!this.setAim(data.x, data.y)) return false;
          }
          return this.fire();
        case 'cancel_aim': this.aim = null; return true;
        default: return false;
      }
    }

    getState() {
      const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: this.origin.x, z: this.origin.y } },
        phase, result: phase === 'win' || phase === 'loss' ? phase : null
      };
    }

    getStats() {
      return {
        score: this.score, level: this.level + 1, tick: this.tick, ammo: this.ammo,
        remaining: this.remaining, shots: this.shots, hits: this.hits, combo: this.bestCombo,
        accuracy: this.shots ? Math.round((this.hits / this.shots) * 100) : 0
      };
    }
  }

  function runSelfTests() {
    const results = {};
    const check = (name, test, detail) => {
      try {
        results[name] = { pass: Boolean(test(new Game())), detail };
      } catch (error) {
        results[name] = { pass: false, detail: String(error) };
      }
    };
    // Fresh simulations keep the live run, its audio, and its saved record untouched.
    check('bridge_state', game => game.getState().phase === 'ready' &&
      game.getState().players['player-1'].connected === true, 'Ready state exposes the local player.');
    check('clock_and_pause', game => {
      game.update(0.016);
      game.start();
      game.update(0.016);
      game.getStats();
      game.dispatch('pause');
      game.update(0.016);
      return game.getStats().tick === 1 && game.dispatch('resume');
    }, 'Only a playing update advances the clock. Reading stats and pausing leave it still.');
    check('direct_shot', game => {
      game.start();
      game.setAim(198, 224);
      return game.fire() && game.remaining === 2 && game.ammo === 5 && game.score === 100;
    }, 'A direct hit spends one round and awards points.');
    check('bank_path', game => {
      game.start();
      const path = game.trace({ x: 1, y: 500 });
      return path.segments[0].ricochet && path.segments[0].to.x === arena.left &&
        path.segments[1].to.x > arena.left;
    }, 'The side rail redirects the predicted shot.');
    check('combo_and_cover', game => {
      game.select(1);
      game.start();
      game.dispatch('fire', { x: 198, y: 200 });
      const combo = game.bestCombo === 2;
      game.select(2);
      const path = game.trace({ x: 198, y: 200 });
      return combo && path.contacts.length === 0 && path.segments[0].cover === true;
    }, 'Aligned targets combo and dark cover absorbs the ray.');
    check('win_and_advance', game => {
      game.start();
      game.targets.slice(1).forEach(target => { target.hp = 0; });
      game.dispatch('fire', { x: 198, y: 224 });
      return game.getState().result === 'win' && game.dispatch('next_level') && game.getStats().level === 2;
    }, 'Clearing the board opens the next stage.');
    check('loss_and_retry', game => {
      game.start();
      game.ammo = 1;
      game.dispatch('fire', { x: 197, y: 590 });
      return game.getState().result === 'loss' && game.dispatch('restart') &&
        game.ammo === levels[0].ammo && game.getState().result === null;
    }, 'An empty magazine ends the round and retry restores it.');
    return results;
  }

  return { Game, runSelfTests };
})();
