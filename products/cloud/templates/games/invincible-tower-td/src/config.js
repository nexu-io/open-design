export const FIELD = { width: 405, height: 720, lives: 15, maxRank: 3, heroCooldown: 22, heroRadius: 100, maxStep: .05 };

export const TOWERS = {
  spark: { name: 'Arc', role: 'Fast bolts', cost: 65, range: 111, rate: .39, damage: 19, color: '#ffe179', dark: '#b77126' },
  frost: { name: 'Frost', role: 'Slow field', cost: 75, range: 101, rate: .92, damage: 11, splash: 68, slow: .48, color: '#94f1ff', dark: '#2784bb' },
  ember: { name: 'Ember', role: 'Blast damage', cost: 105, range: 121, rate: 1.12, damage: 42, splash: 57, color: '#ffac79', dark: '#c84d39' },
};

export const FOES = {
  grunt: { hp: 65, speed: 43, gold: 8, radius: 8, color: '#b9e773', dark: '#4e793e', leak: 1 },
  runner: { hp: 40, speed: 76, gold: 7, radius: 6, color: '#efb1fb', dark: '#824b9b', leak: 1 },
  brute: { hp: 195, speed: 30, gold: 18, radius: 12, color: '#ffcb80', dark: '#9a4e39', leak: 2 },
  boss: { hp: 520, speed: 26, gold: 45, radius: 16, color: '#ff919d', dark: '#a33566', leak: 4 },
};

export const PALETTES = [
  ['#315958', '#173e3e', '#55736a', '#263d3c', '#7b9e85'],
  ['#416376', '#254353', '#628489', '#2e444f', '#8fadb2'],
  ['#65514d', '#442f3a', '#846b5b', '#4b3842', '#ae8c72'],
  ['#554866', '#342e50', '#796883', '#423751', '#a695b9'],
];

