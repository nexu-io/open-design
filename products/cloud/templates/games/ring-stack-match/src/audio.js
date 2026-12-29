const PITCHES = { v: 261.63, c: 329.63, l: 392, p: 440, a: 523.25 };

export function createAudio() {
  let context, output, muted = false;

  function unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = muted ? 0 : .55;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  // FM pairs give the rings a struck-glass attack and a round, decaying body.
  function chime(frequency, at, length, volume, ratio = 2.01, glide = 1) {
    const carrier = context.createOscillator();
    const partial = context.createOscillator();
    const index = context.createGain();
    const envelope = context.createGain();
    carrier.frequency.setValueAtTime(frequency * glide, at);
    carrier.frequency.exponentialRampToValueAtTime(frequency, at + .075);
    partial.frequency.value = frequency * ratio;
    index.gain.setValueAtTime(frequency * .72, at);
    index.gain.exponentialRampToValueAtTime(.01, at + length * .68);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    partial.connect(index).connect(carrier.frequency);
    carrier.connect(envelope).connect(output);
    for (const osc of [carrier, partial]) {
      osc.start(at);
      osc.stop(at + length + .02);
    }
  }

  function play(kind, data) {
    if (!context || context.state !== 'running' || muted) return;
    const at = context.currentTime + .012;
    if (kind === 'pick') {
      chime(PITCHES[data.find(Boolean)] * 1.7, at, .13, .11, 1.47, .74);
    } else if (kind === 'place') {
      chime(176, at, .17, .17, 2.87, 1.45);
      data.waves.forEach((wave, i) => {
        const root = PITCHES[wave.color] * 1.5 * 2 ** (i / 12);
        [1, 1.25, 1.5].forEach((note, j) => chime(root * note, at + i * .095 + j * .036, .44, .095));
      });
    } else if (kind === 'reject') {
      chime(116, at, .18, .12, 3.4, 1.67);
    } else if (kind === 'win' || kind === 'start') {
      const notes = kind === 'win' ? [1, 1.25, 1.5, 2.5] : [1, 1.5, 2];
      notes.forEach((note, i) => chime(294 * note, at + i * .075, .41, .12));
    } else if (kind === 'loss') {
      [1.5, 1.25, 1].forEach((note, i) => chime(196 * note, at + i * .10, .34, .12, 2.65));
    }
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .025);
    return muted;
  }

  return { unlock, play, toggle };
}
