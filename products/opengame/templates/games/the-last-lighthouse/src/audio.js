export function createAudio() {
  let context;
  let master;
  let surf;
  let surfFilter;
  let noise;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.43;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (0.72 + 0.28 * Math.cos(i / data.length * Math.PI * 2));
      const ocean = context.createBufferSource();
      surfFilter = context.createBiquadFilter();
      surfFilter.type = 'lowpass';
      surfFilter.frequency.value = 400;
      surf = context.createGain();
      surf.gain.value = 0.21;
      ocean.buffer = noise;
      ocean.loop = true;
      ocean.connect(surfFilter).connect(surf).connect(master);
      ocean.start();
      const swell = context.createOscillator();
      const swellDepth = context.createGain();
      swell.frequency.value = 0.19;
      swellDepth.gain.value = 0.10;
      swell.connect(swellDepth).connect(surf.gain);
      swell.start();
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function toggle() {
    muted = !muted;
    if (context) master.gain.setTargetAtTime(muted ? 0 : 0.43, context.currentTime, 0.035);
    return muted;
  }

  function mood(playing) {
    if (!context) return;
    surfFilter.frequency.setTargetAtTime(playing ? 540 : 350, context.currentTime, 0.7);
  }

  function tone(from, to, length, volume, type = 'sine', delay = 0) {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(start);
    oscillator.stop(start + length);
  }

  function splash(frequency, length, volume) {
    const start = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.26, start + length);
    filter.Q.value = 0.85;
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(start, Math.random() * 1.9);
    source.stop(start + length);
  }

  function react(events) {
    if (!context || context.state !== 'running' || muted) return;
    const sounds = new Map(events.map(event => [event.type, event]));
    for (const [type, event] of sounds) {
      switch (type) {
        case 'shot': splash(1700, 0.11, 0.23); tone(216, 77, 0.12, 0.19, 'triangle'); break;
        case 'spit': tone(118, 247, 0.18, 0.19, 'triangle'); splash(850, 0.22, 0.11); break;
        case 'kill': splash(1120, 0.31, 0.27); tone(294 + Math.min(7, event.combo) * 21, 169, 0.19, 0.14); break;
        case 'dash': splash(1350, 0.22, 0.18); break;
        case 'hurt': tone(89, 38, 0.34, 0.32, 'triangle'); splash(470, 0.22, 0.16); break;
        case 'repair': tone(440, 523, 0.22, 0.16, 'sine'); tone(659, 880, 0.4, 0.11, 'sine', 0.11); break;
        case 'flare': splash(650, 0.85, 0.39); tone(88, 44, 0.78, 0.34, 'triangle'); tone(440, 659, 0.65, 0.15, 'sine', 0.04); break;
        case 'wave': tone(146, 110, 0.73, 0.24, 'triangle'); tone(218, 164, 0.8, 0.17, 'sine', 0.2); break;
        case 'win': [262, 330, 392, 523].forEach((note, i) => tone(note, note, 0.95, 0.17, 'sine', i * 0.14)); break;
        case 'loss': tone(146, 48, 0.92, 0.22, 'triangle'); tone(109, 43, 0.75, 0.19, 'sine', 0.16); break;
      }
    }
  }

  return { unlock, toggle, react, mood };
}
