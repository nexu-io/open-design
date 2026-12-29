export function createAudio() {
  let context;
  let output;
  let noise;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = .5;
      output.connect(context.destination);
      noise = context.createBuffer(1, Math.round(context.sampleRate * .17), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function envelope(at, peak, duration) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.linearRampToValueAtTime(peak, at + .004);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    gain.connect(output);
    return gain;
  }

  function tone(at, frequency, end, peak, duration, shape = 'sine') {
    const oscillator = context.createOscillator();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    oscillator.connect(envelope(at, peak, duration));
    oscillator.start(at);
    oscillator.stop(at + duration + .008);
  }

  function grit(at, cutoff, peak, duration, type) {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = cutoff;
    filter.Q.value = .8;
    source.connect(filter);
    filter.connect(envelope(at, peak, duration));
    source.start(at);
    source.stop(at + duration);
  }

  function shoot(type) {
    if (!enabled || context?.state !== 'running') return;
    const at = context.currentTime;
    grit(at, 1900, .42, .067, 'bandpass');
    tone(at, 126, 43, .29, .16, 'triangle');
    grit(at + .075, 560, .12, .087, 'lowpass');
    if (type === 'miss') return;
    const impact = at + .045;
    for (const [frequency, duration] of [[520, .21], [846, .15], [1377, .11], [2201, .068]]) {
      tone(impact, frequency, frequency * .976, frequency === 520 ? .16 : .055, duration);
    }
    if (type === 'bullseye') tone(impact + .055, 1568, 1568, .079, .22, 'triangle');
  }

  function finish(won) {
    if (!enabled || context?.state !== 'running') return;
    const notes = won ? [392, 523, 659, 784] : [330, 262, 196];
    notes.forEach((note, index) => {
      const at = context.currentTime + .13 + index * .11;
      tone(at, note, note, .11, .34, 'triangle');
      tone(at, note * 2, note * 1.99, .035, .18);
    });
  }

  return {
    unlock, shoot, finish,
    setEnabled(value) {
      enabled = value;
      if (value) unlock();
      if (output) output.gain.setTargetAtTime(value ? .5 : .0001, context.currentTime, .02);
    }
  };
}
