import { LEVELS, RULES, TOPICS, VIEW } from './config.js';

export class Solitaire {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    const stage = LEVELS[level];
    this.groups = stage.topics.map(topic => ({ topic, total: 0, sorted: 0 }));
    this.stock = [...stage.deal].map((letter, id) => {
      const group = this.groups[letter.charCodeAt(0) - 65];
      const [name, art] = TOPICS[group.topic].cards[group.total++];
      return { id, topic: group.topic, name, art };
    });
    this.hand = this.stock.splice(0, VIEW.hand);
    this.dealOrder = this.hand.map((_, index) => index);
    this.trays = Array(VIEW.trays).fill(null);
    this.flips = this.stock.length + stage.spare;
    this.hearts = stage.hearts;
    this.total = stage.deal.length;
    this.score = this.sorted = this.streak = this.best = 0;
    this.lastTopic = null;
    this.reason = '';
  }

  step(dt) {
    if (this.phase === 'playing' && dt > 0) this.tick++;
  }

  card(source) {
    return this.pile(source)?.[source.index] ?? null;
  }

  pile(source) {
    if (source?.zone === 'hand') return this.hand;
    if (source?.zone === 'tray') return this.trays;
    return null;
  }

  flip() {
    if (this.phase !== 'playing' || this.stock.length === 0 || this.flips === 0) return false;
    let index = this.hand.indexOf(null);
    if (index === -1) {
      index = this.dealOrder[0];
      const displaced = this.hand[index];
      const next = this.stock.shift();
      this.stock.push(displaced);
      this.hand[index] = next;
    } else {
      this.hand[index] = this.stock.shift();
    }
    this.dealOrder = this.dealOrder.filter(slot => slot !== index);
    this.dealOrder.push(index);
    this.flips--;
    return { type: 'flip', index };
  }

  move(source, target) {
    if (this.phase !== 'playing') return false;
    const card = this.card(source);
    if (!card || !Number.isInteger(source.index) || !Number.isInteger(target?.index)) return false;
    const origin = this.pile(source);
    if (target.zone === 'tray') {
      if (this.trays[target.index] !== null) return false;
      origin[source.index] = null;
      this.trays[target.index] = card;
      return { type: 'park', card };
    }
    const group = target.zone === 'group' && this.groups[target.index];
    if (!group || group.sorted === group.total) return false;
    if (card.topic !== group.topic) {
      this.hearts--;
      this.streak = 0;
      this.lastTopic = null;
      if (this.hearts === 0) {
        this.phase = 'loss';
        this.reason = 'No guesses left. Try a fresh deal.';
      }
      return { type: 'miss', card };
    }
    origin[source.index] = null;
    this.sorted++;
    group.sorted++;
    this.streak = this.lastTopic === card.topic ? this.streak + 1 : 1;
    this.best = Math.max(this.best, this.streak);
    this.lastTopic = card.topic;
    const complete = group.sorted === group.total;
    let points = RULES.cardPoints + (this.streak - 1) * RULES.streakPoints;
    if (complete) points += RULES.groupPoints;
    if (this.sorted === this.total) {
      this.phase = 'win';
      points += this.flips * RULES.flipPoints;
    } else if (this.flips === 0 && [...this.hand, ...this.trays].every(item => !item)) {
      this.phase = 'loss';
      this.reason = 'The deck still has cards and you’re out of flips.';
    }
    this.score += points;
    return { type: 'match', card, points, complete, streak: this.streak };
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  const source = (index, zone = 'hand') => ({ zone, index });
  const target = index => ({ zone: 'group', index });
  const fresh = (level = 0) => {
    const game = new Solitaire(level);
    game.load(level);
    return game;
  };
  const sortHand = game => {
    game.hand.forEach((card, index) => {
      if (card) game.move(source(index), target(game.groups.findIndex(group => group.topic === card.topic)));
    });
  };

  check('stage_solutions', 'All ten deals can be cleared within their flip allowances.', () =>
    LEVELS.length === 10 && LEVELS.every((_, index) => {
      const game = fresh(index);
      for (let turn = 0; turn < game.total && game.phase === 'playing'; turn++) {
        sortHand(game);
        game.flip();
      }
      return game.phase === 'win' && game.sorted === game.total && game.stock.length === 0;
    }));
  check('stock_rotation', 'Flipping a full hand keeps all cards and rotates out the oldest one.', () => {
    const game = fresh();
    const oldest = game.hand[0];
    const count = game.stock.length;
    const draw = game.stock[0];
    return game.flip().index === 0 && game.hand[0] === draw &&
      game.stock.length === count && game.stock.at(-1) === oldest && game.flip().index === 1;
  });
  check('holding_slot', 'Empty slots hold cards for later and reject a second card.', () => {
    const game = fresh();
    const tray = { zone: 'tray', index: 0 };
    return game.move(source(0), tray).type === 'park' && game.hand[0] === null &&
      !game.move(source(1), tray) && game.move(source(0, 'tray'), target(0)).type === 'match' &&
      game.trays[0] === null && game.sorted === 1;
  });
  check('streak_reward', 'Consecutive matches in one topic award a streak and a completed-set bonus.', () => {
    const game = fresh();
    const first = game.move(source(0), target(0));
    const second = game.move(source(2), target(0));
    game.flip();
    game.flip();
    const third = game.move(source(2), target(0));
    return first.points === RULES.cardPoints && second.streak === 2 && third.complete &&
      third.points === RULES.cardPoints + 2 * RULES.streakPoints + RULES.groupPoints;
  });
  check('wrong_topic', 'A mismatch preserves the card and losing all guesses ends the round.', () => {
    const game = fresh();
    const original = game.hand[0];
    for (let i = 0; i < LEVELS[0].hearts; i++) game.move(source(0), target(1));
    return game.phase === 'loss' && game.score === 0 && game.hand[0] === original && !game.flip();
  });
  check('flip_budget', 'An exhausted flip allowance only ends the round once the remaining playable cards are sorted.', () => {
    const game = fresh(9);
    while (game.flip()) { /* Spend the allowance by rotating a full hand. */ }
    if (game.phase !== 'playing') return false;
    sortHand(game);
    return game.phase === 'loss' && game.stock.length > 0;
  });
  check('simulation_tick', 'Ready and paused steps leave the clock alone and a live step advances it.', () => {
    const game = new Solitaire();
    game.step(.02);
    if (game.tick !== 0) return false;
    game.load(0);
    game.step(.02);
    game.phase = 'paused';
    game.step(.02);
    return game.tick === 1;
  });
  return results;
}
