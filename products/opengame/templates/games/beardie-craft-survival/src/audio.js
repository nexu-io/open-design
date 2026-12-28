export function createAudio() {
  let context;
  let output;
  let grain;
  let enabled = false;

  function setEnabled(value) {
    enabled = value;
    if (!value) {
      if (output) output.gain.setTargetAtTime(0, context.currentTime, .025);
      return false;
    }
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = 0;
        output.connect(context.destination);

        // A short filtered grain makes the timber and briars sound tactile.
        grain = context.createBuffer(1, Math.ceil(context.sampleRate * .15), context.sampleRate);
        const samples = grain.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
        }
      }
      output.gain.setTargetAtTime(.32, context.currentTime, .025);
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      enabled = false;
    }
    return enabled;
  }

  function sound(kind) {
    if (!enabled || !context) return;
    const now = context.currentTime + .006;

    function ring(pitch, when, duration, volume, end = pitch) {
      const voice = context.createOscillator();
      const envelope = context.createGain();
      voice.type = 'sine';
      voice.frequency.setValueAtTime(pitch, now + when);
      voice.frequency.exponentialRampToValueAtTime(end, now + when + duration);
      envelope.gain.setValueAtTime(.001, now + when);
      envelope.gain.linearRampToValueAtTime(volume, now + when + .007);
      envelope.gain.exponentialRampToValueAtTime(.001, now + when + duration);
      voice.connect(envelope).connect(output);
      voice.start(now + when);
      voice.stop(now + when + duration + .015);
    }

    function rustle(frequency, volume) {
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const amp = context.createGain();
      source.buffer = grain;
      filter.type = 'bandpass';
      filter.frequency.value = frequency;
      filter.Q.value = .8;
      amp.gain.value = volume;
      source.connect(filter).connect(amp).connect(output);
      source.start(now);
    }

    switch (kind) {
      case 'wood':
        ring(218, 0, .115, .32, 109);
        ring(471, .028, .095, .14, 286);
        rustle(780, .36);
        break;
      case 'stone':
        ring(1155, 0, .17, .15, 1090);
        ring(1810, .013, .11, .08, 1725);
        ring(562, 0, .14, .19, 520);
        break;
      case 'berry':
        ring(405, 0, .125, .19, 575);
        ring(630, .068, .19, .18, 835);
        break;
      case 'thorn':
        rustle(1650, .54);
        ring(143, 0, .13, .21, 84);
        break;
      case 'start':
      case 'win': {
        const pitches = kind === 'win' ? [293.7, 370, 440, 587.3, 740] : [293.7, 440, 587.3];
        pitches.forEach((pitch, i) => {
          ring(pitch, i * .078, .29, .19);
          ring(pitch * 2.01, i * .078, .12, .045);
        });
        break;
      }
      case 'loss':
        [246.9, 185, 123.5].forEach((pitch, i) => ring(pitch, i * .12, .28, .23, pitch * .94));
        break;
    }
  }

  return { setEnabled, sound };
}
