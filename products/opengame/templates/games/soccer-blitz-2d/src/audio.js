export function createAudio() {
  let context, master, noise;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = 0.42;
        master.connect(context.destination);
        noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.45), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Gameplay remains available without an audio device.
    }
  }

  function tone(at, duration, from, to, volume, type = 'sine') {
    const oscillator = context.createOscillator(), gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(gain).connect(master);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function texture(at, duration, frequency, volume) {
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.65;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(master);
    source.start(at);
    source.stop(at + duration);
  }

  function whistle(at, high, duration) {
    tone(at, duration, high, high * 0.87, 0.14);
    tone(at + 0.015, duration * 0.9, high * 1.57, high * 1.52, 0.043);
    texture(at, duration, 2950, 0.1);
  }

  function play(kind, event = {}) {
    if (muted || context?.state !== 'running') return;
    const at = context.currentTime;
    switch (kind) {
      case 'start': whistle(at, 1880, 0.15); break;
      case 'kick':
      case 'volley': {
        const volley = kind === 'volley';
        tone(at, 0.16, volley ? 193 : 132, 47, event.rival ? 0.24 : 0.42, 'triangle');
        texture(at, volley ? 0.17 : 0.085, volley ? 1400 : 670, 0.38);
        if (volley) tone(at + 0.018, 0.14, 280, 760, 0.12, 'triangle');
        break;
      }
      case 'post':
        tone(at, 0.19, 860, 760, 0.19, 'triangle');
        tone(at, 0.11, 1540, 1340, 0.11);
        break;
      case 'goal': {
        texture(at, 0.43, 690, 0.62);
        const notes = event.playerScored ? [392, 523, 659, 784] : [330, 294, 220];
        notes.forEach((note, i) => tone(at + i * 0.083, 0.25, note, note * 0.99, 0.16, 'triangle'));
        break;
      }
      case 'overtime': whistle(at, 1540, 0.2); whistle(at + 0.25, 1650, 0.16); break;
      case 'win':
      case 'loss':
        whistle(at, 1850, 0.13);
        whistle(at + 0.18, 1680, 0.29);
        if (kind === 'win') {
          [523, 659, 784, 1047].forEach((note, i) => tone(at + 0.27 + i * 0.11, 0.29, note, note, 0.14, 'triangle'));
        }
        break;
    }
  }

  return {
    unlock, play,
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.42, context.currentTime, 0.02);
    },
  };
}
