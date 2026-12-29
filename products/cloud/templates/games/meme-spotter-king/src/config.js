export const VIEW = { width: 390, height: 694 };
export const RULES = {
  maxStep: 0.05,
  revealPoints: 100,
  comboPoints: 35,
  comboSeconds: 5,
  sprintPenalty: 2,
  hintPenalty: 5,
  hintSeconds: 3.5,
  dragThreshold: 10,
};

export const PALETTES = {
  cafe: ['#fd9d91', '#e35477', '#813a6f', '#ffd886', '#da6e67'],
  kitchen: ['#ffe091', '#f39a60', '#b35458', '#fff1b0', '#c45d53'],
  office: ['#b4d9ff', '#778fda', '#494b89', '#baf9df', '#577fbb'],
  gym: ['#a9eeb9', '#55bc9e', '#255d77', '#fcdf74', '#428d8f'],
  salon: ['#ffc3df', '#df7dc1', '#833f8d', '#c4f1f7', '#a258aa'],
  station: ['#bddcff', '#7399df', '#3c537e', '#f9e18b', '#5472a7'],
  lab: ['#b6f2ed', '#60c4ca', '#395079', '#e6ffc5', '#469ba9'],
  studio: ['#e1c7ff', '#a279e8', '#634180', '#ffc981', '#8864c8'],
  market: ['#ffda8c', '#ee9464', '#934568', '#ffefad', '#c26865'],
  gala: ['#ffc0c8', '#d96ca2', '#753571', '#ffdf8e', '#aa4e87'],
};

export const ICON_NAMES = {
  receipt: 'Receipt', cup: 'Cup', cake: 'Cake', clock: 'Clock', plant: 'Plant',
  bag: 'Bag', glasses: 'Glasses', crown: 'Crown', mic: 'Microphone', key: 'Key',
  ticket: 'Ticket', phone: 'Phone', brush: 'Brush', flask: 'Flask', hat: 'Hat',
  weights: 'Dumbbell', pepper: 'Pepper', frame: 'Picture frame', bell: 'Bell',
  fan: 'Fan', frog: 'Frog', star: 'Star', fish: 'Fish', bow: 'Bow tie',
  medal: 'Medal', mask: 'Mask', battery: 'Battery', tape: 'Cassette',
  box: 'Box', mirror: 'Mirror', coin: 'Coin', moon: 'Moon', cam: 'Camera',
  umbrella: 'Umbrella',
};

export const SCENE = {
  spots: [[62, 237], [328, 238], [76, 429], [312, 429], [194, 177]],
  targets: { face: { x: 195, y: 312, w: 137, h: 122 }, apron: { x: 195, y: 412, w: 125, h: 78 } },
  trayY: 535,
};

const tap = (slot, icon, reveal, message, after) => ({ type: 'tap', slot, icon, reveal, message, after });
const drop = (icon, target, reveal, message, after) => ({ type: 'drop', icon, target, reveal, message, after });
const chapter = (name, setting, animal, sign, cases) => ({ name, setting, animal, sign, cases });
const mystery = (title, clues) => ({ title, clues });

