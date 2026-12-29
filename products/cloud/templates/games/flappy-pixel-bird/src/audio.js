export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .52;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Flight remains playable if the browser blocks audio.
    }
  }

  function tone(wave, from, to, start, length, volume) {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.linearRampToValueAtTime(volume, start + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    source.connect(envelope).connect(output);
    source.start(start);
    source.stop(start + length);
  }

  function cue(type, combo) {
    if (muted || context?.state !== 'running' || !output) return;
    const t = context.currentTime;
    switch (type) {
      case 'flap':
        tone('triangle', 290, 760, t, .066, .13);
        tone('sine', 410, 220, t + .027, .075, .052);
        break;
      case 'score':
        tone('sine', 659, 665, t, .09, .16);
        tone('triangle', 988, 994, t + .055, .13, .09);
        break;
      case 'perfect': {
        const pitch = 660 * 2 ** (Math.min(combo - 1, 8) / 12);
        [1, 1.25, 1.5].forEach((ratio, i) =>
          tone('triangle', pitch * ratio, pitch * ratio, t + i * .046, .145, .12));
        break;
      }
      case 'hit':
        tone('sawtooth', 177, 40, t, .2, .11);
        tone('sine', 95, 31, t, .27, .22);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((pitch, i) =>
          tone('triangle', pitch, pitch, t + .12 + i * .083, .27, .12));
        break;
    }
  }

  return {
    unlock,
    cue,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .52, context.currentTime, .015);
      if (!muted) unlock();
      return muted;
    },
  };
}
