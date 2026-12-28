// Tuned relay clicks ride over a short burst of filtered electrical noise.
export function createAudio(enabled) {
  let context;
  let bus;
  let noise;
  let active = enabled;
  const notes = [220, 261.63, 293.66, 329.63, 392, 440];

  function unlock() {
    if (!active) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = 0.42;
      bus.connect(context.destination);
      noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.28), context.sampleRate);
      const data = noise.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < data.length; i += 1) {
        const next = Math.random() * 2 - 1;
        data[i] = (next - previous) * 0.5 * (0.6 + 0.4 * Math.sin(i * 0.31));
        previous = next;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function envelope(volume, when, length) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(volume, when + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
    gain.connect(bus);
    return gain;
  }

  function coil(from, to, when, duration, volume, wave = 'triangle') {
    const voice = context.createOscillator();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, when);
    voice.frequency.exponentialRampToValueAtTime(to, when + duration * 0.82);
    voice.connect(envelope(volume, when, duration));
    voice.start(when);
    voice.stop(when + duration);
  }

  function discharge(when, duration, frequency, volume) {
    const voice = context.createBufferSource();
    voice.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, when);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.47, when + duration);
    filter.Q.value = 1.7;
    voice.connect(filter);
    filter.connect(envelope(volume, when, duration));
    voice.start(when);
    voice.stop(when + duration);
  }

  function play(signal) {
    if (!active || context?.state !== 'running') return;
    const now = context.currentTime;
    switch (signal.type) {
      case 'start':
        coil(68, 140, now, 0.3, 0.23, 'sawtooth');
        discharge(now + 0.07, 0.16, 920, 0.18);
        coil(440, 660, now + 0.15, 0.22, 0.15);
        break;
      case 'hit': {
        const note = notes[signal.relay] * (signal.combo >= 5 ? 2 : 1);
        discharge(now, 0.055, 3600, 0.33);
        coil(note * 1.75, note, now, 0.17, 0.33);
        if (signal.quick) coil(note * 3, note * 2, now + 0.021, 0.11, 0.13, 'sine');
        break;
      }
      case 'miss':
        discharge(now, 0.24, 1600, 0.47);
        coil(132, 48, now + 0.014, 0.24, 0.24, 'sawtooth');
        break;
      case 'win':
        [330, 440, 554.37, 660].forEach((note, i) => coil(note * 1.08, note, now + 0.075 * i, 0.35, 0.18));
        break;
      case 'loss':
        coil(108, 32, now + 0.13, 0.55, 0.24);
        break;
    }
  }

  function mute(value) {
    active = !value;
    if (active) unlock();
    if (context) bus.gain.setTargetAtTime(active ? 0.42 : 0, context.currentTime, 0.012);
  }

  return { unlock, play, mute };
}
