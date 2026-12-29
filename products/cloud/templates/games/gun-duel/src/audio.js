export function createAudio() {
  let context;
  let bus;
  let grit;
  let muted = false;

  function unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createDynamicsCompressor();
        bus.connect(context.destination);
        grit = context.createBuffer(1, Math.round(context.sampleRate * 0.18), context.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  function tone(at, from, to, length, volume, type = 'triangle') {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    voice.connect(envelope).connect(bus);
    voice.start(at);
    voice.stop(at + length);
  }

  function spark(at, frequency, length) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = grit;
    filter.type = 'bandpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency / 5, at + length);
    envelope.gain.setValueAtTime(0.23, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    noise.connect(filter).connect(envelope).connect(bus);
    noise.start(at);
    noise.stop(at + length);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    const t = context.currentTime;
    switch (event) {
      case 'start':
        tone(t, 115, 215, 0.14, 0.14);
        tone(t + 0.085, 205, 430, 0.18, 0.11);
        break;
      case 'draw':
        tone(t, 850, 1170, 0.12, 0.19, 'square');
        tone(t + 0.035, 1750, 2070, 0.15, 0.10, 'sine');
        break;
      case 'hit':
        spark(t, 6500, 0.14);
        tone(t, 610, 136, 0.15, 0.24, 'sawtooth');
        tone(t + 0.10, 880, 1320, 0.18, 0.10, 'sine');
        break;
      case 'early':
      case 'late':
        spark(t, event === 'early' ? 2900 : 4800, 0.11);
        tone(t, 280, 56, 0.22, 0.19, 'sawtooth');
        break;
      case 'win':
        [392, 523, 659, 784].forEach((pitch, i) => tone(t + i * 0.085, pitch, pitch * 1.025, 0.29, 0.115));
        break;
      case 'loss':
        [294, 208, 110].forEach((pitch, i) => tone(t + i * 0.12, pitch, pitch * 0.92, 0.29, 0.13));
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (context && bus) {
      if (muted && context.state === 'running') context.suspend().catch(() => {});
      if (!muted) unlock();
    }
  }

  return { unlock, play, setMuted };
}
