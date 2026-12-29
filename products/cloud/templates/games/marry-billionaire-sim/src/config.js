export const VIEW = { width: 390, height: 390 * 16 / 9 };
export const RULES = { composure: 3, baseScore: 100, comboBonus: 25, maxComboBonus: 5, sceneBonus: 150, delay: 0.72, maxStep: 0.05 };
export const PALETTES = {
  rose: ['#422537', '#a86b69', '#f6ad86', '#a43665'],
  mint: ['#172e36', '#47716e', '#efd99d', '#397c77'],
  indigo: ['#24233f', '#666b9a', '#ffd49b', '#5d4fa0'],
  amber: ['#392338', '#925455', '#ffdc9b', '#ad4b46'],
  blue: ['#162c48', '#54658f', '#a6e0e0', '#416eae'],
  plum: ['#301f38', '#815476', '#ffc6ad', '#9b547f'],
};

const choice = (label, icon, look) => ({ label, icon, look });
const beat = (kind, prompt, answer, win, miss, choices) => ({ kind, prompt, answer, win, miss, choices });
const dialogue = (prompt, answer, win, miss, ...labels) =>
  beat('Dialogue', prompt, answer, win, miss, labels.map(label => choice(label)));
const outfit = (prompt, answer, win, miss, ...choices) => beat('Wardrobe', prompt, answer, win, miss, choices);
const prop = (prompt, answer, win, miss, ...choices) => beat('Prop', prompt, answer, win, miss, choices);

