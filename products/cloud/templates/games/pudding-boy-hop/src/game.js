import { FIELD, LEVELS, PHYSICS, clamp } from './config.js';

export function createGame(level = 0, phase = 'title') {
  let rise = 0;
  const rows = [[195, 0, 'start', 152], ...LEVELS[level].rows];
  const platforms = rows.map(([x, gap, kind = 'waffle', width = 100, travel = 0, hazard = 0], id) => ({
    id, x, y: -(rise += gap), kind, width, travel, hazard, fruitUsed: false, broken: false,
  }));
  return {
    level, phase, platforms, camera: 0, time: 0, tick: 0, high: 0,
    score: 0, combo: 0, bounces: 0, fruits: 0, springs: 0, highestLedge: 0,
    player: { x: FIELD.width / 2, y: 0, vx: 0, vy: -PHYSICS.hop, impact: 0, facing: 1 },
    input: { target: null, direction: 0 },
    events: [],
  };
}

export const platformX = (platform, time) =>
  platform.x + platform.travel * Math.sin(time * (1.5 + platform.id % 3 * 0.24) + platform.id * 0.8);

export function hazardPosition(platform, time) {
  return {
    x: clamp(platformX(platform, time) + platform.hazard * (90 + Math.sin(time * 2.5 + platform.id) * 11), 19, FIELD.width - 19),
    y: platform.y - 39 + Math.cos(time * 3 + platform.id) * 9,
  };
}

function bounce(game, platform) {
  const { player } = game;
  player.y = platform.y;
  player.impact = 1;
  const boosted = platform.kind === 'spring';
  player.vy = -(boosted ? PHYSICS.spring : PHYSICS.hop);
  game.bounces++;
  if (platform.id > game.highestLedge) {
    game.combo++;
    game.highestLedge = platform.id;
  } else {
    game.combo = 0;
  }

  const points = game.combo ? 20 + Math.min(game.combo - 1, 7) * 5 + (boosted ? 35 : 0) : 0;
  game.score += points;
  if (boosted) game.springs++;
  if (platform.kind === 'crumble') platform.broken = true;
  game.events.push({ kind: boosted ? 'spring' : 'bounce', x: player.x, y: player.y, points, combo: game.combo });
  if (platform.kind === 'goal') {
    game.score += 250;
    game.phase = 'victory';
    game.events.push({ kind: 'win', x: player.x, y: player.y - 25, points: 250 });
  }
}

function collectFruit(game, platform, x) {
  platform.fruitUsed = true;
  game.fruits++;
  game.combo++;
  game.score += 75;
  game.player.vy = -PHYSICS.fruit;
  game.player.impact = 0.6;
  game.events.push({ kind: 'fruit', x, y: platform.y - 29, points: 75, combo: game.combo });
}

function lose(game, reason) {
  game.phase = 'gameover';
  game.events.push({ kind: 'loss', x: game.player.x, y: game.player.y - 20, reason });
}

