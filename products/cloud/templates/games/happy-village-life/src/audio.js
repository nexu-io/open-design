const motifs = {
  harvest: [[67, 0, 'wood'], [74, .058, 'wood'], [79, .11, 'bell']],
  craft: [[60, 0, 'wood'], [64, .07, 'wood'], [72, .15, 'bell']],
  plant: [[55, 0, 'wood'], [62, .065, 'wood']],
  build: [[55, 0, 'wood'], [67, .08, 'wood'], [71, .15, 'bell'], [74, .22, 'bell']],
  order: [[62, 0, 'wood'], [69, .072, 'wood'], [74, .14, 'bell'], [79, .22, 'bell']],
  win: [[55, 0, 'wood'], [67, 0, 'bell'], [71, .13, 'bell'], [74, .26, 'bell'], [79, .46, 'bell'], [67, .46, 'wood']],
  loss: [[67, 0, 'wood'], [64, .14, 'wood'], [60, .34, 'wood']],
  start: [[62, 0, 'wood'], [67, .095, 'bell'], [74, .19, 'bell']],
};

const breeze = [67, 71, 74, 76, 74, 71, 69, 62, 64, 67, 69, 74, 71, 67, 62, 55];

export function createAudio() {
  let context;
  let master;
  let muted = false;
  let cursor = 0;
  let next = 0;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        master = context.createGain();
        master.gain.value = .47;
        const warm = context.createBiquadFilter();
        warm.type = 'lowpass';
        warm.frequency.value = 2750;
        master.connect(warm).connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function note(midi, when, instrument, level) {
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const bell = instrument === 'bell';
    const partials = bell ? [[1, 1, .43], [2.01, .34, .19], [3.98, .13, .1]]
      : [[1, 1, .2], [2.76, .23, .085], [4.1, .11, .045]];
    for (const [ratio, strength, length] of partials) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency * ratio, when);
      envelope.gain.setValueAtTime(.0001, when);
      envelope.gain.exponentialRampToValueAtTime(level * strength, when + .008);
      envelope.gain.exponentialRampToValueAtTime(.0001, when + length);
      oscillator.connect(envelope).connect(master);
      oscillator.start(when);
      oscillator.stop(when + length + .01);
    }
  }

  function play(kind) {
    if (!context || muted || !motifs[kind]) return;
    for (const [pitch, delay, voice] of motifs[kind]) note(pitch, context.currentTime + .008 + delay, voice, .16);
  }

  function update(playing) {
    if (!context || context.state !== 'running' || muted || !playing) return;
    if (context.currentTime < next) return;
    const beat = cursor % 4;
    const when = context.currentTime + .018;
    note(breeze[cursor], when, beat === 0 ? 'bell' : 'wood', .031);
    if (beat === 0) note(cursor < 8 ? 55 : 50, when, 'wood', .045);
    next = context.currentTime + (beat === 3 ? .85 : .55);
    cursor = (cursor + 1) % breeze.length;
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (context && master) master.gain.setTargetAtTime(muted ? 0 : .47, context.currentTime, .02);
    return !muted;
  }

  return { unlock, play, update, toggle };
}
