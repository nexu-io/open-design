export function createAudio() {
  let context;
  let output;
  let grit;
  let muted = false;
  let volley = 0;
  let lastImpact = -1;

  function unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        const limiter = context.createDynamicsCompressor();
        output.gain.value = muted ? 0 : .64;
        output.connect(limiter).connect(context.destination);
        grit = context.createBuffer(1, Math.floor(context.sampleRate * .45), context.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // A restricted or unavailable audio device leaves the game playable.
    }
  }

  function envelope(source, start, duration, volume, destination, attack = .008) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    source.connect(gain).connect(destination);
    source.start(start);
    source.stop(start + duration);
  }

  function sweep(start, duration, from, to, volume, type = 'sine', attack) {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope(oscillator, start, duration, volume, output, attack);
  }

  function noise(start, duration, frequency, volume) {
    const player = context.createBufferSource();
    const filter = context.createBiquadFilter();
    player.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency / 4, start + duration);
    filter.Q.value = .75;
    filter.connect(output);
    player.onended = () => filter.disconnect();
    envelope(player, start, duration, volume, filter);
  }

  function chord(t, notes, pace) {
    notes.forEach((note, i) => {
      const at = t + i * pace;
      sweep(at, .24, note * 1.009, note, .09, 'triangle');
      sweep(at, .16, note * 2, note * 1.98, .024);
    });
  }

  function play(type) {
    if (!grit || muted || context.state !== 'running') return;
    const t = context.currentTime;
    switch (type) {
      case 'plasma': {
        const pitch = [690, 770, 605][volley++ % 3];
        sweep(t, .073, pitch, 115, .043, 'triangle');
        sweep(t, .041, pitch * 2.2, 300, .016);
        break;
      }
      case 'enemyFire':
        sweep(t, .09, 165, 410, .044, 'square');
        break;
      case 'break':
        if (t - lastImpact < .045) break;
        lastImpact = t;
        noise(t, .16, 970, .14);
        sweep(t, .19, 132, 42, .12, 'triangle');
        break;
      case 'damage':
        noise(t, .33, 420, .20);
        sweep(t, .30, 96, 36, .20, 'sawtooth');
        break;
      case 'ultimate':
        sweep(t, .42, 75, 620, .16, 'sawtooth', .11);
        noise(t + .1, .44, 1600, .19);
        sweep(t + .11, .86, 105, 32, .25, 'triangle');
        chord(t + .21, [330, 495, 660, 990], .047);
        break;
      case 'deploy': chord(t, [196, 293.66, 392], .082); break;
      case 'wave': chord(t, [261.63, 392], .08); break;
      case 'win': chord(t, [261.63, 329.63, 392, 523.25, 659.25], .098); break;
      case 'loss': chord(t, [261.63, 207.65, 155.56], .14); break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .64, context.currentTime, .02);
      return muted;
    },
  };
}
