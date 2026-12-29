export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;
  let lastImpact = -1;
  let lastPickup = -1;
  let pickups = 0;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -18;
      limiter.ratio.value = 7;
      output.gain.value = muted ? 0 : .55;
      output.connect(limiter).connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, start, finish, length, level, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(finish, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(level, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + length + .02);
  }

  function burst(time, frequency, end, length, volume, q) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    source.connect(filter).connect(envelope).connect(output);
    source.start(time);
    source.stop(time + length + .02);
  }

  function beacon(time, notes, interval = .085) {
    notes.forEach((note, index) => {
      const at = time + interval * index;
      voice(at, note, note * .994, .19, .075, 'triangle');
      voice(at + .042, note * 2, note * 1.99, .13, .019);
    });
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const t = context.currentTime;
    switch (event.type) {
      case 'fire':
        burst(t, 3100, 510, .095, .24, .85);
        voice(t, 145, 53, .092, .12, 'triangle');
        burst(t + .045, 4200, 2800, .045, .045, 3);
        break;
      case 'hit':
      case 'kill':
        if (t - lastImpact < .045) break;
        lastImpact = t;
        burst(t, event.type === 'kill' ? 710 : 1200, 250, .11, .11, 1.05);
        if (event.type === 'kill') voice(t, 94, 44, .12, .09);
        break;
      case 'hurt':
        burst(t, 940, 220, .16, .24, .95);
        voice(t, 240, 54, .18, .16, 'sawtooth');
        break;
      case 'bomb':
        voice(t, 90, 26, .53, .42);
        voice(t, 260, 35, .38, .11, 'triangle');
        burst(t, 2500, 120, .43, .39, .65);
        break;
      case 'pickup': {
        if (t - lastPickup < .055) break;
        if (t - lastPickup > .6) pickups = 0;
        lastPickup = t;
        const note = [554, 659, 740, 831, 988][pickups++ % 5];
        beacon(t, event.kind === 'xp' ? [note] : [392, 587, 880]);
        break;
      }
      case 'boss':
        voice(t, 68, 42, .42, .26, 'sawtooth');
        voice(t + .48, 72, 34, .47, .23, 'sawtooth');
        break;
      case 'rush': voice(t, 130, 380, .26, .09, 'triangle'); break;
      case 'start': beacon(t, [220, 330, 440]); break;
      case 'upgrade': beacon(t, [392, 523, 659, 784]); break;
      case 'chosen': beacon(t, [587, 880]); break;
      case 'win': beacon(t, [262, 330, 392, 523, 659], .12); break;
      case 'loss': beacon(t, [293, 233, 174, 116], .14); break;
    }
  }

  function toggle() {
    muted = !muted;
    if (context) output.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .02);
    return muted;
  }

  return { unlock, play, toggle };
}
