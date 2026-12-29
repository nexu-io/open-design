const TEMPO = 113;
const BEAT = 60 / TEMPO;
const BASS = [45, 45, 48, 52, 43, 43, 47, 50];
const CHORDS = [[57, 60, 64, 71], [55, 59, 62, 69], [53, 57, 60, 67], [55, 59, 62, 65]];
const hertz = note => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let master;
  let noise;
  let muted = false;
  let nextBeat = 0;
  let beat = 0;

  function unlock() {
    if (muted || !window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.36;
      const compressor = context.createDynamicsCompressor();
      master.connect(compressor).connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * 0.2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      nextBeat = context.currentTime + 0.03;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, duration, type, from, to, volume, cutoff = 4200) {
    const osc = context.createOscillator();
    const amp = context.createGain();
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = cutoff;
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    osc.connect(tone).connect(amp).connect(master);
    osc.start(time);
    osc.stop(time + duration + 0.01);
  }

  function hat(time, duration, volume, cutoff) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'highpass';
    filter.frequency.value = cutoff;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter).connect(envelope).connect(master);
    source.start(time);
    source.stop(time + duration);
  }

  function update(playing) {
    if (muted || context?.state !== 'running') return;
    if (!playing || nextBeat < context.currentTime) nextBeat = context.currentTime + 0.025;
    if (!playing) return;
    while (nextBeat < context.currentTime + 0.11) {
      const t = nextBeat;
      const root = hertz(BASS[beat % BASS.length]);
      voice(t, 0.22, 'sine', 134, 40, 0.26);
      voice(t + BEAT * 0.2, 0.25, 'triangle', root * 0.5, root * 0.5, 0.105, 700);
      hat(t + BEAT * 0.53, 0.09, 0.071, 6800);
      if (beat % 2 === 1) hat(t, 0.135, 0.084, 1400);
      const chord = CHORDS[Math.floor(beat / 4) % CHORDS.length];
      const attack = beat % 4 === 0 ? 0.74 : 0.31;
      if (beat % 4 !== 2) {
        for (const note of chord) {
          voice(t + BEAT * attack, 0.23, 'triangle', hertz(note), hertz(note), 0.039, 1700);
        }
      }
      beat++;
      nextBeat += BEAT;
    }
  }

  function cue(name) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime + 0.012;
    if (name === 'mud') {
      hat(now, 0.16, 0.19, 440);
      voice(now, 0.23, 'triangle', 198, 45, 0.14, 640);
      return;
    }
    const patterns = {
      start: [57, 64, 69, 76],
      dress: [72, 76, 79, 84],
      accessory: [76, 81, 88],
      crystal: [84, 91],
      pose: [64, 69, 72, 76, 81, 88],
      win: [72, 76, 79, 84, 88],
      loss: [72, 68, 64],
    };
    patterns[name]?.forEach((note, i) => {
      const delay = i * (name === 'crystal' ? 0.045 : 0.068);
      voice(now + delay, 0.22, 'sine', hertz(note), hertz(note), 0.13);
      voice(now + delay, 0.16, 'triangle', hertz(note + 12), hertz(note + 12), 0.025);
    });
  }

  function setMuted(value) {
    muted = value;
    if (context) master.gain.setTargetAtTime(value ? 0 : 0.36, context.currentTime, 0.016);
    if (!muted) unlock();
  }

  return { unlock, update, cue, setMuted };
}
