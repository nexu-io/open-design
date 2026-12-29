export const ATTRIBUTES = [
  { name: 'Charm', short: 'CHA', color: '#ff9ac3', icon: 'heart' },
  { name: 'Intelligence', short: 'INT', color: '#b6a0ff', icon: 'star' },
  { name: 'Physique', short: 'PHY', color: '#83ecda', icon: 'bolt' },
  { name: 'Wealth', short: 'WLT', color: '#ffd696', icon: 'coin' },
];

export const RULES = { points: 12, statCap: 8, offers: 3, picks: 2, rerolls: 2, maxDelta: 0.05 };

export const ART = {
  ink: '#09091b', sky: '#18143a', edge: '#10122b',
  iris: '#a589ff', frost: '#aaf6ff', rose: '#f6a2ee', paper: '#f4eeff', gold: '#ffd696',
};

// Talents list their affected attribute index and starting bonus.
export const TALENTS = [
  ['Main Character', 'Even the elevator holds the door.', 0, 3],
  ['Human Autocorrect', 'You fix typos before they occur.', 1, 3],
  ['Built Different', 'Stairs are your natural habitat.', 2, 3],
  ['Coupon Oracle', 'You can smell a clearance rack.', 3, 3],
  ['Legendary Side-Eye', 'One look can chair a meeting.', 0, 2],
  ['Spreadsheet Witch', 'Every cell bends to your will.', 1, 2],
  ['Unreasonably Bouncy', 'Gravity is a soft suggestion.', 2, 2],
  ['Pocket Lint Investor', 'Even your change has a plan.', 3, 2],
  ['Certified Sweet Talker', 'Stray cats leave you reviews.', 0, 2],
  ['Brain With Tabs', 'Seventeen ideas. Zero loading.', 1, 2],
  ['Professional Napper', 'Eight minutes feels like a week.', 2, 2],
  ['Lucky Inheritance', 'A distant aunt left you a vending machine.', 3, 2],
];

// Each scenario has a signature event, an aspiration, and two authored endings.
export const STAGES = [
  { name: 'Humble Beginnings', start: 0, years: 12, focus: 0, target: 60, gate: 6, goal: 'Turn a quiet childhood into a neighborhood legend.', event: 'You enter the school talent show with a sock puppet and a very real lawyer.', win: 'Your block names a bench after you. It sells out on opening day.', loss: 'The sock puppet gets the trophy. It thanks you in the credits.', badge: 'Neighborhood Legend' },
  { name: 'School of Oddities', start: 10, years: 13, focus: 1, target: 70, gate: 7, goal: 'Outsmart a school where the homework talks back.', event: 'Your science project petitions the school board for voting rights.', win: 'You graduate first in class. Your science project graduates second.', loss: 'The homework graduates first. You get a lovely participation bookmark.', badge: 'Valedictorian of Weird' },
  { name: 'Street Sprint', start: 15, years: 14, focus: 2, target: 80, gate: 8, goal: 'Go from street runner to a citywide sensation.', event: 'The marathon route goes straight through a wedding. The bride joins you.', win: 'The city installs a speed camera just to commemorate you.', loss: 'You finish behind a courier on a folding bike. They offer you a lift.', badge: 'City Record Holder' },
  { name: 'Market Mischief', start: 19, years: 15, focus: 3, target: 83, gate: 9, goal: 'Build an empire out of questionable side hustles.', event: 'Your one-person flea market accidentally becomes a stock exchange.', win: 'You sell the last folding table for more than your first house.', loss: 'A rival swaps your inventory for artisanal IOUs. They make fine bookmarks.', badge: 'Market Maker' },
  { name: 'The Spotlight', start: 21, years: 16, focus: 0, target: 91, gate: 10, goal: 'Turn a viral accident into a career on your own terms.', event: 'You accidentally livestream a rehearsal for a musical about parking fines.', win: 'Your standing ovation lasts long enough to incur a parking fine.', loss: 'The parking meter wins Best Supporting Performer.', badge: 'Household Name' },
  { name: 'Garage Genius', start: 22, years: 17, focus: 1, target: 99, gate: 11, goal: 'Invent something the world can actually use.', event: 'Your prototype toaster predicts trends three breakfasts early.', win: 'Your invention makes the front page. The toaster saw it coming.', loss: 'Your toaster becomes a critic and gives your invention three crumbs.', badge: 'Garage Visionary' },
  { name: 'Zero-G Trials', start: 24, years: 18, focus: 2, target: 102, gate: 11, goal: 'Earn a seat on the strangest flight out of Earth.', event: 'Training includes running in circles while a goose rates your posture.', win: 'You ace the launch. The goose signs your flight certificate.', loss: 'The goose gets your seat. It sends a postcard from orbit.', badge: 'Orbital Ace' },
  { name: 'Fortune Foundry', start: 25, years: 19, focus: 3, target: 107, gate: 12, goal: 'Spin one tiny business into a billion-dollar fortune.', event: 'You pitch investors a luxury subscription for absolutely nothing.', win: 'You become a billionaire mogul. Your first vending machine rings the bell.', loss: 'Your valuation drops to one vending-machine token.', badge: 'Billionaire Mogul' },
  { name: 'Earth’s Ambassador', start: 29, years: 20, focus: 0, target: 113, gate: 13, goal: 'Broker first contact without getting Earth muted.', event: 'The aliens interpret Earth’s hold music as a declaration of friendship.', win: 'Two galaxies sign your treaty. The waiting music goes platinum.', loss: 'The aliens leave Earth on hold. Your call is important to them.', badge: 'Galactic Diplomat' },
  { name: 'Cosmic Legend', start: 32, years: 21, focus: 1, target: 116, gate: 13, goal: 'Outwit the universe before it reboots your timeline.', event: 'The universe asks you to prove you are human by identifying seventeen nebulas.', win: 'You rewrite the laws of chance. A new constellation takes your name.', loss: 'The universe asks you to refresh and try again. You keep its receipt.', badge: 'Cosmic Legend' },
];

