export function createAudio() {
  let context;
  let enabled = true;

  function unlock() {
    if (!enabled || !window.AudioContext) return;
    try {
      context ??= new AudioContext();
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // Audio is optional when the browser cannot create an output device.
    }
  }

  function sweep(start, end, duration, volume, wave = 'sine', delay = 0) {
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.018, duration / 3));
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function play(type, combo = 0) {
    if (!enabled || context?.state !== 'running') return;
    switch (type) {
      case 'orb': {
        const pitch = 460 * 2 ** (combo / 12);
        sweep(pitch, pitch * 1.5, 0.12, 0.075, 'triangle');
        sweep(pitch * 2, pitch * 1.8, 0.16, 0.035, 'sine', 0.025);
        break;
      }
      case 'charged':
        [392, 523, 659].forEach((pitch, i) => sweep(pitch, pitch * 1.08, 0.25, 0.048, 'triangle', i * 0.065));
        break;
      case 'super':
        sweep(152, 35, 0.47, 0.17, 'sine');
        sweep(92, 630, 0.31, 0.055, 'sawtooth');
        sweep(980, 210, 0.38, 0.048, 'triangle', 0.09);
        break;
      case 'hit':
      case 'bossHit':
        sweep(140, 43, 0.22, 0.09, 'sawtooth');
        sweep(76, 45, 0.27, 0.14, 'sine');
        break;
      case 'salvo':
        sweep(405, 110, 0.24, 0.045, 'square');
        break;
      case 'stage':
      case 'clear':
      case 'win': {
        const notes = type === 'stage' ? [196, 294, 392] : [262, 392, 523, 659];
        notes.forEach((pitch, i) => sweep(pitch, pitch * 1.01, 0.25, 0.057, 'triangle', i * 0.077));
        break;
      }
      case 'loss':
        [220, 155, 98].forEach((pitch, i) => sweep(pitch, pitch * 0.85, 0.32, 0.08, 'triangle', i * 0.1));
        break;
      case 'select':
        sweep(510, 420, 0.064, 0.04, 'triangle');
        break;
      case 'burst':
        sweep(210, 90, 0.09, 0.025, 'triangle');
        break;
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) {
      unlock();
      play('select');
    }
    return enabled;
  }

  return { unlock, play, toggle };
}