// Coordinates use a 405 × 720 field. Enemy groups are [type, count] in spawn order.
const stages = [
  ['Mossgate', 'Hold the first crossing', 205, 0, 1, .78,
    [[0,153],[310,153],[310,277],[78,277],[78,410],[326,410],[326,530],[204,530],[204,573]],
    [[77,101],[234,214],[353,221],[167,337],[128,224],[35,349],[238,463],[114,473],[365,474]],
    [[['grunt',9]],[['grunt',9],['runner',8]],[['runner',10],['brute',5],['grunt',8]],[['grunt',12],['runner',9],['boss',1]]]],
  ['Rimewash', 'Stop the rush at the bend', 215, 1, 1.08, .70,
    [[405,148],[95,148],[95,268],[313,268],[313,401],[78,401],[78,529],[192,529],[192,573]],
    [[306,102],[165,205],[51,205],[230,328],[356,333],[121,343],[260,458],[126,454],[35,489]],
    [[['runner',13]],[['grunt',10],['runner',10]],[['brute',5],['runner',15]],[['runner',15],['brute',7],['boss',1]]]],
  ['Copperfen', 'Break the armored column', 225, 2, 1.15, .69,
    [[0,144],[324,144],[324,243],[148,243],[148,357],[351,357],[351,477],[72,477],[72,566]],
    [[99,195],[235,188],[374,203],[203,296],[96,316],[276,412],[165,410],[115,530],[249,533]],
    [[['grunt',10],['brute',3]],[['brute',7],['runner',10]],[['grunt',14],['brute',8]],[['runner',12],['brute',10],['boss',1]]]],
  ['Violet Weir', 'Crossfire on the switchbacks', 235, 3, 1.20, .65,
    [[405,145],[109,145],[109,242],[262,242],[262,355],[56,355],[56,465],[331,465],[331,572]],
    [[300,100],[175,195],[58,207],[313,296],[210,303],[118,411],[233,412],[292,520],[97,518]],
    [[['runner',14],['grunt',5]],[['grunt',13],['brute',6]],[['runner',16],['brute',7]],[['brute',10],['grunt',13],['boss',1]]]],
  ['Fern Labyrinth', 'Catch runners before they split the line', 245, 0, 1.28, .59,
    [[0,138],[284,138],[284,235],[73,235],[73,341],[334,341],[334,438],[127,438],[127,544],[269,544],[269,573]],
    [[95,183],[227,186],[339,186],[129,289],[246,283],[282,389],[188,393],[76,489],[207,487]],
    [[['runner',18]],[['grunt',14],['brute',6]],[['runner',19],['brute',8]],[['grunt',21],['runner',12],['brute',7]],[['runner',18],['brute',8],['boss',1]]]],
  ['Glasswater', 'Guard the long southern bank', 255, 1, 1.36, .58,
    [[405,139],[135,139],[135,229],[314,229],[314,327],[84,327],[84,434],[345,434],[345,533],[222,533],[222,573]],
    [[255,181],[81,184],[184,273],[270,275],[358,283],[155,376],[240,382],[298,482],[107,502]],
    [[['grunt',17],['runner',7]],[['brute',9],['grunt',10]],[['runner',22],['brute',6]],[['brute',10],['runner',13]],[['grunt',20],['brute',8],['boss',2]]]],
  ['Cinder Steps', 'Make every blast count', 265, 2, 1.44, .54,
    [[0,144],[207,144],[207,241],[348,241],[348,343],[103,343],[103,446],[289,446],[289,542],[154,542],[154,573]],
    [[91,195],[153,277],[261,192],[299,292],[205,293],[155,394],[238,395],[346,494],[211,494]],
    [[['grunt',22]],[['brute',9],['runner',12]],[['grunt',25],['brute',9]],[['runner',23],['grunt',10],['brute',5]],[['brute',13],['boss',2]]]],
  ['Nightbloom', 'Hold a double boss siege', 280, 3, 1.53, .52,
    [[405,145],[87,145],[87,245],[288,245],[288,354],[131,354],[131,452],[351,452],[351,556],[265,556]],
    [[321,101],[162,196],[40,198],[225,295],[344,302],[75,392],[187,405],[273,406],[298,503]],
    [[['runner',22],['grunt',8]],[['grunt',19],['brute',9]],[['brute',10],['runner',19]],[['runner',21],['boss',1],['grunt',17]],[['brute',14],['runner',18],['boss',2]]]],
  ['Thorn Crown', 'Survive the deepest horde', 290, 0, 1.62, .49,
    [[0,146],[332,146],[332,252],[89,252],[89,353],[300,353],[300,455],[73,455],[73,544],[231,544],[231,574]],
    [[104,201],[237,200],[375,205],[147,302],[241,303],[355,401],[239,403],[138,402],[128,501]],
    [[['grunt',21],['runner',12]],[['runner',24],['brute',8]],[['brute',13],['grunt',16]],[['grunt',29],['runner',16]],[['brute',11],['boss',1],['runner',17]],[['brute',17],['boss',2]]]],
  ['Aster Citadel', 'Defend the final gate', 305, 3, 1.72, .46,
    [[405,146],[76,146],[76,249],[321,249],[321,350],[106,350],[106,453],[334,453],[334,541],[188,541],[188,574]],
    [[322,100],[144,198],[238,197],[368,308],[155,299],[252,301],[165,400],[280,402],[267,497]],
    [[['runner',27],['grunt',10]],[['grunt',24],['brute',11]],[['brute',14],['runner',19]],[['runner',27],['boss',1],['grunt',16]],[['grunt',28],['brute',15],['boss',1]],[['runner',22],['brute',18],['boss',3]]]],
];

export const LEVELS = stages.map(([name, brief, gold, palette, strength, interval, path, nodes, waves]) =>
  ({ name, brief, gold, palette, strength, interval, path, nodes, waves }));

export const MODES = {
  standard: { name: 'Standard', strength: 1, gold: 0, lives: FIELD.lives },
  siege: { name: 'Siege', strength: 1.23, gold: 15, lives: 10 },
};
