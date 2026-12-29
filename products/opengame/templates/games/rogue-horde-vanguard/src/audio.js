export function createAudio() {
  let context;
  let master;
  let noise;
  let lastShot = -1;
  let lastGem = -1;

  function unlock() {
    const AudioEngine = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      if (!context) {
        context = new AudioEngine();
        master = context.createGain();
        master.gain.value = 0.47;
        const guard = context.createDynamicsCompressor();
        guard.threshold.value = -18;
        guard.ratio.value = 7;
        master.connect(guard).connect(context.destination);
        noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.28), context.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  function tone(shape, from, to, length, volume, delay = 0) {
    const t = context.currentTime + delay;
    const osc = context.createOscillator();
    const amp = context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    amp.gain.setValueAtTime(0.001, t);
    amp.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.connect(amp).connect(master);
    osc.start(t);
    osc.stop(t + length + 0.01);
  }

  function cut(frequency, length, volume) {
    const t = context.currentTime;
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const amp = context.createGain();
    sample.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.37, t + length);
    amp.gain.setValueAtTime(volume, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    sample.connect(filter).connect(amp).connect(master);
    sample.start(t);
    sample.stop(t + length);
  }

  function chime(notes, rootVolume = 0.14, step = 0.074) {
    notes.forEach((note, i) => {
      tone('triangle', note, note * 0.995, 0.24, rootVolume, i * step);
      tone('sine', note * 2.01, note * 2, 0.12, rootVolume * 0.18, i * step);
    });
  }

  function play(type) {
    if (context?.state !== 'running' || document.hidden) return;
    const now = context.currentTime;
    switch (type) {
      case 'shot':
        if (now - lastShot < 0.09) break;
        lastShot = now;
        tone('triangle', 390, 124, 0.082, 0.095);
        cut(2400, 0.056, 0.072);
        break;
      case 'gem':
        if (now - lastGem < 0.066) break;
        lastGem = now;
        chime([830, 1245], 0.073, 0.033);
        break;
      case 'dash': cut(1420, 0.16, 0.24); tone('sine', 206, 59, 0.19, 0.16); break;
      case 'hurt': cut(580, 0.13, 0.28); tone('triangle', 123, 48, 0.2, 0.18); break;
      case 'arc': cut(3100, 0.18, 0.115); tone('square', 270, 185, 0.12, 0.035); break;
      case 'nova': tone('sine', 129, 43, 0.3, 0.29); cut(1020, 0.24, 0.16); break;
      case 'cast': tone('sine', 248, 122, 0.23, 0.08); break;
      case 'level': chime([349, 523, 698, 880], 0.15); break;
      case 'upgrade': chime([523, 784], 0.13, 0.054); break;
      case 'wave': tone('triangle', 110, 165, 0.23, 0.095); break;
      case 'victory': chime([349, 440, 523, 698, 880], 0.18, 0.1); break;
      case 'gameover': chime([294, 247, 165, 110], 0.15, 0.118); break;
    }
  }

  return { unlock, play };
}
