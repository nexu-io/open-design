import { ENDLESS, ITEMS, PIECES, RUN, SHAPES, STAGES, VIEW } from './config.js';

const ground = VIEW.ground;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function makePlayer() {
  return { x: 0, y: ground, vy: 0, grounded: true, jumps: 0, coyote: 0, buffer: 0, dash: 0, fallingFast: false };
}

export class Game {
  constructor() {
    this.level = 0;
    this.endless = false;
    this.best = 0;
    this.prepare();
    this.state = 'title';
  }

  get stage() {
    return this.endless ? ENDLESS : STAGES[this.level];
  }

  select(level, endless = this.endless) {
    this.level = clamp(level, 0, STAGES.length - 1);
    this.endless = endless;
    this.prepare();
    this.state = 'title';
  }

  prepare() {
    this.player = makePlayer();
    this.health = RUN.health;
    this.score = 0;
    this.jars = 0;
    this.combs = 0;
    this.smashes = 0;
    this.farthest = 0;
    this.time = 0;
    this.invuln = 0;
    this.checkpoint = 0;
    this.camera = -VIEW.lead;
    this.boosts = { magnet: 0, shield: 0, rush: 0 };
    this.events = [];
    this.platforms = [];
    this.objects = [];
    this.cursor = 0;
    this.block = 0;
    this.finish = Infinity;
    this.addSurface(-VIEW.width, 235);
    this.cursor = 235;
    if (this.endless) {
      this.addPiece('jars');
      this.extend();
    } else {
      for (const piece of this.stage.route.split(' ')) this.addPiece(piece);
      this.finish = this.cursor + 245;
      this.addSurface(this.cursor, this.finish + VIEW.width);
    }
  }

  addSurface(start, end, y = ground, kind = 'ground') {
    this.platforms.push({ start, end, y, kind });
  }

  addPiece(key) {
    const { length, gap, bridge, ledge, props } = PIECES[key];
    const x = this.cursor;
    if (gap) {
      const [offset, width] = gap;
      this.addSurface(x, x + offset);
      this.addSurface(x + offset + width, x + length);
    } else {
      this.addSurface(x, x + length);
    }
    if (bridge) this.addSurface(x + bridge[0], x + bridge[0] + bridge[1], ground, 'bridge');
    if (ledge) this.addSurface(x + ledge[0], x + ledge[0] + ledge[1], ground - ledge[2], 'ledge');
    for (const [kind, offset, height = 0] of props) {
      this.objects.push({ kind, x: x + offset, y: ground - height, used: false });
    }
    this.cursor += length;
  }

  extend() {
    while (this.cursor < this.player.x + VIEW.width * 1.65) {
      const route = ENDLESS.routes[this.block % ENDLESS.routes.length].split(' ');
      const shift = Math.floor(this.block / ENDLESS.routes.length) % 3;
      for (const piece of [...route.slice(shift), ...route.slice(0, shift)]) this.addPiece(piece);
      this.block++;
    }
    const cutoff = this.player.x - VIEW.width * 2;
    this.platforms = this.platforms.filter(surface => surface.end > cutoff);
    this.objects = this.objects.filter(object => object.x > cutoff);
  }

  emit(kind, x, y, detail = {}) {
    this.events.push({ kind, x, y, ...detail });
  }

  action(type) {
    if (type === 'start' || type === 'restart') {
      this.prepare();
      this.state = 'playing';
      this.emit('start', 0, ground);
      return true;
    }
    if (type === 'title') {
      this.select(this.level);
      return true;
    }
    if (type === 'pause' && this.state === 'playing') {
      this.state = 'paused';
      return true;
    }
    if (type === 'resume' && this.state === 'paused') {
      this.state = 'playing';
      return true;
    }
    if (type === 'next_level' && this.state === 'victory') {
      if (this.level < STAGES.length - 1) this.level++;
      else this.endless = true;
      return this.action('start');
    }
    if (this.state !== 'playing') return false;
    if (type === 'jump') {
      this.player.buffer = RUN.buffer;
      this.tryJump();
      return true;
    }
    if (type === 'drop' || type === 'dash' || type === 'fast_drop') {
      const p = this.player;
      if (p.dash > 0 || p.fallingFast) return false;
      p.dash = RUN.dashTime;
      p.buffer = 0;
      if (!p.grounded) {
        p.vy = RUN.drop;
        p.fallingFast = true;
        p.coyote = 0;
      }
      this.emit('dash', p.x, p.y - 24);
      return true;
    }
    return false;
  }

  tryJump() {
    const p = this.player;
    if (p.buffer <= 0 || p.fallingFast) return;
    const first = p.grounded || p.coyote > 0;
    if (!first && p.jumps >= 2) return;
    p.jumps = first ? 1 : 2;
    p.y -= 1;
    p.vy = first ? -RUN.jump : -RUN.airJump;
    p.grounded = false;
    p.coyote = 0;
    p.buffer = 0;
    this.emit(first ? 'jump' : 'airJump', p.x, p.y - 5);
  }

