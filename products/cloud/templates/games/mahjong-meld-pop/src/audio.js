// Short ceramic strikes and plucked strings, synthesized from their partials.
export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!context) {
      context = new AudioEngine();
      output = context.createGain();
      output.gain.value = muted ? 0 : .65;
      output.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function strike(hz, time, volume, ceramic = true) {
    const partials = ceramic ? [[1, 1, .13], [2.74, .28, .035], [4.96, .12, .018]] :
      [[1, 1, .34], [2, .42, .15], [3.01, .15, .09]];
    for (const [ratio, strength, tail] of partials) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(hz * ratio, time);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * strength, time + .004);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + tail);
      oscillator.connect(envelope).connect(output);
      oscillator.start(time);
      oscillator.stop(time + tail + .01);
    }
  }

  function play(type, combo = 1) {
    if (!context || context.state !== 'running' || muted) return;
    const time = context.currentTime + .005;
    if (type === 'pick') {
      strike(480, time, .18);
      strike(692, time + .042, .085);
    }
    if (type === 'blocked') strike(165, time, .09);
    if (type === 'undo') {
      strike(560, time, .11);
      strike(420, time + .057, .12);
    }
    if (type === 'shuffle') {
      [510, 690, 590, 755, 660].forEach((note, i) => strike(note, time + i * .037, .075));
    }
    if (type === 'reset') {
      [262, 392, 523].forEach((note, i) => strike(note, time + i * .065, .11, false));
    }
    if (type === 'match') {
      const lift = 2 ** (Math.min(combo - 1, 5) / 12);
      [392, 494, 587].forEach((note, i) => strike(note * lift, time + .145 + i * .044, .16, false));
      strike(940 * lift, time + .21, .09);
    }
    if (type === 'win') {
      [392, 494, 587, 784].forEach((note, i) => strike(note, time + i * .095, .12, false));
    }
    if (type === 'loss') {
      [392, 330, 262].forEach((note, i) => strike(note, time + i * .105, .11, false));
    }
  }

  function toggle() {
    muted = !muted;
    if (context) output.gain.setTargetAtTime(muted ? 0 : .65, context.currentTime, .022);
    return muted;
  }

  return { unlock, play, toggle };
}
