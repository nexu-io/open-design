export function createAudio() {
  let context;
  let bus;
  let noise;
  let muted = false;

  function unlock() {
    if (!context) {
      if (!window.AudioContext) return;
      context = new AudioContext();
      bus = context.createGain();
      bus.gain.value = muted ? 0 : .35;
      bus.connect(context.destination);
      noise = context.createBuffer(1, Math.round(context.sampleRate * .6), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, from, to, duration, volume, waveform = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function dust(at, from, to, duration, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + duration);
  }

  function play(cue) {
    if (!context || context.state === 'closed' || muted) return;
    const at = context.currentTime;
    if (['hit', 'precision', 'civilian', 'miss'].includes(cue)) {
      dust(at, 3200, 460, .19, .49);
      tone(at, 126, 37, .18, .32, 'triangle');
      dust(at + .055, 2400, 720, .09, .13);
    }
    switch (cue) {
      case 'precision':
        tone(at + .07, 930, 864, .16, .13);
        tone(at + .12, 1510, 1360, .27, .11);
        break;
      case 'hit': tone(at + .077, 580, 320, .16, .16, 'triangle'); break;
      case 'civilian':
      case 'loss': tone(at + .10, 244, 98, .4, .18, 'triangle'); break;
      case 'start':
        dust(at, 1460, 2200, .10, .22);
        tone(at + .09, 465, 500, .16, .14);
        break;
      case 'clear':
      case 'win':
        [440, 554, 659, ...(cue === 'win' ? [880] : [])].forEach((pitch, i) =>
          tone(at + .24 + i * .07, pitch, pitch, .42, .16, 'triangle'));
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setTargetAtTime(value ? 0 : .35, context.currentTime, .025);
  }

  return { unlock, play, setMuted };
}