  objectY(object) {
    return object.kind === 'bee' ? object.y + Math.sin(this.time * 5 + object.x * 0.025) * 15 : object.y;
  }

  collect(object) {
    const p = this.player;
    const item = ITEMS[object.kind];
    object.used = true;
    if (item.points) {
      const points = item.points * (this.boosts.rush > 0 ? 2 : 1);
      this.score += points;
      if (object.kind === 'jar') this.jars++;
      else this.combs++;
      this.emit(item.sound, object.x, this.objectY(object), { text: '+' + points, color: item.color });
    } else {
      this.boosts[object.kind] = RUN.boostTime[object.kind];
      this.emit(object.kind, p.x, p.y - 48, { text: item.label, color: item.color });
    }
  }

  damage(fall = false) {
    const p = this.player;
    if (!fall && this.invuln > 0) return;
    if (this.boosts.shield > 0) {
      this.boosts.shield = 0;
      this.emit('block', p.x, p.y - 24);
    } else {
      this.health--;
      this.emit('hit', p.x, Math.min(p.y - 26, ground + 32));
    }
    this.invuln = 1.3;
    if (this.health <= 0) {
      this.endRun('gameover');
    } else if (fall) {
      Object.assign(p, makePlayer(), { x: this.checkpoint });
      this.camera = p.x - VIEW.lead;
    } else {
      p.vy = -365;
      p.grounded = false;
    }
  }

  endRun(state) {
    this.best = Math.max(this.best, this.score + Math.floor(this.farthest / 9));
    this.state = state;
    this.emit(state, this.player.x, this.player.y - 32);
  }

  revive() {
    if (this.state !== 'gameover') return false;
    this.health = Math.min(RUN.health, 2);
    this.invuln = 2.0;
    this.boosts.shield = Math.max(this.boosts.shield, 4);
    if (this.player.y > ground + 20) {
      Object.assign(this.player, makePlayer(), { x: this.checkpoint });
      this.camera = this.player.x - VIEW.lead;
    } else {
      this.player.vy = -240;
      this.player.grounded = false;
      this.player.fallingFast = false;
    }
    this.state = 'playing';
    this.emit('shield', this.player.x, this.player.y - 40);
    return true;
  }

  interact(object) {
    const p = this.player;
    const dx = Math.abs(p.x - object.x);
    const y = this.objectY(object);
    const dy = Math.abs(p.y - 28 - y);
    if (ITEMS[object.kind]) {
      const range = this.boosts.magnet > 0 || this.boosts.rush > 0 ? 115 : 0;
      if ((dx < 29 && dy < 40) || (range && Math.hypot(dx, dy) < range)) this.collect(object);
      return;
    }
    const { width, height } = SHAPES[object.kind];
    if (dx >= width / 2 + 13) return;
    if (object.kind === 'spring') {
      if (p.vy >= 0 && p.y >= y - height + 5 && p.y <= y + 5) {
        p.vy = -RUN.spring;
        p.y = y - height + 4;
        p.jumps = 1;
        p.grounded = false;
        p.fallingFast = false;
        p.dash = 0;
        this.emit('spring', object.x, p.y, { text: 'Boing!', color: '#fdb69c' });
      }
      return;
    }
    const touching = object.kind === 'bee'
      ? dy < 25
      : p.y > y - height + 7 && p.y - 48 < y - 3;
    if (!touching) return;

    if (this.boosts.rush > 0 || (object.kind === 'crate' && (p.dash > 0 || p.fallingFast))) {
      object.used = true;
      this.score += 75;
      this.smashes++;
      this.emit('smash', object.x, y - (object.kind === 'bee' ? 0 : 17), { text: '+75', color: '#ffd595' });
    } else if (this.invuln <= 0) {
      object.used = true;
      this.damage();
    }
  }

