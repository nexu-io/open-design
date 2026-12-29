export function createAudio() {
  let context;
  let bus;
  let grit;
  let stride = 0;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .36;
        bus.connect(context.destination);
        grit = context.createBuffer(1, context.sampleRate * .45, context.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, length, volume, type = 'sine', delay = 0) {
    const t = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, t);
    oscillator.frequency.exponentialRampToValueAtTime(to, t + length);
    envelope.gain.setValueAtTime(.001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, t + length);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(t);
    oscillator.stop(t + length + .01);
  }

  function scrape(from, to, length, volume) {
    const t = context.currentTime;
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    sample.buffer = grit;
    filter.type = 'bandpass';
    filter.Q.value = .7;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length);
    envelope.gain.setValueAtTime(volume, t);
    envelope.gain.exponentialRampToValueAtTime(.001, t + length);
    sample.connect(filter).connect(envelope).connect(bus);
    sample.start(t);
    sample.stop(t + length);
  }

  function event({ type, multiplier = 1 }) {
    if (context?.state !== 'running' || !grit) return;
    switch (type) {
      case 'start':
        tone(155, 83, .13, .18, 'triangle');
        tone(392, 524, .15, .1, 'triangle', .08);
        break;
      case 'jump':
        scrape(540, 1200, .14, .17);
        tone(160, 390, .12, .23, 'triangle');
        break;
      case 'slide':
        scrape(2050, 410, .39, .23);
        tone(120, 69, .18, .1, 'triangle');
        break;
      case 'land':
        tone(95, 49, .09, .23);
        scrape(420, 190, .11, .19);
        break;
      case 'coin': {
        const note = 659 * 2 ** ((multiplier - 1) / 6);
        tone(note, note * 1.009, .13, .21, 'triangle');
        tone(note * 1.5, note * 1.5, .13, .09, 'sine', .027);
        break;
      }
      case 'clear':
        tone(208, 155, .1, .13, 'triangle');
        tone(466, 622, .14, .11, 'sine', .026);
        break;
      case 'crash':
        scrape(1020, 158, .27, .32);
        tone(131, 37, .33, .31, 'triangle');
        break;
      case 'finish':
        [392, 494, 587, 784].forEach((note, i) => tone(note, note, .27, .18, 'triangle', i * .07));
        tone(120, 54, .23, .21);
        break;
    }
  }

  return {
    unlock, event,
    reset() { stride = 0; },
    footfall(dt, speed) {
      if (context?.state !== 'running' || !grit) return;
      stride -= dt;
      if (stride > 0) return;
      stride = 100 / speed;
      tone(69, 41, .06, .055);
      scrape(680, 310, .065, .065);
    }
  };
}
