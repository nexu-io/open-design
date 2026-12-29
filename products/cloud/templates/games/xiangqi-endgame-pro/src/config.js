export const SETTINGS = {
  maxDelta: .05,
  replyDelay: .42,
  resultDelay: .58,
  checkScore: 35,
  captureScore: 80,
  mateScore: 300,
};

export const PALETTE = {
  frameLight: '#a27b49',
  frame: '#674729',
  frameDark: '#38281e',
  boardLight: '#547f6a',
  board: '#315747',
  boardDark: '#203e34',
  redPiece: ['#fff1c4', '#efd6a2', '#ae724c', '#c28d58'],
  blackPiece: ['#625b51', '#36392f', '#171f1b', '#ad8751'],
};

// Each entry is [side + piece, file, rank]. A1 is [0, 9]; A10 is [0, 0].
// g general, a advisor, e elephant, h horse, r chariot, c cannon, s soldier.
export const LEVELS = [
  {
    name: 'Seal the Palace', native: '封宮', mate: 1,
    pieces: [['bg',4,0], ['rg',5,9], ['rr',0,1], ['rh',2,2]],
  },
  {
    name: 'Double Cannons', native: '雙炮', mate: 1,
    pieces: [['bg',4,0], ['rg',5,9], ['rc',4,5], ['rc',2,6], ['ba',3,0], ['ba',5,0], ['rh',2,2]],
  },
  {
    name: 'The Horse Fork', native: '馬叉', mate: 2,
    pieces: [['bg',3,0], ['rg',5,9], ['rh',1,0], ['rr',0,0], ['br',3,4], ['ba',3,2]],
  },
  {
    name: 'The Chariot Offering', native: '棄車', mate: 2,
    pieces: [['bg',4,0], ['rg',5,9], ['rr',0,0], ['rr',3,3], ['rh',2,2], ['ba',4,1], ['br',3,0]],
  },
  {
    name: 'Borrowed Screen', native: '借炮', mate: 2,
    pieces: [['bg',5,1], ['rg',3,9], ['rc',7,4], ['rc',5,2], ['rr',3,2], ['ba',3,0], ['ba',5,0]],
  },
  {
    name: 'Cut the Retreat', native: '截路', mate: 3,
    pieces: [['bg',4,1], ['rg',5,9], ['rr',2,7], ['rc',5,1], ['rh',1,3], ['br',4,7], ['ba',5,0]],
  },
  {
    name: 'The Cannon Fortress', native: '炮陣', mate: 3,
    pieces: [['bg',4,1], ['rg',5,9], ['rc',8,5], ['rc',7,3], ['rh',3,4], ['ba',3,2], ['ba',3,0], ['be',6,4]],
  },
  {
    name: 'Split the Guard', native: '破士', mate: 3,
    pieces: [['bg',5,1], ['rg',3,9], ['rr',5,3], ['rc',5,4], ['rh',6,4], ['br',0,3], ['ba',5,2]],
  },
  {
    name: 'The Flying General', native: '飛將', mate: 4,
    pieces: [['bg',4,0], ['rg',5,9], ['rr',0,3], ['rc',8,1], ['rh',1,4], ['ba',3,2], ['br',3,3]],
  },
  {
    name: 'The Last Watch', native: '終局', mate: 4,
    pieces: [['bg',5,1], ['rg',3,9], ['rr',7,4], ['rc',4,3], ['rh',4,1], ['ba',3,2], ['br',5,4]],
  },
];
