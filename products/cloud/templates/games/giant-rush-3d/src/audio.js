export function createAudio() {
  let context;
  let output;
  let muted = false;
  let beat = 0;
  let nextBeat = 0;
  let playing = false;
  let grit;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.48;
      output.connect(context.destination);
      grit = context.createBuffer(1, Math.ceil(context.sampleRate * 0.16), context.sampleRate);
      const data = grit.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function sweep(start, end, duration, volume, wave = 'triangle', delay = 0) {
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function crunch(frequency, volume) {
    const at = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.75;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
    source.connect(filter).connect(envelope).connect(output);
    source.start();
  }

  function notes(pitches, spacing, volume = 0.17) {
    pitches.forEach((pitch, index) => sweep(pitch, pitch * 1.005, 0.21, volume, 'triangle', index * spacing));
  }

  const cues = {
    start: () => notes([220, 330, 440, 660], 0.075),
    collect: (event) => {
      const pitch = { mint: 523, rose: 587, gold: 659 }[event.color];
      sweep(pitch, pitch * 1.51, 0.095, 0.18);
      sweep(pitch * 2, pitch * 2.02, 0.07, 0.04, 'sine', 0.036);
    },
    prism: () => notes([660, 880, 1320], 0.040),
    gate: () => { sweep(135, 530, 0.32, 0.13, 'sine'); notes([330, 440, 587], 0.064); },
    smash: () => { sweep(136, 37, 0.23, 0.40, 'sine'); crunch(1450, 0.46); },
    hurt: () => { sweep(159, 60, 0.21, 0.22, 'sawtooth'); crunch(436, 0.16); },
    duel: () => { sweep(91, 32, 0.40, 0.38, 'sine'); notes([196, 233, 293], 0.084); },
    punch: (event) => { sweep(event.critical ? 153 : 108, 37, 0.15, 0.40, 'sine'); crunch(event.critical ? 1250 : 870, 0.26); },
    win: () => notes([392, 494, 588, 784, 988], 0.084, 0.21),
    loss: () => notes([349, 277, 196], 0.15),
  };

  function frame(game, events) {
    if (!context || muted || context.state !== 'running') return;
    events.forEach((event) => cues[event.type]?.(event));
    if (game.phase !== 'playing') {
      playing = false;
      return;
    }
    if (!playing || events.some((event) => event.type === 'duel' || event.type === 'start')) {
      nextBeat = game.time;
      beat = 0;
      playing = true;
    }
    if (game.time < nextBeat) return;
    const duel = game.section === 'boss';
    nextBeat = game.time + (duel ? 0.22 : 0.27);
    if (beat % 4 === 0 || (duel && beat % 4 === 3)) sweep(87, 39, 0.16, 0.21, 'sine');
    if (beat % 2 === 1) {
      const bass = [98, 98, 116.5, 130.8][Math.floor(beat / 2) % 4];
      sweep(duel ? bass * 0.5 : bass, bass * 0.985 * (duel ? 0.5 : 1), 0.13, 0.085);
    }
    if (beat % 4 === 2) crunch(3600, 0.10);
    beat++;
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (output) output.gain.setTargetAtTime(muted ? 0 : 0.48, context.currentTime, 0.025);
    return muted;
  }

  return { unlock, frame, toggle };
}
