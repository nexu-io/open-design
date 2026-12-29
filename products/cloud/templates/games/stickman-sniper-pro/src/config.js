export const FIELD = { width: 960, height: 540, scope: 111 };
export const RULES = {
  cooldown: 0.27,
  headScore: 250,
  bodyScore: 100,
  comboBonus: 75,
  ammoBonus: 50,
  secondBonus: 10,
};
export const PALETTE = {
  gold: '#f6bc73',
  target: '#ffc480',
  civilian: '#8ddbd9',
  danger: '#f28273',
  sky: '#263750',
  ground: '#0a131e',
};
export const LANES = [
  { y: 330, from: 77, to: 283, scale: 0.87 },
  { y: 318, from: 345, to: 614, scale: 0.94 },
  { y: 337, from: 677, to: 885, scale: 0.88 },
  { y: 421, from: 151, to: 812, scale: 1.06 },
];

// A figure starts at its fractional position on a lane, with speed in canvas units per second.
const mark = (lane, start, speed = 0, pattern = 'steady') => ({ lane, start, speed, pattern, marked: true });
const decoy = (lane, start, speed = 0) => ({ lane, start, speed, pattern: 'steady', marked: false });

export const STAGES = [
  { name: 'First Light', sector: 'West rooftop', tint: '#b7663b', seconds: 35, ammo: 4,
    brief: 'One amber diamond on the central roof. Aim for the head for a precision bonus.',
    figures: [mark(1, .48), decoy(3, .73, -23)] },
  { name: 'Crosswalk', sector: 'Market district', tint: '#6f527d', seconds: 32, ammo: 5,
    brief: 'Two marks. Follow the moving diamond and spare the blue rings.',
    figures: [mark(0, .7, -46), mark(3, .41), decoy(2, .3, 25), decoy(3, .64, 44)] },
  { name: 'Switchback', sector: 'Waterworks', tint: '#2d777d', seconds: 28, ammo: 5,
    brief: 'Two moving marks on separate roofs. They reverse at the edges.',
    figures: [mark(0, .34, 63), mark(2, .63, -74), decoy(1, .48), decoy(3, .8, -52)] },
  { name: 'Split Level', sector: 'Metro exchange', tint: '#4a5c9e', seconds: 26, ammo: 5,
    brief: 'Three marks across two elevations. The runner below passes through blue traffic.',
    figures: [mark(0, .5), mark(2, .45, 55), mark(3, .15, 99), decoy(3, .35, 47), decoy(3, .77, -59)] },
  { name: 'Behind Glass', sector: 'Glassworks', tint: '#6a6494', seconds: 25, ammo: 5,
    brief: 'Walkers pass behind rooftop structures. Wait for a clear view of the amber diamonds.',
    cover: [[1, .58, 53, 55], [3, .52, 67, 48]],
    figures: [mark(0, .28, 67), mark(1, .23, 92), mark(3, .76, -104), decoy(2, .47, -48), decoy(3, .22, 53)] },
  { name: 'Night Relay', sector: 'Broadcast ridge', tint: '#796750', seconds: 23, ammo: 6,
    brief: 'Four marks move in bursts. Use their stops to build a precision streak.',
    figures: [mark(0, .28, 93, 'burst'), mark(1, .8, -92, 'burst'), mark(2, .26, 95), mark(3, .31, 111, 'burst'), decoy(3, .68, -54)] },
  { name: 'Blue Hour', sector: 'Canal roofs', tint: '#355eaa', seconds: 21, ammo: 5,
    brief: 'Four marks, five rounds. On the lower walkway, a blue ring often crosses your line.',
    cover: [[3, .66, 75, 49]],
    figures: [mark(0, .4, 105), mark(1, .2, 113), mark(2, .7, -104), mark(3, .18, 114), decoy(3, .52, -87), decoy(3, .78, 71)] },
  { name: 'Vanishing Point', sector: 'South junction', tint: '#8f514a', seconds: 19, ammo: 5,
    brief: 'Four quicker marks weave between structures. Watch both edges when a diamond disappears.',
    cover: [[0, .52, 39, 52], [2, .49, 40, 62], [3, .43, 55, 65]],
    figures: [mark(0, .28, 123), mark(1, .2, 130, 'burst'), mark(2, .78, -115), mark(3, .21, 132), decoy(1, .63, -47), decoy(3, .71, -85)] },
  { name: 'Rush Signal', sector: 'Signal yard', tint: '#5b468e', seconds: 18, ammo: 6,
    brief: 'Five marks and fast traffic on the walkway. Score successive headshots to raise your bonus.',
    cover: [[1, .49, 53, 51], [3, .81, 46, 52]],
    figures: [mark(0, .6, -106), mark(1, .27, 128), mark(2, .3, 131), mark(3, .25, 135, 'burst'), mark(3, .7, -126), decoy(3, .46, 71), decoy(3, .91, -68)] },
  { name: 'Last Transmission', sector: 'The high line', tint: '#863f58', seconds: 16, ammo: 6,
    brief: 'Five diamonds, one spare round. Fast walkers and rooftop cover guard the final assignment.',
    cover: [[0, .53, 43, 54], [1, .65, 50, 58], [2, .52, 48, 57], [3, .52, 66, 61]],
    figures: [mark(0, .72, -138), mark(1, .31, 146, 'burst'), mark(2, .25, 132, 'burst'), mark(3, .21, 144), mark(3, .82, -149), decoy(1, .88, -43), decoy(3, .36, 88), decoy(3, .71, -89)] },
];
