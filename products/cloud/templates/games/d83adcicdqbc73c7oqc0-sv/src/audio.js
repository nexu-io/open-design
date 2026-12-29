const BASS = [36, 36, 39, 34, 36, 43, 39, 34];
const LEAD = [72, 79, 75, 82, 72, 84, 77, 79];
const frequency = (note) => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let bus;
  let noise;
  let muted = false;
  let nextBeatAt = 0;
  let beat = 0;

  function unlock() {
    try {
      if (!context) {
        context = new AudioContext();
        bus = context.createGain();
        bus.gain.value = muted ? 0 : 0.58;
        const limiter = context.createDynamicsCompressor();
        bus.connect(limiter).connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate * 0.18, context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch { /* The game remains playable without audio. */ }
  }

  function tone(at, from, to, duration, peak, wave = 'sine', cutoff = 20000) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const filter = context.createBiquadFilter();
    filter.frequency.value = cutoff;
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(peak, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(filter).connect(envelope).connect(bus);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.015);
  }

  function percussion(at, duration, peak, cutoff) {
    const signal = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    signal.buffer = noise;
    filter.type = 'highpass';
    filter.frequency.value = cutoff;
    envelope.gain.setValueAtTime(peak, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    signal.connect(filter).connect(envelope).connect(bus);
    signal.start(at);
    signal.stop(at + duration);
  }

  function sync(run, level, reset = false) {
    if (!context || context.state !== 'running') return;
    const interval = 60 / level.bpm;
    const now = context.currentTime;
    if (reset || nextBeatAt < now - 0.06) {
      beat = Math.ceil((run.elapsed - 0.015) / interval);
      nextBeatAt = now + Math.max(0.005, beat * interval - run.elapsed);
    }
    while (nextBeatAt < now + 0.085) {
      const at = Math.max(now + 0.003, nextBeatAt);
      const root = frequency(BASS[beat % 8]);
      if (beat % 4 !== 3) tone(at, 118, 39, 0.18, 0.37);
      if (beat % 2) percussion(at, 0.13, 0.10, 1020);
      percussion(at, 0.042, 0.061, 6800);
      percussion(at + interval / 2, 0.034, 0.043, 7800);
      tone(at + 0.012, root, root, 0.24, 0.17, 'sawtooth', 405);
      const note = frequency(LEAD[(beat + (level.bpm > 130 ? 2 : 0)) % 8]);
      tone(at + interval / 2, note, note * 0.995, 0.17, 0.062, 'triangle');
      tone(at + interval * 0.75, note / 2, note / 2, 0.105, 0.038, 'triangle');
      beat++;
      nextBeatAt += interval;
    }
  }

  function effect({ type, combo }) {
    if (!context || context.state !== 'running') return;
    const t = context.currentTime;
    switch (type) {
      case 'jump': tone(t, 350, 710, 0.095, 0.15, 'triangle'); break;
      case 'air': tone(t, 505, 1170, 0.12, 0.13, 'triangle'); break;
      case 'pad': tone(t, 130, 570, 0.18, 0.2, 'square', 1050); break;
      case 'orb':
      case 'form':
        [60, 67, 75].forEach((note, i) => tone(t + i * 0.045, frequency(note), frequency(note + 1), 0.18, 0.13, 'triangle'));
        break;
      case 'gem': {
        const note = Math.min(combo - 1, 4) * 2 + 76;
        tone(t, frequency(note), frequency(note), 0.13, 0.16, 'triangle');
        tone(t + 0.045, frequency(note + 7), frequency(note + 7), 0.16, 0.12);
        break;
      }
      case 'shield': tone(t, 270, 930, 0.28, 0.15, 'sine'); break;
      case 'shieldHit':
      case 'crash':
        percussion(t, 0.17, 0.25, 580);
        tone(t, 180, 36, 0.32, 0.28, 'sawtooth', 570);
        break;
      case 'finish':
        [60, 67, 72, 75, 79, 84].forEach((note, i) => tone(t + i * 0.082, frequency(note), frequency(note), 0.38, 0.18, 'triangle'));
        break;
    }
  }

  function toggle() {
    muted = !muted;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : 0.58, context.currentTime, 0.02);
    return muted;
  }

  return { unlock, sync, effect, toggle };
}