  step(dt) {
    if (this.state !== 'playing') return;
    const p = this.player;
    this.time += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    for (const key of Object.keys(this.boosts)) this.boosts[key] = Math.max(0, this.boosts[key] - dt);
    const speed = RUN.speed + this.stage.pace + (this.endless ? Math.min(135, this.farthest / 110) : 0);
    p.x += (speed + (this.boosts.rush > 0 ? 107 : 0) + (p.dash > 0 ? 116 : 0)) * dt;
    this.farthest = Math.max(this.farthest, p.x);
    if (this.endless && this.cursor - p.x < VIEW.width * 1.55) this.extend();

    const oldY = p.y;
    p.vy += RUN.gravity * dt;
    p.y += p.vy * dt;
    const surface = p.vy >= 0 && this.platforms.find(tile =>
      p.x >= tile.start - 4 && p.x <= tile.end + 4 && oldY <= tile.y + 0.01 && p.y >= tile.y);
    if (surface) {
      if (!p.grounded) this.emit('land', p.x, surface.y, { heavy: p.fallingFast });
      p.y = surface.y;
      p.vy = 0;
      p.grounded = true;
      p.fallingFast = false;
      p.jumps = 0;
      p.coyote = RUN.coyote;
    } else {
      if (p.grounded) p.jumps = 1;
      p.grounded = false;
      p.coyote = Math.max(0, p.coyote - dt);
    }

    for (const object of this.objects) {
      if (!object.used && Math.abs(p.x - object.x) < 125) this.interact(object);
      if (this.state !== 'playing') return;
    }
    if (surface && p.grounded && surface.kind === 'ground' && p.x - surface.start > 28 && surface.end - p.x > 138) {
      const hazard = this.objects.some(object => !object.used && SHAPES[object.kind] && Math.abs(object.x - p.x) < 105);
      if (!hazard) this.checkpoint = p.x;
    }

    p.dash = Math.max(0, p.dash - dt);
    this.tryJump();
    p.buffer = Math.max(0, p.buffer - dt);
    if (p.y > ground + 106) this.damage(true);
    if (p.x >= this.finish && this.state === 'playing') {
      this.score += this.health * 250;
      this.endRun('victory');
    }
    this.camera += (p.x - VIEW.lead - this.camera) * Math.min(1, dt * 9);
  }

  stats() {
    const distance = Math.floor(this.farthest / 9);
    const score = this.score + distance;
    return {
      score, level: this.level + 1, health: this.health, jars: this.jars, combs: this.combs,
      distance, best: Math.max(score, this.best), smashes: this.smashes, endless: Number(this.endless),
      progress: this.endless ? 0 : Math.min(1, this.farthest / this.finish),
    };
  }
}

export function runSelfTests() {
  const checks = {
    'Run lifecycle': () => {
      const game = new Game();
      const started = game.state === 'title' && game.action('start');
      game.step(1 / 60);
      const moved = game.player.x > 0;
      game.action('pause');
      const x = game.player.x;
      game.step(1 / 60);
      const frozen = game.player.x === x && game.state === 'paused';
      return started && moved && frozen && game.action('resume') && game.action('restart') && game.player.x === 0;
    },
    'Double jump and spring': () => {
      const game = new Game();
      game.action('start');
      game.action('jump');
      const first = game.player.vy === -RUN.jump;
      game.step(1 / 60);
      game.action('jump');
      const second = game.player.jumps === 2 && game.player.vy === -RUN.airJump;
      game.step(1 / 60);
      game.action('jump');
      const capped = game.player.jumps === 2 && game.player.vy > -RUN.airJump;
      Object.assign(game.player, { y: ground - 20, vy: 300 });
      game.interact({ kind: 'spring', x: game.player.x, y: ground });
      return first && second && capped && game.player.vy === -RUN.spring;
    },
    'Fast drop and crate smash': () => {
      const game = new Game();
      game.action('start');
      game.action('jump');
      game.action('drop');
      const dropping = game.player.fallingFast && game.player.vy === RUN.drop;
      const crate = { kind: 'crate', x: game.player.x, y: ground, used: false };
      game.interact(crate);
      return dropping && crate.used && game.smashes === 1 && game.health === RUN.health;
    },
    'Boosts and collectible scoring': () => {
      const game = new Game();
      game.action('start');
      const pickup = (kind, x = 0) => game.interact({ kind, x, y: ground - 28 });
      pickup('magnet');
      pickup('jar', 95);
      pickup('rush');
      pickup('comb', 95);
      pickup('shield');
      game.damage();
      return game.score === 170 && game.jars === 1 && game.combs === 1 && game.health === RUN.health && game.boosts.shield === 0;
    },
    'River recovery and game over': () => {
      const game = new Game();
      game.action('start');
      game.checkpoint = 80;
      game.player.y = ground + 120;
      game.step(1 / 60);
      const recovered = game.player.x === 80 && game.health === RUN.health - 1;
      game.health = 1;
      game.player.y = ground + 120;
      game.step(1 / 60);
      return recovered && game.state === 'gameover' && game.health === 0;
    },
    'Ten stages and level progression': () => {
      const game = new Game();
      const valid = STAGES.length === 10 && STAGES.every(({ route }) => route.split(' ').every(piece => PIECES[piece]));
      game.action('start');
      game.player.x = game.finish - 1;
      game.step(1 / 60);
      return valid && game.state === 'victory' && game.stats().progress === 1 &&
        game.action('next_level') && game.level === 1 && game.state === 'playing';
    },
    'Endless course extension': () => {
      const game = new Game();
      game.select(0, true);
      game.action('start');
      const end = game.cursor;
      game.player.x = end - 200;
      game.step(1 / 60);
      return game.cursor > end && game.platforms[0].start > -VIEW.width && game.stats().endless === 1 &&
        game.finish === Infinity && game.state === 'playing';
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation result' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