// Event pairs give a different outcome when the relevant attribute is strong.
export const EVENTS = [
  { stat: 0, title: 'An unlikely fan club', good: 'Your audience doubles after a pigeon brings a friend.', bad: 'Your inaugural fan club meeting is attended by two pigeons and a tax auditor.' },
  { stat: 1, title: 'A very large loophole', good: 'You find a typo in the rules and win a lifetime supply of graph paper.', bad: 'You read the rules upside down. You are now vice-chair of a chess club.' },
  { stat: 2, title: 'The snack decathlon', good: 'You clear the obstacle course without spilling a single cracker.', bad: 'The final obstacle is a revolving door. It wins by a nose.' },
  { stat: 3, title: 'A suspicious bargain', good: 'Your thrift-store lamp contains a smaller, much more valuable lamp.', bad: 'Your bargain umbrella folds inward at the first mention of rain.' },
  { stat: 0, title: 'A diplomatic incident', good: 'You settle a feud between neighbors over an invisible property line.', bad: 'You wave back at someone hailing a taxi. The taxi waves too.' },
  { stat: 1, title: 'The riddle machine', good: 'You take apart a vending machine, solve its riddle, and earn a cola.', bad: 'A vending machine asks your greatest weakness. You say exact change.' },
  { stat: 2, title: 'An unplanned relay', good: 'You chase a runaway cart and finish first in an unrelated race.', bad: 'You practice a victory lap and need to lie down halfway through.' },
  { stat: 3, title: 'The great orange bubble', good: 'You sell your orange-peel futures just before breakfast.', bad: 'You buy a crate of oranges. The better investment was a juicer.' },
  { stat: 0, title: 'Your fifteen minutes', good: 'A photo of you holding a door sparks an international manners trend.', bad: 'You are misquoted by a birthday card. Nobody believes your correction.' },
  { stat: 1, title: 'An accidental invention', good: 'Your alarm clock figures out that you wake up faster to applause.', bad: 'Your smart alarm reschedules Monday for next Tuesday.' },
  { stat: 2, title: 'Gravity has notes', good: 'You survive a rolling-chair mishap with the poise of a figure skater.', bad: 'You lose a tug of war to a shop door marked PULL.' },
  { stat: 3, title: 'A slow compound interest', good: 'The jar of coins you forgot about pays for a suite with a view.', bad: 'You invest in a money tree. It produces leaves and a water bill.' },
];

export const CHILDHOOD = [
  ['A dramatic entrance', 'At your first birthday, you applaud the candle for staying awake.'],
  ['Your first negotiation', 'You trade half a cracker for a full one. The adults call it sharing.'],
  ['Small gains', 'You learn to walk backward. Your family calls it a visionary pivot.'],
  ['A new language', 'You speak fluent dinosaur. The local ducks find your accent charming.'],
  ['A tiny enterprise', 'Your first business sells painted rocks back to their original owners.'],
];
