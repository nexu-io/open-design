export function createAudio(initiallyEnabled) {
  let context, master, air, airFilter, noise;
  let enabled = initiallyEnabled;

  function unlock() {
    if (!enabled) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      master = context.createGain();
      master.gain.value = 0.38;
      master.connect(context.destination);

      noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const data = noise.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        last = last * 0.92 + (Math.random() * 2 - 1) * 0.08;
        data[i] = last * 2.2;
      }
      const stream = context.createBufferSource();
      stream.buffer = noise;
      stream.loop = true;
      airFilter = context.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 600;
      airFilter.Q.value = 0.52;
      air = context.createGain();
      air.gain.value = 0;
      stream.connect(airFilter).connect(air).connect(master);
      stream.start();
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(frequency, end, duration, volume, type = 'sine', offset = 0) {
    const start = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  }

  function gust(startHz, endHz, duration, volume) {
    const start = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(startHz, start);
    filter.frequency.exponentialRampToValueAtTime(endHz, start + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter).connect(gain).connect(master);
    source.start(start);
    source.stop(start + duration);
  }

  function cue(type, combo = 1) {
    if (!context || !enabled) return;
    switch (type) {
      case 'start':
        gust(950, 2400, 0.36, 0.43);
        tone(155, 475, 0.33, 0.18, 'triangle');
        break;
      case 'ring': {
        const note = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5][Math.min(6, combo - 1)];
        tone(note, note * 1.003, 0.31, 0.21, 'triangle');
        tone(note * 2.49, note * 2.43, 0.19, 0.10);
        tone(note * 1.5, note * 1.5, 0.28, 0.105, 'sine', 0.055);
        break;
      }
      case 'miss': tone(285, 206, 0.16, 0.06); break;
      case 'canopy':
        gust(2700, 420, 0.68, 0.62);
        tone(106, 43, 0.35, 0.32);
        tone(330, 440, 0.29, 0.10, 'triangle', 0.09);
        break;
      case 'win':
        gust(560, 120, 0.32, 0.21);
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((note, i) =>
          tone(note, note, 0.55, 0.16, 'triangle', 0.07 * i));
        break;
      case 'loss':
        gust(1400, 140, 0.47, 0.58);
        tone(160, 42, 0.44, 0.23, 'triangle');
        break;
    }
  }

  function update(state) {
    if (!context) return;
    const steer = Math.min(1, Math.abs(state.vx) / 40);
    const flying = enabled && state.phase === 'playing';
    air.gain.setTargetAtTime(flying ? (state.canopy ? 0.13 : 0.34) + steer * 0.09 : 0, context.currentTime, 0.09);
    airFilter.frequency.setTargetAtTime((state.canopy ? 330 : 710) + steer * 700, context.currentTime, 0.12);
  }

  function toggle() {
    enabled = !enabled;
    unlock();
    if (context) master.gain.setTargetAtTime(enabled ? 0.38 : 0, context.currentTime, 0.06);
    return enabled;
  }

  return { unlock, cue, update, toggle, get enabled() { return enabled; } };
}
