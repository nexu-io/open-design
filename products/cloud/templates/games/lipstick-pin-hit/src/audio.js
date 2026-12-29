const motifs = {
  round: [392, 523.25],
  clear: [523.25, 659.25, 783.99, 1046.5],
  victory: [392, 523.25, 659.25, 783.99, 1046.5, 1318.5],
};
const notes = [523.25, 587.33, 659.25, 783.99, 880];

export function createAudio() {
  let context;
  let output;
  let buffer;
  let enabled = true;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !enabled) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.36;
      output.connect(context.destination);
      buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.22), context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  }

  function tone(start, from, to, length, level, shape = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(level, start + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(start);
    oscillator.stop(start + length + 0.01);
  }

  function texture(start, frequency, end, length, level) {
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    sample.buffer = buffer;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(end, start + length);
    envelope.gain.setValueAtTime(level, start);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    sample.connect(filter).connect(envelope).connect(output);
    sample.start(start);
    sample.stop(start + length);
  }

  function play(type, data) {
    if (!enabled || !context || context.state === 'closed') return;
    const now = context.currentTime;
    switch (type) {
      case 'shoot':
        // A soft cap snap followed by the air from the launch.
        texture(now, 1900, 590, 0.11, 0.22);
        tone(now, 372, 152, 0.105, 0.14, 'triangle');
        break;
      case 'stick': {
        const index = Math.max(0, data.combo - 1);
        const note = notes[index % notes.length] * (index >= 5 ? 2 : 1);
        texture(now, 3600, 1350, 0.047, 0.14);
        tone(now, note, note * 0.995, 0.26, 0.21);
        tone(now + 0.012, note * 2.76, note * 2.73, 0.16, 0.052);
        break;
      }
      case 'clash':
        texture(now, 2720, 540, 0.21, 0.35);
        tone(now, 212, 61, 0.30, 0.31, 'triangle');
        tone(now + 0.065, 95, 61, 0.21, 0.12);
        break;
      default:
        motifs[type]?.forEach((note, i) => {
          const time = now + i * 0.077;
          tone(time, note, note * 0.999, 0.32, 0.13);
          tone(time, note * 2, note * 1.996, 0.19, 0.033);
        });
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (output) output.gain.setTargetAtTime(enabled ? 0.36 : 0, context.currentTime, 0.01);
    return enabled;
  }

  return { unlock, play, toggle };
}
