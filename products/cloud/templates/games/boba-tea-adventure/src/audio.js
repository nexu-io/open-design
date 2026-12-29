export function createAudio() {
  let context;
  let output;
  let bubbles;
  let muted = false;

  function unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.4;
      output.connect(context.destination);
      bubbles = context.createBuffer(1, Math.ceil(context.sampleRate * 0.22), context.sampleRate);
      const samples = bubbles.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function note(frequency, end, at, length, volume, shape = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + length + 0.01);
  }

  function splash(at, high) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = bubbles;
    filter.type = 'bandpass';
    filter.Q.value = 2;
    filter.frequency.setValueAtTime(high ? 2600 : 1050, at);
    filter.frequency.exponentialRampToValueAtTime(high ? 860 : 510, at + 0.19);
    envelope.gain.setValueAtTime(0.002, at);
    envelope.gain.linearRampToValueAtTime(0.25, at + 0.045);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.21);
    noise.connect(filter).connect(envelope).connect(output);
    noise.start(at);
  }

  function play(type, data) {
    if (muted || context?.state !== 'running') return;
    const at = context.currentTime;
    if (type === 'base' || type === 'rinse') {
      splash(at, type === 'rinse');
      note(235, 376, at, 0.16, 0.12);
    } else if (type === 'topping') {
      const pitch = data.part === 'pearls' ? 169 : data.part === 'jelly' ? 330 : 494;
      [1, 1.34, 1.18].forEach((ratio, i) => note(pitch * ratio, pitch * ratio * 0.55, at + i * 0.039, 0.082, 0.20));
    } else if (type === 'serve' || type === 'start' || type === 'win') {
      const notes = type === 'win' ? [392, 494, 587, 784, 988] : type === 'serve' ? [587, 784, 988] : [392, 588];
      notes.forEach((pitch, i) => {
        const time = at + i * 0.076;
        note(pitch, pitch * 0.997, time, 0.32, 0.17, 'triangle');
        note(pitch * 2.52, pitch * 2.48, time, 0.13, 0.046);
      });
    } else if (type === 'miss' || type === 'loss') {
      note(180, 92, at, 0.22, 0.14, 'triangle');
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.value = muted ? 0 : 0.4;
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
