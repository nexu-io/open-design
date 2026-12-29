export function createStadiumAudio() {
  let context;
  let bus;
  let grain;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        context = new AudioContext();
        bus = context.createGain();
        bus.gain.value = .67;
        bus.connect(context.destination);
        grain = context.createBuffer(1, Math.floor(context.sampleRate * .38), context.sampleRate);
        const samples = grain.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The track remains playable on devices with unavailable audio.
    }
  }

  function note(at, length, from, to, gain, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .013);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function grit(at, length, from, to, gain) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grain;
    filter.type = 'bandpass';
    filter.Q.value = .78;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(gain, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + length);
    source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect(); };
  }

  function play(name, detail = {}) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    switch (name) {
      case 'stride':
      case 'combo':
        // A spike hitting the track, with a higher rubber snap on a clean beat.
        grit(now, .066, detail.inRhythm ? 2400 : 1500, 400, .17);
        note(now, .082, 108, 48, .15);
        if (name === 'combo') note(now + .023, .14, 430 + detail.combo * 6, 610 + detail.combo * 6, .08, 'triangle');
        break;
      case 'count':
        note(now, .13, 660, 627, .12, 'triangle');
        break;
      case 'go':
        grit(now, .12, 3100, 560, .24);
        note(now, .16, 158, 60, .23);
        note(now + .045, .24, 650, 930, .12, 'triangle');
        break;
      case 'jump':
        grit(now, .18, 520, 2300, .13);
        break;
      case 'clear':
        note(now, .1, 520, 730, .08, 'triangle');
        if (detail.hot) note(now + .066, .14, 830, 1020, .08);
        break;
      case 'hit':
        grit(now, .23, 1800, 360, .31);
        note(now, .16, 141, 53, .16, 'triangle');
        break;
      case 'release':
        grit(now, .33, 560, 3400, .22);
        note(now, .27, 180, 460, .11, 'triangle');
        break;
      case 'landing':
        grit(now, .22, 850, 210, .15);
        note(now, .15, 120, 47, .16);
        break;
      case 'win':
        [392, 494, 587, 784].forEach((frequency, i) => {
          note(now + i * .105, i === 3 ? .46 : .23, frequency, frequency * .998, .115, 'triangle');
          note(now + i * .105, .15, frequency * .5, frequency * .5, .09);
        });
        break;
      case 'loss':
        note(now, .24, 369, 308, .08, 'triangle');
        note(now + .14, .35, 246, 185, .09);
        break;
      default:
        break;
    }
  }

  function setEnabled(value) {
    enabled = value;
    if (enabled) unlock();
    if (bus) bus.gain.setTargetAtTime(enabled ? .67 : 0, context.currentTime, .02);
  }

  return { unlock, play, setEnabled };
}
