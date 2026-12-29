export const FIELD = {
  width: 400,
  height: 712,
  lanes: 6,
  firstLane: 45,
  laneGap: 62,
  rowGap: 62,
  launch: 651,
  escape: 154,
  visibleBottom: 625,
  initialRows: 8,
  radius: 23,
};

export const RULES = {
  minGroup: 2,
  chainSeconds: 2.25,
  maxCombo: 5,
  chargeNeeded: 12,
  blastRadius: 148,
  pointsPerBalloon: 75,
};

export const PALETTE = {
  P: { light: '#ffb2c3', body: '#f25788', shade: '#b22567', edge: '#861954', symbol: 'heart' },
  Y: { light: '#fff4a4', body: '#ffc756', shade: '#ea8525', edge: '#b65324', symbol: 'star' },
  T: { light: '#9affdf', body: '#27d6a5', shade: '#12997f', edge: '#106d6d', symbol: 'diamond' },
  B: { light: '#a0e5ff', body: '#54aafb', shade: '#3864d5', edge: '#354aa5', symbol: 'ring' },
  V: { light: '#e5c1ff', body: '#a771f4', shade: '#753fd0', edge: '#57299d', symbol: 'moon' },
  R: { light: '#fffde5', body: '#ffe0a1', shade: '#bf71e9', edge: '#8056a9', symbol: 'rainbow' },
};

export const SPECTRUM = ['#fc76a2', '#ffc964', '#5ce1b9', '#67bbff', '#b786ff'];

// Each string is one six-lane row. A dot leaves an empty lane. The first row starts highest.
export const LEVELS = [
  { name: 'Sunrise Cove', speed: 23, target: 12000, limit: 13,
    rows: ['PPYYTT', 'PPYYTT', 'BBTTPP', '.BTTPP', 'YYBBTT', 'YYBB.T', 'TT.PPP', 'TTYYBB'] },
  { name: 'Lemon Tide', speed: 25, target: 14500, limit: 13,
    rows: ['YY.BBP', 'YTTBPP', 'VTTVYY', 'VV.YYB', 'BPP.YB', 'BPP.TT', 'TYYVVT', 'TTYYVV', 'PPBBTT'] },
  { name: 'Coral Drift', speed: 28, target: 17000, limit: 12,
    rows: ['TTPPVV', 'T.P.VV', 'YYPBBT', 'YVVBBT', 'BVVYPP', '.BTYPP', 'BBTTYY', 'PPVYY.', 'PPVVBB'] },
  { name: 'Lagoon Leap', speed: 30, target: 19500, limit: 12,
    rows: ['BBT.VV', 'BPTTYV', 'PPTYY.', 'VV.BBP', 'TVBBPP', 'TTY.VV', 'YYTTVV', 'BYPPT.', 'BB.PTT'] },
  { name: 'Kite Parade', speed: 33, target: 22000, limit: 11,
    rows: ['P.TTYY', 'PPT.YV', 'VVP.BB', 'VYPPBB', 'TYYV.T', 'TTYVPT', 'BBTVPP', '.BTYYV', 'PPBYYV', 'PPBBTT'] },
  { name: 'Jelly Current', speed: 36, target: 24500, limit: 10,
    rows: ['TTPB.V', 'Y.PBBV', 'YVP.TT', 'VVPPYT', 'B.VYYT', 'BBV.VV', 'PPTYYB', 'P.TYBB', '.TTVPP', 'YYVV.B'] },
  { name: 'Twilight Pier', speed: 39, target: 27000, limit: 10,
    rows: ['VV.PPB', 'VYTPBB', '.YTTVV', 'PY.BBV', 'PYYVBB', 'TT.VYY', 'TVVP.Y', 'BBVPPT', '.BYYTT', 'VVPPBB'] },
  { name: 'Moonfoam Bay', speed: 42, target: 29500, limit: 9,
    rows: ['BB.TTV', 'BYPT.V', 'YYP.VV', 'VPBBYT', 'VBB.YT', 'V.TYPP', 'TTYYPB', 'P.TBBB', 'PVV.BT', 'YYVTT.'] },
  { name: 'Aurora Rush', speed: 46, target: 32000, limit: 9,
    rows: ['PTT.YY', 'P.TVYB', 'BBYV.B', 'BYYPPV', 'TT.YPV', '.TBVVY', 'PPBVYY', 'P.VBBT', 'YYV.BT', 'TTPPVV'] },
  { name: 'Rainbow Regatta', speed: 50, target: 35000, limit: 9,
    rows: ['VVY.TT', 'VYYPBT', 'BBTPBT', 'BYTTVV', 'YY.BVP', 'TTPBBP', 'T.PYPP', 'BBYYVT', 'BP.VVT', 'PPTTY.', 'VVBBYY'] },
];
