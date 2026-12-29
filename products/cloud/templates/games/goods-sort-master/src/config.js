export const RULES = {
  width: 390,
  height: 693.333333,
  slots: 3,
  comboSeconds: 7,
  restockSeconds: 0.85,
  matchPoints: 100,
  timeBonus: 8,
  hintSeconds: 4,
  maxCombo: 5,
};

export const GOODS = {
  A: { name: 'Honey Chips', label: 'CRISP', shape: 'bag', colors: ['#fff09b', '#f9a82b', '#b75121'], ink: '#833515' },
  B: { name: 'Berry Fizz', label: 'FIZZ', shape: 'can', colors: ['#ffd0f0', '#f866a9', '#9d2a76'], ink: '#842459' },
  C: { name: 'Toffee Bear', label: 'BEAR', shape: 'bear', colors: ['#ffe5aa', '#edac63', '#a75438'], ink: '#713c3a' },
  D: { name: 'Orchard Jam', label: 'JAM', shape: 'jar', colors: ['#ffc8c1', '#f96d67', '#a52f54'], ink: '#8c2542' },
  E: { name: 'Cloud Milk', label: 'MILK', shape: 'carton', colors: ['#e8fcff', '#91d7fb', '#4665b5'], ink: '#334b8a' },
  F: { name: 'Mint Bunny', label: 'BUN', shape: 'bunny', colors: ['#dffff2', '#78e0c0', '#268f86'], ink: '#265c62' },
  G: { name: 'Cocoa Cookies', label: 'BITES', shape: 'box', colors: ['#e7d9ff', '#ac87f1', '#5e3f9d'], ink: '#51317e' },
  H: { name: 'Matcha Tea', label: 'TEA', shape: 'bottle', colors: ['#f6ffc1', '#b3d65b', '#5a963d'], ink: '#385729' },
};

export const PALETTE = {
  ivory: '#fff2d8',
  gold: '#ffd08b',
  plum: '#3b263a',
  shadow: '#231626',
  wood: ['#e5ac7c', '#a96658', '#5a3a43'],
  backing: ['#4c3449', '#58394a', '#8f5453'],
};

export const STAGES = [
  { name: 'First Delivery', seconds: 52, waves: ['AA. B.A BB. CC. .C. ...'] },
  { name: 'Corner Market', seconds: 57, waves: ['AB. AC. BDC CD. DBA ...'] },
  { name: 'Pantry Mix', seconds: 64, waves: ['ABE CDD BCA E.B DCE .A.'] },
  { name: 'Full Display', seconds: 66, waves: ['AEB ..A D.. CD. FEB FCB FCD .AE'] },
  { name: 'Double Delivery', seconds: 92, waves: ['E.F FAG BE. DG. A.G FA. E.B DDB', 'AH. ..A CH. .HA C.C ...'] },
  { name: 'Weekend Rush', seconds: 93, waves: ['EHC GCA .A. CBB AGE .GH H.E ..B', '.CH CFH ..F H.. BF. CBB'] },
  { name: 'After School', seconds: 96, waves: ['HC. CEF DHD BHF F.E BD. BE. ..C', 'F.B EH. H.B F.E .E. G.. FGH G.B'] },
  { name: 'Grand Opening', seconds: 104, waves: ['G.A GCF GAB EDF C.E D.D AFB BCE', 'DA. FEC .FA C.C .BE ADD .FB .EB'] },
  { name: 'Night Market', seconds: 103, waves: ['HE. F.A .AB BHB HFG EGA DGD DFE', 'EHC GCA .A. CBB AGE .GH H.E ..B'] },
  { name: 'Market Master', seconds: 108, waves: ['.GA BCC GHA E.A FFH CBE HGE .FB', 'HEF .GG DCF HCD BB. GE. BFE HDC'] },
].map(stage => ({
  ...stage,
  waves: stage.waves.map(wave => wave.split(' ').map(shelf => [...shelf].map(item => item === '.' ? null : item))),
}));
