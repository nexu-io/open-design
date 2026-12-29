export function createAudio() {
  let context;
  let output;
  let muted = false;

  function wake() {
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = muted ? 0 : 0.35;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function tone(at, frequency, end, duration, volume, wave = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.02);
  }

  function marimba(at, note, volume = 0.45) {
    tone(at, note, note * 0.997, 0.23, volume);
    tone(at, note * 3.98, note * 3.94, 0.055, volume * 0.24);
  }

  function play(type, combo = 1) {
    if (!context || muted || !output) return;
    const at = context.currentTime + 0.012;
    const notes = [392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    if (type === 'coins') {
      marimba(at, notes[Math.min(combo - 1, 7)]);
      tone(at + 0.026, 1620, 1510, 0.105, 0.09, 'triangle');
    } else if (type === 'supplies') {
      tone(at, 168, 65, 0.12, 0.5, 'triangle');
      marimba(at + 0.03, notes[Math.min(combo - 1, 7)] * 0.67, 0.23);
    } else if (type === 'hatch') {
      tone(at, 104, 40, 0.33, 0.64, 'triangle');
      tone(at + 0.09, 244, 91, 0.10, 0.24, 'triangle');
      tone(at + 0.18, 380, 680, 0.23, 0.27, 'triangle');
      tone(at + 0.34, 640, 390, 0.19, 0.26);
      [392, 523.25, 659.25].forEach((note, i) => marimba(at + 0.25 + i * 0.08, note, 0.27));
    } else if (type === 'upgrade' || type === 'win' || type === 'start') {
      const motif = type === 'win' ? [392, 523.25, 659.25, 783.99, 1046.5]
        : type === 'upgrade' ? [349.23, 523.25, 698.46] : [293.66, 392, 523.25];
      motif.forEach((note, i) => marimba(at + i * 0.09, note, 0.34));
    } else if (type === 'loss') {
      [392, 293.66, 196].forEach((note, i) => marimba(at + i * 0.12, note, 0.28));
    } else if (type === 'income') {
      marimba(at, 293.66, 0.23);
      marimba(at + 0.065, 440, 0.17);
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(muted ? 0 : 0.35, context.currentTime, 0.02);
  }

  return { wake, play, setMuted };
}