// A prerequisite is the zero-based index of an earlier clue in the same case.
export const LEVELS = [
  chapter('Side-Eye Café', 'cafe', 'cat', 'SIDE-EYE CAFÉ', [
    mystery('The Overtime Latte', [
      tap(0, 'receipt', 'clock', 'The receipt charged three hours of overtime.'),
      tap(3, 'cup', 'frog', 'The foam art just asked for a raise.'),
      drop('glasses', 'face', 'glasses', 'The barista wears blue-light glasses to steam milk.'),
    ]),
    mystery('The Cake Is on Payroll', [
      tap(1, 'clock', 'cake', 'The clock has a cake break every hour.'),
      tap(2, 'cake', 'medal', 'Employee of the month was the cheesecake.'),
      drop('bow', 'apron', 'bow', 'The manager finally has a dress code.'),
    ]),
    mystery('A Very Small Tip', [
      tap(0, 'plant', 'coin', 'The money plant grew one coin. It charges rent.'),
      tap(3, 'bell', 'fish', 'The service bell only summons sardines.'),
      tap(4, 'frame', 'frog', 'The café founder was a frog with a trust fund.'),
      drop('cup', 'face', 'cup', 'The tasting cup was sized for the founder.'),
    ]),
  ]),
  chapter('Panic Kitchen', 'kitchen', 'bear', 'PANIC KITCHEN', [
    mystery('The Mild Sauce Incident', [
      tap(0, 'flask', 'pepper', 'The mild sauce is one hundred percent chili.'),
      tap(3, 'bag', 'fan', 'The takeaway comes with emergency ventilation.'),
      drop('fan', 'face', 'fan', 'The chef now has a wind machine for lunch.'),
    ]),
    mystery('The Soup Has Notes', [
      tap(1, 'receipt', 'mic', 'Today’s soup wants its own podcast.'),
      tap(2, 'plant', 'fish', 'The garnish has been swimming upstream.'),
      drop('mic', 'face', 'mic', 'The chef reviews soup by interviewing it.'),
      drop('bell', 'apron', 'bell', 'The soup gets a bell for interruptions.'),
    ]),
    mystery('Midnight Meal Prep', [
      tap(0, 'box', 'moon', 'The lunchbox is packed with moonlight.'),
      tap(2, 'cup', 'battery', 'The stock has a rechargeable battery.'),
      tap(3, 'clock', 'hat', 'The night shift is run by a spare chef hat.'),
      drop('hat', 'face', 'hat', 'Two hats make it a double shift.'),
    ]),
  ]),
  chapter('Corporate Zoo', 'office', 'rabbit', 'OPEN PLAN', [
    mystery('The Meeting That Ate Tuesday', [
      tap(0, 'clock', 'receipt', 'The clock reports Tuesday as a billable meeting.'),
      tap(1, 'frame', 'cake', 'The team portrait is just birthday cake.'),
      tap(3, 'phone', 'moon', 'The next free meeting slot is on the moon.'),
      drop('mic', 'face', 'mic', 'The mute button was the entire presentation.'),
    ]),
    mystery('Working From the Fridge', [
      tap(0, 'bag', 'fish', 'The briefcase contains a whole cold lunch.'),
      tap(2, 'flask', 'cup', 'The team water cooler dispenses iced coffee.'),
      drop('battery', 'apron', 'battery', 'The employee runs on a detachable Monday.'),
      drop('glasses', 'face', 'glasses', 'The lenses only display out-of-office replies.'),
    ]),
    mystery('The Pay Raise', [
      tap(1, 'bell', 'coin', 'The raise is one coin and an audible ding.'),
      tap(2, 'receipt', 'ticket', 'The bonus pays for a ride to the office.'),
      tap(4, 'clock', 'star', 'The wall clock has a five-star performance rating.'),
      drop('medal', 'apron', 'medal', 'The employee gets a medal for staying logged in.'),
    ]),
  ]),
  chapter('Flex Club', 'gym', 'frog', 'FLEX CLUB', [
    mystery('Leg Day Allegations', [
      tap(0, 'frame', 'fish', 'The champion trains exclusively with fins.'),
      tap(1, 'bag', 'cake', 'The gym bag contains a pre-workout cake.'),
      tap(2, 'weights', 'plant', 'The dumbbells are made of reusable salad.'),
      drop('medal', 'apron', 'medal', 'The trainer wins gold for skipping leg day.'),
    ]),
    mystery('The Mirrored Rep', [
      tap(1, 'mirror', 'clock', 'The mirror adds ten imaginary seconds to each plank.'),
      tap(2, 'cup', 'flask', 'The water bottle holds experimental pickle juice.'),
      drop('glasses', 'face', 'glasses', 'The coach can see your imaginary reps now.'),
      drop('weights', 'apron', 'weights', 'The coach’s belt has been bench pressing itself.'),
    ]),
    mystery('Personal Best Nap', [
      tap(0, 'phone', 'moon', 'The fitness app tracks competitive napping.'),
      tap(2, 'bag', 'frog', 'The backup trainer lives inside the gym bag.'),
      tap(3, 'bell', 'clock', 'The interval bell is also a snooze button.'),
      drop('mask', 'face', 'mask', 'The coach put on a sleep mask mid-rep.'),
    ]),
  ]),
  chapter('Mirror Mirror', 'salon', 'cat', 'MIRROR MIRROR', [
    mystery('Just the Ends', [
      tap(0, 'brush', 'pepper', 'The styling brush is hotter than advertised.'),
      tap(3, 'bag', 'hat', 'The emergency hair repair is a hat.'),
      drop('mirror', 'face', 'mirror', 'The mirror shows tomorrow’s haircut.'),
      drop('bow', 'apron', 'bow', 'The stylist accidentally styled the cape.'),
    ]),
    mystery('Fringe Benefits', [
      tap(0, 'frame', 'crown', 'The sample cut comes with a royal title.'),
      tap(1, 'phone', 'frog', 'The booking system hired a substitute frog.'),
      tap(3, 'cup', 'flask', 'The complimentary tea is glitter conditioner.'),
      drop('brush', 'face', 'brush', 'Every strand is combed into the shape of a receipt.'),
    ]),
    mystery('The Invisible Perm', [
      tap(0, 'flask', 'star', 'The perm solution is mostly stage lighting.'),
      tap(1, 'clock', 'moon', 'The appointment lasted an entire lunar cycle.'),
      tap(2, 'receipt', 'coin', 'The stylist billed separately for each curl.'),
      drop('fan', 'face', 'fan', 'The invisible perm has tremendous wind resistance.'),
      drop('tape', 'apron', 'tape', 'The salon records compliments on cassette.'),
    ]),
  ]),
  chapter('Last Train', 'station', 'bear', 'LAST TRAIN', [
    mystery('Platform Zero', [
      tap(0, 'clock', 'moon', 'Last departure is whenever the moon is ready.'),
      tap(1, 'ticket', 'fish', 'The ticket is valid for one enormous sardine.'),
      tap(3, 'bell', 'phone', 'The station’s announcement is on silent mode.'),
      drop('hat', 'face', 'hat', 'The conductor only recognizes official headwear.'),
      drop('ticket', 'apron', 'medal', 'The pass awards a medal for finding the platform.'),
    ]),
    mystery('Priority Luggage', [
      tap(0, 'bag', 'crown', 'A suitcase booked first class for itself.'),
      tap(2, 'box', 'frog', 'Lost property has learned to hop home.'),
      tap(4, 'frame', 'coin', 'The route map is coin-operated.'),
      drop('key', 'apron', 'key', 'The conductor carries the key to the snack carriage.'),
      drop('umbrella', 'face', 'umbrella', 'Forecast inside carriage two calls for drizzle.'),
    ]),
    mystery('The Train Ate My Homework', [
      tap(0, 'receipt', 'ticket', 'Homework was accepted as a valid fare.'),
      tap(1, 'phone', 'battery', 'The timetable has been stuck on one percent.'),
      tap(3, 'plant', 'fish', 'The platform fern is an undercover passenger.'),
      drop('mic', 'face', 'mic', 'The conductor announces a delay caused by algebra.'),
      drop('battery', 'apron', 'battery', 'The emergency schedule runs on spare batteries.'),
    ]),
  ]),
  chapter('Oops Lab', 'lab', 'rabbit', 'OOPS LAB', [
    mystery('Do Not Shake', [
      tap(0, 'flask', 'frog', 'The test sample just waved back.'),
      tap(1, 'frame', 'star', 'The safety poster is a horoscope.'),
      tap(3, 'box', 'fan', 'The containment box hides a miniature wind tunnel.'),
      drop('glasses', 'face', 'glasses', 'The lenses make tiny mistakes look enormous.'),
      drop('flask', 'apron', 'flask', 'The lab coat collects spontaneous foam.'),
    ]),
    mystery('One Percent Cloned', [
      tap(0, 'phone', 'battery', 'The clone is still buffering.'),
      tap(2, 'plant', 'fish', 'The cloned fern acquired fins.'),
      drop('battery', 'apron', 'battery', 'The assistant plugs into the universal charger.', 0),
      drop('mask', 'face', 'mask', 'Only the eyebrows made it into the replica.', 2),
    ]),
    mystery('Proof of Pudding', [
      tap(0, 'receipt', 'cake', 'The peer review was written in icing.'),
      tap(1, 'clock', 'cup', 'The equipment timer is powered by custard.'),
      tap(2, 'box', 'coin', 'The grant came in chocolate currency.'),
      drop('flask', 'face', 'flask', 'The tasting notes say “unexpectedly scientific.”'),
      drop('medal', 'apron', 'medal', 'The prize is for edible methodology.', 3),
    ]),
  ]),
  chapter('Take Two', 'studio', 'frog', 'TAKE TWO', [
    mystery('The Sponsored Cry', [
      tap(0, 'cam', 'cup', 'The close-up was sponsored by a tear mug.'),
      tap(2, 'tape', 'bell', 'The sad music is an elevator chime.'),
      tap(3, 'frame', 'fish', 'The stunt double was a fish with a dramatic stare.'),
      drop('mic', 'face', 'mic', 'The actor thanks their sponsor between sobs.'),
      drop('coin', 'apron', 'coin', 'The wardrobe has a built-in tip jar.', 3),
    ]),
    mystery('Wind Machine Audition', [
      tap(0, 'phone', 'ticket', 'The call sheet is a ticket to a hurricane.'),
      tap(1, 'plant', 'fan', 'The background palm is the actual wind machine.'),
      drop('fan', 'face', 'fan', 'The lead actor is legally classified as windblown.', 1),
      drop('bow', 'apron', 'bow', 'The bow tie signs on as a stunt performer.', 2),
    ]),
    mystery('Hard Cut to Lunch', [
      tap(0, 'cam', 'cake', 'The lens is focused on cake instead of the lead.'),
      tap(1, 'clock', 'cup', 'The production clock has a permanent lunch break.'),
      tap(2, 'box', 'fish', 'Catering sent one sardine and a thank-you note.'),
      drop('hat', 'face', 'hat', 'The chef walked into the final take.'),
      drop('tape', 'apron', 'tape', 'The director tapes lunch over the film’s ending.', 3),
    ]),
  ]),
  chapter('Night Bazaar', 'market', 'cat', 'NIGHT BAZAAR', [
    mystery('Very Real Luxury', [
      tap(0, 'bag', 'box', 'The luxury bag is a smaller bag in a box.'),
      tap(1, 'receipt', 'coin', 'The receipt adds an authenticity surcharge.'),
      tap(2, 'box', 'frog', 'The proof of authenticity just hopped away.', 0),
      drop('crown', 'face', 'crown', 'The crown fits because the clerk is also the model.'),
      drop('coin', 'apron', 'coin', 'The change says “display only.”', 1),
    ]),
    mystery('Two for One Alibi', [
      tap(0, 'clock', 'moon', 'The limited offer resets every midnight.'),
      tap(2, 'plant', 'pepper', 'The free houseplant is an aggressive chili.'),
      tap(3, 'ticket', 'receipt', 'The coupon is valid with a coupon for the coupon.'),
      drop('glasses', 'face', 'glasses', 'The clerk puts on reading glasses for the exclusions.'),
      drop('receipt', 'apron', 'receipt', 'The fine print is longer than the whole bazaar.', 3),
    ]),
    mystery('No Refunds on Moonlight', [
      tap(0, 'flask', 'moon', 'The jar contains used moonlight.'),
      tap(1, 'mirror', 'coin', 'The exchange rate changes when you look away.'),
      tap(3, 'bell', 'frog', 'Customer support is one extremely busy frog.'),
      drop('umbrella', 'face', 'umbrella', 'The warranty covers moonshowers only.', 0),
      drop('key', 'apron', 'key', 'The clerk unlocks the store credit drawer.', 2),
    ]),
  ]),
  chapter('The Golden Alibi', 'gala', 'bear', 'GOLDEN ALIBI', [
    mystery('Envelope Please', [
      tap(0, 'receipt', 'ticket', 'The winners were printed on the parking ticket.'),
      tap(1, 'bell', 'mic', 'The podium bell is live on air.'),
      tap(2, 'box', 'cake', 'The trophy box contains a consolation cake.'),
      drop('mic', 'face', 'mic', 'The host reads their own parking fine to the room.', 0),
      drop('medal', 'apron', 'medal', 'The parking attendant accepts the award.', 3),
    ]),
    mystery('Red Carpet Substitute', [
      tap(0, 'frame', 'fish', 'The celebrity headshot belongs to a sardine.'),
      tap(1, 'cam', 'mask', 'The close-up uses a cardboard face.'),
      tap(3, 'phone', 'moon', 'The real celebrity is dialing in from orbit.'),
      drop('mask', 'face', 'mask', 'The cardboard understudy nails the interview.', 1),
      drop('bow', 'apron', 'bow', 'The stylist nominates the bow tie for best supporting role.', 3),
    ]),
    mystery('The King’s Last Clue', [
      tap(0, 'clock', 'cake', 'The entire ceremony was timed around dessert.'),
      tap(1, 'frame', 'frog', 'The original king was three frogs in a jacket.'),
      tap(3, 'mirror', 'star', 'The last celebrity in the room is your reflection.', 1),
      drop('crown', 'face', 'crown', 'The host crowns you honorary detective.', 2),
      drop('cake', 'apron', 'cake', 'The royal sash doubles as a dessert tray.', 3),
    ]),
  ]),
];

export const CASES = LEVELS.flatMap((level, chapterIndex) => level.cases.map((entry, caseIndex) => ({
  ...entry, chapterIndex, caseIndex, setting: level.setting, animal: level.animal, sign: level.sign,
  time: Math.max(23, 47 + entry.clues.length * 2 - chapterIndex * 3),
  clues: entry.clues.map((clue, index) => ({ ...clue, id: index })),
})));

export function trayPoint(index, count) {
  return { x: VIEW.width / 2 + (index - (count - 1) / 2) * 86, y: SCENE.trayY };
}
