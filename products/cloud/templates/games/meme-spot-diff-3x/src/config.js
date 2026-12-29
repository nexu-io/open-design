export const ART = { width: 360, height: 174 };
export const RULES = {
  points: 100,
  comboWindow: 3.5,
  comboStep: 35,
  maxComboBonus: 4,
  missSeconds: 3,
  timeBonus: 5,
  hints: 2,
  hintDuration: 2.6,
  maxStep: 0.05,
};

// Hit areas use a shared illustration coordinate system on both panels.
export const SPOTS = {
  sign:  { x: 69,  y: 61,  rx: 45, ry: 25 },
  prop:  { x: 65,  y: 126, rx: 29, ry: 25 },
  hat:   { x: 185, y: 33,  rx: 33, ry: 17 },
  face:  { x: 185, y: 82,  rx: 37, ry: 23 },
  pin:   { x: 185, y: 127, rx: 19, ry: 18 },
  hand:  { x: 251, y: 92,  rx: 24, ry: 27 },
  badge: { x: 310, y: 43,  rx: 23, ry: 19 },
  right: { x: 308, y: 126, rx: 27, ry: 28 },
};

function stage(title, seconds, theme, mascot, captions, props, differences) {
  const [ground, sky, accent, fur, shade] = theme;
  const [prop, hand, right] = props;
  return { title, seconds, color: { ground, sky, accent, fur, shade }, mascot, captions, prop, hand, right, differences };
}

// Each row defines a complete original/remix pair. Change the slot list to move the differences.
export const STAGES = [
  stage('This Is Fine-ish', 50, ['#ff8f80','#ffcf9e','#fff071','#a6e56f','#4f9b57'], 'frog',
    [['ALL','GOOD'], ['SEND','HELP']], ['mug','pennant','flame'], ['sign','prop','badge']),
  stage('CEO of Naps', 47, ['#a48bdd','#d9c2ff','#ffe68c','#ffa96e','#c66b70'], 'cat',
    [['DO NOT','DISTURB'], ['DO','DISTURB']], ['alarm','pillow','plant'], ['hat','face','hand']),
  stage('Bread Alert', 45, ['#ffc366','#ffedab','#b9e7ff','#ffc776','#d2793e'], 'toast',
    [['CRUMB','WATCH'], ['CRUNCH','WATCH']], ['jam','pennant','alarm'], ['sign','face','right','pin']),
  stage('Geese With Receipts', 43, ['#81c5d8','#b9eff3','#fde291','#fff2db','#b5a9c8'], 'goose',
    [['NO','REFUNDS'], ['YES','REFUNDS']], ['receipt','phone','plant'], ['prop','hat','badge','right']),
  stage('Certified Space Potato', 42, ['#8c7cdb','#c0abfa','#fecd87','#ffc690','#b76977'], 'potato',
    [['MOON','SNACK'], ['MOON','ROCK']], ['planet','flag','saucer'], ['sign','face','pin','hand','right']),
  stage('Wi-Fi Gremlin', 40, ['#60c9b4','#b3f2cf','#ffc599','#ffb5d7','#bd699d'], 'alien',
    [['FULL','BARS'], ['ONE','BAR']], ['router','phone','mug'], ['hat','prop','face','badge','right']),
  stage('The Floor Is Lunch', 39, ['#ef8879','#ffbdaa','#fff18a','#8bdeb5','#429a83'], 'dino',
    [['HOT','LUNCH'], ['COLD','LUNCH']], ['pizza','fork','flame'], ['sign','prop','pin','hand','badge','right']),
  stage('Panic at the Disco', 37, ['#a185d9','#efbdf3','#aaf6d5','#b6c5fa','#827fbd'], 'ghost',
    [['NO','BOOS'], ['ALL','BOOS']], ['speaker','pennant','disco'], ['sign','hat','face','hand','badge','right']),
  stage('Crabby About It', 36, ['#76c6ee','#b9ebe9','#f9e5a0','#ff9a92','#df5b74'], 'crab',
    [['BIG','PINCH'], ['TINY','PINCH']], ['bottle','flag','shell'], ['sign','prop','hat','face','pin','badge','right']),
  stage('Boss Fight: Inbox', 34, ['#918bcf','#c9c5f7','#ffc1a2','#a2e4ed','#5892bb'], 'robot',
    [['INBOX','ZERO'], ['INBOX','HERO']], ['router','phone','receipt'], ['sign','prop','hat','face','pin','hand','right']),
];

export const MODES = ['timed', 'chill'];