export const STAGES = [
  {
    name: 'The Borrowed Invite', place: 'THE OPAL HOTEL', palette: 'rose', set: 'door', guest: 'host', outfit: '#a43665',
    ending: 'The doorman lets Cleo in. Her actual name is already on the list.',
    beats: [
      outfit('Cleo’s borrowed dress is too loud for an understated evening. Pick a better entrance look.', 1,
        'A little satin goes a long way.', 'That look gets the photographers, and the wrong door.',
        choice('Sequin cape', 'cape'), choice('Satin column', 'gown', '#9d466f'), choice('Tennis whites', 'shirt')),
      prop('The scanner reads the small gold square. What goes under it?', 2,
        'The door clicks open.', 'The scanner blinks in polite confusion.',
        choice('Lipstick', 'lipstick'), choice('Coat ticket', 'ticket'), choice('Gold invite', 'invite')),
    ],
  },
  {
    name: 'The Wrong Table', place: 'THE ORCHID ROOM', palette: 'amber', set: 'table', guest: 'aunt', outfit: '#b75a55',
    ending: 'Lady Voss orders Cleo dessert and quietly moves her closer to Theo.',
    beats: [
      prop('The first course is soup. Lady Voss is watching Cleo’s silverware.', 0,
        'A flawless first spoonful.', 'That utensil has a different appointment.',
        choice('Soup spoon', 'spoon'), choice('Salad fork', 'fork'), choice('Butter knife', 'knife')),
      dialogue('Lady Voss asks whose seat Cleo stole. Cleo’s place card says “Cleo.”', 1,
        'Lady Voss almost smiles.', 'The whole table stops chewing.',
        '“The seating chart is classified.”', '“Mine, unless there’s another Cleo.”', '“I’ll trade it for dessert.”'),
    ],
  },
  {
    name: 'The Heiress Test', place: 'THE WEST GALLERY', palette: 'indigo', set: 'gallery', guest: 'aunt', outfit: '#6554a8',
    ending: 'The “priceless sculpture” is a doorstop. Cleo gets invited to the real auction.',
    beats: [
      prop('An unsigned painting is up for auction. Find evidence of who actually owned it.', 2,
        'The lender’s name is right there.', 'That won’t tell you where it came from.',
        choice('Opera glasses', 'glasses'), choice('Champagne flute', 'flute'), choice('Loan tag', 'ticket')),
      dialogue('A collector calls the brushwork “post-money.” Cleo thinks it looks like a storm.', 0,
        'Even the artist turns to listen.', 'The collector doubles down on the jargon.',
        '“It feels like rain about to break.”', '“Definitely worth a yacht.”', '“I only buy things in beige.”'),
    ],
  },
  {
    name: 'Paparazzi Proof', place: 'THE GLASS TERRACE', palette: 'blue', set: 'flash', guest: 'theo', outfit: '#4576ab',
    ending: 'The only photo that runs shows Cleo laughing with the man who lent her his jacket.',
    beats: [
      outfit('The terrace is freezing. Keep the formal look and give Cleo one warm layer.', 2,
        'Theo finally gets to offer his jacket.', 'The temperature wins this round.',
        choice('Silk fan', 'fan'), choice('Pearl choker', 'pearls'), choice('Velvet jacket', 'jacket', '#283d67')),
      dialogue('A reporter asks whether Theo paid for Cleo’s evening. He just lent her a jacket.', 1,
        'Even the reporter laughs.', 'That line sounds like tomorrow’s headline.',
        '“Ask my publicist.”', '“Only in outerwear.”', '“Yes, and I bill by the hour.”'),
      prop('A friend wants one candid photo. Leave the press flash off.', 0,
        'One lovely, quiet photograph.', 'So much for a quiet exit.',
        choice('Pocket camera', 'camera'), choice('Press flash', 'flash'), choice('Megaphone', 'megaphone')),
    ],
  },
  {
    name: 'The Yacht Mix-Up', place: 'PIER SEVEN', palette: 'mint', set: 'yacht', guest: 'theo', outfit: '#43877f',
    ending: 'Cleo saves the boat. Theo admits he has never successfully parked one.',
    beats: [
      prop('The yachts look identical. Which item lists the charter and berth number?', 1,
        'Pier Seven, berth twelve.', 'Nothing here points to a berth.',
        choice('Sunglasses', 'glasses'), choice('Charter stub', 'ticket'), choice('Anchor charm', 'pearls')),
      outfit('The polished deck has just been mopped. Pick the shoes with the most grip.', 0,
        'Solid footing at last.', 'The deck has other plans for those shoes.',
        choice('Rubber deck shoes', 'shoe'), choice('Satin stilettos', 'heel'), choice('Silk slippers', 'slipper')),
      dialogue('Cleo notices the boat drifting and the loose rope at her feet.', 2,
        'Rope secured. The yacht can stay for lunch.', 'The dock is getting farther away.',
        '“Is the scenery supposed to move?”', '“Let’s wait for the skipper.”', '“Theo, help me tie this off.”'),
    ],
  },
  {
    name: 'An Opera Emergency', place: 'THE ROYAL BOX', palette: 'plum', set: 'opera', guest: 'host', outfit: '#a85b8a',
    ending: 'The box applauds Cleo. She bows exactly once and remembers none of the lyrics.',
    beats: [
      prop('A soprano drops her cue sheet. Get the words to her without saying a word.', 2,
        'The cue sheet makes it back before the aria.', 'That’ll get heard in the back row.',
        choice('Bell', 'bell'), choice('Microphone', 'megaphone'), choice('Cue sheet', 'invite')),
      dialogue('The singer wants Cleo to lead a bow. The curtain is still up.', 0,
        'Cleo follows the singer’s cue.', 'That entrance belongs in a different opera.',
        '“I’ll take my cue from you.”', '“Where’s my spotlight?”', '“Let’s bow during the last note.”'),
      outfit('The stage manager asks Cleo to blend into the chorus in all black.', 1,
        'The audience thinks she was cast weeks ago.', 'The director can spot that from the balcony.',
        choice('Gold cape', 'cape'), choice('Black gown', 'gown', '#262331'), choice('Coral jacket', 'jacket')),
    ],
  },
  {
    name: 'The Charity Heist', place: 'THE WINTER GARDEN', palette: 'mint', set: 'garden', guest: 'aunt', outfit: '#43887b',
    ending: 'The wrong crate becomes the evening’s bestselling lot. The shelter gets the proceeds.',
    beats: [
      prop('The auction crate arrived with the wrong contents. Find out what the courier delivered.', 0,
        'The slip says “500 rubber ducks.”', 'That explains exactly zero ducks.',
        choice('Packing slip', 'ticket'), choice('Gala ribbon', 'pearls'), choice('Box of truffles', 'invite')),
      dialogue('The crowd sees the ducks. How can Cleo raise money with what she has?', 2,
        'Five hundred ducks find five hundred sponsors.', 'Lady Voss raises an eyebrow.',
        '“Tell them they’re solid gold.”', '“Hide the crate behind the fern.”', '“Sponsor a duck for the shelter.”'),
      prop('The fundraiser needs names and pledge amounts. Put the right item at the exit.', 1,
        'Every pledge goes on the record.', 'A lovely object with no room for pledges.',
        choice('Orchid vase', 'flute'), choice('Pledge book', 'book'), choice('Lucky duck', 'duck')),
    ],
  },
  {
    name: 'Two Truths & a Tabloid', place: 'THE RED SALON', palette: 'rose', set: 'press', guest: 'theo', outfit: '#b44671',
    ending: 'The full quote runs. Theo asks Cleo to dinner somewhere with paper napkins.',
    beats: [
      dialogue('A cropped interview makes it sound as if Cleo insulted the chef. She was praising him.', 1,
        'The reporter asks for the full recording.', 'That gives the story another day of oxygen.',
        '“Someone should fire the chef.”', '“Play the rest of my answer.”', '“I refuse to discuss soup.”'),
      prop('Which item contains the audio from before and after the cropped quote?', 0,
        'The recording supplies the missing context.', 'There’s nothing to play back.',
        choice('Voice recorder', 'recorder'), choice('Printed headline', 'invite'), choice('Dinner menu', 'book')),
      dialogue('The chef asks Cleo to taste a new dish on camera. The microphone is still live.', 2,
        'A sincere compliment plays beautifully.', 'Everyone heard that.',
        '“I preferred the controversy.”', '“Can I get a royalty?”', '“I’d come back for seconds.”'),
    ],
  },
  {
    name: 'The Fortune Twist', place: 'THE VOSS LIBRARY', palette: 'indigo', set: 'library', guest: 'theo', outfit: '#6757a2',
    ending: 'Theo’s fortune comes from an app that rates public toilets. Cleo asks for the premium tier.',
    beats: [
      prop('Theo’s prototype is locked in the display case. Find the item stamped with the same crest.', 2,
        'The little brass piece fits.', 'The case stays shut.',
        choice('Silk handkerchief', 'fan'), choice('Signet chain', 'pearls'), choice('Crested key', 'key')),
      dialogue('Theo says his fortune came from a toilet-rating app. He’s braced for Cleo to laugh.', 0,
        'Theo laughs first.', 'Theo has heard that one before.',
        '“Finally, a billionaire who solves real problems.”', '“Can we tell people it was banking?”', '“How embarrassing for you.”'),
      prop('Theo offers Cleo a choice of gifts. Pick the one that recalls how they actually met.', 1,
        'Cleo keeps the invitation she almost threw away.', 'Beautiful, but it doesn’t tell their story.',
        choice('Diamond necklace', 'pearls'), choice('First invitation', 'invite'), choice('Golden trophy', 'bell')),
    ],
  },
  {
    name: 'A Very Public Yes', place: 'THE OPAL BALLROOM', palette: 'amber', set: 'ball', guest: 'theo', outfit: '#a84569',
    ending: 'Cleo says yes. They leave the ballroom together to find fries.',
    beats: [
      outfit('The dance rehearsals call for a full turn. Pick a hem that leaves Cleo’s feet free.', 0,
        'The turn lands perfectly.', 'That hem has become a dance partner.',
        choice('Tea-length silk', 'gown', '#c87170'), choice('Cathedral train', 'cape'), choice('Floor-length velvet', 'jacket')),
      prop('The lights go out just before Theo’s proposal. Find a quiet source of light.', 2,
        'The room gathers around the warm glow.', 'That would interrupt the whole moment.',
        choice('Air horn', 'megaphone'), choice('Press strobe', 'flash'), choice('Table lantern', 'lantern')),
      dialogue('Theo asks Cleo what she wants after the crowd goes home.', 1,
        'Theo knows a place that serves fries until two.', 'Theo waits for the honest answer.',
        '“A bigger ballroom.”', '“A life with you. And fries.”', '“Can we run that by the press?”'),
    ],
  },
];
