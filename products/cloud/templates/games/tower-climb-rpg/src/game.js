import { LEVELS, RULES } from './config.js';

export class Quest {
  constructor() {
    this.reset(0, 'ready');
  }

  reset(level, phase = 'playing') {
    this.level = level;
    this.stage = LEVELS[level];
    this.power = this.stage.power;
    this.rooms = this.stage.rooms.map(room => ({ ...room, cleared: false }));
    this.phase = phase;
    this.score = 0;
    this.chain = 0;
    this.cleared = 0;
    this.hero = -1;
    this.move = null;
    this.events = [];
  }

  locked(index) {
    if (index === this.rooms.length) return this.cleared < this.rooms.length;
    const ward = this.rooms[index]?.ward;
    return ward !== undefined && !this.rooms[ward].cleared;
  }

  enter(index) {
    if (this.phase !== 'playing' || this.move || !Number.isInteger(index)) return false;
    const room = this.rooms[index];
    const summit = index === this.rooms.length;
    if ((!room && !summit) || room?.cleared) return false;
    if (this.locked(index)) {
      this.events.push({ type: 'locked', index });
      return false;
    }
    this.move = { from: this.hero, to: index, progress: 0 };
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !this.move) return;
    this.move.progress += dt / RULES.travel;
    if (this.move.progress < 1) return;

    const index = this.move.to;
    this.hero = index;
    this.move = null;
    if (index === this.rooms.length) {
      this.score += 500;
      this.phase = 'win';
      this.events.push({ type: 'win', index });
      return;
    }

    const room = this.rooms[index];
    if (room.type === 'foe' && room.power >= this.power) {
      this.phase = 'loss';
      this.events.push({ type: 'loss', index });
      return;
    }

    room.cleared = true;
    this.cleared++;
    this.power += room.power;
    this.chain = room.type === 'foe' ? this.chain + 1 : 0;
    this.score += room.power * 10 + this.chain * 25;
    this.events.push({ type: room.type, index, gain: room.power, chain: this.chain });
  }
}

export function runSelfTests() {
  const checks = {};
  const test = (name, detail, verify) => {
    try { checks[name] = { pass: Boolean(verify()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  const fresh = (level = 0) => {
    const quest = new Quest();
    quest.reset(level);
    return quest;
  };
  const visit = (quest, index) => {
    const accepted = quest.enter(index);
    if (accepted) quest.step(RULES.travel);
    return accepted;
  };

  test('weakerEnemy', 'A successful duel adds enemy power and score.', () => {
    const quest = fresh();
    return visit(quest, 0) && quest.power === 12 && quest.score === 65 && !visit(quest, 0);
  });
  test('equalOrStrongerEnemy', 'Equal and higher power both defeat the hero.', () => {
    const quest = fresh();
    visit(quest, 1);
    const equal = fresh();
    equal.power = equal.rooms[0].power;
    return quest.phase === 'loss' && visit(equal, 0) && equal.phase === 'loss';
  });
  test('guardedTreasure', 'The chest opens after its guard falls and grants a one-time bonus.', () => {
    const quest = fresh();
    return !visit(quest, 2) && visit(quest, 0) && visit(quest, 2) && quest.power === 18 && !visit(quest, 2);
  });
  test('summitGate', 'The ally room opens after the tower is cleared.', () => {
    const quest = fresh();
    return !visit(quest, 6) && [0, 2, 1, 3, 4, 5, 6].every(index => visit(quest, index))
      && quest.phase === 'win';
  });
  test('pausedTravel', 'A paused hero stays in place and completes the move on resume.', () => {
    const quest = fresh();
    quest.enter(0);
    quest.phase = 'paused';
    quest.step(RULES.travel);
    const frozen = quest.move.progress === 0;
    quest.phase = 'playing';
    quest.step(RULES.travel);
    return frozen && quest.hero === 0;
  });
  test('campaignPaths', 'Every authored tower has a winning route.', () => LEVELS.every((stage, level) => {
    const quest = fresh(level);
    while (quest.cleared < stage.rooms.length) {
      const next = quest.rooms.findIndex((room, index) => !room.cleared && !quest.locked(index)
        && (room.type === 'chest' || room.power < quest.power));
      if (next < 0 || !visit(quest, next)) return false;
    }
    return visit(quest, stage.rooms.length) && quest.phase === 'win';
  }));
  return checks;
}
