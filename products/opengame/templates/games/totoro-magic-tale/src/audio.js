const RUNE_NOTES = { L: 60, D: 64, M: 67, A: 69 };
const hz = note => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let bus;
  let seedNoise;
  let enabled = true;

  async function unlock() {
    if (!enabled) return false;
    try {
      if (!context) {
        const Audio = window.AudioContext ?? window.webkitAudioContext;
        if (!Audio) return false;
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = 0.42;
        bus.connect(context.destination);
        seedNoise = context.createBuffer(1, Math.floor(context.sampleRate * 0.14), context.sampleRate);
        const samples = seedNoise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
        }
      }
      if (context.state === 'suspended') await context.resume();
      return context.state === 'running';
    } catch {
      return false;
    }
  }

  function partial(frequency, at, decay, gain, wave, glide = 1) {
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = wave;
    tone.frequency.setValueAtTime(frequency, at);
    tone.frequency.exponentialRampToValueAtTime(frequency * glide, at + decay);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    tone.connect(envelope).connect(bus);
    tone.start(at);
    tone.stop(at + decay + 0.01);
  }

  function chime(note, at, amount = 1) {
    const pitch = hz(note);
    partial(pitch, at, 0.41, 0.13 * amount, 'sine');
    partial(pitch * 2.015, at, 0.19, 0.037 * amount, 'triangle');
    partial(pitch * 3.98, at, 0.095, 0.016 * amount, 'sine', 0.97);
  }

  function rustle(at, center, amount) {
    const grains = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const volume = context.createGain();
    grains.buffer = seedNoise;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(center, at);
    filter.frequency.exponentialRampToValueAtTime(center * 0.46, at + 0.13);
    volume.gain.value = amount;
    grains.connect(filter).connect(volume).connect(bus);
    grains.start(at);
  }

  function play(cue, event) {
    if (!enabled || context?.state !== 'running') return;
    const time = context.currentTime + 0.01;
    if (cue === 'cast') {
      const base = RUNE_NOTES[event.burst[0].kind] ?? 60;
      rustle(time, event.spirit ? 2400 : 1400, event.spirit ? 0.23 : 0.14);
      chime(base, time);
      chime(base + 7, time + 0.045, 0.68);
      if (event.burst.some(tile => tile.acorn)) chime(base + 12, time + 0.11, 0.9);
      if (event.spirit || event.combo) {
        chime(base + 16, time + 0.16, 0.7);
        chime(base + 19, time + 0.23, 0.6);
      }
    } else if (cue === 'reject') {
      partial(147, time, 0.085, 0.06, 'triangle', 0.77);
    } else if (cue === 'arm') {
      rustle(time, 2800, 0.12);
      chime(74, time, 0.56);
      chime(81, time + 0.07, 0.6);
    } else {
      const notes = cue === 'win' ? [67, 72, 76, 79, 84] : cue === 'loss' ? [67, 65, 60] : [60, 67, 72];
      const delay = cue === 'start' ? 0 : 0.23;
      notes.forEach((note, index) => chime(note, time + delay + index * 0.095, 0.65));
    }
  }

  function toggle() {
    enabled = !enabled;
    if (bus) bus.gain.setTargetAtTime(enabled ? 0.42 : 0, context.currentTime, 0.015);
    if (enabled) void unlock();
    return enabled;
  }

  return { unlock, play, toggle };
}
