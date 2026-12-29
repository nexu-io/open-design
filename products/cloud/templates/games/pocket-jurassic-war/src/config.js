export const WORLD = { width: 450, height: 800, lanes: [104, 225, 346], north: 177, south: 597 };
export const RULES = {
  startingAmber: 100, maxAmber: 160, income: 9, bounty: 7,
  maxReserve: 3, maxRank: 3, maxSquad: 9, fortress: 310,
  evolveCosts: [0, 42, 68], roarCost: 36, roarCooldown: 10, roarDamage: 70
};

export const COLORS = {
  ally: { light: '#aff1af', body: '#449f87', dark: '#20544c', belly: '#f4d895', trim: '#f7bb63' },
  rival: { light: '#ffc394', body: '#b74f47', dark: '#642e43', belly: '#ffb779', trim: '#ec886d' },
  gold: '#ffd175', mint: '#b9f6c8', coral: '#ff967f', ink: '#102b29'
};

export const BREEDS = {
  raptor: { name: 'Raptor', role: 'Quick striker', price: 24, hatch: 0.75, hp: 70, damage: 19, speed: 53, range: 16, rate: 0.62 },
  trike: { name: 'Trike', role: 'Frontline guard', price: 34, hatch: 1.1, hp: 155, damage: 20, speed: 32, range: 19, rate: 0.91 },
  spitter: { name: 'Spitter', role: 'Ranged support', price: 30, hatch: 0.95, hp: 62, damage: 20, speed: 37, range: 88, rate: 1.05 }
};

// Each raid lists [seconds from the start, lane index, breed].
const r = 'raptor', t = 'trike', s = 'spitter';
export const STAGES = [
  { name: 'Fernwatch Basin', terrain: 'Fernwatch', cue: 'Fast raiders test every lane.', hue: '#235954', fort: 240, raids: [
    [[4,1,r],[8,0,r],[10,2,r]], [[17,1,t],[19,0,r],[20,2,r]], [[27,0,s],[28,0,t],[30,2,t],[32,1,r]] ] },
  { name: 'Raptor Run', terrain: 'Fernwatch', cue: 'Expect repeated flank attacks.', hue: '#29584a', fort: 265, raids: [
    [[3,0,r],[4,2,r],[7,0,r]], [[13,2,r],[14,1,t],[16,2,s],[18,0,r]], [[24,0,t],[25,2,t],[28,1,r],[30,1,r],[32,0,r]] ] },
  { name: 'Amber Crossing', terrain: 'Amberwood', cue: 'Trikes lead their ranged allies.', hue: '#675141', fort: 285, raids: [
    [[3,1,t],[5,1,s],[8,2,r]], [[14,0,t],[15,0,s],[18,2,t],[19,2,s]], [[25,1,t],[26,2,r],[27,1,s],[29,0,r],[32,2,s]] ] },
  { name: 'Twinfang Pass', terrain: 'Amberwood', cue: 'Both flanks advance together.', hue: '#5f4c48', fort: 305, raids: [
    [[3,0,r],[3,2,r],[7,1,s]], [[13,0,t],[13,2,t],[16,0,r],[16,2,r],[18,1,s]], [[24,0,t],[24,2,t],[26,0,s],[26,2,s],[30,1,t],[33,1,r]] ] },
  { name: 'Ember Caldera', terrain: 'Cinderlands', cue: 'Staggered rushes punish empty lanes.', hue: '#733e40', fort: 325, raids: [
    [[2,1,r],[4,1,r],[7,0,t],[8,2,s]], [[13,0,t],[15,0,s],[16,2,r],[17,2,r],[19,1,s]], [[24,1,t],[26,1,t],[26,0,r],[28,2,t],[29,1,s],[31,2,s]] ] },
  { name: 'Obsidian Gate', terrain: 'Cinderlands', cue: 'Heavy armor controls the center.', hue: '#593e55', fort: 350, raids: [
    [[3,1,t],[5,1,t],[7,2,r],[9,0,s]], [[14,0,t],[14,2,t],[16,1,t],[18,0,s],[18,2,s]], [[24,1,t],[25,0,r],[25,2,r],[27,1,t],[28,1,s],[31,0,t],[31,2,t]] ] },
  { name: 'Moonspore Marsh', terrain: 'Moonspore', cue: 'Spitters form long firing lines.', hue: '#33516a', fort: 370, raids: [
    [[2,0,s],[4,2,s],[6,1,t],[7,1,s]], [[12,0,t],[12,2,r],[14,0,s],[15,2,s],[17,1,s],[19,1,t]], [[23,0,t],[23,2,t],[25,0,s],[25,2,s],[27,1,t],[28,1,s],[31,0,r],[32,2,r]] ] },
  { name: 'Thunderstep Ridge', terrain: 'Moonspore', cue: 'Four raids leave little recovery time.', hue: '#3d4b70', fort: 390, raids: [
    [[2,0,r],[2,2,r],[5,1,t],[7,1,s]], [[12,0,t],[13,2,s],[14,0,s],[16,2,r],[17,1,r]], [[22,2,t],[23,0,r],[24,2,s],[25,1,t],[26,0,t]], [[31,1,t],[31,2,t],[32,0,s],[33,1,s],[34,2,s],[35,0,r]] ] },
  { name: 'Crown of Bones', terrain: 'Bonewilds', cue: 'Armored columns push all three lanes.', hue: '#5f475e', fort: 415, raids: [
    [[2,1,t],[3,0,r],[3,2,r],[6,1,s]], [[11,0,t],[12,1,t],[13,2,t],[14,0,s],[15,1,s],[16,2,s]], [[21,0,t],[22,0,t],[23,2,t],[24,2,s],[25,1,r]], [[30,0,t],[30,1,t],[30,2,t],[32,0,s],[32,1,s],[32,2,s],[34,1,r]] ] },
  { name: 'The Primal Throne', terrain: 'Bonewilds', cue: 'The rival tribe commits its entire army.', hue: '#723d51', fort: 450, raids: [
    [[2,0,t],[2,1,r],[2,2,t],[5,0,s],[5,2,s]], [[10,1,t],[11,0,r],[11,2,r],[12,1,t],[14,1,s],[15,0,s],[15,2,s]], [[20,0,t],[20,2,t],[21,1,t],[23,0,s],[23,2,s],[24,1,r],[25,1,t]], [[29,0,t],[29,1,t],[29,2,t],[31,0,s],[31,1,s],[31,2,s],[33,0,r],[33,1,t],[33,2,r]] ] }
];
