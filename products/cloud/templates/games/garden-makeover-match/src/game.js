import { LEVELS, RULES, RENOVATIONS, VIEW } from "./config.js";

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function makeBoard(level) {
  const { layers, types, seed } = LEVELS[level];
  const tiles = [];
  const gap = RULES.tileGap;
  layers.forEach((rows, depth) => {
    rows.forEach((row, y) => [...row].forEach((mark, x) => {
      if (mark !== "#") return;
      tiles.push({
        id: tiles.length, depth, gone: false, blockers: [],
        x: VIEW.width / 2 + (x - (row.length - 1) / 2) * gap + (depth % 2 ? 14 : -5),
        y: 371 + (y - (rows.length - 1) / 2) * gap - depth * 8 + (depth % 2 ? 0 : 8),
      });
    }));
  });

  const overlap = RULES.tileSize - 5;
  for (const tile of tiles) {
    tile.blockers = tiles.filter(other => other.depth > tile.depth &&
      Math.abs(other.x - tile.x) < overlap && Math.abs(other.y - tile.y) < overlap)
      .map(other => other.id);
  }
  if (tiles.length % 3 !== 0) throw new Error("Each stage needs complete triples");

  // Assign each triple to a legal removal order, making every stage winnable.
  const random = randomFrom(seed);
  const remaining = new Set(tiles.map(tile => tile.id));
  const bag = [];
  let kind;
  for (let rank = 0; rank < tiles.length; rank++) {
    const open = tiles.filter(tile => remaining.has(tile.id) &&
      tile.blockers.every(id => !remaining.has(id)));
    if (rank % 3 === 0) {
      if (!bag.length) {
        for (let type = 0; type < types; type++) bag.push(type);
      }
      const choices = bag.filter(type => type !== kind);
      const pool = choices.length ? choices : bag;
      kind = pool[Math.floor(random() * pool.length)];
      bag.splice(bag.indexOf(kind), 1);
    }
    const tile = open[Math.floor(random() * open.length)];
    tile.kind = kind;
    tile.rank = rank;
    remaining.delete(tile.id);
  }
  return tiles;
}

export function cleanGarden(raw = {}) {
  const cleared = LEVELS.map((level, index) => {
    const max = level.layers.flat().join("").replaceAll(" ", "").length / 3;
    const award = raw?.cleared?.[index];
    return Number.isInteger(award) ? Math.max(0, Math.min(max, award)) : 0;
  });
  let stars = cleared.reduce((total, award) => total + award, 0);
  const restored = RENOVATIONS.map(({ cost }, index) => {
    if (raw?.restored?.[index] !== true || cost > stars) return false;
    stars -= cost;
    return true;
  });
  return { cleared, restored, stars };
}

export class GardenGame {
  constructor() {
    this.tick = 0;
    this.reset(0, "title");
  }

  reset(level, phase = "playing") {
    this.level = level;
    this.phase = phase;
    this.tiles = makeBoard(level);
    this.tray = [];
    this.history = [];
    this.score = 0;
    this.stars = 0;
    this.combo = 0;
    this.time = 0;
    this.lastMatch = -Infinity;
    this.undos = RULES.undos;
    this.hints = RULES.hints;
  }

  update(dt) {
    if (this.phase !== "playing") return;
    this.tick++;
    this.time += dt;
    if (this.time - this.lastMatch > RULES.comboSeconds) this.combo = 0;
  }

  isOpen(tile) {
    return Boolean(tile && !tile.gone && tile.blockers.every(id => this.tiles[id].gone));
  }

