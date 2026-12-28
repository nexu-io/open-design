export function createAudio() {
  let context;
  let output;
  let grit;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = 0.54;
        const limiter = context.createDynamicsCompressor();
        output.connect(limiter).connect(context.destination);
        grit = context.createBuffer(1, Math.floor(context.sampleRate * 0.35), context.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function ring(time, frequency, end, duration, volume, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  function scrape(time, frequency, duration, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.44, time + duration);
    filter.Q.value = 1.5;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(output);
    source.start(time);
    source.stop(time + duration);
  }

  return {
    unlock,
    mute(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(value ? 0 : 0.54, context.currentTime, 0.015);
      if (!value) unlock();
    },
    play(type, count = 1) {
      if (!context || muted || context.state !== 'running') return;
      const time = context.currentTime + 0.007;
      if (type === 'lift') {
        for (let i = 0; i < 4; i++) {
          const step = time + i * 0.03;
          scrape(step, 1000 + i * 460, 0.026, 0.23);
          ring(step, 340 + i * 43, 180 + i * 40, 0.036, 0.05, 'triangle');
        }
      } else if (type === 'place' || type === 'cancel') {
        const impact = time + (type === 'place' ? 0.18 : 0.04);
        ring(impact, 214, 110, 0.095, 0.18, 'triangle');
        ring(impact, 1880, 1580, 0.071, 0.07);
        scrape(impact, 2750, 0.048, 0.24);
      } else if (type === 'drop') {
        scrape(time, 1600, 0.19, 0.28);
        for (let i = 0; i < Math.min(count, 4); i++) {
          const impact = time + 0.29 + i * 0.075;
          ring(impact, 130 + i * 28, 43, 0.23, 0.32, 'triangle');
          ring(impact + 0.014, 517 + i * 38, 484 + i * 38, 0.26, 0.11);
          ring(impact + 0.024, 1130 + i * 52, 1005 + i * 52, 0.18, 0.07);
          scrape(impact, 1100, 0.13, 0.32);
        }
      } else if (type === 'victory') {
        [392, 494, 587, 784].forEach((note, i) => {
          ring(time + i * 0.09, note, note * 0.995, 0.32, 0.12, 'triangle');
          ring(time + i * 0.09, note * 2.76, note * 2.71, 0.18, 0.035);
        });
      } else if (type === 'gameover' || type === 'miss') {
        ring(time, type === 'miss' ? 160 : 197, 82, type === 'miss' ? 0.08 : 0.29, 0.095, 'triangle');
      }
    },
  };
}