function step(game, dt) {
  const { player, input } = game;
  const oldX = player.x;
  const oldY = player.y;
  game.time += dt;
  player.impact *= Math.exp(-dt * 10);
  const desiredSpeed = input.direction
    ? input.direction * PHYSICS.steer
    : input.target === null ? 0 : clamp((input.target - player.x) * 12, -PHYSICS.steer, PHYSICS.steer);
  player.vx += (desiredSpeed - player.vx) * (1 - Math.exp(-dt * 17));
  player.x = clamp(player.x + player.vx * dt, FIELD.widthInset, FIELD.width - FIELD.widthInset);
  if (Math.abs(player.vx) > 30) player.facing = Math.sign(player.vx);
  player.vy += PHYSICS.gravity * dt;
  player.y += player.vy * dt;

  if (player.vy > 0) {
    for (let index = game.platforms.length - 1; index >= 0; index--) {
      const platform = game.platforms[index];
      if (platform.broken || oldY > platform.y || player.y < platform.y) continue;
      const progress = (platform.y - oldY) / (player.y - oldY);
      const landingX = oldX + (player.x - oldX) * progress;
      if (Math.abs(landingX - platformX(platform, game.time - dt * (1 - progress))) <= platform.width / 2 + PHYSICS.landingInset) {
        bounce(game, platform);
        break;
      }
    }
  }

  if (game.phase === 'playing') {
    for (const platform of game.platforms) {
      if (Math.abs(platform.y - player.y) > 85) continue;
      if (platform.kind === 'fruit' && !platform.fruitUsed) {
        const x = platformX(platform, game.time);
        if (Math.hypot(player.x - x, player.y - 24 - (platform.y - 34)) < 24) collectFruit(game, platform, x);
      }
      if (platform.hazard) {
        const hazard = hazardPosition(platform, game.time);
        if (Math.hypot(player.x - hazard.x, player.y - 22 - hazard.y) < PHYSICS.hitRadius + 12) {
          lose(game, 'Licorice sting');
          break;
        }
      }
    }
  }

  game.high = Math.max(game.high, -player.y);
  const homeY = FIELD.height - 115;
  game.camera = Math.max(game.camera, game.high - (homeY - FIELD.cameraLine));
  if (game.phase === 'playing' && player.y + homeY + game.camera > FIELD.height + 55) lose(game, 'Missed the ledge');
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  game.tick++;
  let remaining = Math.min(dt, PHYSICS.maxFrame);
  while (remaining > 0 && game.phase === 'playing') {
    const slice = Math.min(remaining, 1 / 120);
    step(game, slice);
    remaining -= slice;
  }
}

export function runSelfTests() {
  const playing = () => createGame(0, 'playing');
  const landing = (game, index) => {
    const ledge = game.platforms[index];
    Object.assign(game.player, { x: platformX(ledge, game.time), y: ledge.y - 1, vy: 240 });
    advance(game, 1 / 100);
  };
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const maps = LEVELS.map((_, level) => createGame(level));
  const idle = createGame();
  advance(idle, 0.2);
  idle.phase = 'paused';
  advance(idle, 0.2);
  const steer = playing();
  steer.input.target = 320;
  advance(steer, 0.8);
  const chain = playing();
  landing(chain, 1);
  landing(chain, 5);
  const fruit = playing();
  const fruitLedge = fruit.platforms[2];
  Object.assign(fruit.player, { x: fruitLedge.x, y: fruitLedge.y - 10, vy: -50 });
  advance(fruit, 1 / 120);
  const hazard = createGame(1, 'playing');
  const threat = hazardPosition(hazard.platforms[7], 0);
  Object.assign(hazard.player, { x: threat.x, y: threat.y + 22 });
  advance(hazard, 1 / 120);
  const falling = playing();
  falling.player.y = 190;
  advance(falling, 1 / 120);
  const finish = playing();
  landing(finish, finish.platforms.length - 1);
  const crumble = createGame(3, 'playing');
  landing(crumble, 2);

  return {
    stageRoutes: check(maps.length >= 8 && maps.length <= 12 && maps.every(({ platforms }) =>
      platforms.at(-1).kind === 'goal' && platforms.slice(1).every((p, i) =>
        p.y < platforms[i].y && platforms[i].y - p.y < PHYSICS.hop ** 2 / (2 * PHYSICS.gravity))),
    'All stage routes end at their goal and stay within standard hop height.'),
    activeFrames: check(idle.tick === 0 && steer.tick === 1 && steer.time <= PHYSICS.maxFrame && steer.player.x > 195,
      'Only active frames count. Long frames clamp and absolute steering moves the player.'),
    springChain: check(chain.bounces === 2 && chain.combo === 2 && chain.springs === 1 && chain.score === 80 &&
      chain.player.vy < -PHYSICS.hop, 'Fresh ledges build a combo and springs add score and launch speed.'),
    fruitBoost: check(fruitLedge.fruitUsed && fruit.fruits === 1 && fruit.score === 75 && fruit.player.vy < -PHYSICS.spring,
      'A strawberry awards one bonus and launches higher than a spring.'),
    losses: check(hazard.phase === 'gameover' && falling.phase === 'gameover', 'Licorice contact and falling offscreen end the run.'),
    finishAndCrumble: check(finish.phase === 'victory' && finish.score === 270 && crumble.platforms[2].broken,
      'The final landing clears the stage and brittle ledges break on contact.'),
  };
}
