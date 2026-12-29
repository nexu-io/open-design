export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      const color = context.createBiquadFilter();
      color.type = 'lowpass';
      color.frequency.value = 5600;
      output.gain.value = .55;
      output.connect(color);
      color.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(frequency, end, at, length, volume, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .016);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function play(kind, combo = 1) {
    if (muted || !context || context.state !== 'running') return;
    const at = context.currentTime + .012;
    if (kind === 'frond') {
      const pitch = 640 + Math.min(combo, 6) * 48;
      voice(pitch, pitch * 1.33, at, .105, .077);
      voice(pitch * 1.59, pitch * 1.39, at + .045, .085, .038);
    } else if (kind === 'amber') {
      const pitch = 470 + Math.min(combo, 6) * 40;
      voice(pitch, pitch * .88, at, .23, .084, 'triangle');
      voice(pitch * 2.02, pitch * 1.99, at, .19, .039);
    } else if (kind === 'build') {
      [143, 220, 330].forEach((note, i) => voice(note, note * .79, at + i * .064, .21, .095, 'triangle'));
    } else if (kind === 'hatch') {
      voice(330, 880, at, .16, .10);
      voice(940, 590, at + .12, .13, .09);
      voice(610, 1040, at + .21, .25, .09);
    } else if (kind === 'win' || kind === 'start') {
      const notes = kind === 'win' ? [392, 494, 587, 784, 988] : [262, 330, 392, 524];
      notes.forEach((note, i) => {
        voice(note, note * .994, at + i * .085, .38, .096, 'triangle');
        voice(note * 2.01, note * 2, at + i * .085, .17, .025);
      });
    } else if (kind === 'visit') {
      voice(784, 786, at, .19, .056);
      voice(988, 990, at + .07, .24, .048);
    } else if (kind === 'loss') {
      [392, 330, 262].forEach((note, i) => voice(note, note * .94, at + i * .11, .35, .076, 'triangle'));
    }
  }

  function setMuted(value) {
    muted = value;
    if (!muted) unlock();
    if (output) output.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .018);
  }

  return { unlock, play, setMuted };
}
