export const FIELD = { width: 1280, height: 720, floor: 570, left: 118, right: 1162 };
export const RULES = {
  step: 1 / 120, maxFrame: 0.05, gravity: 1360, jump: 596,
  speed: 333, acceleration: 2250, radius: 15, kickRange: 81,
  kickCooldown: 0.36, kickWindow: 0.16, goalHold: 1.3, overtime: 12,
};

export const TEAMS = {
  player: { light: '#d0fff4', shirt: '#24e6cc', dark: '#087587', shorts: '#103e5a', skin: '#e7a374', hair: '#182c3d', number: '07' },
  rival: { light: '#fff6c1', shirt: '#ff9b56', dark: '#b6384e', shorts: '#552943', skin: '#b87354', hair: '#3c2132', number: '10' },
};

const stage = (name, rival, note, time, target, speed, reaction, bar, serve, style, wash) =>
  ({ name, rival, note, time, target, speed, reaction, bar, serve, style, wash });

export const STAGES = [
  stage('Palm Court', 'Sunny Strikers', 'A wide goal and room to find your shot.', 45, 2, 211, 0.34, 150, -55, 'press', '#168d90'),
  stage('Coral Cove', 'Coral Rovers', 'A deeper defender waits near their goal.', 44, 2, 231, 0.29, 139, 28, 'guard', '#e46d54'),
  stage('Harbor Dash', 'Harbor Jets', 'A quicker rival closes down loose balls.', 42, 2, 254, 0.23, 136, 0, 'press', '#0f65a5'),
  stage('Trade Winds', 'Kite United', 'Watch for chipped shots over your head.', 47, 3, 263, 0.22, 145, 62, 'lob', '#2f9d83'),
  stage('Ember Bay', 'Ember City', 'Three goals against a tighter net.', 45, 3, 270, 0.20, 125, -42, 'guard', '#c75767'),
  stage('High Tide', 'Tidal Athletic', 'An aerial rival challenges for volleys.', 44, 3, 281, 0.17, 135, 45, 'air', '#176a9e'),
  stage('Gold Coast', 'Golden Eleven', 'A fast press leaves space behind it.', 40, 3, 296, 0.15, 122, 18, 'press', '#c38343'),
  stage('Afterglow', 'Violet FC', 'Read the lob and hit the counter.', 42, 3, 307, 0.13, 119, -18, 'lob', '#774484'),
  stage('Moon Break', 'Night Runners', 'Beat a quick aerial rival to the ball.', 39, 3, 316, 0.11, 114, 53, 'air', '#344b8d'),
  stage('Blitz Final', 'Blitz All-Stars', 'Four goals or the lead at the buzzer.', 45, 4, 326, 0.09, 108, 72, 'air', '#823b62'),
];
