export function createAudio() {
  let context, out, noise;
  let muted = false;
  let mode;
  let beat = 0;
  let beatAt = 0;

  function unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      out = context.createGain();
      const limiter = context.createDynamicsCompressor();
      out.gain.value = muted ? 0 : 0.68;
      out.connect(limiter).connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * 0.33, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, from, to, duration, volume, wave = 'triangle') {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(gain).connect(out);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function grit(at, frequency, duration, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.24, at + duration);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(out);
    source.start(at);
    source.stop(at + duration);
  }

  function play(events, state) {
    if (muted || context?.state !== 'running') return;
    const at = context.currentTime;
    for (const { type } of events) {
      if (type === 'fire') {
        grit(at, 3600 + state.weapon * 550, 0.095, 0.12);
        tone(at, 215 + state.weapon * 38, 58, 0.09, 0.08, 'sawtooth');
      } else if (type === 'gate' || type === 'upgrade' || type === 'win') {
        const notes = type === 'gate' ? [392, 523, 659] : type === 'upgrade' ? [440, 587, 880] : [392, 523, 659, 784, 1047];
        notes.forEach((note, i) => tone(at + i * 0.057, note, note * 1.006, 0.21, 0.13));
      } else if (type === 'warning') {
        tone(at, 478, 380, 0.22, 0.14, 'square');
        tone(at + 0.28, 478, 380, 0.22, 0.11, 'square');
      } else if (['burst', 'strike', 'damage', 'loss'].includes(type)) {
        grit(at, 910, 0.26, 0.22);
        tone(at, type === 'loss' ? 134 : 91, 34, 0.3, 0.18);
      }
    }
    if (state.phase !== mode) {
      mode = state.phase;
      beatAt = at;
      beat = 0;
    }
    if (mode !== 'playing' || at < beatAt) return;
    const position = beat++ % 8;
    beatAt = at + (state.boss ? 0.158 : 0.192);
    if (position === 0 || position === 3 || position === 6) {
      tone(at, 93, 42, 0.18, 0.12, 'sine');
      tone(at, position === 6 ? 73 : 55, position === 6 ? 73 : 55, 0.23, 0.065, 'triangle');
    } else grit(at, 7300, 0.048, position === 4 ? 0.13 : 0.047);
  }

  function toggle() {
    muted = !muted;
    if (out) out.gain.setTargetAtTime(muted ? 0 : 0.68, context.currentTime, 0.025);
    if (!muted) unlock();
    return muted;
  }
  return { unlock, play, toggle };
}
