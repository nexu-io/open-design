const HUES = [392, 493.88, 587.33, 659.25];

export function createAudio() {
  let context;
  let master;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = .38;
        master.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The game can run silently when Web Audio is unavailable.
    }
  }

  function note(frequency, bend, delay, length, volume, wave = 'sine') {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(bend, start + length);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .01);
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(start);
    oscillator.stop(start + length + .01);
  }

  function play(type, hue = 0, combo = 1) {
    if (!context || context.state !== 'running' || muted) return;
    const pitch = HUES[hue];
    switch (type) {
      case 'hop':
        note(pitch * .48, pitch * 1.12, 0, .095, .12, 'triangle');
        note(pitch * 1.8, pitch * 1.45, .014, .055, .027);
        break;
      case 'star':
        [1, 1.5, 2.25].forEach((ratio, i) => note(pitch * ratio, pitch * ratio * .99, i * .028, .22, .12 / (1 + i * .37)));
        break;
      case 'clear':
        note(120, 58, 0, .14, .18);
        [1, 1.25, 1.5].forEach((ratio, i) => {
          const frequency = 440 * 2 ** (Math.min(combo - 1, 6) / 12) * ratio;
          note(frequency, frequency * 1.025, i * .041, .24, .087, 'triangle');
        });
        break;
      case 'loss':
        note(181, 42, 0, .26, .16, 'triangle');
        note(97, 33, .026, .34, .13, 'sawtooth');
        break;
      case 'win':
      case 'start':
        (type === 'win' ? [392, 494, 587, 784] : [294, 392, 587]).forEach((frequency, i) => {
          note(frequency, frequency * 1.005, i * .075, .31, .11, 'triangle');
        });
        break;
    }
  }

  return {
    unlock, play,
    mute(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(value ? 0 : .38, context.currentTime, .025);
    },
  };
}
