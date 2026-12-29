import { ATTACKS, CRITTERS, STAGES, WORLD } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const toward = (from, to) => Math.sign(to.x - from.x);
const grounded = fighter => fighter.y === 0;
const fighter = (id, x, face, maxHealth) => ({
  id, x, y: 0, face, vx: 0, vy: 0, knock: 0, health: maxHealth, maxHealth,
  attack: null, guard: false, stun: 0, flash: 0, combo: 0, chain: 0,
});

export function createGame(random = Math.random) {
  const game = {
    phase: 'title', result: null, finish: null, stageIndex: 0, pick: 0,
    player: fighter(0, 126, 1, 100), rival: fighter(1, 314, -1, 72),
    time: WORLD.roundSeconds, tick: 0, hits: 0, bestCombo: 0, score: 0, roundScore: 0,
    intro: 0, freeze: 0, events: [], random, ai: { wait: .32, input: {} },
  };
  return game;
}

export function startRound(game, stageIndex = game.stageIndex, pick = game.pick, carryScore = 0) {
  if (!Number.isInteger(stageIndex) || !STAGES[stageIndex] ||
      !Number.isInteger(pick) || pick < -1 || pick >= CRITTERS.length) return false;
  const count = CRITTERS.length;
  const selected = pick === -1 ? Math.floor(game.random() * count) : pick;
  const rivalOffset = Math.floor(game.random() * (count - 1));
  const opponent = rivalOffset >= selected ? rivalOffset + 1 : rivalOffset;
  Object.assign(game, {
    phase: 'playing', result: null, finish: null, stageIndex, pick,
    player: fighter(selected, 126, 1, 100),
    rival: fighter(opponent, 314, -1, STAGES[stageIndex].health),
    time: WORLD.roundSeconds, intro: .8, freeze: 0, score: carryScore, roundScore: 0,
    hits: 0, bestCombo: 0, events: [{ type: 'round' }], ai: { wait: .30, input: {} },
  });
  return true;
}

function decide(game, dt) {
  const { ai, player, rival, random } = game;
  const stage = STAGES[game.stageIndex];
  const distance = Math.abs(player.x - rival.x);
  const direction = toward(rival, player) || rival.face;
  ai.wait -= dt;
  if (ai.wait > 0) {
    return { ...ai.input, move: ai.input.moveToward && distance > 54 ? direction : ai.input.move };
  }
  ai.wait = stage.reaction * (.76 + random() * .56);
  const input = {};
  if (player.attack && distance < 108 && random() < stage.guard) input.block = true;
  else if (distance > 77) {
    input.moveToward = true;
    if (distance < 144 && random() < stage.leap) input.jump = true;
  } else if (random() < stage.retreat) input.move = -direction;
  else if (random() < stage.heavy) input.heavy = true;
  else input.light = true;
  ai.input = { move: input.move, moveToward: input.moveToward, block: input.block };
  return { ...input, move: input.moveToward ? direction : input.move };
}

function moveFighter(f, enemy, input, dt, speed) {
  f.stun = Math.max(0, f.stun - dt);
  f.flash = Math.max(0, f.flash - dt);
  f.chain = Math.max(0, f.chain - dt);
  if (!f.chain) f.combo = 0;
  if (!f.attack) f.face = toward(f, enemy) || f.face;
  f.guard = !f.stun && !f.attack && grounded(f) && Boolean(input.block);
  if (!f.stun && !f.guard && !f.attack) {
    if (input.jump && grounded(f)) f.vy = WORLD.jump;
    const name = input.heavy ? 'heavy' : input.light ? 'light' : null;
    if (name) f.attack = { name, time: 0, spent: false };
  }
  if (f.attack) {
    f.attack.time += dt;
    const { startup, active, recovery } = ATTACKS[f.attack.name];
    if (f.attack.time >= startup + active + recovery) f.attack = null;
  }
  const pace = f.stun ? 0 : f.guard ? .25 : f.attack ? .36 : 1;
  const target = (input.move || 0) * 155 * speed * CRITTERS[f.id].speed * pace;
  f.vx += (target - f.vx) * Math.min(1, dt * 13);
  f.x = clamp(f.x + (f.vx + f.knock) * dt, WORLD.edge, WORLD.width - WORLD.edge);
  f.knock *= Math.max(0, 1 - 12 * dt);
  if (f.vy || f.y) {
    f.y = Math.max(0, f.y + f.vy * dt);
    f.vy = f.y > 0 ? f.vy - WORLD.gravity * dt : 0;
  }
}

function separate(a, b) {
  if (Math.abs(a.y - b.y) > 32 || Math.abs(a.x - b.x) >= 39) return;
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  left.x = clamp((left.x + right.x - 39) / 2, WORLD.edge, WORLD.width - WORLD.edge - 39);
  right.x = left.x + 39;
}

function readStrike(from, to) {
  if (!from.attack || from.attack.spent) return null;
  const { name, time } = from.attack;
  const move = ATTACKS[name];
  const distance = (to.x - from.x) * from.face;
  if (time < move.startup || time > move.startup + move.active ||
      distance < 0 || distance > move.reach || Math.abs(from.y - to.y) > 38) return null;
  return { from, to, move, name, blocked: to.guard && to.face === -from.face, direction: from.face };
}

