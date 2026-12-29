const ROOT = { R: 60, B: 67, G: 64, Y: 72, V: 69 };
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let master;
  let resuming;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        master = context.createGain();
        const limiter = context.createDynamicsCompressor();
        master.gain.value = .45;
        master.connect(limiter).connect(context.destination);
      }
      if (context.state !== 'running' && !resuming) {
        resuming = context.resume().catch(() => {}).finally(() => { resuming = null; });
      }
    } catch {
      // The puzzle can still run on devices that disable audio.
    }
  }

  function voice(type, note, at, duration, volume, end = note) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(hz(note), at);
    oscillator.frequency.exponentialRampToValueAtTime(hz(end), at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + duration + .012);
  }

  function play(cue, event, phase) {
    if (!enabled) return;
    if (context?.state !== 'running') {
      resuming?.then(() => {
        if (context.state === 'running') play(cue, event, phase);
      });
      return;
    }
    const at = context.currentTime + .005;
    if (cue === 'pop') {
      const root = ROOT[event.color];
      const count = event.group.length;
      voice('sine', 52 + Math.min(12, count), at, .14, .24, 34);
      const notes = [0, 7, 12, 16, 19, 24].slice(0, Math.min(6, count));
      notes.forEach((interval, i) => {
        const start = at + i * .032;
        voice('triangle', root + interval, start, .19 + i * .025, .13 - i * .012);
        voice('sine', root + interval + 19, start, .105, .025);
      });
      if (phase === 'win' || phase === 'loss') play(phase, { delay: .39 });
      return;
    }
    if (cue === 'miss') {
      voice('sine', 55, at, .16, .11, 48);
      return;
    }
    if (cue === 'select') {
      voice('sine', 81, at, .085, .12, 84);
      return;
    }
    const notes = cue === 'win' ? [72, 76, 79, 84, 88] : cue === 'loss' ? [69, 65, 62] : [67, 72, 76];
    notes.forEach((note, i) => {
      voice('triangle', note, at + (event?.delay ?? 0) + i * .085, .29, .13);
    });
  }

  function setEnabled(value) {
    enabled = value;
    if (master) master.gain.setTargetAtTime(value ? .45 : 0, context.currentTime, .02);
    if (value) unlock();
  }

  return { unlock, play, setEnabled };
}
