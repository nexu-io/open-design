// A detective-jazz cue set built from muted pizzicato, filtered brushes and soft brass.
export function createAudio() {
  let context, master;
  let muted = false;
  const pitch = note => 440 * 2 ** ((note - 69) / 12);

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .55;
      const compressor = context.createDynamicsCompressor();
      master.connect(compressor).connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function pluck(note, at, length, volume, type = 'triangle') {
    const oscillator = context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = pitch(note);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(type === 'sawtooth' ? 800 : 2400, at);
    filter.frequency.exponentialRampToValueAtTime(400, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .013);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(filter).connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + length);
  }

  function brush(at, length, volume, frequency) {
    const frames = Math.ceil(context.sampleRate * length);
    const buffer = context.createBuffer(1, frames, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(master);
    source.start(at);
  }

  function play(cue, combo = 1) {
    if (!context || muted) return;
    const t = context.currentTime + .01;
    switch (cue) {
      case 'start':
        [45, 52, 57, 60].forEach((note, i) => pluck(note, t + i * .084, .22, .16));
        brush(t + .21, .16, .13, 2200);
        break;
      case 'found': {
        const note = 66 + combo * 2;
        pluck(note, t, .13, .18);
        pluck(note + 7, t + .066, .21, .13);
        brush(t, .11, .16, 3300);
        break;
      }
      case 'miss':
        pluck(53, t, .14, .16, 'sawtooth');
        pluck(46, t + .064, .21, .16, 'sawtooth');
        brush(t, .13, .19, 990);
        break;
      case 'hint':
        [77, 73, 76].forEach((note, i) => pluck(note, t + .08 * i, .19, .11));
        break;
      case 'alarm':
        pluck(58, t, .15, .09, 'sawtooth');
        pluck(61, t + .085, .14, .075, 'sawtooth');
        break;
      case 'win':
        [57, 60, 64, 69, 72].forEach((note, i) => pluck(note, t + i * .088, .32, .18));
        [45, 57, 65, 71].forEach(note => pluck(note, t + .44, .48, .12, 'sawtooth'));
        brush(t + .4, .36, .19, 2700);
        break;
      case 'loss':
        [60, 57, 54, 45].forEach((note, i) => pluck(note, t + i * .12, .36, .15, 'sawtooth'));
        brush(t, .27, .16, 1250);
        break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .018);
      if (!muted) unlock();
      return muted;
    },
  };
}
