import { COLS, EDGE, ENEMIES, ROWS, SEEDS, STAGES, SUN_VALUE, TILE } from './config.js';

const center = col => (col + 0.5) * TILE;
const validIndex = (value, count) => Number.isInteger(value) && value >= 0 && value < count;

export class Garden {
  constructor(random = Math.random) {
    this.random = random;
    this.reset(0);
    this.phase = 'title';
  }

  reset(stage) {
    this.stage = stage;
    this.phase = 'playing';
    this.time = 0;
    this.sun = STAGES[stage].stock;
    this.score = 0;
    this.kills = 0;
    this.wave = -1;
    this.waveDelay = 5;
    this.waveTime = 0;
    this.cursor = 0;
    this.skyTimer = 1.8;
    this.selected = null;
    this.nextId = 1;
    this.plants = [];
    this.enemies = [];
    this.shots = [];
    this.suns = [];
    this.events = [];
    this.cooldowns = Object.fromEntries(Object.keys(SEEDS).map(id => [id, 0]));
    this.sweepers = Array.from({ length: ROWS }, () => ({ state: 'ready', x: -58 }));
  }

  stats() {
    return {
      score: this.score, level: this.stage + 1, sun: this.sun, wave: this.wave + 1,
      totalWaves: STAGES[this.stage].waves.length, time: this.time, kills: this.kills,
      plants: this.plants.length, enemies: this.enemies.length,
      mowers: this.sweepers.filter(sweeper => sweeper.state === 'ready').length,
      suns: this.suns.length,
    };
  }

