export function createAudio() {
  let context, bus, muted = false;
  const cues = {
    start: [[392, 0, .15], [494, .075, .18], [659, .15, .28]],
    build: [[196, 0, .10, 'triangle'], [262, .08, .12], [523, .15, .22]],
    upgrade: [[294, 0, .10], [392, .055, .10], [587, .12, .17]],
    hire: [[440, 0, .095], [550, .075, .1], [660, .15, .18]],
    cure: [[784, 0, .12], [988, .065, .15]],
    collect: [[659, 0, .11], [880, .06, .14], [1175, .12, .19]],
    short: [[165, 0, .12, 'triangle']],
    miss: [[330, 0, .12, 'triangle'], [196, .11, .19, 'triangle']],
    victory: [[392, 0, .2], [494, .11, .2], [587, .23, .2], [784, .35, .48], [988, .4, .4]],
    gameover: [[392, 0, .18], [311, .12, .2], [233, .23, .35]]
  };
  function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = muted ? 0 : .23;
        const limiter = context.createDynamicsCompressor();
        bus.connect(limiter).connect(context.destination);
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }
  function play(type) {
    if (!context || muted || !cues[type]) return;
    const now = context.currentTime;
    // Reception bell partials give soft cues a glassy attack without using samples.
    for (const [note, delay, length, wave = 'sine'] of cues[type]) {
      const start = now + delay;
      for (const partial of [1, 2.75]) {
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        oscillator.type = wave;
        oscillator.frequency.value = note * partial;
        envelope.gain.setValueAtTime(.0001, start);
        envelope.gain.exponentialRampToValueAtTime(partial === 1 ? .24 : .048, start + .009);
        envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
        oscillator.connect(envelope).connect(bus);
        oscillator.start(start);
        oscillator.stop(start + length + .012);
      }
    }
  }
  function toggle() {
    muted = !muted;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : .23, context.currentTime, .02);
    return muted;
  }
  return { unlock, play, toggle };
}
