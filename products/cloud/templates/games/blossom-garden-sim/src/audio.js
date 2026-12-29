const NOTES = [0, 2, 4, 7, 9, 12, 14, 16];
const pitch = step => 261.63 * 2 ** (NOTES[step] / 12);

export function createAudio() {
  let context;
  let bus;
  let soil;
  let muted = false;
  let playedAt = -Infinity;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = .34;
      bus.connect(context.destination);
      soil = context.createBuffer(1, Math.round(context.sampleRate * .22), context.sampleRate);
      const samples = soil.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, frequency, length, gain, end = frequency, shape = 'sine') {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(frequency, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .014);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    voice.connect(envelope).connect(bus);
    voice.start(at);
    voice.stop(at + length + .02);
  }

  function texture(at, frequency, length, volume, style = 'bandpass') {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = soil;
    filter.type = style;
    filter.frequency.value = frequency;
    filter.Q.value = 1.1;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + length);
  }

  function chime(at, notes, interval, length = .5) {
    notes.forEach((step, i) => {
      const frequency = pitch(step);
      tone(at + i * interval, frequency, length, .14, frequency, 'triangle');
      tone(at + i * interval, frequency * 2.01, length * .42, .045);
    });
  }

  return {
    unlock,
    setMuted(value) {
      muted = value;
      if (bus) bus.gain.setTargetAtTime(value ? 0 : .34, context.currentTime, .025);
      if (!value) unlock();
    },
    play(type, tier = 1) {
      if (!context || muted || context.state === 'closed') return;
      const at = context.currentTime + .008;
      if (at - playedAt < .035 && ['plant', 'water', 'select'].includes(type)) return;
      playedAt = at;
      switch (type) {
        case 'plant':
          texture(at, 440, .15, .25, 'lowpass');
          tone(at + .015, 181, .12, .16, 95, 'triangle');
          break;
        case 'water':
          texture(at, 1750, .18, .19);
          for (let i = 0; i < 3; i += 1) tone(at + i * .042, 665 + i * 120, .12, .13, 420 + i * 95);
          break;
        case 'select':
          tone(at, 370, .095, .065, 520);
          break;
        case 'merge':
          chime(at, [tier - 1, tier, Math.min(7, tier + 2)], .057);
          break;
        case 'harvest':
          texture(at, 780, .11, .15);
          chime(at, [tier + 1, tier - 1], .066, .38);
          break;
        case 'start':
          chime(at, [0, 2, 4], .085);
          break;
        case 'win':
          chime(at + .18, [0, 2, 4, 5, 7], .105, .75);
          break;
        case 'loss':
          chime(at + .13, [4, 2, 0], .17, .64);
          break;
      }
    },
  };
}
