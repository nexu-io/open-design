// A glass celesta voice with inharmonic overtones for the timeline console.
export function createAudio() {
  let context;
  let output;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      output = context.createGain();
      output.gain.value = .31;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function bell(midi, time, duration, strength) {
    const freq = 440 * 2 ** ((midi - 69) / 12);
    for (const [partial, gain, decay] of [[1, .14, 1], [2.01, .043, .55], [3.72, .013, .26]]) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const end = time + duration * decay;
      oscillator.frequency.value = freq * partial;
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(gain * strength, time + .012);
      envelope.gain.exponentialRampToValueAtTime(.0001, end);
      oscillator.connect(envelope).connect(output);
      oscillator.start(time);
      oscillator.stop(end + .01);
    }
  }

  function play(cue, year = 0, combo = 0) {
    if (!enabled || !context || context.state === 'closed') return;
    const now = context.currentTime + .008;
    const scale = [0, 3, 5, 7, 10];
    const pitch = 65 + scale[year % scale.length];
    const motif = {
      start: [55, 62, 70], draw: [67, 74, 72, 84], choose: [77], allocate: [65],
      begin: [53, 60, 68, 77], advance: [pitch, pitch + (combo > 1 ? 7 : -5)],
      milestone: [60, 67, 75, 84], win: [60, 67, 75, 79, 84], loss: [72, 67, 63, 55],
    }[cue];
    motif?.forEach((note, index) => bell(note, now + index * (cue === 'draw' ? .052 : .083),
      motif.length > 2 ? .49 : .24, cue === 'allocate' ? .45 : .8));
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (output) output.gain.setTargetAtTime(enabled ? .31 : 0, context.currentTime, .018);
    return enabled;
  }

  return { unlock, play, toggle };
}
