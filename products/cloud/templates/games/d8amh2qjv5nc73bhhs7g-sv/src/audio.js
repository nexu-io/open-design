export function createAudio() {
  let context;
  let bus;
  let noise;
  let muted = false;
  let nextBeat = 0;
  let beat = 0;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      try {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .27;
        bus.connect(context.destination);
        noise = context.createBuffer(1, Math.ceil(context.sampleRate * .45), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setTargetAtTime(value ? 0 : .27, context.currentTime, .015);
    if (!value) unlock();
  }

  function tone(at, duration, from, to, type, volume) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function grit(at, duration, from, to, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + duration);
  }

  function play(event, state) {
    if (event === 'start') { beat = 0; nextBeat = 0; }
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    switch (event) {
      case 'select':
        tone(now, .09, 560 + state.skin * 65, 760 + state.skin * 75, 'sine', .1);
        break;
      case 'start':
        [164, 246, 369].forEach((note, i) => tone(now + i * .061, .23, note, note * 1.005, 'triangle', .17));
        break;
      case 'jump':
      case 'double':
        tone(now, .15, event === 'double' ? 440 : 238, event === 'double' ? 980 : 565, 'triangle', .22);
        grit(now, .09, 1150, 2260, .11);
        break;
      case 'slide':
        grit(now, .34, 2300, 560, .48);
        tone(now, .19, 118, 57, 'sine', .2);
        break;
      case 'land':
        grit(now, .06, 790, 400, .13);
        break;
      case 'clear': {
        const note = 370 * Math.pow(2, Math.min(7, state.combo - 1) / 12);
        tone(now, .14, note, note * .99, 'triangle', .19);
        tone(now + .061, .19, note * 1.5, note * 1.49, 'sine', .2);
        break;
      }
      case 'crash':
        grit(now, .35, 1450, 260, .55);
        tone(now, .31, 159, 38, 'sawtooth', .19);
        break;
      case 'win':
        [330, 415, 494, 659].forEach((note, i) => {
          tone(now + i * .105, .4, note, note * 1.005, 'triangle', .22);
          tone(now + i * .105, .27, note / 2, note / 2, 'sine', .13);
        });
        break;
    }
  }

  function pulse(speed) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    if (nextBeat > now) return;
    nextBeat = now + Math.max(.125, .235 - (speed - 200) * .00037);
    const count = beat++ % 8;
    if (count === 0 || count === 3 || count === 6) tone(now, .16, 108, 37, 'sine', .23);
    if (count === 2 || count === 6) grit(now, .09, 2900, 900, .14);
    grit(now, .035, 6600, 4100, count % 2 ? .1 : .064);
  }

  return { play, pulse, setMuted, unlock };
}
