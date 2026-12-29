'use strict';

function createAudio() {
  let context;
  let bus;
  const Audio = window.AudioContext || window.webkitAudioContext;

  function unlock() {
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .48;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch { context = null; }
  }

  // Short inharmonic partials give each accepted jewel a glass-on-brass strike.
  function strike(hz, start, duration, volume, partials = [1, 2.76, 4.08]) {
    partials.forEach((ratio, index) => {
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.frequency.setValueAtTime(hz * ratio, start);
      tone.frequency.exponentialRampToValueAtTime(hz * ratio * .975, start + duration);
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume / (1 + index * 2), start + .008);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration / (1 + index * .6));
      tone.connect(gain).connect(bus);
      tone.start(start);
      tone.stop(start + duration);
    });
  }

  function cue(name, combo = 0) {
    if (!context || context.state === 'closed') return;
    const start = context.currentTime;
    if (name === 'correct') {
      const pitch = 410 * 2 ** (Math.min(combo - 1, 7) / 12);
      strike(pitch, start, .22, .12);
      strike(pitch * 1.5, start + .06, .31, .090);
    } else if (name === 'wrong' || name === 'timeout') {
      strike(128, start, .16, .19, [1, 1.46, 2.16]);
      strike(name === 'timeout' ? 151 : 85, start + .075, .21, .14, [1, 1.81]);
    } else {
      const notes = name === 'win' ? [392, 494, 587, 784] : name === 'loss' ? [330, 249, 165] : [293, 440, 587];
      notes.forEach((hz, index) => strike(hz, start + index * .095, .29 + index * .035, .09));
    }
  }

  return { unlock, cue };
}
