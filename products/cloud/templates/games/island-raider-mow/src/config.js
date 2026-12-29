export const WIDTH = 390;
export const HEIGHT = 694;
export const FIELD = { left: 17, right: 373, top: 88, bottom: 603 };
export const HERO = { speed: 173, hp: 100, radius: 11, damage: 16, cadence: .46, reach: 245, magnet: 51 };

export const COLORS = {
  ink: '#112c36', white: '#fff8e9', mint: '#72ffe0', jade: '#128b83', gold: '#ffd17a',
  orange: '#ff9a51', coral: '#ff695c', violet: '#b899ff', foam: '#c7fff4'
};

export const RAIDERS = {
  deck:   { name: 'Deckhand', hp: 25, speed: 55, radius: 10, damage: 11, xp: 2, points: 80, color: '#ed7155', light: '#ffd09c' },
  rush:   { name: 'Cutlass', hp: 19, speed: 91, radius: 8, damage: 10, xp: 2, points: 100, color: '#e9a241', light: '#fff0a5' },
  heavy:  { name: 'Enforcer', hp: 68, speed: 38, radius: 15, damage: 18, xp: 4, points: 180, color: '#865cc2', light: '#dfb8ff' },
  gunner: { name: 'Flare Gunner', hp: 36, speed: 48, radius: 11, damage: 12, xp: 3, points: 150, color: '#d94876', light: '#ffc2ce', shot: 2.65 },
  boss:   { name: 'Harbor Captain', hp: 252, speed: 36, radius: 24, damage: 24, xp: 10, points: 800, color: '#b43550', light: '#ffcf83', shot: 1.9 }
};

// Wave entries set the name, seconds, raiders per squad, seconds between squads, formation and roster.
export const STAGES = [
  { name: 'Palm Landing', area: 'THE LAGOON', tint: '#33cab4', threat: 1, waves: [
    ['Scouts ashore', 11, 3, 2.2, 'shore', ['deck']],
    ['Flanking party', 13, 4, 2.15, 'pincer', ['deck', 'rush', 'deck']],
    ['Hold the beach', 15, 5, 2.2, 'ring', ['deck', 'rush', 'heavy']]
  ] },
  { name: 'Smuggler’s Cove', area: 'THE LAGOON', tint: '#56dba1', threat: 1.05, waves: [
    ['Cutlass crew', 12, 4, 2.2, 'shore', ['rush', 'deck']],
    ['Flares at dusk', 14, 4, 2.05, 'pincer', ['deck', 'gunner', 'rush']],
    ['Cove lockdown', 16, 5, 2.1, 'ring', ['rush', 'heavy', 'gunner']]
  ] },
  { name: 'Sunken Jetty', area: 'THE LAGOON', tint: '#69d8ed', threat: 1.1, captain: 'Jetty Warden', waves: [
    ['Dock brawl', 13, 4, 2.1, 'shore', ['heavy', 'deck', 'deck']],
    ['Crossfire', 14, 5, 2.2, 'pincer', ['gunner', 'rush', 'deck']],
    ['Warden’s watch', 15, 5, 2.0, 'ring', ['heavy', 'rush', 'gunner']]
  ] },
  { name: 'Saltwind Pass', area: 'THE OUTER REEF', tint: '#e2c968', threat: 1.16, waves: [
    ['High tide', 13, 5, 2.15, 'pincer', ['rush', 'deck']],
    ['Bottleneck', 15, 5, 2.05, 'shore', ['heavy', 'gunner', 'rush']],
    ['Riptide', 17, 6, 2.05, 'ring', ['rush', 'heavy', 'rush', 'deck']]
  ] },
  { name: 'Coral Battery', area: 'THE OUTER REEF', tint: '#ffaa7c', threat: 1.22, waves: [
    ['Warning shots', 13, 5, 2.15, 'shore', ['gunner', 'deck']],
    ['Battery line', 15, 5, 1.95, 'pincer', ['gunner', 'heavy', 'rush']],
    ['Shellbreak', 18, 6, 2.05, 'ring', ['heavy', 'gunner', 'rush', 'deck']]
  ] },
  { name: 'Blackfin Anchorage', area: 'THE OUTER REEF', tint: '#dd9acb', threat: 1.27, captain: 'Blackfin', waves: [
    ['Boarding call', 14, 5, 2.05, 'pincer', ['deck', 'rush', 'heavy']],
    ['Deck guns', 15, 6, 2.15, 'shore', ['gunner', 'rush', 'gunner']],
    ['Blackfin’s guard', 18, 6, 2.1, 'ring', ['heavy', 'gunner', 'rush']]
  ] },
  { name: 'Stormglass Beach', area: 'THE STORM COAST', tint: '#a0bafa', threat: 1.32, waves: [
    ['Storm runners', 14, 5, 1.9, 'ring', ['rush', 'rush', 'deck']],
    ['Swell', 16, 6, 2.0, 'pincer', ['heavy', 'deck', 'gunner']],
    ['Eye of the storm', 19, 7, 2.15, 'ring', ['gunner', 'rush', 'heavy', 'rush']]
  ] },
  { name: 'Ember Headland', area: 'THE STORM COAST', tint: '#ff906e', threat: 1.37, waves: [
    ['Signal fires', 15, 5, 1.95, 'shore', ['gunner', 'rush', 'deck']],
    ['Ashfall', 16, 6, 1.95, 'ring', ['rush', 'heavy', 'gunner']],
    ['Break the line', 19, 7, 2.0, 'pincer', ['heavy', 'heavy', 'rush', 'gunner']]
  ] },
  { name: 'Crown of Tides', area: 'THE STORM COAST', tint: '#f7c077', threat: 1.45, captain: 'The Tide Commander', waves: [
    ['Royal vanguard', 15, 6, 2.05, 'pincer', ['heavy', 'rush', 'deck']],
    ['Flare barrage', 18, 6, 1.9, 'ring', ['gunner', 'rush', 'gunner', 'heavy']],
    ['The last landing', 20, 7, 1.95, 'ring', ['heavy', 'rush', 'gunner', 'rush', 'deck']]
  ] }
];

export const PERKS = [
  { id: 'rapid', symbol: 'bolt', name: 'Rapid Relay', detail: 'Fire 20% faster.', max: 5, color: 'mint' },
  { id: 'scatter', symbol: 'spread', name: 'Twin Volley', detail: 'Add a shot to every burst.', max: 3, color: 'gold' },
  { id: 'power', symbol: 'impact', name: 'Hot Rounds', detail: 'Deal 8 more damage per shot.', max: 6, color: 'orange' },
  { id: 'pierce', symbol: 'arrow', name: 'Reef Splitter', detail: 'Shots pass through one more raider.', max: 3, color: 'violet' },
  { id: 'boots', symbol: 'wind', name: 'Tide Runners', detail: 'Move 14% faster.', max: 3, color: 'mint' },
  { id: 'magnet', symbol: 'magnet', name: 'Current Coil', detail: 'Collect XP from farther away.', max: 3, color: 'violet' },
  { id: 'armor', symbol: 'cross', name: 'Field Rations', detail: 'Gain 20 max health and heal 45.', max: 4, color: 'coral' },
  { id: 'pulse', symbol: 'pulse', name: 'Shock Capacitor', detail: 'Pulse hits harder and recharges faster.', max: 4, color: 'gold' }
];

export const XP_TARGET = level => 6 + (level - 1) * 3 + Math.floor((level - 1) ** 1.35);
