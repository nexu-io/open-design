const SCALE = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22];

export function createAudio(enabled) {
  let context;
  let output;
  let lastNote = 0;

  function unlock() {
    if (!enabled) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      if (!context) {
        context = new AudioEngine();
        output = context.createGain();
        output.gain.value = .38;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function partial(frequency, time, duration, volume, type, bend = 1) {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, time);
    osc.frequency.exponentialRampToValueAtTime(frequency * bend, time + duration * .8);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(envelope).connect(output);
    osc.start(time);
    osc.stop(time + duration + .02);
    osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
  }

  function mallet(frequency, time, volume) {
    partial(frequency, time, .29, volume, 'sine');
    partial(frequency * 2.99, time, .082, volume * .28, 'sine', .995);
    partial(frequency * 5.16, time, .035, volume * .12, 'triangle', .98);
  }

  function play(kind, { combo = 0 } = {}) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    if (kind === 'trace') {
      if (combo && now - lastNote < .027) return;
      lastNote = now;
      const frequency = 261.63 * 2 ** (SCALE[Math.min(combo, SCALE.length - 1)] / 12);
      mallet(frequency, now, .23);
      if (combo && combo % 5 === 0) mallet(frequency * 1.5, now + .033, .1);
    } else if (kind === 'win') {
      [0, 5, 7, 12, 17].forEach((step, index) => mallet(329.63 * 2 ** (step / 12), now + index * .075, .25));
      partial(164.81, now, .52, .14, 'sine');
    } else if (kind === 'loss') {
      partial(196, now, .23, .25, 'triangle', .68);
      partial(287, now + .065, .19, .09, 'sine', .64);
    }
  }

  function setEnabled(value) {
    enabled = value;
    if (enabled) unlock();
    if (output) output.gain.setTargetAtTime(enabled ? .38 : .0001, context.currentTime, .015);
  }

  return { unlock, play, setEnabled };
}
