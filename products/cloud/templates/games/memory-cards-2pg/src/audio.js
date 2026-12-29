const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!context) {
      try {
        context = new AudioEngine();
        output = context.createGain();
        output.gain.value = muted ? 0 : .55;
        output.connect(context.destination);
      } catch {
        context = null;
      }
    }
    if (context?.state === 'suspended') context.resume().catch(() => {});
  }

  function gem(frequency, start, duration, volume) {
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    envelope.connect(output);
    for (const [partial, gain, type] of [[1, .8, 'sine'], [2.76, .17, 'sine'], [1.004, .1, 'triangle']]) {
      const oscillator = context.createOscillator();
      const mix = context.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency * partial;
      mix.gain.value = gain;
      oscillator.connect(mix).connect(envelope);
      oscillator.start(start);
      oscillator.stop(start + duration + .01);
    }
  }

  function sound(event, info = {}) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    switch (event) {
      case 'start': gem(392, now, .35, .13); gem(587.33, now + .075, .47, .13); break;
      case 'ready': gem(783.99, now, .29, .085); break;
      case 'flip': gem(SCALE[info.symbol % SCALE.length], now, .135, .12); break;
      case 'match': {
        const base = SCALE[Math.min(info.streak - 1, 4)];
        [1, 1.25, 1.5].forEach((interval, i) => gem(base * interval, now + i * .066, .36, .14));
        break;
      }
      case 'miss': gem(294, now, .17, .095); gem(233, now + .085, .23, .095); break;
      case 'win': [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => gem(note, now + .22 + i * .105, .59, .15)); break;
      case 'loss': [392, 329.63, 261.63].forEach((note, i) => gem(note, now + .18 + i * .12, .44, .13)); break;
    }
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .018);
    return muted;
  }

  return { unlock, sound, toggle };
}
