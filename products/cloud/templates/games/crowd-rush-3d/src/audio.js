// Brigade percussion and brass-like calls are synthesized offline.
export function createAudio() {
  let context;
  let output;
  let grit;
  let muted = false;

  function unlock() {
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        output = context.createGain();
        output.gain.value = muted ? 0 : 0.38;
        output.connect(context.destination);
        grit = context.createBuffer(1, context.sampleRate / 4, context.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  function horn(note, end, when, length, volume = 0.16, type = 'triangle') {
    const voice = context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(note, when);
    voice.frequency.exponentialRampToValueAtTime(end, when + length);
    filter.frequency.setValueAtTime(1900, when);
    filter.frequency.exponentialRampToValueAtTime(400, when + length);
    envelope.gain.setValueAtTime(0.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + 0.014);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + length);
    voice.connect(filter).connect(envelope).connect(output);
    voice.start(when);
    voice.stop(when + length);
  }

  function drum(when, heavy = false) {
    horn(heavy ? 95 : 166, 42, when, 0.17, heavy ? 0.37 : 0.13, 'sine');
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.value = heavy ? 740 : 2250;
    envelope.gain.setValueAtTime(heavy ? 0.24 : 0.15, when);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + 0.14);
    noise.connect(filter).connect(envelope).connect(output);
    noise.start(when);
    noise.stop(when + 0.16);
  }

  function play(kind) {
    if (!context || muted || context.state !== 'running') return;
    const now = context.currentTime;
    const calls = {
      start: [196, 293.66, 392],
      gate: [392, 493.88, 587.33],
      win: [261.63, 392, 523.25, 659.25],
      loss: [246.94, 196, 130.81],
    };
    if (calls[kind]) {
      calls[kind].forEach((note, index) => horn(note, note * 0.985, now + index * 0.085, 0.25, 0.19, 'sawtooth'));
    }
    if (kind === 'clash' || kind === 'siege') {
      drum(now);
      drum(now + 0.11);
    }
    if (kind === 'hit' || kind === 'breach' || kind === 'win') drum(now, true);
    if (kind === 'dodge' || kind === 'select') horn(550, 800, now, 0.09, 0.07);
  }

  return {
    unlock,
    play,
    get muted() { return muted; },
    setMuted(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(muted ? 0 : 0.38, context.currentTime, 0.025);
    },
  };
}
