export function createAudio() {
  let context;
  let enabled = true;

  function prepare() {
    if (!enabled || !window.AudioContext) return;
    context ??= new AudioContext();
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(frequency, end, at, length, volume, shape) {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(frequency, at);
    source.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(envelope);
    envelope.connect(context.destination);
    source.start(at);
    source.stop(at + length);
  }

  function metal(pitch, at, strength = .1) {
    tone(pitch, pitch * .98, at, .18, strength, 'sine');
    tone(pitch * 2.73, pitch * 2.53, at, .095, strength * .27, 'sine');
  }

  function play(cue) {
    if (!enabled || !context) return;
    if (context.state === 'suspended') {
      context.resume().then(() => play(cue), () => {});
      return;
    }
    if (context.state !== 'running') return;
    const now = context.currentTime;
    if (cue === 'buy') {
      tone(138, 62, now, .075, .085, 'triangle');
      metal(640, now + .042, .036);
    } else if (cue === 'bell' || cue === 'start') {
      metal(476, now);
      metal(714, now + .13, .065);
    } else if (cue === 'profit' || cue === 'win') {
      const notes = cue === 'win' ? [523, 659, 784, 1047, 1318] : [740, 988, 1245];
      notes.forEach((pitch, i) => metal(pitch, now + i * .064, .07));
    } else if (cue === 'loss') {
      tone(245, 135, now, .27, .08, 'triangle');
      tone(164, 83, now + .11, .3, .065, 'sine');
    } else if (cue === 'invest') {
      [196, 294, 392].forEach((pitch, i) => tone(pitch * .93, pitch, now + i * .056, .24, .075, 'triangle'));
    } else if (cue === 'sell') {
      metal(475, now, .065);
      tone(132, 78, now + .045, .1, .07, 'triangle');
    } else {
      tone(310, 225, now, .047, .034, 'triangle');
    }
  }

  return {
    prepare, play,
    toggle() {
      enabled = !enabled;
      if (enabled) prepare();
      return enabled;
    }
  };
}
