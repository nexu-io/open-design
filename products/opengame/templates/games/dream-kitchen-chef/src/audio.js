export function createAudio() {
  let context;
  let bus;
  let noise;
  let muted = false;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try { context = new Audio(); } catch { return; }
      bus = context.createGain();
      bus.gain.value = 0.44;
      bus.connect(context.destination);
      noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.36), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (i % 127 < 14 ? 1 : 0.42);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function note(freq, end, duration, volume, offset = 0, type = 'sine') {
    const start = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(freq, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(bus);
    oscillator.start(start); oscillator.stop(start + duration);
  }

  function texture(frequency, duration, volume, bandwidth) {
    const start = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass'; filter.frequency.value = frequency; filter.Q.value = bandwidth;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter).connect(gain).connect(bus);
    source.start(start); source.stop(start + duration);
  }

  function play(event, data) {
    if (muted || !context || context.state !== 'running') return;
    switch (event) {
      case 'cook': texture(2200, 0.32, 0.31, 0.58); note(126, 72, 0.09, 0.08); break;
      case 'ready': note(880, 881, 0.16, 0.095); note(1320, 1318, 0.17, 0.046, 0.07); break;
      case 'plate': texture(3400, 0.085, 0.21, 2.1); note(1680, 1510, 0.11, 0.08); note(2840, 2610, 0.08, 0.035, 0.02); break;
      case 'arrival': note(750, 730, 0.13, 0.048); note(985, 970, 0.19, 0.043, 0.065); break;
      case 'serve': {
        const pitch = 440 * 2 ** (Math.min(data.combo, 5) / 12);
        [1, 1.25, 1.5].forEach((interval, i) => note(pitch * interval, pitch * interval, 0.2, 0.11, i * 0.064, 'triangle'));
        break;
      }
      case 'partial': note(660, 690, 0.13, 0.08, 0, 'triangle'); break;
      case 'clear': texture(840, 0.18, 0.16, 0.8); break;
      case 'burn': texture(430, 0.33, 0.37, 0.72); note(155, 90, 0.27, 0.085, 0, 'triangle'); break;
      case 'reject': note(184, 141, 0.11, 0.075, 0, 'triangle'); break;
      case 'miss':
      case 'loss': [260, 205, 147].forEach((pitch, i) => note(pitch, pitch * 0.94, 0.24, 0.1, i * 0.08, 'triangle')); break;
      case 'upgrade':
      case 'win': [392, 494, 587, 784, 988].forEach((pitch, i) => note(pitch, pitch, 0.34, 0.11, i * 0.09, 'triangle')); break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setValueAtTime(muted ? 0 : 0.44, context.currentTime);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
