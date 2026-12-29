// A plucked field bell, a hollow wooden tick and a filtered two-voice moo.
export function createAudio(initialMuted = false) {
  let muted = initialMuted;
  let context;
  let output;
  const AudioEngine = window.AudioContext || window.webkitAudioContext;

  function unlock() {
    if (muted || !AudioEngine) return;
    if (!context) {
      context = new AudioEngine();
      output = context.createDynamicsCompressor();
      output.threshold.value = -14;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice({ type, from, to = from, at, duration, volume, filter, quality = .8 }) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + Math.min(.034, duration * .24));
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    if (filter) {
      const resonance = context.createBiquadFilter();
      resonance.type = 'bandpass';
      resonance.frequency.value = filter;
      resonance.Q.value = quality;
      oscillator.connect(resonance).connect(envelope);
    } else {
      oscillator.connect(envelope);
    }
    envelope.connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + .012);
  }

  function bell(hz, at, volume = .12) {
    voice({ type: 'sine', from: hz, to: hz * .996, at, duration: .32, volume });
    voice({ type: 'sine', from: hz * 2.74, at, duration: .15, volume: volume * .22 });
  }

  function play(kind, streak = 0) {
    if (muted || !context) return;
    const at = context.currentTime + .012;
    if (kind === 'cow') {
      const scale = [392, 440, 494, 587, 659];
      bell(scale[Math.max(0, streak - 1) % scale.length], at, .086);
      voice({ type: 'sawtooth', from: 183, to: 110, at: at + .035, duration: .29, volume: .076, filter: 395, quality: 1.6 });
      voice({ type: 'triangle', from: 137, to: 103, at: at + .044, duration: .23, volume: .042, filter: 630, quality: 1.1 });
    } else if (kind === 'mark' || kind === 'undo') {
      voice({ type: 'triangle', from: kind === 'undo' ? 320 : 810, to: 142, at, duration: .081, volume: .075, filter: 510 });
    } else if (kind === 'conflict' || kind === 'loss') {
      voice({ type: 'sawtooth', from: 204, to: 128, at, duration: .24, volume: .13, filter: 330, quality: 1.7 });
      voice({ type: 'triangle', from: 155, to: 117, at: at + .067, duration: .22, volume: .077 });
    } else if (kind === 'win') {
      [392, 494, 587, 784].forEach((hz, i) => bell(hz, at + i * .115));
      voice({ type: 'sawtooth', from: 155, to: 86, at: at + .34, duration: .47, volume: .105, filter: 355, quality: 1.5 });
    } else if (kind === 'hint' || kind === 'start') {
      bell(kind === 'hint' ? 659 : 330, at, .095);
      bell(kind === 'hint' ? 880 : 494, at + .101, .083);
    }
  }

  function toggle() {
    muted = !muted;
    if (muted && context?.state === 'running') context.suspend().catch(() => {});
    if (!muted) { unlock(); bellPreview(); }
    return muted;
  }

  function bellPreview() {
    if (context) bell(494, context.currentTime + .012, .08);
  }

  return { unlock, play, toggle, get muted() { return muted; } };
}
