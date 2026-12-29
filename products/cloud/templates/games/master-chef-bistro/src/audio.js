export function createAudio() {
  let context;
  let master;
  let kitchenNoise;
  let muted = false;

  function unlock() {
    if (muted) return;
    if (!context) {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      try {
        context = new AudioEngine();
      } catch {
        return;
      }
      master = context.createGain();
      master.gain.value = 0.42;
      master.connect(context.destination);
      kitchenNoise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.6), context.sampleRate);
      const samples = kitchenNoise.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function envelope(source, start, time, volume, attack = 0.008) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + time);
    source.connect(gain);
    gain.connect(master);
    source.start(start);
    source.stop(start + time);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
  }

  function note(pitch, delay, time, volume, type = 'sine', endPitch = pitch) {
    const osc = context.createOscillator();
    const start = context.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, start);
    osc.frequency.exponentialRampToValueAtTime(endPitch, start + time);
    envelope(osc, start, time, volume);
  }

  function texture(pitch, delay, time, volume, q = 1.2) {
    const source = context.createBufferSource();
    source.buffer = kitchenNoise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = q;
    // The crackle passes through the filter before the amplitude envelope.
    const gain = context.createGain();
    const start = context.currentTime + delay;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + time);
    source.connect(filter).connect(gain).connect(master);
    source.start(start);
    source.stop(start + time);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }

  function bell(pitch, delay, volume) {
    note(pitch, delay, 0.29, volume);
    note(pitch * 2.77, delay, 0.11, volume * 0.28);
    note(pitch * 4.1, delay, 0.074, volume * 0.13);
  }

  function play({ kind, station, combo }) {
    if (muted || !context || context.state !== 'running') return;
    switch (kind) {
      case 'prep': // Knife edge and wooden chopping board.
        texture(1850, 0, 0.065, 0.3);
        note(220, 0.009, 0.085, 0.15, 'triangle', 92);
        break;
      case 'cook':
        texture(station === 'skillet' ? 2550 : 570, 0, 0.39, 0.37, 0.5);
        if (station === 'skillet') {
          for (let i = 0; i < 4; i += 1) texture(4100, 0.038 + i * 0.052, 0.05, 0.14);
        } else note(118, 0.04, 0.19, 0.14, 'triangle', 66);
        break;
      case 'ready': bell(932, 0, 0.21); bell(1397, 0.102, 0.17); break;
      case 'plate': bell(2050, 0, 0.12); bell(2730, 0.034, 0.082); break;
      case 'serve':
        bell(660, 0, 0.17);
        bell(880, 0.075, 0.17);
        if (combo > 1) bell(1175, 0.15, 0.18);
        break;
      case 'burn': texture(490, 0, 0.39, 0.28, 0.65); note(140, 0.04, 0.27, 0.14, 'sawtooth', 74); break;
      case 'miss': note(310, 0, 0.21, 0.16, 'triangle', 128); break;
      case 'win': [523, 659, 784, 1047].forEach((pitch, i) => bell(pitch, 0.15 + 0.095 * i, 0.21)); break;
      case 'loss': [349, 294, 196].forEach((pitch, i) => note(pitch, 0.19 + i * 0.11, 0.3, 0.13, 'triangle')); break;
      case 'start': bell(440, 0, 0.14); bell(659, 0.07, 0.16); break;
      case 'clear': texture(820, 0, 0.12, 0.2); break;
      case 'error': note(170, 0, 0.14, 0.1, 'triangle', 129); break;
      default: break;
    }
  }

  function toggle() {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 0.42;
    if (!muted) unlock();
    return muted;
  }

  return { unlock, toggle, play };
}
