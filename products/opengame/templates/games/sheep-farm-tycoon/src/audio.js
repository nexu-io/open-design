export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .23;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function note(freq, at, length, volume, type = 'sine', end = freq) {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = type;
    source.frequency.setValueAtTime(freq, at);
    source.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(envelope).connect(output);
    source.start(at);
    source.stop(at + length);
  }

  function snip(at) {
    const length = Math.floor(context.sampleRate * .075);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    envelope.gain.value = .5;
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
  }

  function play(kind) {
    if (!context || muted || context.state !== 'running') return;
    const now = context.currentTime;
    switch (kind) {
      case 'breed':
        note(390, now, .16, .21, 'triangle', 490);
        note(490, now + .14, .23, .16, 'triangle', 345);
        break;
      case 'shear':
        snip(now);
        snip(now + .082);
        note(620, now + .12, .19, .12, 'sine', 820);
        break;
      case 'weave':
        note(156, now, .08, .22, 'triangle', 101);
        note(196, now + .075, .10, .19, 'triangle', 140);
        note(587, now + .135, .24, .15);
        break;
      case 'sell':
        note(980, now, .20, .22, 'triangle');
        note(1470, now + .058, .25, .17);
        note(1960, now + .12, .21, .12);
        break;
      case 'upgrade':
        [262, 392, 523].forEach((pitch, i) => note(pitch, now + i * .068, .22, .24, 'triangle'));
        break;
      case 'start':
      case 'win':
        (kind === 'win' ? [392, 494, 587, 784] : [392, 523]).forEach((pitch, i) => {
          note(pitch, now + i * .093, .31, .24, 'triangle');
        });
        break;
      case 'loss':
        [440, 349, 294].forEach((pitch, i) => note(pitch, now + i * .115, .34, .2, 'triangle'));
        break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .23, context.currentTime, .025);
      if (!muted) unlock();
      return muted;
    },
  };
}
