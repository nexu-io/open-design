export const FIELD = { width: 1280, height: 720 };
export const RULES = {
  marchSpeed: 240,
  garrisonCap: 99,
  reserve: 1,
  growth: { player: 1.2, enemy: 0.84 },
  chainSeconds: 9,
  captureScore: 100,
  victoryScore: 400,
  forces: [0.5, 0.75, 1],
  sites: {
    keep: { name: 'Citadel', growth: 2.25, armor: 0 },
    camp: { name: 'Outpost', growth: 1.6, armor: 0 },
    fort: { name: 'Bastion', growth: 1, armor: 5 },
  },
};

export const COLORS = {
  player: { bright: '#73ffdf', mid: '#26a991', deep: '#14605b' },
  enemy: { bright: '#ff9a83', mid: '#db624c', deep: '#843931' },
  neutral: { bright: '#ffdfa2', mid: '#b58e53', deep: '#5a4834' },
};

// Site entries are [x, y, owner, troops, type]. Roads connect zero-based site indices.
const stage = (name, region, briefing, ai, sites, roads) => ({ name, region, briefing, ai, sites, roads });

export const STAGES = [
  stage('The Crossing', 'Dusk River', 'Take the two empty outposts before pushing on the red citadel.', [8, 16, 0.55], [
    [180, 360, 'player', 32, 'keep'], [395, 235, 'neutral', 6, 'camp'],
    [395, 495, 'neutral', 10, 'camp'], [635, 360, 'neutral', 13, 'fort'],
    [860, 235, 'enemy', 14, 'camp'], [1090, 360, 'enemy', 23, 'keep'],
    [860, 495, 'neutral', 8, 'camp'],
  ], [[0, 1], [0, 2], [1, 3], [2, 3], [1, 4], [3, 4], [3, 6], [4, 5], [5, 6]]),
  stage('Copper Pass', 'Copper Hills', 'Claim a ridge outpost to open a second attack route.', [6.6, 12, 0.6], [
    [155, 330, 'player', 27, 'keep'], [365, 485, 'player', 10, 'camp'],
    [365, 200, 'neutral', 9, 'camp'], [600, 335, 'neutral', 18, 'fort'],
    [805, 530, 'neutral', 10, 'camp'], [850, 186, 'enemy', 21, 'camp'],
    [1110, 345, 'enemy', 28, 'keep'],
  ], [[0, 1], [0, 2], [1, 3], [1, 4], [2, 3], [2, 5], [3, 5], [3, 6], [4, 6], [5, 6]]),
  stage('Twin fords', 'The Floodplain', 'Reinforce your exposed lower outpost before advancing.', [6, 10, 0.62], [
    [165, 200, 'player', 32, 'keep'], [185, 498, 'player', 10, 'camp'],
    [425, 340, 'neutral', 12, 'fort'], [640, 195, 'neutral', 13, 'camp'],
    [640, 500, 'enemy', 17, 'camp'], [865, 340, 'neutral', 10, 'camp'],
    [1105, 200, 'enemy', 28, 'keep'], [1090, 500, 'enemy', 16, 'camp'],
  ], [[0, 1], [0, 2], [0, 3], [1, 2], [1, 4], [2, 3], [2, 4], [3, 5], [3, 6], [4, 5], [4, 7], [5, 6], [5, 7]]),
  stage('Cinder Wall', 'Ash Divide', 'Bastions absorb five extra troops. Send a large force against them.', [5.6, 9, 0.65], [
    [150, 385, 'player', 34, 'keep'], [330, 185, 'player', 14, 'camp'],
    [415, 520, 'neutral', 11, 'camp'], [585, 230, 'neutral', 23, 'fort'],
    [670, 460, 'enemy', 17, 'fort'], [885, 188, 'neutral', 11, 'camp'],
    [930, 525, 'enemy', 19, 'camp'], [1120, 345, 'enemy', 34, 'keep'],
  ], [[0, 1], [0, 2], [0, 3], [1, 3], [2, 4], [3, 4], [3, 5], [4, 6], [5, 7], [6, 7]]),
  stage('Broken Crown', 'King’s Basin', 'Split your advance and bring both wings to the center.', [5.1, 8, 0.67], [
    [160, 345, 'player', 34, 'keep'], [365, 168, 'neutral', 12, 'camp'],
    [365, 520, 'player', 16, 'camp'], [595, 345, 'neutral', 26, 'keep'],
    [630, 165, 'enemy', 17, 'camp'], [640, 525, 'neutral', 17, 'fort'],
    [870, 350, 'enemy', 21, 'fort'], [1090, 180, 'enemy', 30, 'keep'],
    [1100, 520, 'enemy', 17, 'camp'],
  ], [[0, 1], [0, 2], [0, 3], [1, 3], [1, 4], [2, 3], [2, 5], [3, 4], [3, 5], [3, 6], [4, 7], [5, 8], [6, 7], [6, 8]]),
  stage('Night March', 'Obsidian Reach', 'The far edge has fewer defenders. Open a flank early.', [4.8, 7, 0.7], [
    [145, 225, 'player', 30, 'keep'], [150, 485, 'player', 20, 'camp'],
    [365, 350, 'neutral', 22, 'fort'], [525, 167, 'neutral', 9, 'camp'],
    [525, 525, 'neutral', 12, 'camp'], [755, 350, 'enemy', 26, 'keep'],
    [895, 180, 'enemy', 16, 'camp'], [910, 520, 'enemy', 17, 'fort'],
    [1130, 345, 'enemy', 30, 'keep'],
  ], [[0, 1], [0, 2], [0, 3], [1, 2], [1, 4], [2, 5], [3, 5], [3, 6], [4, 5], [4, 7], [5, 6], [5, 7], [6, 8], [7, 8]]),
  stage('Ember Ring', 'The Caldera', 'Hold the south road while breaking the northern ring.', [4.4, 6, 0.72], [
    [135, 360, 'player', 37, 'keep'], [335, 192, 'neutral', 16, 'fort'],
    [326, 525, 'player', 16, 'camp'], [565, 170, 'enemy', 23, 'camp'],
    [590, 360, 'neutral', 25, 'keep'], [565, 536, 'neutral', 13, 'camp'],
    [810, 180, 'enemy', 21, 'fort'], [820, 525, 'enemy', 19, 'camp'],
    [1120, 350, 'enemy', 37, 'keep'],
  ], [[0, 1], [0, 2], [0, 4], [1, 3], [1, 4], [2, 4], [2, 5], [3, 6], [3, 4], [4, 6], [4, 7], [5, 7], [6, 8], [7, 8]]),
  stage('Siege of Meridian', 'Meridian Gate', 'Establish a strong northern line. The enemy has three citadels.', [4, 5, 0.75], [
    [140, 335, 'player', 38, 'keep'], [330, 168, 'player', 18, 'camp'],
    [330, 517, 'neutral', 17, 'camp'], [545, 210, 'neutral', 16, 'camp'],
    [575, 475, 'enemy', 25, 'keep'], [770, 160, 'enemy', 25, 'fort'],
    [790, 340, 'neutral', 23, 'fort'], [850, 525, 'enemy', 26, 'camp'],
    [1110, 180, 'enemy', 29, 'keep'], [1100, 450, 'enemy', 35, 'keep'],
  ], [[0, 1], [0, 2], [0, 3], [1, 3], [2, 4], [3, 4], [3, 5], [3, 6], [4, 6], [4, 7], [5, 6], [5, 8], [6, 8], [6, 9], [7, 9], [8, 9]]),
  stage('Red Horizon', 'The Last Range', 'Use both of your citadels. Break the middle before the enemy links up.', [3.7, 5, 0.77], [
    [145, 205, 'player', 35, 'keep'], [145, 510, 'player', 25, 'keep'],
    [385, 172, 'neutral', 14, 'camp'], [390, 526, 'neutral', 18, 'fort'],
    [550, 350, 'enemy', 23, 'camp'], [720, 182, 'enemy', 26, 'fort'],
    [720, 520, 'enemy', 21, 'camp'], [925, 338, 'enemy', 32, 'keep'],
    [1130, 173, 'enemy', 28, 'camp'], [1130, 515, 'enemy', 36, 'keep'],
  ], [[0, 1], [0, 2], [0, 4], [1, 3], [1, 4], [2, 4], [2, 5], [3, 4], [3, 6], [4, 5], [4, 6], [5, 7], [5, 8], [6, 7], [6, 9], [7, 8], [7, 9], [8, 9]]),
  stage('The High Throne', 'Throne of Ash', 'Take the outer roads, then strike the throne from two sides.', [3.4, 4, 0.8], [
    [145, 365, 'player', 40, 'keep'], [310, 165, 'player', 17, 'camp'],
    [315, 532, 'player', 17, 'camp'], [515, 190, 'neutral', 16, 'fort'],
    [520, 511, 'neutral', 16, 'fort'], [560, 350, 'enemy', 26, 'keep'],
    [770, 165, 'enemy', 22, 'camp'], [790, 530, 'enemy', 22, 'camp'],
    [875, 350, 'enemy', 30, 'fort'], [1120, 222, 'enemy', 40, 'keep'],
    [1110, 495, 'enemy', 25, 'keep'],
  ], [[0, 1], [0, 2], [0, 5], [1, 3], [2, 4], [3, 5], [3, 6], [4, 5], [4, 7], [5, 8], [6, 8], [6, 9], [7, 8], [7, 10], [8, 9], [8, 10], [9, 10]]),
];
