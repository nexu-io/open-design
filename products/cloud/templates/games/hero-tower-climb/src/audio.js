export function createAudio() {
  let context;
  let bus;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = .34;
      bus.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function note(start, duration, from, to, type, strength) {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = type;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, start + duration * .75);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(strength, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(envelope).connect(bus);
    source.start(start);
    source.stop(start + duration + .015);
  }

  function play(cue, combo = 1) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    if (cue === 'strike') {
      // The sword rings at two inharmonic frequencies, then the absorbed power chimes.
      note(now, .16, 326, 95, 'triangle', .28);
      note(now + .015, .11, 1540, 610, 'sine', .14);
      note(now + .065, .2, 1390, 1340, 'sine', .075);
      const pitch = [523.25, 659.25, 783.99, 1046.5][Math.min(combo - 1, 3)];
      note(now + .09, .28, pitch, pitch, 'sine', .29);
      note(now + .15, .26, pitch * 1.5, pitch * 1.5, 'triangle', .12);
    } else if (cue === 'win') {
      [392, 523.25, 659.25, 783.99, 1046.5].forEach((pitch, i) => {
        note(now + .085 * i, i === 4 ? .53 : .29, pitch, pitch, 'triangle', .24);
        note(now + .085 * i, .32, pitch * 2, pitch * 2, 'sine', .08);
      });
      note(now, .59, 130.81, 130.81, 'sine', .24);
    } else if (cue === 'loss') {
      note(now, .24, 152, 52, 'triangle', .35);
      note(now + .17, .43, 247, 117, 'sine', .24);
      note(now + .23, .43, 184, 90, 'triangle', .11);
    } else if (cue === 'locked') {
      note(now, .073, 225, 115, 'triangle', .2);
      note(now + .08, .09, 179, 99, 'triangle', .13);
    } else {
      note(now, .12, 440, 440, 'triangle', .1);
      note(now + .045, .18, 659.25, 659.25, 'sine', .18);
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (bus) bus.gain.setTargetAtTime(enabled ? .34 : 0, context.currentTime, .015);
    return enabled;
  }

  return { unlock, play, toggle };
}
