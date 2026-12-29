const NOTES = {
  entrance: [[57, 0, .27, 'bass'], [69, .035, .2], [72, .15, .19], [76, .27, .34]],
  right: [[72, 0, .16], [76, .072, .18], [81, .15, .29, 'glass']],
  wrong: [[59, 0, .15, 'bass'], [56, .105, .23, 'bass']],
  clear: [[53, 0, .42, 'bass'], [69, .035, .25], [72, .14, .26], [76, .24, .3], [81, .36, .58, 'glass']],
  loss: [[57, 0, .25, 'bass'], [64, .05, .22], [60, .18, .24], [56, .33, .35, 'bass']],
  victory: [[53, 0, .45, 'bass'], [69, .04, .25], [72, .17, .27], [76, .3, .33],
    [55, .45, .43, 'bass'], [74, .47, .33], [77, .57, .32], [81, .7, .4],
    [60, .87, .65, 'bass'], [79, .89, .56], [84, 1.03, .82, 'glass']],
};

export function createAudio() {
  let context;
  let output;
  let enabled = true;

  function unlock() {
    if (!enabled || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = .65;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      enabled = false;
    }
  }

  function play(cue) {
    if (!enabled || !output || !NOTES[cue]) return;
    for (const [note, delay, length, instrument = 'salon'] of NOTES[cue]) {
      const time = context.currentTime + delay + .012;
      const frequency = 440 * 2 ** ((note - 69) / 12);
      const partials = instrument === 'bass' ? [[1, .085, 1], [2, .024, .3]]
        : instrument === 'glass' ? [[1, .047, 1], [2.76, .017, .65], [5.4, .009, .32]]
          : [[1, .073, 1], [2, .022, .42], [3, .011, .22]];
      for (const [ratio, volume, tail] of partials) {
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        const end = time + length * tail;
        oscillator.frequency.value = frequency * ratio;
        envelope.gain.setValueAtTime(.0001, time);
        envelope.gain.exponentialRampToValueAtTime(volume, time + .008);
        envelope.gain.exponentialRampToValueAtTime(.0001, end);
        oscillator.connect(envelope);
        envelope.connect(output);
        oscillator.start(time);
        oscillator.stop(end + .015);
        oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
      }
    }
  }

  return {
    unlock, play,
    toggle() {
      enabled = !enabled;
      if (enabled) unlock();
      if (output) output.gain.setTargetAtTime(enabled ? .65 : 0, context.currentTime, .015);
      return enabled;
    },
    get enabled() { return enabled; },
  };
}
