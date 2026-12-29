export function createAudio() {
  let context;
  let output;
  let grain;
  let muted = false;
  let beat = -1;
  const motif = [392, 0, 587.33, 659.25, 523.25, 0, 440, 0, 349.23, 0, 523.25, 587.33, 493.88, 0, 392, 0];

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = .36;
      output.connect(context.destination);
      grain = context.createBuffer(1, Math.ceil(context.sampleRate * .19), context.sampleRate);
      const data = grain.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(from, to, duration, volume, type = 'sine', delay = 0) {
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  function rustle(frequency, volume, duration) {
    const at = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grain;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .84;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + duration);
  }

  const calls = {
    jump() { voice(215, 402, .18, .15, 'triangle'); voice(702, 458, .095, .035); },
    land() { voice(112, 56, .075, .1, 'triangle'); rustle(710, .11, .07); },
    pickup() { voice(460, 310, .09, .11, 'triangle'); voice(810, 642, .1, .055, 'sine', .059); },
    throw() { rustle(1470, .33, .13); voice(430, 115, .2, .17, 'triangle'); },
    nut() { voice(1174.66, 1174.66, .15, .12); voice(1760, 1720, .19, .09, 'triangle', .047); },
    hit() { rustle(810, .45, .15); voice(161, 62, .18, .27, 'triangle'); voice(671, 462, .09, .055); },
    hurt() { voice(260, 84, .25, .2, 'triangle'); rustle(520, .29, .16); },
    respawn() { voice(450, 699, .17, .065); },
    win() {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((note, i) => {
        voice(note, note, .34, .13, 'triangle', i * .087);
        voice(note * .5, note * .5, .26, .054, 'sine', i * .087);
      });
    },
    loss() {
      [392, 311.13, 196].forEach((note, i) => voice(note, note * .94, .31, .14, 'triangle', i * .13));
    },
  };

  return {
    unlock,
    play(name) {
      if (context?.state === 'running' && !muted) calls[name]?.();
    },
    update(game) {
      if (context?.state !== 'running' || muted || game.phase !== 'playing') return;
      const next = Math.floor(game.time / .245);
      if (beat === next) return;
      beat = next;
      const root = [1, 1.123, .891, 1][Math.floor(next / 16) % 4];
      const note = motif[next % motif.length] * root;
      if (note) voice(note, note * .995, .26, .032, 'sine');
      if (next % 4 === 0) {
        const bass = (next % 8 ? 130.81 : 98) * root;
        voice(bass, bass * .99, .24, .046, 'triangle');
        rustle(2200, .027, .065);
      }
    },
    reset() { beat = -1; },
    toggle() {
      muted = !muted;
      if (!muted) unlock();
      if (context) output.gain.setTargetAtTime(muted ? 0 : .36, context.currentTime, .025);
      return muted;
    },
  };
}
