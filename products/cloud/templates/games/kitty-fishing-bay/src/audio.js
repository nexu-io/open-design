export function createAudio() {
  let context;
  let bus;
  let foam;
  let muted = false;

  function unlock() {
    if (muted) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try { context = new Audio(); } catch { return; }
      bus = context.createGain();
      bus.gain.value = 0.52;
      bus.connect(context.destination);
      foam = context.createBuffer(1, Math.floor(context.sampleRate * 0.32), context.sampleRate);
      const samples = foam.getChannelData(0);
      let drift = 0;
      for (let i = 0; i < samples.length; i++) {
        drift = drift * 0.8 + (Math.random() * 2 - 1) * 0.2;
        samples[i] = drift;
      }
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }

  function tone(from, to, length, amount, delay = 0, type = 'sine') {
    const now = context.currentTime + delay;
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.exponentialRampToValueAtTime(amount, now + 0.011);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    osc.connect(envelope).connect(bus);
    osc.start(now);
    osc.stop(now + length + 0.02);
  }

  function splash(start, end, amount, length) {
    const now = context.currentTime;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = foam;
    filter.type = 'bandpass';
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(start, now);
    filter.frequency.exponentialRampToValueAtTime(end, now + length);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.exponentialRampToValueAtTime(amount, now + 0.023);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    noise.connect(filter).connect(envelope).connect(bus);
    noise.start(now);
    noise.stop(now + length);
  }

  function play(event) {
    if (muted || !context || context.state !== 'running') return;
    switch (event.type) {
      case 'cast':
        tone(380, 112, 0.24, 0.18);
        splash(1750, 440, 0.48, 0.24);
        break;
      case 'reel':
        [128, 176, 216].forEach((n, i) => tone(n, n * 1.8, 0.1, 0.082, i * 0.07));
        break;
      case 'catch': {
        const notes = [523, 659, 784, 880, 1047, 1175, 1319];
        const note = notes[Math.min(event.combo - 1, notes.length - 1)];
        tone(note * 0.52, note, 0.13, 0.16);
        tone(note, note * 0.995, 0.2, 0.1, 0.045, 'triangle');
        if (event.species.rare) tone(note * 2, note * 2.015, 0.29, 0.066, 0.09);
        break;
      }
      case 'sting':
        splash(2500, 390, 0.36, 0.23);
        tone(339, 123, 0.2, 0.13, 0, 'triangle');
        break;
      case 'land':
        splash(1180, 380, 0.33, 0.23);
        if (event.combo) [440, 554, 659].forEach((n, i) => tone(n, n * 0.99, 0.31, 0.13, i * 0.1, 'triangle'));
        break;
      case 'phase':
        if (event.phase === 'victory') [523, 659, 784, 1047].forEach((n, i) => tone(n, n * 0.996, 0.52, 0.115, i * 0.12, 'triangle'));
        if (event.phase === 'gameover') [392, 330, 262].forEach((n, i) => tone(n, n * 0.98, 0.42, 0.10, i * 0.16));
        break;
    }
  }

  function toggle() {
    muted = !muted;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : 0.52, context.currentTime, 0.02);
    if (!muted) unlock();
    return muted;
  }
  return { unlock, play, toggle };
}