  action(action) {
    const { type, stage, seed, row, col, id } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset(validIndex(stage, STAGES.length) ? stage : this.stage);
        return true;
      case 'select_stage':
        if (this.phase !== 'title' || !validIndex(stage, STAGES.length)) return false;
        this.stage = stage;
        return true;
      case 'restart':
        this.reset(this.stage);
        return true;
      case 'title':
        this.reset(this.stage);
        this.phase = 'title';
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stage + 1 === STAGES.length) return false;
        this.reset(this.stage + 1);
        return true;
      case 'select_seed':
      case 'shovel':
        if (this.phase !== 'playing' || (type !== 'shovel' && !Object.hasOwn(SEEDS, seed))) return false;
        this.selected = type === 'shovel' ? 'shovel' : seed;
        return true;
      case 'cancel':
        this.selected = null;
        return true;
      case 'plant':
      case 'tile':
        return this.place(row, col, seed ?? this.selected);
      case 'collect_sun':
        return this.collect(id);
      default:
        return false;
    }
  }

  event(type, row, x, options = {}) {
    this.events.push({ type, row, x, ...options });
  }

  place(row, col, seed) {
    if (this.phase !== 'playing' || !validIndex(row, ROWS) || !validIndex(col, COLS)) return false;
    const index = this.plants.findIndex(plant => plant.row === row && plant.col === col);
    const x = center(col);
    if (seed === 'shovel' && index >= 0) {
      this.plants.splice(index, 1);
      this.event('dig', row, x);
      this.selected = null;
      return true;
    }
    const config = Object.hasOwn(SEEDS, seed) ? SEEDS[seed] : null;
    if (!config || index >= 0 || this.sun < config.cost || this.cooldowns[seed] > 0) {
      this.event('deny', row, x);
      return false;
    }
    this.sun -= config.cost;
    this.cooldowns[seed] = config.cooldown;
    this.plants.push({ seed, row, col, x, hp: config.hp, timer: config.fuse ?? (seed === 'lantern' ? 4 : 0.25), age: 0, echo: 0, flinch: 0 });
    this.event('plant', row, x, { color: config.color });
    this.selected = null;
    return true;
  }

  addSun(row, x, drop, value = SUN_VALUE) {
    this.suns.push({ id: this.nextId++, row, x, drop, value, age: 0, ttl: drop ? 13 : 10 });
  }

  collect(id) {
    if (this.phase !== 'playing') return false;
    const index = this.suns.findIndex(orb => orb.id === id);
    if (index < 0) return false;
    const [orb] = this.suns.splice(index, 1);
    this.sun += orb.value;
    this.score += orb.value;
    this.event('collect', orb.row, orb.x, { value: orb.value, orb });
    return true;
  }

  spawn(row, kind) {
    this.enemies.push({ kind, row, x: EDGE + 30, hp: ENEMIES[kind].hp, age: 0, slow: 0, bite: 0, flash: 0 });
    this.event('arrival', row, EDGE + 5, { color: ENEMIES[kind].color });
  }

  hurt(enemy, damage) {
    if (enemy.hp <= 0) return;
    enemy.hp -= damage;
    enemy.flash = 0.12;
    if (enemy.hp > 0) return;
    this.kills += 1;
    this.score += ENEMIES[enemy.kind].score;
    this.event('break', enemy.row, enemy.x, { color: ENEMIES[enemy.kind].color });
    if (enemy.kind === 'beacon') this.addSun(enemy.row, enemy.x, false, 50);
  }

  schedule(dt) {
    const waves = STAGES[this.stage].waves;
    if (this.waveDelay > 0) {
      this.waveDelay -= dt;
      if (this.waveDelay > 0) return;
      this.wave += 1;
      this.cursor = 0;
      this.waveTime = 0;
      this.event('wave', 0, 0);
    }
    const wave = waves[this.wave];
    this.waveTime += dt;
    while (this.cursor < wave.length && wave[this.cursor][0] <= this.waveTime) {
      const [, row, kind] = wave[this.cursor++];
      this.spawn(row - 1, kind);
    }
    if (this.cursor !== wave.length || this.enemies.length) return;
    if (this.wave < waves.length - 1) {
      this.waveDelay = 4;
      return;
    }
    this.phase = 'victory';
    this.score += 200 + 50 * this.stats().mowers;
    this.event('victory', 2, EDGE / 2);
  }

  fire(plant, config) {
    this.shots.push({ row: plant.row, x: plant.x + 17, color: config.color, damage: config.damage, slow: config.slow });
    plant.flinch = 0.22;
    this.event('fire', plant.row, plant.x, { color: config.color });
  }

  stepPlants(dt) {
    for (const plant of this.plants) {
      const config = SEEDS[plant.seed];
      plant.timer -= dt;
      plant.age += dt;
      plant.flinch = Math.max(0, plant.flinch - dt);
      if (plant.echo > 0) {
        plant.echo -= dt;
        if (plant.echo <= 0) this.fire(plant, config);
      }
      if (plant.timer > 0) continue;
      if (config.fuse) {
        this.event('blast', plant.row, plant.x);
        for (const enemy of this.enemies) {
          if (Math.abs(enemy.row - plant.row) <= 1 && Math.abs(enemy.x - plant.x) <= TILE * 1.5) this.hurt(enemy, config.damage);
        }
        plant.hp = 0;
      } else if (plant.seed === 'lantern') {
        this.addSun(plant.row, plant.x + 18, false);
        this.event('bloom', plant.row, plant.x);
        plant.timer = config.interval;
      } else if (config.damage && this.enemies.some(enemy => enemy.hp > 0 && enemy.row === plant.row && enemy.x > plant.x + 12)) {
        this.fire(plant, config);
        if (config.burst) plant.echo = 0.21;
        plant.timer = config.interval;
      }
    }
  }

  stepShots(dt) {
    for (const shot of this.shots) {
      const next = shot.x + dt * 520;
      let target;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || enemy.row !== shot.row || enemy.x + 15 < shot.x || enemy.x - 15 > next) continue;
        if (!target || enemy.x < target.x) target = enemy;
      }
      if (target) {
        this.hurt(target, shot.damage);
        if (shot.slow) target.slow = shot.slow;
        this.event('hit', target.row, target.x, { color: shot.color });
        shot.spent = true;
      }
      shot.x = next;
    }
    this.shots = this.shots.filter(shot => !shot.spent && shot.x < EDGE + 85);
  }

  stepEnemies(dt) {
    this.sweepers.forEach((sweeper, row) => {
      if (sweeper.state !== 'running') return;
      const previous = sweeper.x;
      sweeper.x += dt * 850;
      for (const enemy of this.enemies) {
        if (enemy.row === row && enemy.x >= previous - 28 && enemy.x <= sweeper.x + 34) this.hurt(enemy, Infinity);
      }
      if (sweeper.x > EDGE + 110) sweeper.state = 'spent';
    });
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const config = ENEMIES[enemy.kind];
      enemy.age += dt;
      enemy.slow = Math.max(0, enemy.slow - dt);
      enemy.flash = Math.max(0, enemy.flash - dt);
      let target;
      for (const plant of this.plants) {
        if (plant.hp <= 0 || plant.row !== enemy.row || enemy.x < plant.x || enemy.x - plant.x > 48) continue;
        if (!target || plant.x > target.x) target = plant;
      }
      if (target) {
        enemy.bite -= dt;
        if (enemy.bite <= 0) {
          enemy.bite = enemy.slow ? 1.1 : 0.75;
          target.hp -= config.bite;
          this.event('bite', target.row, target.x);
          if (SEEDS[target.seed].reflect) this.hurt(enemy, SEEDS[target.seed].reflect);
        }
        continue;
      }
      enemy.bite = 0;
      const rallied = enemy.kind !== 'beacon' && this.enemies.some(leader =>
        leader.kind === 'beacon' && leader.hp > 0 && !leader.slow && leader.row === enemy.row
        && Math.abs(leader.x - enemy.x) < TILE);
      enemy.x -= dt * config.speed * (enemy.slow ? 0.47 : rallied ? 1.24 : 1);
      if (enemy.x > -35) continue;
      const sweeper = this.sweepers[enemy.row];
      if (sweeper.state === 'ready') {
        sweeper.state = 'running';
        this.event('sweep', enemy.row, sweeper.x);
      }
      if (sweeper.state === 'running' && enemy.x >= sweeper.x - 28) {
        this.hurt(enemy, Infinity);
      } else {
        this.phase = 'gameover';
        this.event('gameover', enemy.row, enemy.x);
        break;
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.time += dt;
    for (const seed of Object.keys(this.cooldowns)) this.cooldowns[seed] = Math.max(0, this.cooldowns[seed] - dt);
    for (const orb of this.suns) orb.age += dt;
    this.suns = this.suns.filter(orb => orb.age < orb.ttl);
    this.skyTimer -= dt;
    if (this.skyTimer <= 0) {
      this.skyTimer = 4.5;
      this.addSun(0.35 + this.random() * (ROWS - 1.1), 50 + this.random() * (EDGE - 100), true);
    }
    this.stepPlants(dt);
    this.stepShots(dt);
    this.stepEnemies(dt);
    this.plants = this.plants.filter(plant => plant.hp > 0);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.phase === 'playing') this.schedule(dt);
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const exercise = fn => {
    const game = new Garden(() => 0.5);
    game.action('start');
    return Boolean(fn(game));
  };
  const check = (detail, fn) => ({ pass: exercise(fn), detail });
  return {
    stages: check('Eight playable stages with ordered waves and valid invaders.', () => STAGES.length === 8
      && STAGES.every(stage => stage.waves.every(wave => wave.length && wave.every(([time, lane, kind], index) =>
        time >= (wave[index - 1]?.[0] ?? 0) && validIndex(lane - 1, ROWS) && Object.hasOwn(ENEMIES, kind))))),
    controls: check('Pause freezes time and restart resets the selected stage.', game => {
      game.action('title');
      game.action({ type: 'start', stage: 3 });
      game.action('pause');
      game.step(0.04);
      return game.time === 0 && game.action('resume') && game.action('restart') && game.stage === 3 && game.phase === 'playing';
    }),
    economy: check('A sunlight pickup pays once and seed cooldowns are enforced.', game => {
      game.addSun(1, 100, true);
      const id = game.suns[0].id;
      return game.collect(id) && !game.collect(id) && game.sun === 275
        && game.place(1, 2, 'thorn') && !game.place(1, 3, 'thorn') && game.sun === 175
        && game.place(1, 2, 'shovel') && game.plants.length === 0;
    }),
    combat: check('Seeds damage and slow enemies; Bramble Gate reflects bites.', game => {
      game.place(2, 4, 'bramble');
      game.place(2, 1, 'mist');
      game.spawn(2, 'tank');
      const enemy = game.enemies[0];
      enemy.x = 485;
      for (let step = 0; step < 60; step += 1) game.step(1 / 60);
      return enemy.hp <= ENEMIES.tank.hp - SEEDS.mist.damage - SEEDS.bramble.reflect && enemy.slow > 0;
    }),
    blast: check('Pop Poppy hits adjacent rows and leaves distant rows intact.', game => {
      game.place(2, 4, 'poppy');
      for (const row of [1, 2, 3, 4]) {
        game.spawn(row, 'scout');
        game.enemies.at(-1).x = 490;
      }
      for (let step = 0; step < 60; step += 1) game.step(1 / 60);
      return game.kills === 3 && game.enemies[0]?.row === 4 && !game.plants.length;
    }),
    breach: check('A sweeper saves its lane once; a second breach ends the run.', game => {
      game.spawn(0, 'scout');
      game.enemies[0].x = -35;
      game.step(0.03);
      if (game.kills !== 1 || game.sweepers[0].state !== 'running') return false;
      for (let step = 0; step < 60; step += 1) game.step(0.03);
      game.spawn(0, 'dash');
      game.enemies[0].x = -35;
      game.step(0.03);
      return game.phase === 'gameover';
    }),
    progression: check('Taking out the final invader unlocks the next stage.', game => {
      game.wave = 1;
      game.waveDelay = 0;
      game.cursor = STAGES[0].waves[1].length;
      game.step(0.03);
      return game.phase === 'victory' && game.action('next_level') && game.stage === 1 && game.wave === -1;
    }),
  };
}