function hit(game, { from, to, move, name, blocked, direction }, power, isPlayer) {
  if (from.attack) from.attack.spent = true;
  const damage = Math.max(1, Math.round(move.damage * CRITTERS[from.id].power * power * (blocked ? .17 : 1)));
  to.health = Math.max(0, to.health - damage);
  to.flash = blocked ? .12 : .20;
  to.knock = direction * move.push * (blocked ? 4 : 9);
  if (!blocked) {
    to.stun = move.stun;
    to.attack = null;
    from.combo += 1;
    from.chain = 1.5;
    if (isPlayer) {
      game.hits += 1;
      game.bestCombo = Math.max(game.bestCombo, from.combo);
    }
  }
  const points = isPlayer ? (blocked ? 5 : damage * 10 + Math.max(0, from.combo - 1) * 35) : 0;
  game.roundScore += points;
  game.freeze = Math.max(game.freeze, blocked ? .025 : name === 'heavy' ? .075 : .045);
  game.events.push({ type: blocked ? 'block' : name, x: to.x - direction * 13, y: to.y + 40,
    direction, combo: blocked ? 0 : from.combo, points });
}

function endRound(game) {
  const { player, rival } = game;
  const knockout = !player.health || !rival.health;
  const difference = knockout ? player.health - rival.health : player.health / player.maxHealth - rival.health / rival.maxHealth;
  const won = difference > 0;
  game.phase = won ? 'victory' : 'gameover';
  game.result = won ? 'win' : 'loss';
  game.finish = knockout ? 'knockout' : difference === 0 ? 'tie' : 'time';
  if (won) game.roundScore += Math.ceil(game.time) * 10 + 250;
  game.events.push({ type: game.result });
}

export function step(game, dt, input = {}) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, WORLD.maxStep);
  game.tick += 1;
  if (game.intro > 0) {
    game.intro = Math.max(0, game.intro - dt);
    if (!game.intro) game.events.push({ type: 'fight' });
    return;
  }
  game.time = Math.max(0, game.time - dt);
  if (game.freeze > 0) game.freeze -= dt;
  else {
    const { player, rival } = game;
    const stage = STAGES[game.stageIndex];
    const ai = decide(game, dt);
    moveFighter(player, rival, input, dt, 1);
    moveFighter(rival, player, ai, dt, stage.speed);
    separate(player, rival);
    const playerStrike = readStrike(player, rival);
    const rivalStrike = readStrike(rival, player);
    if (playerStrike) hit(game, playerStrike, 1, true);
    if (rivalStrike) hit(game, rivalStrike, stage.power, false);
  }
  if (!game.time || !game.player.health || !game.rival.health) endRound(game);
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, exercise) {
    try {
      const game = createGame(() => .5);
      tests[name] = { pass: Boolean(exercise(game)), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  check('roster', 'Five critters, random selection and distinct rivals across ten stages.', game =>
    CRITTERS.length === 5 && STAGES.length === 10 && STAGES.every((_, index) =>
      startRound(game, index, -1) && game.player.id !== game.rival.id && game.rival.maxHealth === STAGES[index].health));
  check('liveTick', 'Reads and paused updates leave the tick and clock alone.', game => {
    startRound(game);
    step(game, 1 / 60);
    game.phase = 'paused';
    step(game, 1 / 60);
    return game.tick === 1 && game.time === 60;
  });
  check('movement', 'Moving and jumping update both player coordinates.', game => {
    startRound(game);
    game.intro = 0;
    step(game, 1 / 30, { move: 1, jump: true });
    return game.player.x > 126 && game.player.y > 0;
  });
  check('strike', 'A heavy hit lands once and scores during its active window.', game => {
    startRound(game);
    game.intro = 0;
    game.ai.wait = 10;
    game.rival.x = game.player.x + 55;
    for (let frame = 0; frame < 35; frame += 1) step(game, 1 / 60, { heavy: true });
    return game.hits === 1 && game.roundScore === 190 && game.rival.health === 53;
  });
  check('guard', 'A correctly faced grounded guard takes reduced damage.', game => {
    startRound(game);
    game.intro = 0;
    game.ai = { wait: 10, input: { block: true } };
    game.rival.x = game.player.x + 55;
    for (let frame = 0; frame < 15; frame += 1) step(game, 1 / 60, { light: true });
    return game.hits === 0 && game.rival.health === 70 && game.events.some(event => event.type === 'block');
  });
  check('roundResult', 'Timeout compares health percentages; a KO also ends the round.', game => {
    startRound(game);
    game.intro = 0;
    game.time = .01;
    game.player.health = 80;
    game.rival.health = 70;
    step(game, 1 / 60);
    const lost = game.result === 'loss' && game.finish === 'time';
    startRound(game, 1, 0, 500);
    game.intro = 0;
    game.rival.health = 0;
    step(game, 1 / 60);
    return lost && game.result === 'win' && game.finish === 'knockout' && game.score === 500;
  });
  return tests;
}
