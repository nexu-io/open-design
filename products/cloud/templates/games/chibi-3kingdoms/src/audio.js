// Plucked strings, a bamboo-flute harmony and a low war drum share one pentatonic scale.
const SCALE = [196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25];
const MELODY = [0, 2, 4, 3, 2, null, 5, 4, 1, 3, 5, 7, 6, null, 3, 2];

export function createAudio(initialMuted) {
  let context;
  let bus;
  let muted = initialMuted;
  let beat = 0;
  let next = 0;

  function wake() {
    if (!context && !muted && window.AudioContext) {
      context = new AudioContext();
      const compressor = context.createDynamicsCompressor();
      bus = context.createGain();
      bus.gain.value = .64;
      bus.connect(compressor).connect(context.destination);
    }
    if (context?.state === 'suspended' && !muted) context.resume().catch(() => {});
  }

  function voice(from, to, duration, volume, type, when, attack = .01) {
    if (muted || context?.state !== 'running') return;
    const start = Math.max(when, context.currentTime);
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(start);
    oscillator.stop(start + duration + .01);
  }

  function pluck(hz, when, volume = .07) {
    voice(hz * 1.018, hz, .38, volume, 'triangle', when, .008);
    voice(hz * 2.02, hz * 2, .12, volume * .37, 'sine', when, .004);
    voice(hz * 3.01, hz * 3, .07, volume * .14, 'triangle', when, .003);
  }

  function drum(when, volume = .14) {
    voice(118, 37, .25, volume, 'sine', when, .007);
    voice(192, 71, .10, volume * .35, 'triangle', when, .004);
  }

  function tick(playing) {
    if (muted || context?.state !== 'running') return;
    if (!playing) { next = 0; return; }
    const now = context.currentTime;
    if (now < next) return;
    const note = MELODY[beat % MELODY.length];
    if (note !== null) pluck(SCALE[note] * 2, now);
    if (beat % 4 === 0) {
      drum(now, .09);
      voice(SCALE[beat % 8 ? 2 : 0], SCALE[beat % 8 ? 2 : 0], .86, .035, 'sine', now, .15);
    }
    next = now + (beat % 2 ? .25 : .32);
    beat++;
  }

  function play(name, shape) {
    if (muted || context?.state !== 'running') return;
    const t = context.currentTime;
    if (name === 'start') {
      drum(t);
      [0, 2, 4].forEach((n, i) => pluck(SCALE[n] * 2, t + i * .075, .11));
    } else if (name === 'ultimate') {
      drum(t, .25);
      const notes = shape === 'guard' ? [0, 2, 3, 5] : shape === 'volley' ? [7, 5, 4, 2, 0] : [0, 1, 4, 6, 7];
      notes.forEach((n, i) => pluck(SCALE[n] * 2, t + i * .06, .15));
      if (shape === 'guard') voice(392, 392, .56, .085, 'sine', t, .075);
      else voice(shape === 'pierce' ? 146 : 790, shape === 'pierce' ? 540 : 128, .27, .085, 'triangle', t);
    } else if (name === 'loot') {
      pluck(784, t, .08); pluck(1046.5, t + .05, .07);
    } else if (name === 'strike') {
      voice(170, 75, .075, .041, 'triangle', t, .006);
    } else if (name === 'wave') {
      drum(t, .1); drum(t + .19, .075);
    } else if (name === 'win' || name === 'loss') {
      const notes = name === 'win' ? [0, 2, 4, 5, 7] : [4, 3, 2, 0];
      notes.forEach((n, i) => pluck(SCALE[n] * 2, t + i * .13, .13));
    }
  }

  return {
    play, tick, wake,
    setMuted(value) {
      muted = value;
      if (bus) bus.gain.setTargetAtTime(value ? 0 : .64, context.currentTime, .018);
      if (!value) wake();
    },
  };
}
