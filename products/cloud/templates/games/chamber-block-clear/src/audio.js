// Stone uses filtered grains, while each gemstone rings at its own pitch.
const GEM_PITCH = { A: 392, B: 523.25, C: 659.25, D: 440, E: 587.33, F: 783.99 };

export function createAudio() {
  let context;
  let output;
  let grit;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!context) {
      context = new AudioEngine();
      output = context.createGain();
      output.gain.value = 0.44;
      const compressor = context.createDynamicsCompressor();
      output.connect(compressor).connect(context.destination);
      grit = context.createBuffer(1, Math.round(context.sampleRate * 0.32), context.sampleRate);
      const samples = grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function ring(frequency, when, length, gain, type = 'sine', end = frequency) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, when);
    oscillator.frequency.exponentialRampToValueAtTime(end, when + length);
    envelope.gain.setValueAtTime(0.0001, when);
    envelope.gain.exponentialRampToValueAtTime(gain, when + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(when);
    oscillator.stop(when + length + 0.02);
  }

  function dust(when, length, high, low, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(high, when);
    filter.frequency.exponentialRampToValueAtTime(low, when + length);
    envelope.gain.setValueAtTime(0.001, when);
    envelope.gain.linearRampToValueAtTime(volume, when + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + length);
    source.connect(filter).connect(envelope).connect(output);
    source.start(when);
    source.stop(when + length);
  }

  function play(kind, id, value = 1) {
    if (!enabled || !context || context.state !== 'running') return;
    const time = context.currentTime + 0.006;
    const pitch = GEM_PITCH[id] ?? 440;
    if (kind === 'pick') {
      ring(pitch * 0.5, time, 0.095, 0.07, 'triangle', pitch * 0.48);
      return;
    }
    if (kind === 'slide' || kind === 'blocked') {
      const blocked = kind === 'blocked';
      dust(time, blocked ? 0.07 : 0.10, blocked ? 740 : 2300, 210, 0.22);
      ring(blocked ? 86 : 136, time, 0.12, 0.18, 'triangle', 55);
      return;
    }
    if (kind === 'clear') {
      const root = pitch * (1 + Math.min(4, value - 1) * 0.10);
      dust(time, 0.17, 3800, 540, 0.13);
      ring(root, time, 0.50, 0.14);
      ring(root * 2.01, time + 0.026, 0.36, 0.09);
      ring(root * 3.07, time + 0.05, 0.24, 0.037);
      return;
    }
    const notes = kind === 'win' ? [261.63, 392, 523.25, 659.25, 1046.5]
      : kind === 'loss' ? [293.66, 207.65, 146.83] : [196, 293.66, 392];
    notes.forEach((note, i) => {
      const onset = time + (kind === 'win' ? 0.17 : 0.04) + i * 0.082;
      ring(note, onset, 0.44, 0.12, 'triangle');
      ring(note * 2.007, onset, 0.32, 0.045);
    });
  }

  return {
    get enabled() { return enabled; },
    set enabled(value) {
      enabled = value;
      if (context) output.gain.setTargetAtTime(value ? 0.44 : 0, context.currentTime, 0.02);
    },
    unlock, play,
  };
}
