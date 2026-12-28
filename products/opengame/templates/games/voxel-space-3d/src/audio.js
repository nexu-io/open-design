const NOTES = { rose: 523.25, honey: 659.25, mint: 783.99, sky: 880, lilac: 987.77, pearl: 1046.5 };

export function createAudio() {
  let context;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    context ??= new Audio();
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tap(frequency, delay, volume, material) {
    const time = context.currentTime + delay;
    const glass = material === 'glass';
    const attack = glass ? 0.007 : 0.002;
    const length = glass ? .36 : .105;
    for (const [ratio, gain] of (glass ? [[1, 1], [2.76, .21], [5.4, .08]] : [[1, 1], [1.63, .26]])) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = glass ? 'sine' : 'triangle';
      oscillator.frequency.setValueAtTime(frequency * ratio, time);
      if (!glass) oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * .60, time + .08);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * gain, time + attack);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
      oscillator.connect(envelope).connect(context.destination);
      oscillator.start(time);
      oscillator.stop(time + length + .01);
    }
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const pitch = NOTES[event.block?.color] ?? 523.25;
    if (event.type === 'place') {
      tap(180, 0, .10, 'clay');
      tap(pitch * (event.combo > 1 ? 1.25 : 1), .023, .07, 'glass');
    }
    if (event.type === 'clear') {
      tap(130, 0, .11, 'clay');
      tap(240, .049, .047, 'clay');
    }
    if (event.type === 'inspect') tap(pitch * 1.5, 0, .042, 'glass');
    if (event.type === 'miss') tap(154, 0, .035, 'clay');
    if (event.type === 'win') [523.25, 659.25, 783.99, 1046.5].forEach((note, index) => tap(note, .06 + index * .105, .075, 'glass'));
    if (event.type === 'launch') [392, 523.25, 659.25].forEach((note, index) => tap(note, index * .06, .05, 'glass'));
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    return muted;
  }

  return { unlock, play, toggle };
}
