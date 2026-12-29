export const RULES = Object.freeze({ width: 400, minHeight: 710, frameLimit: 0.05, travel: 0.26 });
export const INK = {
  dark: '#142a42', deep: '#102137', stone: '#334e6a', stoneLight: '#62809b',
  gold: '#ffcd70', goldLight: '#fff1b3', teal: '#8ff6d8', red: '#ff9997', white: '#fff9e7',
  glass: '#12253a',
};

const foe = (power, kind, ward) => ({ power, kind, ward, type: 'foe' });
const chest = (power, ward) => ({ power, ward, kind: 'chest', type: 'chest' });

// Rooms are listed left to right, from the bottom floor up. A ward names a zero-based room index.
export const LEVELS = [
  { name: 'Sunrise Keep', power: 8, tint: '#509aa2', rooms: [
    foe(4, 'slime'), foe(10, 'goblin'), chest(6, 0), foe(17, 'wisp'), foe(35, 'ogre'), foe(58, 'wyvern'),
  ] },
  { name: 'Mossgate', power: 7, tint: '#62955e', rooms: [
    foe(9, 'goblin'), foe(3, 'slime'), foe(16, 'wisp'), chest(8, 0), foe(31, 'ogre'), foe(65, 'wyvern'),
  ] },
  { name: 'Lantern Watch', power: 10, tint: '#a7765b', rooms: [
    foe(13, 'goblin'), chest(11, 3), foe(22, 'wisp'), foe(5, 'slime'), foe(50, 'ogre'), foe(96, 'wyvern'),
  ] },
  { name: 'Frostvault', power: 11, tint: '#668bc4', rooms: [
    foe(28, 'wisp'), foe(10, 'slime'), chest(9, 4), foe(18, 'goblin'), foe(37, 'ogre'), foe(98, 'wyvern'),
  ] },
  { name: 'Ember Court', power: 12, tint: '#ba705e', rooms: [
    foe(11, 'goblin'), foe(21, 'wisp', 4), foe(32, 'ogre'), chest(18, 2),
    foe(19, 'slime'), foe(98, 'wyvern'), foe(118, 'ogre'), foe(215, 'wyvern'),
  ] },
  { name: 'Moonwell', power: 14, tint: '#8b78bc', rooms: [
    chest(20, 2), foe(31, 'ogre'), foe(24, 'wisp'), foe(13, 'slime'),
    foe(72, 'goblin'), foe(98, 'ogre', 4), foe(225, 'wyvern'), foe(475, 'wyvern'),
  ] },
  { name: 'Thornhold', power: 17, tint: '#638d7c', rooms: [
    foe(28, 'goblin'), foe(16, 'slime'), foe(55, 'wisp', 7), foe(35, 'ogre'),
    foe(97, 'ogre'), chest(36, 3), foe(244, 'wyvern'), foe(144, 'wyvern'),
  ] },
  { name: 'Storm Belfry', power: 19, tint: '#6786aa', rooms: [
    foe(26, 'wisp'), foe(40, 'ogre', 5), foe(18, 'slime'), chest(22, 4),
    foe(59, 'goblin'), foe(62, 'wyvern'), foe(229, 'ogre'), foe(455, 'wyvern', 6),
  ] },
  { name: 'Gilded Spire', power: 21, tint: '#b78b52', rooms: [
    foe(48, 'ogre'), foe(37, 'wisp', 6), foe(20, 'slime'), foe(39, 'goblin'),
    chest(41, 0), foe(219, 'ogre'), foe(141, 'wyvern'), foe(540, 'wyvern'),
  ] },
  { name: 'Crown of Clouds', power: 24, tint: '#ad7090', rooms: [
    foe(81, 'ogre'), foe(46, 'wisp', 4), chest(51, 0), foe(23, 'slime'),
    foe(45, 'goblin'), foe(468, 'wyvern'), foe(212, 'ogre', 7), foe(192, 'wyvern'),
  ] },
];
