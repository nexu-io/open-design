const XiangqiConfig = (() => {
  const opening = 'rheakaehr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RHEAKAEHR';
  // Positions list ranks from Jade's back rank to Red's. Uppercase pieces are Red.
  const levels = [
    { name: 'First Strike', han: '初阵', position: '4k4/9/R3P4/8p/9/9/9/9/9/4K4', depth: 1, budget: 900, tip: 'Move the left chariot to the top rank for mate.' },
    { name: 'Twin Chariots', han: '双车', position: '3ak4/9/9/R5R2/4p4/9/9/9/9/4K4', depth: 1, budget: 1200, tip: 'Use both chariots to take away the general’s escape squares.' },
    { name: 'Cannon Gate', han: '炮门', position: '3aka3/9/4e4/4P1p2/9/9/9/1C2H4/9/3K3R1', depth: 2, budget: 2400, tip: 'A cannon needs exactly one piece between it and its target.' },
    { name: 'Horse Crossing', han: '跃马', position: '3aka3/9/4e4/p3p3p/9/4P4/P3H3P/2CH5/9/3AKR3', depth: 2, budget: 3400, tip: 'Keep the horse’s first step clear and look for forks.' },
    { name: 'River Patrol', han: '巡河', position: '3akaer1/9/2h5e/p3p3p/6c2/2P6/P3H3P/1C4C2/9/R1EAKAE2', depth: 2, budget: 4500, tip: 'Crossed soldiers can advance sideways to support an attack.' },
    { name: 'Hidden Battery', han: '藏锋', position: '2eakae1r/9/2h1c1h2/p3p3p/9/9/P1P1P3P/1C2C1H2/9/R1EAKAE1R', depth: 2, budget: 5500, tip: 'Think about what your opponent can use as a cannon screen.' },
    { name: 'Palace Siege', han: '围城', position: 'r2akae2/9/2h1ec3/p1p1p1p1p/6h2/2P6/P3P1P1P/2H1C1H2/9/R1EAKAE1R', depth: 3, budget: 7500, tip: 'Watch the palace diagonals as you close in.' },
    { name: 'Iron Flank', han: '铁翼', position: 'r1eakae1r/9/1ch3h2/p1p1p3p/6p2/2P6/P3P1P1P/1CH3HC1/9/R1EAKAE1R', depth: 3, budget: 9200, tip: 'Open a file for a chariot before committing your cannons.' },
    { name: 'Central Cannon', han: '中炮', position: 'r1eakaehr/9/1ch4c1/p1p1p1p1p/9/9/P1P1P1P1P/4C2C1/9/RHEAKAEHR', depth: 3, budget: 11500, tip: 'Turn the central cannon into a threat without losing your flank.' },
    { name: 'Grandmaster Court', han: '棋宗', position: opening, depth: 4, budget: 16000, tip: 'Develop your horses and chariots before opening the center.' },
  ];
  return {
    levels, opening,
    width: 390, height: 760, grid: { x: 39, y: 197, cell: 39 },
    aiDelay: .34, moveTime: .23, reducedMoveTime: .06, maxDt: .05,
    value: { k: 10000, a: 115, e: 120, h: 295, r: 610, c: 325, p: 75 },
    glyphs: { k: ['帥', '將'], a: ['仕', '士'], e: ['相', '象'], h: ['傌', '馬'], r: ['俥', '車'], c: ['炮', '砲'], p: ['兵', '卒'] },
    names: { k: 'general', a: 'advisor', e: 'elephant', h: 'horse', r: 'chariot', c: 'cannon', p: 'soldier' },
    palette: {
      ink: '#201510', ivory: '#fff0cb', muted: '#c6ad83', gold: '#f0bc64',
      jade: '#a9ddc2', red: '#a92d25', vermilion: '#ff806c',
      wood: ['#f0cb8e', '#c58a4f', '#e8b77a', '#b6753d'],
      redPiece: ['#ffebc6', '#e3ae71', '#87341f'],
      blackPiece: ['#677b6b', '#304640', '#172b28'],
    },
  };
})();