  pick(id) {
    if (this.phase !== "playing" || !Number.isInteger(id)) return null;
    const tile = this.tiles[id];
    if (!this.isOpen(tile)) return null;

    this.history.push({ id, tray: this.tray.slice() });
    tile.gone = true;
    const last = this.tray.findLastIndex(item => item.kind === tile.kind);
    const slot = last < 0 ? this.tray.length : last + 1;
    this.tray.splice(slot, 0, tile);

    let match = [];
    if (this.tray.filter(item => item.kind === tile.kind).length === 3) {
      match = this.tray.splice(slot - 2, 3);
      this.history.length = 0;
      this.combo++;
      this.lastMatch = this.time;
      this.score += RULES.pointsPerMatch + 25 * (this.combo - 1);
      this.stars++;
    }
    if (this.tray.length >= RULES.traySize) this.phase = "gameover";
    if (this.tray.length === 0 && this.tiles.every(item => item.gone)) this.phase = "victory";
    return { tile, slot, match };
  }

  undo() {
    if (!this.undos || !this.history.length || !["playing", "gameover"].includes(this.phase)) return null;
    const { id, tray } = this.history.pop();
    this.tiles[id].gone = false;
    this.tray = tray;
    this.undos--;
    this.phase = "playing";
    return this.tiles[id];
  }

  hint() {
    if (this.phase !== "playing" || !this.hints) return null;
    const open = this.tiles.filter(tile => this.isOpen(tile));
    const inTray = kind => this.tray.filter(tile => tile.kind === kind).length;
    const canComplete = kind => {
      const needed = 3 - inTray(kind);
      return needed <= RULES.traySize - this.tray.length &&
        open.filter(tile => tile.kind === kind).length >= needed;
    };
    open.sort((a, b) => a.rank - b.rank);
    const tile = open.find(item => inTray(item.kind) === 2) ||
      open.find(item => canComplete(item.kind) && inTray(item.kind) === 1) ||
      open.find(item => canComplete(item.kind)) || open[0];
    if (tile) this.hints--;
    return tile ?? null;
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      const pass = Boolean(test());
      checks[name] = { pass, detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check("layer coverage", "Covered tiles reject input, then unlock when blockers are removed.", () => {
    const game = new GardenGame();
    game.reset(0);
    const tile = game.tiles.find(item => item.blockers.length);
    if (game.pick(tile.id) !== null || tile.gone) return false;
    for (const id of tile.blockers) game.tiles[id].gone = true;
    return game.isOpen(tile);
  });
  check("triple and combo", "Consecutive triples clear the tray for stars and a score bonus.", () => {
    const game = new GardenGame();
    game.reset(0);
    game.tiles.slice().sort((a, b) => a.rank - b.rank).slice(0, 6).forEach(tile => game.pick(tile.id));
    return game.tray.length === 0 && game.stars === 2 && game.score === 225 && game.combo === 2;
  });
  check("full tray and undo", "A full tray loses and undo recovers the last unmatched pick.", () => {
    const game = new GardenGame();
    game.reset(0);
    game.tiles = [0, 1, 2, 3, 0, 1, 2].map((kind, id) => ({ id, kind, gone: false, blockers: [] }));
    game.tiles.forEach(tile => game.pick(tile.id));
    return game.phase === "gameover" && game.undo()?.id === 6 &&
      game.phase === "playing" && game.tray.length === 6 && game.undos === RULES.undos - 1;
  });
  check("all stages solvable", "Every authored stack clears via its legal triple sequence.", () =>
    LEVELS.every((_, level) => {
      const game = new GardenGame();
      game.reset(level);
      const route = game.tiles.slice().sort((a, b) => a.rank - b.rank);
      return route.every(tile => game.pick(tile.id)) && game.phase === "victory" &&
        game.stars === route.length / 3;
    }));
  check("simulation clock", "Only a playing update advances tick and combo time.", () => {
    const game = new GardenGame();
    game.update(1);
    game.reset(0);
    game.update(.02);
    game.phase = "paused";
    game.update(1);
    return game.tick === 1 && game.time === .02;
  });
  check("renovation budget", "Purchased garden features deduct their verified star cost.", () => {
    const garden = cleanGarden({ cleared: [8], restored: [true, true] });
    return garden.stars === 5 && garden.restored[0] && !garden.restored[1];
  });
  return checks;
}
