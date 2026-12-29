// A small shop band, played from oscillators so every sound works offline.
export function createAudio() {
  let context;
  let output;
  let muted = false;
  let step = 0;
  let nextBeat = 0;
  const tune = [72, 76, 79, 76, 74, 77, 81, 79, 76, 79, 83, 79, 74, 77, 81, 74];
  const bass = [48, 50, 52, 55];
  const frequency = note => 440 * 2 ** ((note - 69) / 12);

  function pluck(note, when, length, gain, wave = 'sine', bend = 0) {
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency(note), when);
    if (bend) oscillator.frequency.exponentialRampToValueAtTime(frequency(note + bend), when + length * 0.72);
    volume.gain.setValueAtTime(0.0001, when);
    volume.gain.exponentialRampToValueAtTime(gain, when + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, when + length);
    oscillator.connect(volume).connect(output);
    oscillator.start(when);
    oscillator.stop(when + length + 0.02);
  }

  function enable() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      output = context.createGain();
      output.gain.value = muted ? 0 : 0.34;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function update(playing) {
    if (!context || context.state !== 'running') return;
    const time = context.currentTime;
    if (!playing || muted) {
      nextBeat = time;
      return;
    }
    if (nextBeat < time - 0.2) nextBeat = time;
    if (nextBeat > time + 0.065) return;
    const i = step++ % tune.length;
    pluck(tune[i], nextBeat, 0.17, i % 4 === 0 ? 0.051 : 0.029, 'sine');
    if (i % 4 === 0) pluck(bass[i / 4], nextBeat, 0.34, 0.065, 'triangle');
    if (i % 4 === 2) pluck(44, nextBeat, 0.046, 0.036, 'sine', -7);
    nextBeat += i % 2 ? 0.207 : 0.292;
  }

  function play(type, combo = 1) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    const notes = {
      harvest: [59, 66], restock: [64, 71], sale: [79, 88, 91],
      unlock: [72, 76, 79, 84], win: [72, 76, 79, 84, 88], loss: [65, 62, 57],
    }[type];
    notes?.forEach((note, i) => {
      const soft = type === 'harvest' || type === 'restock';
      const pitch = type === 'sale' ? note + Math.min(5, combo - 1) : note;
      pluck(pitch, now + i * (soft ? 0.046 : 0.082), soft ? 0.12 : 0.24, soft ? 0.084 : 0.14, i ? 'sine' : 'triangle', type === 'harvest' ? 2 : 0);
    });
  }

  return {
    enable, update, play,
    mute(value) {
      muted = value;
      if (context) output.gain.setTargetAtTime(value ? 0 : 0.34, context.currentTime, 0.02);
    },
  };
}
