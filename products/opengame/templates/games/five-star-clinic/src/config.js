export const VIEW = { width: 390, height: 780 };
export const RULES = {
  maxBeds: 3, maxStaff: 3, wait: 19, staffSpeed: 0.18, bedSpeed: 0.12,
  comboWindow: 5, maxCombo: 5, maxTick: 0.05
};

export const WARDS = [
  { name: 'General', doctor: 'Dr. Sprout', cost: 0, bed: 44, hire: 52, time: 3.3, fee: 23,
    light: '#a9f9dc', bright: '#57ddb3', mid: '#369f9a', dark: '#216166',
    cases: ['Disco hiccups', 'Monday fever', 'Backward yawns'] },
  { name: 'Dental', doctor: 'Dr. Molar', cost: 65, bed: 55, hire: 64, time: 4.4, fee: 35,
    light: '#d7d3ff', bright: '#a99cf8', mid: '#7567c1', dark: '#514881',
    cases: ['Bubblegum bite', 'Chatter teeth', 'Candy crunch'] },
  { name: 'Optics', doctor: 'Dr. Iris', cost: 90, bed: 64, hire: 74, time: 5.4, fee: 47,
    light: '#abeaff', bright: '#62ccef', mid: '#3a8ebd', dark: '#275a86',
    cases: ['Upside-down vision', 'Rainbow squint', 'Wandering wink'] },
  { name: 'Recovery', doctor: 'Dr. Bounce', cost: 112, bed: 76, hire: 87, time: 6.2, fee: 62,
    light: '#ffe4b8', bright: '#f0ac73', mid: '#ad695d', dark: '#794657',
    cases: ['Jelly knees', 'Trampoline toes', 'Rubber elbows'] }
];

// Each wave is a repeating sequence of ward indices. Higher accreditation raises the stakes.
export const LEVELS = [
  { name: 'First Shift', cash: 100, seconds: 40, target: 8, misses: 5, wards: 2, gap: 3.3, wave: [0,0,1,0,1,0], line: 'Open Dental and get your first eight patients back on their feet.' },
  { name: 'Sweet Tooth', cash: 116, seconds: 45, target: 11, misses: 5, wards: 2, gap: 2.9, wave: [0,1,0,1,1,0], line: 'An extra dentist and bed will keep the candy crowd moving.' },
  { name: 'Clear View', cash: 145, seconds: 49, target: 13, misses: 5, wards: 3, gap: 2.8, wave: [0,1,0,2,2,1,0,2], line: 'Open Optics as soon as the first consultation fees come in.' },
  { name: 'Weekend Rush', cash: 164, seconds: 53, target: 16, misses: 5, wards: 3, gap: 2.45, wave: [0,1,2,0,0,1,2,2,0], line: 'Use the first fees to expand whichever ward is filling fastest.' },
  { name: 'Bounce Back', cash: 200, seconds: 60, target: 19, misses: 5, wards: 4, gap: 2.4, wave: [0,1,0,2,3,0,3,2,1], line: 'Get Recovery running before the trampoline club arrives.' },
  { name: 'Double Booking', cash: 230, seconds: 64, target: 23, misses: 5, wards: 4, gap: 2.25, wave: [0,1,2,3,3,2,1,0,1,3], line: 'Back-to-back appointments reward fully staffed wards.' },
  { name: 'Night Shift', cash: 248, seconds: 70, target: 28, misses: 4, wards: 4, gap: 2.1, wave: [0,2,1,3,2,2,3,0,1,3], line: 'Watch patience closely as the late-night specialists fill up.' },
  { name: 'City Circuit', cash: 275, seconds: 75, target: 32, misses: 4, wards: 4, gap: 2.0, wave: [0,1,2,3,3,1,2,0,3,2], line: 'Keep reinvesting to handle a steady stream from every ward.' },
  { name: 'Accreditation', cash: 310, seconds: 81, target: 38, misses: 4, wards: 4, gap: 1.85, wave: [0,1,2,3,3,2,1,0,3,2,1,3], line: 'Staff the longest treatments early to keep your rating intact.' },
  { name: 'Five Stars', cash: 340, seconds: 88, target: 45, misses: 3, wards: 4, gap: 1.72, wave: [0,1,2,3,3,2,3,1,0,2,1,3], line: 'A full city roster and very little room for walkouts.' }
];

export const LOCATIONS = [
  { x: 99, y: 251 }, { x: 291, y: 251 },
  { x: 99, y: 402 }, { x: 291, y: 402 }
];
export const SKINS = ['#f7bf9d', '#bb795d', '#e29a71', '#8c5344'];
export const COATS = ['#ed8ca0', '#f4c27c', '#91bbf3', '#bfb0fa', '#89dfc4'];
