export const TOOLS = {
  star: { label: 'Star', color: '#ffc977', points: 120, size: 1.22, hint: 'Light up the system. Nearby planets will enter orbit.' },
  planet: { label: 'Planet', color: '#a893ff', points: 90, size: 0.9, hint: 'Place within a star’s orbit to form a solar link.' },
  human: { label: 'Human', color: '#7debe4', points: 65, size: 0.38, hint: 'Deploy an explorer near a planet to form a crew link.' },
  asteroid: { label: 'Asteroid', color: '#ff927d', points: 50, size: 0.49, hint: 'Place near a black hole to form a gravity link.' },
  blackhole: { label: 'Black Hole', color: '#e696ff', points: 160, size: 0.92, hint: 'Its gravity captures nearby asteroids.' },
};

const stage = (name, field, budget, goals, links) => ({ name, field, budget, goals, links });

export const STAGES = [
  stage('First Light', 'Build your first solar system.', 5, { star: 1, planet: 2 }, 2),
  stage('Habitable Zone', 'Give an explorer a world to orbit.', 6, { star: 1, planet: 2, human: 1 }, 3),
  stage('Twin Suns', 'Light two suns and connect three worlds.', 7, { star: 2, planet: 3, human: 1 }, 4),
  stage('Dust Belt', 'Build a colony inside an asteroid belt.', 9, { star: 1, planet: 3, human: 1, asteroid: 3 }, 4),
  stage('The Dark Well', 'Catch wandering rocks in a gravity well.', 8, { star: 1, planet: 2, asteroid: 3, blackhole: 1 }, 5),
  stage('Distant Colony', 'Establish a chain of inhabited worlds.', 10, { star: 2, planet: 4, human: 3 }, 7),
  stage('Binary Horizon', 'Build two systems beside a gravity well.', 12, { star: 2, planet: 4, human: 2, asteroid: 2, blackhole: 1 }, 8),
  stage('Gravity Lane', 'Link a dense asteroid field and distant worlds.', 14, { star: 2, planet: 4, human: 2, asteroid: 4, blackhole: 1 }, 10),
  stage('Deep Reach', 'Maintain a colony across three stars.', 16, { star: 3, planet: 5, human: 4, asteroid: 2, blackhole: 1 }, 11),
  stage('Atlas Complete', 'Connect a galaxy of stars, crews and gravity wells.', 20, { star: 3, planet: 6, human: 5, asteroid: 4, blackhole: 2 }, 15),
];

export const SANDBOX = stage('Free Build', 'Create a galaxy at your own pace.', 52, {}, 0);
export const LINK_RULES = {
  planet: { anchor: 'star', range: 6.4, points: 45 },
  human: { anchor: 'planet', range: 4, points: 55 },
  asteroid: { anchor: 'blackhole', range: 5.2, points: 45 },
};
export const BOARD_RADIUS = 22;
export const PALETTES = [
  ['#b59bff', '#4562c6', '#f1b7ff', '#6f60d9'],
  ['#9ef8e5', '#237b9b', '#caf1ff', '#62d9c6'],
  ['#ffce8c', '#a24b80', '#fff0ce', '#fc7ebb'],
  ['#d2b5ff', '#45388d', '#a8cbff', '#a66fdf'],
];
