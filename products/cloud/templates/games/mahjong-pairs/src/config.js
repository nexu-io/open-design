export const BACKGROUND = './assets/bg.jpg';
export const TIMING = { frameCap: 0.05, slide: 0.19, combo: 3.2, hint: 4.5 };
export const SCORING = { pair: 100, combo: 50 };
export const PALETTE = {
  ivory: '#fff3d1', jade: '#1e5946', deep: '#0a2824', brass: '#e8ba6d',
  red: '#952c31', green: '#205d44', blue: '#264f70'
};

export const FACES = {
  A: ['coin', 1, 'One circle'], B: ['bamboo', 3, 'Three bamboo'],
  C: ['honor', '中', 'Red dragon'], D: ['coin', 4, 'Four circles'],
  E: ['script', '二', 'Two characters'], F: ['honor', '發', 'Green dragon'],
  G: ['bamboo', 5, 'Five bamboo'], H: ['coin', 6, 'Six circles'],
  I: ['script', '五', 'Five characters'], J: ['honor', '東', 'East wind'],
  K: ['bamboo', 2, 'Two bamboo'], L: ['coin', 5, 'Five circles'],
  M: ['script', '八', 'Eight characters'], N: ['honor', '北', 'North wind'],
  O: ['bamboo', 6, 'Six bamboo'], P: ['coin', 2, 'Two circles'],
  Q: ['script', '三', 'Three characters'], R: ['honor', '南', 'South wind'],
  S: ['coin', 8, 'Eight circles'], T: ['bamboo', 4, 'Four bamboo'],
  U: ['script', '六', 'Six characters']
};

// Each formation contains neighboring pairs. Fold its rows (r) and columns (c)
// to set the opening board. Reversing the folds gives a verified clear route.
export const STAGES = [
  { name: 'First Draw', slides: 10, rows: ['AA..', '.BC.', '.BC.', '..DD'], folds: [['r', 1, 1]] },
  { name: 'Bamboo Walk', slides: 10, rows: ['AABB', '.C.D', '.C.D', 'EEFF'], folds: [['r', 1, -1], ['c', 0, 1]] },
  { name: 'Crimson Gate', slides: 11, rows: ['AABB.', 'C.DEE', 'C.D.F', 'GG..F', '.HH..'], folds: [['r', 1, 1], ['c', 3, -1], ['r', 3, 2]] },
  { name: 'Moon Bridge', slides: 12, rows: ['AABBC', 'DE..C', 'DEFF.', '.GGHI', 'JJ.HI'], folds: [['c', 0, -1], ['r', 2, 2], ['c', 4, 1], ['r', 4, -1]] },
  { name: 'Jade Pavilion', slides: 12, rows: ['AABBC', 'D.E.C', 'DFEGG', '.FHHI', 'JJ.KI', 'LL.K.'], folds: [['r', 0, 1], ['c', 4, -2], ['r', 2, -2], ['c', 1, 1], ['r', 4, 1]] },
  { name: 'Cloud Garden', slides: 13, rows: ['AA.BBC', '.D.E.C', 'FDGEHH', 'F.GIIJ', 'KKL.MJ', 'NNL.M.'], folds: [['r', 1, 2], ['c', 0, 2], ['r', 4, -1], ['c', 4, 1], ['r', 2, 1], ['c', 2, -1]] },
  { name: 'Golden Crossing', slides: 13, rows: ['AABBCD', 'E..FCD', 'EGHFI.', 'JGHKI.', 'JLLKMM', 'NN.OOP', 'QQRR.P'], folds: [['c', 3, 2], ['r', 3, -2], ['c', 0, -2], ['r', 1, 1], ['c', 5, -1], ['r', 6, 2], ['r', 0, -1]] },
  { name: 'Lantern Court', slides: 14, rows: ['ABBCCD', 'AEF..D', 'GEFHHI', 'G.JJ.I', 'KLMMNN', 'KL.OOP', 'QQRR.P'], folds: [['r', 0, 2], ['c', 1, -2], ['r', 4, 1], ['c', 5, 2], ['r', 2, -2], ['c', 2, 1], ['r', 6, -1], ['c', 0, 1]] },
  { name: 'Nine Winds', slides: 14, rows: ['AABCCD', 'E.B.FD', 'EGHHFI', 'JGKKLI', 'JMM.LN', 'OOPP.N', 'QQRSS.', 'TTRUU.'], folds: [['c', 4, -2], ['r', 5, 2], ['c', 0, 1], ['r', 1, -2], ['c', 2, 2], ['r', 7, 1], ['c', 5, -1], ['r', 3, -1], ['c', 1, 1]] },
  { name: 'Imperial Table', slides: 14, rows: ['ABBCCD', 'AEFG.D', 'HEFGII', 'HJJ.KL', 'MMN.KL', 'OPNQQ.', 'OPRRSS', 'TTUU..'], folds: [['r', 0, -2], ['c', 3, 2], ['r', 4, 2], ['c', 5, -2], ['r', 2, 1], ['c', 1, 2], ['r', 6, -1], ['c', 0, -2], ['r', 7, 1], ['c', 4, 1]] }
];
